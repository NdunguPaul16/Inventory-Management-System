import { z } from 'zod';
import { deliveryNote, deliveryAction, deliverySave } from './delivery.js';
import { salesDeliveryProgress } from './picking.js';
import { nonnegativeQuantity } from './unit-values.js';

export const issueSelection = deliveryAction.extend({ number: deliveryNote.shape.number });
export const issueCheck = issueSelection.extend({
  checkedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  checkId: z.uuidv4(),
});
export const issueCommand = issueSelection.extend({
  checkId: issueCheck.shape.checkId,
  requestId: deliverySave.shape.requestId,
});
export type IssueCommand = z.infer<typeof issueCommand>;
export const issueCopy = issueSelection.extend({ format: z.enum(['print', 'excel']) });
export const postedDelivery = deliveryNote.extend({
  status: z.literal('Posted'),
  postedAt: z.iso.datetime(),
  checkedAt: z.iso.datetime(),
  progress: salesDeliveryProgress,
  movements: z
    .array(
      z.strictObject({
        line: z.number().int().positive(),
        reference: z.string().min(1),
        quantity: nonnegativeQuantity,
      }),
    )
    .min(1)
    .max(100),
});
export type PostedDelivery = z.infer<typeof postedDelivery>;
export const issueResponse = z.strictObject({ data: postedDelivery });
export const releaseResponse = z.strictObject({ data: issueCheck });
export const issueList = z.strictObject({
  data: z.array(postedDelivery),
  check: issueCheck.nullable(),
});
const cents = z.number().int().nonnegative().safe();
export const issueCosts = z.strictObject({
  data: z.strictObject({
    number: deliveryNote.shape.number,
    actualCents: cents,
    reconciled: z.literal(true),
    lines: z
      .array(
        z.strictObject({
          line: z.number().int().positive(),
          reference: z.string(),
          actualCents: cents,
          slices: z
            .array(z.strictObject({ quantity: nonnegativeQuantity, actualCents: cents }))
            .min(1),
        }),
      )
      .min(1),
  }),
});
