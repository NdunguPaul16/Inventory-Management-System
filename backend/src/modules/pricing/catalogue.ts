import mongoose, { Types, type ClientSession } from 'mongoose';
import {
  kesCents,
  kesText,
  overlap,
  resolvePurchaseUnit,
  saleUnits,
  type PriceCommand,
  type PriceRecord,
  type PriceLookup,
  type PriceDefinition,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { digest, nameKey } from '../customers/directory.js';
import { customerCollection, requireCustomerStorage } from '../customers/model.js';
import { Item } from '../inventory/items/model.js';
import { eligible, catalogFields, option } from '../sales/catalogue.js';
import { currentBook, pricingCollection, publicPrice, type PricingRow } from './model.js';
import { decide } from './resolve.js';

async function customer(id: string, session: ClientSession) {
  const found = await customerCollection().findOne(
    { _id: new Types.ObjectId(id), isActive: true },
    { session, projection: { name: 1, customerNo: 1 } },
  );
  if (!found) throw AppError.conflict('Choose an active customer.');
  return found.customerNo + ' · ' + found.name;
}
async function itemFacts(itemId: string, unit: string, session: ClientSession, when?: string) {
  const item = await Item.findOne({ _id: itemId, ...eligible })
    .select(catalogFields)
    .session(session)
    .lean();
  if (!item || (when && item.updatedAt.toISOString() !== when))
    throw AppError.conflict('Select the current item.');
  const found = option(item);
  const choice = resolvePurchaseUnit(found, unit);
  if (!choice.ok || !saleUnits(found).includes(choice.unit))
    throw AppError.conflict('Select a valid selling unit.');
  return {
    factor: choice.factor,
    baseUnit: choice.baseUnit,
    label: found.sku + ' · ' + found.name,
  };
}
export async function suggest(query: PriceLookup) {
  await requireCustomerStorage();
  return mongoose.connection.transaction(async (session) => {
    await customer(query.customerId, session);
    const facts = await itemFacts(query.itemId, query.unit, session);
    return decide((await currentBook(session)).entries, query, facts);
  });
}
function listName(book: PriceRecord[], id: string) {
  const list = book.find((r) => r.id === id)?.definition;
  if (list?.kind !== 'list' || !list.active) throw AppError.conflict('Choose an active list.');
  return list.name;
}
function identity(def: PriceDefinition) {
  return [def.scope, def.targetId, def.itemId, def.unit, def.currency].join('|');
}
const stale = () => AppError.conflict('This entry changed. Reload before editing.');
async function prepare(input: PriceCommand, book: PriceRecord[], session: ClientSession) {
  const def = input.definition;
  const previous = input.previous;
  const original = book.find((row) => row.id === previous?.id);
  const prior = original?.definition;
  if (previous && (!original || original.version !== previous.version || prior?.kind !== def.kind))
    throw stale();
  const others = book.filter((r) => r.id !== original?.id);
  const empty = { factor: null, baseUnit: null };
  if (def.kind === 'list') {
    if (
      others.some(
        (r) => r.definition.kind === 'list' && nameKey(r.definition.name) === nameKey(def.name),
      )
    )
      throw AppError.conflict('A list with this name already exists.');
    return { ...empty, label: def.name, target: def.channel, definition: def };
  }
  if (def.kind === 'assignment') {
    if (prior?.kind === 'assignment' && prior.customerId !== def.customerId) throw stale();
    if (
      def.active &&
      others.some(
        (r) =>
          r.definition.kind === 'assignment' &&
          r.definition.active &&
          r.definition.customerId === def.customerId,
      )
    )
      throw AppError.conflict('This customer already has an active assignment. Edit it first.');
    if (!def.active && original && prior?.kind === 'assignment' && prior.listId === def.listId)
      return { ...empty, label: original.label, target: original.target, definition: def };
    return {
      ...empty,
      label: await customer(def.customerId, session),
      target: listName(book, def.listId),
      definition: def,
    };
  }
  if (prior?.kind === 'price' && identity(prior) !== identity(def))
    throw AppError.badRequest('Create a separate definition for another item, unit or scope.');
  if (others.some((r) => r.definition.kind === 'price' && overlap(def, r.definition)))
    throw AppError.conflict('Overlapping active price dates. Check existing definitions.');
  const definition = { ...def, amount: kesText(kesCents(def.amount)) };
  if (!def.active && original && prior?.kind === 'price') {
    if (def.start !== prior.start || def.end !== prior.end || definition.amount !== prior.amount)
      throw AppError.badRequest('Retire the current price without changing its terms.');
    return {
      label: original.label,
      target: original.target,
      factor: original.factor,
      baseUnit: original.baseUnit,
      definition,
    };
  }
  const facts = await itemFacts(def.itemId, def.unit, session, input.itemUpdatedAt);
  if (!original && !input.itemUpdatedAt) throw stale();
  if (original && (facts.factor !== original.factor || facts.baseUnit !== original.baseUnit))
    throw AppError.conflict('Unit changed. Retire the old price and create a new one.');
  const target =
    def.scope === 'customer'
      ? await customer(def.targetId!, session)
      : def.scope === 'list'
        ? listName(book, def.targetId!)
        : 'Item default';
  return { ...facts, target, definition };
}

export async function writePrice(input: PriceCommand, actor: string) {
  await requireCustomerStorage();
  const key = { actor, requestId: input.requestId };
  const requestDigest = digest(input);
  const store = pricingCollection();
  function replay(row: PricingRow) {
    if (row.requestDigest !== requestDigest)
      throw AppError.conflict('Request already saved with different details.');
    return publicPrice(row);
  }
  // Every catalogue change acquires one unique sequence slot. On a collision
  // re-read the entire current decision set before rechecking dates and scope.
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await mongoose.connection.transaction(async (session) => {
        const existing = await store.findOne(key, { session });
        if (existing) return replay(existing);
        const { entries, next } = await currentBook(session);
        const values = await prepare(input, entries, session);
        const row: PricingRow = {
          ...values,
          _id: new Types.ObjectId(),
          sequence: next,
          ...key,
          requestDigest,
          id: input.previous?.id ?? String(new Types.ObjectId()),
          version: (input.previous?.version ?? 0) + 1,
          updatedAt: new Date().toISOString(),
        };
        await store.insertOne(row, { session });
        const active = entries.find((r) => r.id === row.id)?.definition.active;
        const action = !input.previous
          ? 'pricing.create'
          : active === row.definition.active
            ? 'pricing.revise'
            : row.definition.active
              ? 'pricing.activate'
              : 'pricing.retire';
        await writeAuditLog({
          actorId: actor,
          action,
          entityType: 'selling_price',
          entityId: row.id,
          ...(input.previous && { before: { version: input.previous.version } }),
          after: { version: row.version },
          session,
        });
        return publicPrice(row);
      });
    } catch (e) {
      if (!(e instanceof mongoose.mongo.MongoServerError) || e.code !== 11000) throw e;
      const row = await store.findOne(key);
      if (row) return replay(row);
    }
  }
  throw stale();
}
