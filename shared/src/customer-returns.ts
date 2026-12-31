import { z } from 'zod';
import { issueSelection, postedDelivery } from './issues.js';
import { deliverySelection, deliverySave, deliveryContent } from './delivery.js';
import { salesWarehouse } from './sales-review.js';
import { positiveUnitQuantitySchema } from './unit-values.js';

const reason = z
  .string()
  .trim()
  .min(4)
  .max(300)
  .regex(/^[^\p{Cc}]+$/u);
const reference = z.string().regex(/^RT-\d{4}-\d{5,}$/);
const target = issueSelection.extend({ reference, revision: issueSelection.shape.version });
const { requestId, binding } = deliverySave.shape;
const { quantity, line } = deliverySelection.shape;
const row = z.number().int().positive();
const unit = z.strictObject({ row, quantity });
const disposition = z.strictObject({
  row,
  restock: quantity,
  quarantine: quantity,
  damaged: quantity,
});
const evidence = target.extend({ requestId });
export const returnCommand = z.discriminatedUnion('action', [
  issueSelection.extend({ action: z.literal('history') }),
  issueSelection.extend({
    action: z.literal('request'),
    requestId,
    binding,
    destination: salesWarehouse.shape.id,
    reason,
    lines: z.array(unit).min(1).max(1000),
  }),
  evidence.extend({
    action: z.literal('receive'),
    counts: z.array(unit).min(1).max(1000),
    discrepancy: reason.nullable(),
  }),
  evidence.extend({
    action: z.literal('inspect'),
    lines: z.array(disposition).min(1).max(1000),
    inspection: reason,
  }),
  evidence.extend({
    action: z.literal('review'),
    decision: z.enum(['Approved', 'Rejected']),
    reason,
  }),
  evidence.extend({ action: z.literal('post') }),
  target.extend({ action: z.enum(['print', 'excel', 'costs']) }),
]);
export type ReturnCommand = z.infer<typeof returnCommand>;
const group = z.strictObject({
  row,
  line,
  sku: z.string(),
  name: z.string(),
  unit: z.string(),
  factor: positiveUnitQuantitySchema,
  baseUnit: z.string(),
  batch: z.string().nullable(),
  serial: z.string().nullable(),
  available: quantity,
});
const handover = z.strictObject({ reference: z.string().min(1), at: z.iso.datetime() });
export const returnRecord = target.extend({
  status: z.enum(['Requested', 'Received', 'Inspected', 'Approved', 'Rejected', 'Posted']),
  at: z.iso.datetime(),
  order: z.string(),
  customer: deliveryContent.shape.customer,
  origin: salesWarehouse,
  destination: salesWarehouse,
  handover,
  reason,
  discrepancy: reason.nullable(),
  inspection: reason.nullable(),
  decisionReason: reason.nullable(),
  expiresAt: z.iso.datetime().nullable(),
  lines: z
    .array(
      group.extend({
        requested: quantity,
        received: quantity.nullable(),
        condition: disposition.nullable(),
      }),
    )
    .min(1),
  movements: postedDelivery.shape.movements.element.array(),
  settlement: z.literal('Separate decision required'),
});
export type CustomerReturn = z.infer<typeof returnRecord>;
export const returnHistory = z.strictObject({
  data: z.array(returnRecord),
  sites: z.array(salesWarehouse),
  handover: handover.nullable(),
  remaining: z.array(group),
  binding,
});
export type ReturnHistory = z.infer<typeof returnHistory>;
export const returnResponse = z.strictObject({ data: returnRecord });
const cents = z.number().int().nonnegative().safe();
export const returnCosts = z.strictObject({
  data: z.strictObject({
    reference,
    reconciled: z.literal(true),
    restoredCents: cents,
    slices: z.array(
      z.strictObject({
        reference: z.string(),
        original: z.string(),
        quantity,
        restoredCents: cents,
      }),
    ),
  }),
});
