import { z } from 'zod';
import { objectIdSchema } from './inventory.js';
import { approvedPurchaseReference, poOrder, poLine, type POLine } from './orders.js';
import {
  positiveUnitQuantitySchema,
  nonnegativeQuantity,
  exceedsStockPrecision,
} from './unit-values.js';

const id = objectIdSchema.transform((v) => v.toLowerCase());
export const receiptActions = z.enum([
  'read',
  'prepare',
  'submit',
  'review',
  'post',
  'reverse',
  'audit',
  'export',
  'reconcile',
  'costs.read',
]);
export type ReceiptAction = z.infer<typeof receiptActions>;
export const receiptPermissions = Object.fromEntries(
  receiptActions.options.map((a) => [a, 'purchasing.receipts.' + a]),
) as Record<ReceiptAction, string>;
export const receiptStatus = z.enum(['Draft', 'Submitted', 'Returned', 'Posted', 'Reversed']);
const label = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}]+$/u);
const cents = z.number().int().nonnegative().safe();
const version = z.number().int().positive().safe();
const qty = nonnegativeQuantity.refine((v) => !exceedsStockPrecision(v));
const index = z.number().int().min(0).max(99);
export const receiptInput = z.strictObject({
  lineIndex: index,
  quantity: positiveUnitQuantitySchema,
  inBase: z.boolean().optional(),
  batch: label.nullable(),
  serials: z.array(label.transform((v) => v.toUpperCase())).max(1000),
});
export const receiptDraft = z.strictObject({
  order: approvedPurchaseReference,
  progressVersion: cents,
  deliveryNote: label,
  deliveryDate: z.iso.date(),
  acceptedOnly: z.literal(true),
  lines: z.array(receiptInput).min(1).max(100),
});
export type ReceiptDraft = z.infer<typeof receiptDraft>;
const request = { requestId: z.uuid() };
const action = { ...request, version };
export const receiptCommand = z.discriminatedUnion('action', [
  z.strictObject({ ...request, action: z.literal('create'), draft: receiptDraft }),
  z.strictObject({ ...action, action: z.literal('edit'), draft: receiptDraft }),
  z.strictObject({ ...action, action: z.literal('submit') }),
  z.strictObject({ ...action, action: z.literal('post'), confirmEligibleNet: z.literal(true) }),
  z.strictObject({
    ...action,
    action: z.enum(['return', 'reverse']),
    reason: z.string().trim().min(1).max(500),
  }),
]);
export type ReceiptCommand = z.infer<typeof receiptCommand>;
export const progressSchema = z.strictObject({ quantity: qty, cents });
export type LineProgress = z.infer<typeof progressSchema>;
export const receiptSource = z.object({
  order: poOrder,
  progress: z.array(progressSchema),
  progressVersion: cents,
});
export type ReceiptSource = z.infer<typeof receiptSource>;
export const receiptLine = receiptInput.extend({
  itemId: id,
  sku: z.string(),
  name: z.string(),
  unit: z.string(),
  baseUnit: z.string(),
  factor: qty,
  ordered: qty,
  orderedPacks: qty,
  prior: progressSchema,
  baseQuantity: qty,
  outstanding: qty,
  netCents: cents,
  allocatedCents: cents,
  movementId: id.nullable(),
  layerId: id.nullable(),
  reversalId: id.nullable(),
});
export type ReceiptLine = z.infer<typeof receiptLine>;
export const receipt = receiptDraft.extend({
  id,
  number: z.string(),
  version,
  status: receiptStatus,
  orderNumber: z.string(),
  supplierId: id,
  supplierName: z.string(),
  warehouseName: z.string(),
  lines: z.array(receiptLine).min(1).max(100),
  totalCents: cents,
  changedAt: z.iso.datetime(),
  reason: z.string().nullable(),
  postedAt: z.iso.datetime().nullable(),
  sequence: version.nullable(),
});
export type Receipt = z.infer<typeof receipt>;
export const receiptRow = receipt
  .pick({
    id: true,
    number: true,
    status: true,
    version: true,
    supplierName: true,
    orderNumber: true,
    deliveryNote: true,
    deliveryDate: true,
    warehouseName: true,
  })
  .strip();
export const receiptQuery = z.strictObject({
  q: z.string().trim().max(80).default(''),
  status: receiptStatus.optional(),
  before: id.optional(),
});
export const receiptOrderQuery = receiptQuery.extend({ outstanding: z.literal('true').optional() });
export const deliveryProgress = z.strictObject({
  status: z.enum(['Awaiting delivery', 'Part received', 'Fully received']),
  lines: z
    .array(
      z.strictObject({
        lineIndex: index,
        baseUnit: z.string().min(1),
        outstanding: qty,
      }),
    )
    .min(1)
    .max(100),
});
export type DeliveryProgress = z.infer<typeof deliveryProgress>;
export const receiptOrderRow = z.strictObject({
  id,
  number: z.string(),
  supplier: z.string(),
  warehouse: z.string(),
  delivery: deliveryProgress.nullable(),
});
export const receiptDetail = z.object({ note: receipt, actions: z.array(receiptActions) });

// Read-only projections. Persisted notes and the posting service keep the complete exact schemas.
const quantityProgress = progressSchema.pick({ quantity: true }).strip();
const operationalLine = poLine
  .pick({
    itemId: true,
    sku: true,
    name: true,
    unit: true,
    baseUnit: true,
    quantity: true,
    baseQuantity: true,
    factor: true,
    trackSerial: true,
    trackBatch: true,
    allowFractionalPacks: true,
  })
  .strip();
export const quantitySource = receiptSource.extend({
  order: poOrder
    .pick({ id: true, number: true, version: true, revision: true, warehouse: true })
    .extend({
      supplier: poOrder.shape.supplier.pick({ id: true, name: true }),
      lines: z.array(operationalLine.extend({ costReviewRequired: z.boolean() })),
    }),
  progress: z.array(quantityProgress),
});
export const quantityReceipt = receipt
  .omit({ totalCents: true })
  .extend({
    lines: z
      .array(
        receiptLine
          .omit({ netCents: true, allocatedCents: true })
          .extend({ prior: quantityProgress })
          .strip(),
      )
      .min(1)
      .max(100),
  })
  .strip();
export const receiptView = z.union([receipt, quantityReceipt]);
export const receiptSourceView = z.union([receiptSource, quantitySource]);
export const receiptViewDetail = receiptDetail.extend({ note: receiptView });
export type ReceiptView = z.infer<typeof receiptView>;
export type ReceiptSourceView = z.infer<typeof receiptSourceView>;

// Decimal strings stay exact through multiplication, comparison and allocation.
// No binary floating point amounts or quantities participate in the ratios.
function decimal(text: string) {
  if (!/^\d+(?:\.\d+)?$/.test(text) || text.length > 200) throw new Error('Invalid decimal.');
  const [whole, fraction = ''] = text.split('.');
  return { n: BigInt(whole! + fraction), places: fraction.length };
}
function render(n: bigint, places: number) {
  if (n < 0n) throw new Error('Accepted quantity exceeds the outstanding quantity.');
  const digits = n.toString().padStart(places + 1, '0');
  const value = places
    ? (digits.slice(0, -places) + '.' + digits.slice(-places)).replace(/0+$/, '').replace(/\.$/, '')
    : digits;
  if (value.length > 80 || exceedsStockPrecision(value))
    throw new Error('Quantity exceeds stock precision.');
  return value;
}
export function combineQuantity(a: string, b: string, subtract = false) {
  const l = decimal(a),
    r = decimal(b),
    p = Math.max(l.places, r.places);
  return render(
    l.n * 10n ** BigInt(p - l.places) + (subtract ? -1n : 1n) * r.n * 10n ** BigInt(p - r.places),
    p,
  );
}
// Fulfillment is net of reversals. Each position refers to the same frozen order line.
export function summarizeDelivery(
  approved: readonly Pick<POLine, 'baseQuantity' | 'baseUnit'>[],
  posted: readonly Pick<LineProgress, 'quantity'>[],
): DeliveryProgress {
  if (approved.length !== posted.length) throw new Error('Incomplete fulfillment.');
  let started = false;
  const lines = approved.map(({ baseQuantity, baseUnit }, lineIndex) => {
    const ordered = qty.parse(baseQuantity);
    const received = qty.parse(posted[lineIndex]?.quantity);
    if (decimal(ordered).n === 0n) throw new Error('Invalid approved quantity.');
    if (decimal(received).n > 0n) started = true;
    return { lineIndex, baseUnit, outstanding: combineQuantity(ordered, received, true) };
  });
  const complete = lines.every((line) => line.outstanding === '0');
  return deliveryProgress.parse({
    status: complete ? 'Fully received' : started ? 'Part received' : 'Awaiting delivery',
    lines,
  });
}
// Non-negative nearest-cent targets. At an exact half-cent, choose the higher cent.
export function cumulativeCents(total: number, ordered: string, accepted: string) {
  const q = decimal(ordered),
    v = decimal(accepted);
  const top = v.n * 10n ** BigInt(q.places),
    bottom = q.n * 10n ** BigInt(v.places);
  if (!Number.isSafeInteger(total) || total < 0 || !bottom || top > bottom)
    throw new Error('Invalid allocation basis.');
  return Number((2n * BigInt(total) * top + bottom) / (2n * bottom));
}
export function receiveQuantity(
  line: z.infer<typeof operationalLine>,
  prior: { quantity: string },
  raw: z.infer<typeof receiptInput>,
) {
  const entry = receiptInput.parse(raw);
  const quantity = decimal(entry.quantity),
    factor = decimal(line.factor);
  if (
    !line.allowFractionalPacks &&
    line.unit !== line.baseUnit &&
    quantity.n % 10n ** BigInt(quantity.places)
  )
    throw new Error('Receive whole packs for this item.');
  if (entry.inBase && line.unit !== line.baseUnit && !line.allowFractionalPacks)
    throw new Error('Receive whole packs for this item.');
  const baseQuantity = entry.inBase
    ? render(quantity.n, quantity.places)
    : render(quantity.n * factor.n, quantity.places + factor.places);
  const total = combineQuantity(prior.quantity, baseQuantity);
  const outstanding = combineQuantity(line.baseQuantity, total, true);
  if (baseQuantity === '0' || exceedsStockPrecision(entry.quantity))
    throw new Error('Check the quantity and recorded allocations.');
  if (line.trackBatch && line.trackSerial)
    throw new Error('Combined lot and serial tracking requires review.');
  if (line.trackBatch !== !!entry.batch)
    throw new Error('Supply a batch reference only for batch-tracked stock.');
  if (line.trackSerial ? String(entry.serials.length) !== baseQuantity : entry.serials.length > 0)
    throw new Error('Provide one serial per whole tracked piece only.');
  if (new Set(entry.serials).size !== entry.serials.length)
    throw new Error('Serial numbers must be unique.');
  return {
    ...entry,
    itemId: line.itemId,
    sku: line.sku,
    name: line.name,
    unit: line.unit,
    baseUnit: line.baseUnit,
    factor: line.factor,
    ordered: line.baseQuantity,
    orderedPacks: line.quantity,
    prior: { quantity: prior.quantity },
    baseQuantity,
    outstanding,
    movementId: null,
    layerId: null,
    reversalId: null,
  };
}

export function receiveLine(
  line: POLine,
  prior: LineProgress,
  raw: z.infer<typeof receiptInput>,
): ReceiptLine {
  const preview = receiveQuantity(line, prior, raw);
  const total = combineQuantity(prior.quantity, preview.baseQuantity);
  const netCents = line.grossCents - line.discountCents;
  if (line.taxCents || line.totalCents !== netCents)
    throw new Error('Tax treatment requires separate cost review.');
  if (cumulativeCents(netCents, line.baseQuantity, prior.quantity) !== prior.cents)
    throw new Error('Check the quantity and recorded allocations.');
  return {
    ...preview,
    prior,
    netCents,
    allocatedCents: cumulativeCents(netCents, line.baseQuantity, total) - prior.cents,
  };
}
