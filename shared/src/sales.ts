import { priceReview, pricingEvidence } from './pricing.js';
import { checkedCents, extendPrice } from './sales-math.js';
import { kesCents } from './orders.js';
import { z } from 'zod';
import { objectIdSchema } from './inventory.js';
import { positiveUnitQuantitySchema, unitCodeSchema } from './unit-values.js';
import { customerSummary } from './customers.js';
import { previewConversion } from './conversion-preview.js';
import { resolvePurchaseUnit } from './purchase-units.js';

const id = objectIdSchema.transform((value) => value.toLowerCase());
const version = z.number().int().positive();
const cents = z.number().int().nonnegative();
const date = z.iso.datetime();
const meta = z.strictObject({});
export const saleParams = z.strictObject({ id });
export const saleRevisionParams = saleParams.extend({
  version: z
    .string()
    .regex(/^[1-9]\d{0,8}$/)
    .transform(Number),
});
export const saleLookup = z.strictObject({
  q: z.string().trim().max(100).default(''),
  cursor: id.optional(),
  limit: z.number().int().min(1).max(40).default(12),
});
export const saleQuery = saleLookup.extend({ kind: z.enum(['individual', 'business']).optional() });
export type SaleQuery = z.infer<typeof saleQuery>;
export const saleItem = z.strictObject({
  id,
  sku: z.string().min(1),
  name: z.string().min(1),
  updatedAt: date,
  baseUnit: z.string(),
  trackSerial: z.boolean(),
  trackBatch: z.boolean(),
  isActive: z.boolean(),
  unitConversions: z.array(z.strictObject({ unit: z.string(), baseQuantity: z.string() })),
});
export type SaleItem = z.infer<typeof saleItem>;
const pageMeta = z.strictObject({ next: z.string().nullable() });
export const saleOptions = z.strictObject({ data: z.array(saleItem), meta: pageMeta });

// Only resolve the item conversion table. No supplier preference, cost or purchase pack policy.
export function saleUnits(item: SaleItem) {
  const base = resolvePurchaseUnit(item);
  if (!base.ok) return [];
  return [
    base.unit,
    ...item.unitConversions.flatMap((row) => {
      const choice = resolvePurchaseUnit(item, row.unit);
      return choice.ok &&
        choice.unit !== base.unit &&
        previewConversion('1', choice.factor, item.trackSerial).ok
        ? [choice.unit]
        : [];
    }),
  ];
}
export const saleCustomer = customerSummary.omit({ isActive: true });
export type SaleCustomer = z.infer<typeof saleCustomer>;
export const saleLineSnapshot = z.strictObject({
  itemId: id,
  itemUpdatedAt: date,
  sku: z.string().min(1),
  name: z.string().min(1),
  baseUnit: unitCodeSchema,
  unit: unitCodeSchema,
  factor: positiveUnitQuantitySchema,
  trackSerial: z.boolean(),
  trackBatch: z.boolean(),
  quantity: positiveUnitQuantitySchema,
  baseQuantity: positiveUnitQuantitySchema,
  unitCents: cents,
  totalCents: cents,
});
export type SaleLine = z.infer<typeof saleLineSnapshot>;
export const saleSummary = z.strictObject({
  id,
  number: z.string().regex(/^SD-\d{4}-\d{5,}$/),
  customer: saleCustomer,
  version,
  createdAt: date,
  updatedAt: date,
  status: z.literal('Draft'),
  currency: z.literal('KES'),
  totalCents: cents,
});
export const salePage = z.strictObject({ data: z.array(saleSummary), meta: pageMeta });
export type SaleSummary = z.infer<typeof saleSummary>;
export const saleSnapshot = saleSummary.extend({
  lines: z.array(saleLineSnapshot).min(1),
  priceSource: z.enum(['Manual', 'Catalogue', 'Mixed', 'Override']),
  pricing: z.array(pricingEvidence).optional(),
  priceReason: z.string().nullable(),
});
export type SaleSnapshot = z.infer<typeof saleSnapshot>;
export const saleResult = z.strictObject({ data: saleSnapshot, meta });
export const draftRights = {
  read: 'sales.drafts.read',
  create: 'sales.drafts.create',
  edit: 'sales.drafts.edit',
  price: 'sales.drafts.price',
  copy: 'sales.drafts.copy',
} as const;
export const draftLineInput = z.strictObject({
  review: priceReview.optional(),
  itemId: id,
  itemUpdatedAt: date,
  unit: unitCodeSchema,
  quantity: positiveUnitQuantitySchema,
  unitPrice: z
    .string()
    .trim()
    .regex(
      /^\d{1,14}(?:\.\d{1,2})?$/,
      'Enter a positive selling price in KES with up to two decimal places.',
    ),
});
export type DraftLineInput = z.infer<typeof draftLineInput>;
export const draftCreate = z.strictObject({
  requestId: z.uuidv4().transform((v) => v.toLowerCase()),
  customerId: id,
  customerVersion: version,
  lines: z.array(draftLineInput).min(1).max(100),
  currency: z.literal('KES'),
});
export const draftEdit = draftCreate.extend({
  version,
  priceReason: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u)
    .refine((s) => /[\p{L}\p{N}]/u.test(s))
    .optional(),
});
export type DraftInput = z.infer<typeof draftCreate> | z.infer<typeof draftEdit>;
export const draftCopy = z.strictObject({ version, format: z.enum(['print', 'excel']) });

export function priceSaleLine(item: SaleItem, raw: DraftLineInput): SaleLine {
  const input = draftLineInput.safeParse(raw);
  if (!input.success)
    throw new Error(
      input.error.issues[0]?.path[0] === 'quantity'
        ? 'Enter a positive decimal quantity.'
        : 'Enter a selling unit and a positive KES price with up to two decimal places.',
    );
  const { itemId, itemUpdatedAt, unit, quantity, unitPrice } = input.data;
  if (itemId !== item.id || itemUpdatedAt !== item.updatedAt || !item.isActive)
    throw new Error('Select the current active item again.');
  const choice = resolvePurchaseUnit(item, unit);
  if (!choice.ok || !saleUnits(item).includes(choice.unit))
    throw new Error('Choose a valid selling unit for this item.');
  if ((item.trackSerial || choice.unit !== choice.baseUnit) && /\.\d*[1-9]/.test(quantity))
    throw new Error('Use whole packs and whole serialized units.');
  const base = previewConversion(quantity, choice.factor, item.trackSerial);
  if (!base.ok) throw new Error('Check the unit conversion and supported quantity precision.');
  const unitCents = kesCents(unitPrice);
  if (unitCents <= 0) throw new Error('Enter a selling price greater than zero.');
  const extension = extendPrice(quantity, unitCents);
  if (extension.remainder)
    throw new Error('The line contains a fraction of a cent. Change the quantity or price.');
  return {
    itemId,
    itemUpdatedAt,
    name: item.name,
    sku: item.sku,
    baseUnit: choice.baseUnit,
    trackSerial: item.trackSerial,
    trackBatch: item.trackBatch,
    quantity,
    unit: choice.unit,
    factor: choice.factor,
    baseQuantity: base.quantity,
    unitCents,
    totalCents: checkedCents(extension.whole),
  };
}

// Compare by item and selling unit, independent of line order or changes in quantity.
export function priceChanged(previous: SaleLine[], next: SaleLine[]) {
  // Consume an old match only once. A second line for the same product
  // must not mask a changed price by borrowing the first line's amount.
  const unmatched = [...previous];
  for (const line of next) {
    const index = unmatched.findIndex(
      (p) => p.itemId === line.itemId && p.unit === line.unit && p.unitCents === line.unitCents,
    );
    if (index >= 0) unmatched.splice(index, 1);
    else if (previous.some((p) => p.itemId === line.itemId)) return true;
  }
  return false;
}
