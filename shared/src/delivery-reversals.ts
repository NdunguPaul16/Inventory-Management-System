import { z } from 'zod';
import { issueSelection } from './issues.js';
import { deliverySelection, deliverySave, deliveryContent } from './delivery.js';
import {
  nonnegativeQuantity as quantity,
  positiveUnitQuantitySchema as positive,
} from './unit-values.js';

const reason = z
  .string()
  .trim()
  .min(4)
  .max(300)
  .regex(/^[^\p{Cc}]+$/u);
const requestId = deliverySave.shape.requestId;
const binding = deliverySave.shape.binding;
const reference = z.string().regex(/^DR-\d{4}-\d{5,}$/);
const revision = z.number().int().positive().safe();
const target = issueSelection.extend({ reference, revision });
export const correctionInput = issueSelection.extend({
  lines: z
    .array(deliverySelection.pick({ line: true, quantity: true }))
    .min(1)
    .max(100),
  reason,
  beforeDispatch: z.literal(true),
});
export type CorrectionInput = z.infer<typeof correctionInput>;
export const correctionAction = z.discriminatedUnion('action', [
  issueSelection.extend({ action: z.literal('history') }),
  correctionInput.extend({ action: z.literal('preview') }),
  correctionInput.extend({ action: z.literal('request'), requestId, binding }),
  target.extend({
    action: z.literal('review'),
    decision: z.enum(['Approved', 'Rejected']),
    reason,
    requestId,
  }),
  target.extend({ action: z.literal('post'), confirm: z.literal(true), requestId }),
  target.extend({ action: z.enum(['print', 'excel', 'costs']) }),
]);
export type CorrectionAction = z.infer<typeof correctionAction>;
const line = deliverySelection.shape.line;
const movement = z.string().min(1);
const detail = z.strictObject({
  line,
  original: movement,
  sku: z.string(),
  name: z.string(),
  unit: z.string(),
  baseUnit: z.string(),
  factor: positive,
  issued: positive,
  before: positive,
  quantity: positive,
  restore: positive,
  left: quantity,
  serials: deliverySelection.shape.serials,
  batches: z.array(z.strictObject({ batch: z.string().min(1), quantity: positive })),
});
const plan = correctionInput.omit({ lines: true }).extend({
  order: deliveryContent.shape.number,
  warehouse: deliveryContent.shape.warehouse,
  lines: z.array(detail).min(1).max(100),
});
export const correctionPreview = z.strictObject({ data: plan, binding });
export const correctionRecord = plan.extend({
  reference,
  revision,
  status: z.enum(['Pending', 'Approved', 'Rejected', 'Posted']),
  at: z.iso.datetime(),
  decisionReason: reason.nullable(),
  expiresAt: z.iso.datetime().nullable(),
  movements: z.array(z.strictObject({ line, reference: movement, quantity: positive })),
});
export type CorrectionRecord = z.infer<typeof correctionRecord>;
export const correctionResponse = z.strictObject({ data: correctionRecord });
export const correctionHistory = z.strictObject({
  data: z.array(correctionRecord),
  remaining: z.array(z.strictObject({ line, quantity, base: quantity })),
});
const cents = z.number().int().nonnegative().safe();
export const correctionCosts = z.strictObject({
  data: z.strictObject({
    reference,
    reconciled: z.literal(true),
    restoredCents: cents,
    originalCents: cents,
    netCents: cents,
    slices: z
      .array(
        z.strictObject({
          original: movement,
          reference: movement,
          quantity: positive,
          restoredCents: cents,
        }),
      )
      .min(1),
  }),
});
