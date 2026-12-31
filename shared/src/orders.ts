import { z } from 'zod';
import { objectIdSchema } from './inventory.js';
import { positiveUnitQuantitySchema, unitCodeSchema } from './unit-values.js';
import { previewConfiguredPurchase } from './purchase-preview.js';

export const poPermissions = {
  read: 'purchasing.orders.read',
  create: 'purchasing.drafts.create',
  edit: 'purchasing.drafts.edit',
  submit: 'purchasing.orders.submit',
  approve: 'purchasing.orders.approve',
  reject: 'purchasing.orders.reject',
  cancel: 'purchasing.orders.cancel',
  audit: 'purchasing.audit.read',
  export: 'purchasing.orders.export',
} as const;
export const poAction = z.enum([
  'read',
  'create',
  'edit',
  'submit',
  'approve',
  'reject',
  'cancel',
  'audit',
  'export',
]);
export type POAction = z.infer<typeof poAction>;
export const poStatus = z.enum(['Draft', 'Submitted', 'Approved', 'Rejected', 'Cancelled']);
export const poTransitions = {
  Draft: ['edit', 'submit', 'cancel'],
  Submitted: ['approve', 'reject', 'cancel'],
  Rejected: ['edit', 'cancel'],
  Approved: ['cancel'],
  Cancelled: [],
} satisfies Record<z.infer<typeof poStatus>, POAction[]>;
export function permittedSteps(
  status: z.infer<typeof poStatus>,
  actions: readonly POAction[],
  maker: boolean,
) {
  return actions.filter(
    (a) =>
      (poTransitions[status] as POAction[]).includes(a) &&
      !(maker && ['approve', 'reject', 'cancel'].includes(a)),
  );
}
const id = objectIdSchema.transform((v) => v.toLowerCase());
const amount = z
  .string()
  .trim()
  .regex(/^\d{1,14}(?:\.\d{1,2})?$/, 'Enter KES with up to two decimal places.');
const timestamp = z.iso.datetime();
const choice = z.object({ id, name: z.string(), updatedAt: timestamp });
export const poSupplier = choice.extend({ paymentTermsDays: z.number().int() });
export const poSite = choice.extend({ code: z.string() });
export const poItem = choice.extend({
  sku: z.string(),
  baseUnit: z.string(),
  isActive: z.boolean(),
  trackSerial: z.boolean(),
  trackBatch: z.boolean(),
  preferredPurchaseUnit: z.string().nullable(),
  allowFractionalPacks: z.boolean(),
  unitConversions: z.array(z.object({ unit: z.string(), baseQuantity: z.string() })),
});
export type POItem = z.infer<typeof poItem>;
export const poLineInput = z.strictObject({
  itemId: id,
  itemUpdatedAt: timestamp,
  unit: unitCodeSchema,
  quantity: positiveUnitQuantitySchema,
  unitPrice: amount,
  discount: amount,
  tax: amount,
});
export type POLineInput = z.infer<typeof poLineInput>;
export const poDraft = z.strictObject({
  supplierId: id,
  supplierUpdatedAt: timestamp,
  warehouseId: id,
  warehouseUpdatedAt: timestamp,
  currency: z.literal('KES'),
  expectedDate: z.iso.date(),
  lines: z.array(poLineInput).min(1).max(100),
});
export type PODraft = z.infer<typeof poDraft>;
const requestId = z.uuid();
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const action = { requestId, version };
export const poCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create'), requestId, draft: poDraft }),
  z.strictObject({ ...action, action: z.literal('edit'), draft: poDraft }),
  z.strictObject({ ...action, action: z.enum(['submit', 'approve']) }),
  z.strictObject({
    ...action,
    action: z.enum(['reject', 'cancel']),
    reason: z.string().trim().min(1, 'Enter a reason.').max(500),
  }),
]);
export type POCommand = z.infer<typeof poCommand>;
export const poQuery = z.strictObject({
  q: z.string().trim().max(100).default(''),
  status: poStatus.optional(),
  before: id.optional(),
});
export const poLookup = z.strictObject({
  q: z.string().trim().max(100).default(''),
  kind: z.enum(['supplier', 'warehouse', 'item']),
});
export const poId = z.strictObject({ id });
const cents = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const values = z.object({
  grossCents: cents,
  discountCents: cents,
  taxCents: cents,
  totalCents: cents,
});
export const poLine = poLineInput.extend({
  sku: z.string(),
  name: z.string(),
  baseUnit: z.string(),
  factor: z.string(),
  baseQuantity: z.string(),
  trackSerial: z.boolean(),
  trackBatch: z.boolean(),
  allowFractionalPacks: z.boolean(),
  ...values.shape,
});
export type POLine = z.infer<typeof poLine>;
export const poTerms = z.object({
  supplier: poSupplier,
  warehouse: poSite,
  currency: z.literal('KES'),
  expectedDate: z.iso.date(),
  lines: z.array(poLine),
  ...values.shape,
});
export type POTerms = z.infer<typeof poTerms>;
const stamp = z.object({ by: id, at: timestamp });
export const poOrder = poTerms.extend({
  id,
  number: z
    .string()
    .regex(/^PO-\d{4}-\d{5,}$/)
    .nullable(),
  version,
  revision: version,
  status: poStatus,
  created: stamp,
  submitted: stamp.nullable(),
  approved: stamp.nullable(),
  changed: stamp,
  reason: z.string().nullable(),
  auditId: id,
});
export type PurchaseOrder = z.infer<typeof poOrder>;
export const poDetail = z.object({ order: poOrder, actions: z.array(poAction) });
export type PODetail = z.infer<typeof poDetail>;
export const poRow = poOrder.pick({
  id: true,
  number: true,
  supplier: true,
  warehouse: true,
  status: true,
  totalCents: true,
  expectedDate: true,
  revision: true,
});
export const poEvent = z.object({ action: poAction, order: poOrder });
export const poList = z.object({ data: z.array(poRow), meta: z.object({ before: id.nullable() }) });

// Future handoffs carry the approved revision, never a mutable catalogue price or posting instruction.
export const approvedPurchaseReference = z.strictObject({
  orderId: id,
  revision: version,
  version,
  warehouseId: id,
});
export const deliveryReference = approvedPurchaseReference.extend({
  lineIndex: z.number().int().nonnegative(),
  deliveredBaseQuantity: positiveUnitQuantitySchema,
});
export const matchReference = approvedPurchaseReference.extend({
  receiptIds: z.array(id).min(1),
  invoiceTotalCents: cents,
  currency: z.literal('KES'),
});

function bounded(n: bigint) {
  if (n < 0n || n > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error('Amount exceeds the exact KES limit.');
  return Number(n);
}
export function kesText(value: number) {
  const n = BigInt(cents.parse(value));
  return String(n / 100n) + '.' + String(n % 100n).padStart(2, '0');
}
export function kesCents(text: string) {
  const parsed = amount.safeParse(text);
  if (!parsed.success)
    throw new Error('Use a nonnegative KES amount with up to two decimal places.');
  const [major, minor = ''] = parsed.data.split('.');
  return bounded(BigInt(major!) * 100n + BigInt(minor.padEnd(2, '0')));
}
export function priceOrderLine(item: POItem, raw: POLineInput): POLine {
  const result = poLineInput.safeParse(raw);
  if (!result.success) throw new Error(result.error.issues[0]?.message ?? 'Check the line.');
  const line = result.data;
  if (item.id !== line.itemId || item.updatedAt !== line.itemUpdatedAt)
    throw new Error('Item changed. Select it again.');
  const preview = previewConfiguredPurchase(
    { ...item, preferredPurchaseUnit: line.unit === item.baseUnit ? null : line.unit },
    line.quantity,
  );
  if (!preview.ok)
    throw new Error(
      preview.reason === 'sealed'
        ? 'This item requires whole packs.'
        : preview.reason === 'serial'
          ? 'Serialized stock must be whole pieces.'
          : preview.reason === 'precision'
            ? 'Too many significant digits.'
            : 'Select an active item and a valid unit from its conversions.',
    );
  const [whole, part = ''] = line.quantity.split('.');
  const numerator = BigInt(whole + part) * BigInt(kesCents(line.unitPrice));
  const divisor = 10n ** BigInt(part.length);
  if (numerator % divisor)
    throw new Error('The line includes a fraction of a cent. Confirm an exact price or quantity.');
  const grossCents = bounded(numerator / divisor),
    discountCents = kesCents(line.discount),
    taxCents = kesCents(line.tax);
  if (discountCents > grossCents) throw new Error('Discount cannot exceed the line amount.');
  return {
    ...line,
    sku: item.sku,
    name: item.name,
    trackSerial: item.trackSerial,
    trackBatch: item.trackBatch,
    allowFractionalPacks: item.allowFractionalPacks,
    unit: preview.unit,
    baseUnit: preview.baseUnit,
    factor: preview.factor,
    baseQuantity: preview.baseQuantity,
    grossCents,
    discountCents,
    taxCents,
    totalCents: bounded(BigInt(grossCents) - BigInt(discountCents) + BigInt(taxCents)),
  };
}
export function sumOrder(lines: POLine[]) {
  const sum = (key: keyof z.infer<typeof values>) =>
    bounded(lines.reduce((s, l) => s + BigInt(l[key]), 0n));
  return {
    grossCents: sum('grossCents'),
    discountCents: sum('discountCents'),
    taxCents: sum('taxCents'),
    totalCents: sum('totalCents'),
  };
}
