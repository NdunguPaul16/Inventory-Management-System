import { z } from 'zod';
import { saleCustomer, saleLineSnapshot, saleLookup } from './sales.js';
import { saleTax } from './sale-tax.js';
import { commercialSubmission } from './commercial-review.js';
import { salesWarehouse } from './sales-review.js';

const id = z.string().regex(/^[0-9a-f]{24}$/);
const time = z.iso.datetime();
const selection = commercialSubmission.extend({ reviewId: id });
export const orderSelection = selection;
export const orderCommand = selection.extend({
  requestId: z.uuidv4().transform((s) => s.toLowerCase()),
  binding: z.string().regex(/^[a-f0-9]{64}$/),
});
export type OrderCommand = z.infer<typeof orderCommand>;
export const withdrawReview = z.strictObject({
  reason: z
    .string()
    .trim()
    .min(3)
    .max(240)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  binding: orderCommand.shape.binding,
});
export const orderQuery = saleLookup.extend({ warehouseId: id.optional() });
export const orderCopy = z.strictObject({ format: z.enum(['print', 'excel']) });
const header = selection.extend({
  draftNumber: z.string(),
  customer: saleCustomer,
  warehouse: z.string(),
  approvedAt: time,
  assessment: saleTax,
  lines: z
    .array(
      saleLineSnapshot.pick({
        sku: true,
        name: true,
        quantity: true,
        unit: true,
        factor: true,
        baseQuantity: true,
        baseUnit: true,
        unitCents: true,
        totalCents: true,
      }),
    )
    .min(1),
});
export const orderPreview = z.strictObject({
  data: header.extend({ binding: orderCommand.shape.binding, expiresAt: time }),
});
export const orderDocument = header.extend({
  id,
  number: z.string().regex(/^SO-\d{4}-\d{5}$/),
  confirmedAt: time,
  status: z.literal('Confirmed'),
});
export type OrderDocument = z.infer<typeof orderDocument>;
export const orderResponse = z.strictObject({ data: orderDocument });
export const orderPage = z.strictObject({
  data: z.array(
    orderDocument.pick({
      id: true,
      number: true,
      customer: true,
      warehouse: true,
      confirmedAt: true,
      draftNumber: true,
    }),
  ),
  sites: z.array(salesWarehouse),
  next: id.nullable(),
});
