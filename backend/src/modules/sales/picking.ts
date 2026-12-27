import type { ClientSession } from 'mongoose';
import {
  commercialRights,
  pickingPage,
  pickingPreview,
  saleLineSnapshot,
  type PickingPreview,
  type PickingQuery,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { nameKey } from '../customers/directory.js';
import { StockBalance } from '../inventory/engine/models.js';
import { Item } from '../inventory/items/model.js';
import { requireOrders, type StoredOrder } from './order-store.js';
import { issuedQuantities, requireIssues } from './issue-store.js';
import { allow, principal, type ReviewContext } from './review-access.js';
import { transaction } from './review-trial.js';
import { SaleQuantity, availableQuantity, warehouseOptions } from './warehouses.js';

function check(condition: unknown): asserts condition {
  if (!condition) throw AppError.conflict('Check delivery and stock evidence.');
}

// Sum only issued base quantities in immutable order-line order.
export function deliveryState(ordered: readonly string[], net: readonly string[] | null) {
  check(ordered.length && (!net || net.length === ordered.length));
  let started = false,
    complete = true;
  const lines = ordered.map((amount, i) => {
    const qty = new SaleQuantity(amount);
    const delivered = net ? new SaleQuantity(net[i]!) : null;
    check(
      qty.isFinite() &&
        qty.gt(0) &&
        (!delivered || (delivered.isFinite() && delivered.gte(0) && delivered.lte(qty))),
    );
    if (delivered?.gt(0)) started = true;
    const outstanding = delivered ? qty.minus(delivered) : qty;
    if (!outstanding.isZero()) complete = false;
    return { delivered: delivered?.toFixed() ?? null, outstanding: outstanding.toFixed() };
  });
  const progress: PickingPreview['progress'] = complete
    ? 'Fully delivered'
    : started
      ? 'Partially delivered'
      : 'Awaiting delivery';
  const evidence: PickingPreview['evidence'] = net ? 'posted' : 'unavailable';
  return { progress, evidence, lines };
}

export function matchesProgress(
  filter: PickingQuery['progress'],
  progress: PickingPreview['progress'],
) {
  return (
    filter === 'All' ||
    (filter === 'Outstanding' ? progress !== 'Fully delivered' : filter === progress)
  );
}

// Project quantities only. Never read pricing, decision evidence or valuations into the view.
const heading = {
  'document.warehouseId': 1,
  'document.number': 1,
  'document.customer.name': 1,
  'document.customer.customerNo': 1,
  'document.warehouse': 1,
  'document.confirmedAt': 1,
  'document.lines.baseQuantity': 1,
};
function describe(row: StoredOrder, net: string[] | null) {
  const { number, customer, warehouse, confirmedAt, lines } = row.document;
  const {
    progress,
    evidence,
    lines: quantities,
  } = deliveryState(
    lines.map((l) => l.baseQuantity),
    net,
  );
  return {
    summary: { id: row._id, number, customer, warehouse, confirmedAt, progress, evidence },
    quantities,
  };
}
async function scope(ctx: ReviewContext, session: ClientSession, warehouseId?: string) {
  const actor = await principal(ctx, 'picker', session);
  const sites = await warehouseOptions(actor.sites, session);
  allow(sites.length && (!warehouseId || sites.some((s) => s.id === warehouseId)));
  const filter = {
    'document.status': 'Confirmed',
    'document.warehouseId': { $in: warehouseId ? [warehouseId] : sites.map((s) => s.id) },
  };
  return { sites, filter, actor };
}
const prefix = (value: string) =>
  new RegExp('^' + nameKey(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

export async function searchPicking(ctx: ReviewContext, input: PickingQuery) {
  const orders = await requireOrders(ctx.trial.db);
  const issues = await requireIssues(ctx.trial.db);
  return transaction(ctx, false, async (session) => {
    const { customer, order, cursor, limit, progress, warehouseId } = input;
    const { sites, filter, actor } = await scope(ctx, session, warehouseId);
    if (input.delivery) allow(actor.permissions.includes(commercialRights.issued));
    const data = [];
    const rows = await orders
      .find(
        {
          ...filter,
          ...(order && { 'document.number': prefix(order) }),
          ...(customer && {
            $or: [
              { 'document.customer.name': prefix(customer) },
              { 'document.customer.customerNo': prefix(customer) },
            ],
          }),
          ...(cursor && { _id: { $lt: cursor } }),
        },
        { session, projection: heading },
      )
      .sort({ _id: -1 })
      .batchSize(limit + 1);
    for await (const row of rows) {
      const { net, found } = await issuedQuantities(
        ctx.trial.db,
        issues,
        session,
        row._id,
        row.document.warehouseId,
        row.document.lines.length,
        input.delivery,
      );
      if (!found) continue;
      const { summary } = describe(row, net);
      if (!matchesProgress(progress, summary.progress)) continue;
      if (data.length === limit) return pickingPage.parse({ data, sites, next: data.at(-1)!.id });
      data.push(summary);
    }
    return pickingPage.parse({ data, sites, next: null });
  });
}

const fields = {
  sku: true,
  name: true,
  unit: true,
  quantity: true,
  factor: true,
  baseUnit: true,
  baseQuantity: true,
} as const;
const historicalLine = saleLineSnapshot.pick({
  ...fields,
  itemId: true,
  trackSerial: true,
  trackBatch: true,
});
const projection = {
  ...heading,
  'document.draftNumber': 1,
  'document.version': 1,
  'document.warehouseId': 1,
  'document.draftId': 1,
  'document.reviewId': 1,
  'review._id': 1,
  'review.warehouseId': 1,
  'review.draft.id': 1,
  'review.draft.version': 1,
  ...Object.fromEntries(Object.keys(fields).map((k) => ['document.lines.' + k, 1])),
  ...Object.fromEntries(
    Object.keys(historicalLine.shape).map((k) => ['review.draft.lines.' + k, 1]),
  ),
};

export async function previewPicking(ctx: ReviewContext, id: string) {
  const orders = await requireOrders(ctx.trial.db);
  return transaction(ctx, false, async (session) => {
    return (await pickingSnapshot(ctx, id, session, orders)).preview;
  });
}

// The internal IDs are only for server-side tracking checks. Preserve the public projection.
export async function pickingSnapshot(
  ctx: ReviewContext,
  id: string,
  session: ClientSession,
  orders: Awaited<ReturnType<typeof requireOrders>>,
) {
  const { filter } = await scope(ctx, session);
  const row = await orders.findOne({ ...filter, _id: id }, { session, projection });
  if (!row) throw AppError.notFound();
  const { review, document: doc } = row;
  const { draft } = review;
  check(
    doc.reviewId === review._id &&
      doc.warehouseId === review.warehouseId &&
      draft.id === doc.draftId &&
      draft.version === doc.version &&
      doc.lines.length === draft.lines.length,
  );
  const { net } = await issuedQuantities(
    ctx.trial.db,
    await requireIssues(ctx.trial.db),
    session,
    row._id,
    doc.warehouseId,
    doc.lines.length,
  );
  const { summary, quantities } = describe(row, net);
  const original = draft.lines.map((raw, i) => {
    const line = historicalLine.parse(raw);
    const confirmed = doc.lines[i]!;
    check((Object.keys(fields) as (keyof typeof fields)[]).every((k) => line[k] === confirmed[k]));
    check(new SaleQuantity(line.quantity).times(line.factor).equals(line.baseQuantity));
    return line;
  });
  const ids = [...new Set(original.map((l) => l.itemId))];
  const items = await Item.find({ _id: { $in: ids } })
    .select('baseUnit trackSerial trackBatch isActive')
    .session(session)
    .lean();
  const balances = await StockBalance.find({ locationId: doc.warehouseId, itemId: { $in: ids } })
    .select('itemId onHand reserved')
    .session(session)
    .lean();
  const remaining = new Map<string, InstanceType<typeof SaleQuantity>>();
  const lines = original.map(({ itemId, ...line }, i) => {
    const item = items.find((v) => String(v._id) === itemId);
    check(
      item?.isActive &&
        item.baseUnit === line.baseUnit &&
        item.trackSerial === line.trackSerial &&
        item.trackBatch === line.trackBatch,
    );
    const balance = balances.find((b) => String(b.itemId) === itemId);
    const onHand = new SaleQuantity(balance?.onHand.toString() ?? '0');
    const reserved = new SaleQuantity(balance?.reserved.toString() ?? '0');
    const available = availableQuantity({ onHand, reserved });
    const left = remaining.get(itemId) ?? available;
    const qty = quantities[i]!;
    const need = new SaleQuantity(qty.outstanding);
    check(!line.trackSerial || (need.isInteger() && onHand.isInteger() && reserved.isInteger()));
    const covered = SaleQuantity.min(left, need);
    remaining.set(itemId, left.minus(covered));
    return {
      ...line,
      ...qty,
      onHand: onHand.toFixed(),
      reserved: reserved.toFixed(),
      available: available.toFixed(),
      covered: covered.toFixed(),
      shortage: need.minus(covered).toFixed(),
    };
  });
  const preview = pickingPreview.parse({
    data: { ...summary, draftNumber: doc.draftNumber, version: doc.version, lines },
  });
  return { preview, warehouseId: doc.warehouseId, itemIds: original.map((l) => l.itemId) };
}
