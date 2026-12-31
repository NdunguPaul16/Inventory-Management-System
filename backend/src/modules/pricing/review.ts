import mongoose, { Types, type ClientSession } from 'mongoose';
import {
  pricingRights,
  resolvePurchaseUnit,
  saleUnits,
  pricingDay,
  type DraftInput,
  type SaleLine,
  type PricingEvidence,
  type PriceLookup,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { readDraft, type DraftScope } from '../sales/directory.js';
import { Item } from '../inventory/items/model.js';
import { eligible, option, catalogFields } from '../sales/catalogue.js';
import { customerCollection, requireCustomerStorage } from '../customers/model.js';
import { currentBook, pricingInstalled, requirePricing } from './model.js';
import { decide } from './resolve.js';

function lookup(customerId: string, line: SaleLine): PriceLookup {
  return { customerId, itemId: line.itemId, unit: line.unit, currency: 'KES' };
}
export async function evidenceFor(
  lines: SaleLine[],
  input: DraftInput,
  rights: readonly string[],
  session: ClientSession,
): Promise<PricingEvidence[]> {
  if (!rights.includes(pricingRights.resolve)) throw AppError.forbidden();
  const { entries } = await currentBook(session);
  const day = pricingDay(new Date());
  return lines.map((line, i) => {
    const choice = decide(entries, lookup(input.customerId, line), line, day);
    const review = input.lines[i]?.review;
    if (!review || choice.token !== review.token || choice.source === 'conflict')
      throw AppError.conflict('Review the latest selling price.');
    const overridden = choice.originalCents !== null && choice.originalCents !== line.unitCents;
    if (overridden && !rights.includes(pricingRights.override)) throw AppError.forbidden();
    if (overridden !== !!review.overrideReason)
      throw AppError.badRequest('Give a reason only for an overridden selling price.');
    return {
      ...choice,
      appliedCents: line.unitCents,
      overrideReason: review.overrideReason ?? null,
      approval: overridden ? 'required' : 'not_assessed',
    };
  });
}

// Never return a cost-dependent result. These gates are unconditional for all
// customers, amounts, actors and stock positions throughout the trial.
export async function assess(scope: DraftScope, id: string, rights: readonly string[]) {
  await requireCustomerStorage();
  const available = (await pricingInstalled()) && rights.includes(pricingRights.resolve);
  if (available) await requirePricing();
  return mongoose.connection.transaction(async (session) => {
    const draft = await readDraft(scope, id, undefined, session);
    const issues = new Set<string>();
    const customer = await customerCollection().findOne(
      { _id: new Types.ObjectId(draft.customer.id) },
      { session, projection: { version: 1, isActive: 1 } },
    );
    if (!customer?.isActive) issues.add('Customer is unavailable or inactive.');
    else if (customer.version !== draft.customer.version) issues.add('Customer details changed.');
    const raw = await Item.find({ ...eligible, _id: { $in: draft.lines.map((l) => l.itemId) } })
      .select(catalogFields)
      .session(session)
      .lean();
    const items = new Map(raw.map((i) => [String(i._id), option(i)]));
    const book = available ? (await currentBook(session)).entries : null;
    if (!book) issues.add('Selling price review unavailable.');
    let approval = false;
    const day = pricingDay(new Date());
    draft.lines.forEach((line, i) => {
      const prefix = 'Line ' + (i + 1) + ' · ';
      const item = items.get(line.itemId);
      if (!item) {
        issues.add(prefix + 'Item is unavailable or inactive.');
        return;
      }
      const unit = resolvePurchaseUnit(item, line.unit);
      if (
        !unit.ok ||
        !saleUnits(item).includes(line.unit) ||
        unit.factor !== line.factor ||
        unit.baseUnit !== line.baseUnit ||
        item.updatedAt !== line.itemUpdatedAt
      )
        issues.add(prefix + 'Item or conversion changed.');
      const saved = draft.pricing?.[i];
      if (!saved) issues.add(prefix + 'Historical manual price needs review.');
      if (saved?.approval === 'required') {
        approval = true;
        if (!saved.overrideReason) issues.add(prefix + 'Override reason missing.');
        if (!rights.includes(pricingRights.override))
          issues.add(prefix + 'Override authority unavailable.');
      }
      if (!book) return;
      const current = decide(book, lookup(draft.customer.id, line), line, day);
      if (current.source === 'conflict')
        issues.add(prefix + 'Conflicting prices or changed units.');
      if (current.source === 'missing') issues.add(prefix + 'Missing valid selling price.');
      if ((saved?.end && saved.end < day) || current.warnings.includes('expired'))
        issues.add(prefix + 'Expired price. Review current terms.');
      if (
        saved &&
        (current.definitionId !== saved.definitionId ||
          current.version !== saved.version ||
          current.originalCents !== saved.originalCents ||
          current.listName !== saved.listName)
      )
        issues.add(prefix + 'Price changed. Review before revising.');
    });
    const pricing = issues.size ? 'review required' : approval ? 'approval required' : 'reviewed';
    if (approval) issues.add('Independent approval required. No approval has been issued.');
    issues.add('Margin controls pending.');
    issues.add('Tax unassessed.');
    issues.add('Warehouse and fulfillment requirements pending.');
    return { version: draft.version, confirmation: 'blocked', pricing, issues: [...issues] };
  });
}
