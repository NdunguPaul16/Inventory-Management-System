import mongoose, { Types, type ClientSession } from 'mongoose';
import { isDeepStrictEqual } from 'node:util';
import {
  kesText,
  priceChanged,
  priceSaleLine,
  saleCustomer,
  sumLineCents,
  type DraftInput,
  type SaleSnapshot,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { nextDocumentNumber } from '../counters/service.js';
import { requireCustomerStorage, customerCollection } from '../customers/model.js';
import { digest, summary } from '../customers/directory.js';
import { Item } from '../inventory/items/model.js';
import { type DraftScope, readDraft } from './directory.js';
import { draftCollection } from './model.js';
import { requireOpenDraft } from './order-store.js';
import { appendRevision, replay } from './revision.js';

import { catalogFields, eligible, option } from './catalogue.js';
import { evidenceFor } from '../pricing/review.js';
import { pricingInstalled, requirePricing } from '../pricing/model.js';
function changed() {
  return AppError.conflict(
    'A selected record changed. Review the latest customer, items and draft.',
  );
}
async function resolve(
  input: Pick<DraftInput, 'customerId' | 'customerVersion' | 'lines'>,
  session: ClientSession,
) {
  const customer = await customerCollection().findOne(
    { _id: new Types.ObjectId(input.customerId), isActive: true, version: input.customerVersion },
    { session },
  );
  if (!customer) throw changed();
  const { id, name, type, customerNo, version } = summary(customer);
  const items = await Item.find({
    ...eligible,
    _id: { $in: input.lines.map((line) => line.itemId) },
  })
    .select(catalogFields)
    .session(session)
    .lean();
  const options = new Map(items.map((row) => [String(row._id), option(row)]));
  const lines = input.lines.map((line) => {
    const item = options.get(line.itemId);
    if (!item || item.updatedAt !== line.itemUpdatedAt) throw changed();
    try {
      return priceSaleLine(item, line);
    } catch {
      throw AppError.badRequest('Check the quantity, unit, price and exact line amount.');
    }
  });
  let totalCents: number;
  try {
    totalCents = sumLineCents(lines);
  } catch {
    throw AppError.badRequest('The draft total exceeds the supported amount.');
  }
  return {
    customer: saleCustomer.parse({ id, name, type, customerNo, version }),
    lines,
    totalCents,
  };
}

export async function saveDraft(
  scope: DraftScope,
  actor: string,
  input: DraftInput,
  rights: readonly string[],
  id?: string,
) {
  await requireCustomerStorage();
  const priced = await pricingInstalled();
  if (priced) await requirePricing();
  const request = { actor, requestId: input.requestId };
  const requestDigest = digest([id ?? null, input]);
  const collection = draftCollection();
  const draftId = id ?? String(new Types.ObjectId());
  const date = new Date();
  const save = () =>
    mongoose.connection.transaction(async (session) => {
      const existing = await collection.findOne({ ...scope, ...request }, { session });
      if (existing) return { created: false, data: replay(existing, requestDigest) };
      // Contend on the same pre-existing disposable review fence even if a
      // second test app opens this database without the commercial provider.
      if (id && process.env.NODE_ENV === 'test') {
        const db = mongoose.connection.db!;
        await db
          .collection<{ _id: string; sequence: number }>('sales_review_events')
          .updateOne({ _id: 'trial' }, { $inc: { sequence: 1 } }, { session });
        await requireOpenDraft(db, id, session);
      }
      const prior = id ? await readDraft(scope, id, undefined, session) : undefined;
      if (prior && (!('version' in input) || input.version !== prior.version)) throw changed();
      const resolved = await resolve(input, session);
      if (!priced && (prior?.pricing || input.lines.some((l) => l.review))) throw changed();
      const pricing = priced
        ? await evidenceFor(resolved.lines, input, rights, session)
        : undefined;
      const reason = 'priceReason' in input ? input.priceReason : null;
      const changedPrice = !!prior && priceChanged(prior.lines, resolved.lines);
      if (changedPrice && !reason)
        throw AppError.badRequest('Give a reason for the changed selling price.');
      const data: SaleSnapshot = {
        ...resolved,
        id: draftId,
        version: (prior?.version ?? 0) + 1,
        number: prior?.number ?? (await nextDocumentNumber('SD', { session, date })),
        currency: input.currency,
        status: 'Draft',
        priceSource: pricing?.some((p) => p.overrideReason)
          ? 'Override'
          : pricing?.every((p) => p.originalCents !== null)
            ? 'Catalogue'
            : pricing?.some((p) => p.originalCents !== null)
              ? 'Mixed'
              : 'Manual',
        ...(pricing && { pricing }),
        priceReason: changedPrice ? (reason ?? null) : null,
        createdAt: prior?.createdAt ?? date.toISOString(),
        updatedAt: date.toISOString(),
      };
      if (pricing?.some((p) => p.overrideReason))
        await writeAuditLog({
          actorId: actor,
          entityType: 'sale_draft',
          entityId: data.id,
          action: 'pricing.override',
          after: { version: data.version },
          session,
        });
      return {
        created: !prior,
        data: await appendRevision(
          data,
          { ...request, creator: scope.creator, requestDigest },
          session,
        ),
      };
    });
  for (let attempt = 0; ; attempt++) {
    try {
      return await save();
    } catch (error) {
      if (!(error instanceof mongoose.mongo.MongoServerError) || error.code !== 11000) throw error;
      const existing = await collection.findOne({ ...scope, ...request });
      if (existing) return { created: false, data: replay(existing, requestDigest) };
      if (!id && !attempt && error.keyPattern?._id && error.keyValue?._id?.startsWith?.('SD-'))
        continue;
      throw changed();
    }
  }
}
export async function revalidateDraft(current: SaleSnapshot, session: ClientSession) {
  const now = await resolve(
    {
      customerId: current.customer.id,
      customerVersion: current.customer.version,
      lines: current.lines.map((line) => ({
        itemId: line.itemId,
        itemUpdatedAt: line.itemUpdatedAt,
        quantity: line.quantity,
        unit: line.unit,
        unitPrice: kesText(line.unitCents),
      })),
    },
    session,
  );
  if (
    !isDeepStrictEqual(now.customer, current.customer) ||
    !isDeepStrictEqual(now.lines, current.lines) ||
    now.totalCents !== current.totalCents
  )
    throw changed();
}
export async function copyDraft(
  scope: DraftScope,
  actor: string,
  id: string,
  version: number,
  format: 'print' | 'excel',
) {
  await requireCustomerStorage();
  return mongoose.connection.transaction(async (session) => {
    const current = await readDraft(scope, id, undefined, session);
    if (current.version !== version) throw changed();
    await revalidateDraft(current, session);
    await writeAuditLog({
      actorId: actor,
      entityType: 'sale_draft',
      entityId: id,
      action: format === 'print' ? 'sale_draft.print' : 'sale_draft.export',
      after: { version },
      session,
    });
    return current;
  });
}
