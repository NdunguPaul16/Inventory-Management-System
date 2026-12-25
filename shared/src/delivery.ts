import { z } from 'zod';
import { pickLine, pickingPreview } from './picking.js';
import {
  nonnegativeQuantity,
  positiveUnitQuantitySchema,
  exceedsStockPrecision,
} from './unit-values.js';
import { previewConversion } from './conversion-preview.js';

const version = z.number().int().positive().safe();
const code = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}]+$/u);
const serial = code.transform((s) => s.toUpperCase()).pipe(code);
const quantity = nonnegativeQuantity.refine((v) => !exceedsStockPrecision(v));
export const deliverySelection = z.strictObject({
  line: z.number().int().min(1).max(100),
  quantity,
  serials: z.array(serial).max(1000),
});
export const deliveryPlan = z.strictObject({
  version: version.or(z.literal(0)),
  lines: z.array(deliverySelection).min(1).max(100),
});
export type DeliveryPlan = z.infer<typeof deliveryPlan>;
export const deliverySave = deliveryPlan.extend({
  requestId: z.uuidv4().transform((s) => s.toLowerCase()),
  binding: z.string().regex(/^[a-f0-9]{64}$/),
});
export type DeliverySave = z.infer<typeof deliverySave>;
export const deliveryAction = z.strictObject({ version });
export const deliveryCopy = deliveryAction.extend({ format: z.enum(['print', 'excel']) });
const noteLine = pickLine
  .omit({ onHand: true, reserved: true, available: true, covered: true, shortage: true })
  .extend({
    line: deliverySelection.shape.line,
    planned: quantity,
    plannedBase: quantity,
    remaining: nonnegativeQuantity,
    serials: deliverySelection.shape.serials,
    batches: z.array(z.strictObject({ batch: code, quantity: positiveUnitQuantitySchema })),
  });
export const deliveryContent = pickingPreview.shape.data.omit({ lines: true }).extend({
  lines: z.array(noteLine).min(1).max(100),
});
export type DeliveryContent = z.infer<typeof deliveryContent>;
export const deliveryProposal = z.strictObject({
  data: deliveryContent,
  binding: deliverySave.shape.binding,
});
export const deliveryNote = z.strictObject({
  number: z.string().regex(/^DN-\d{4}-\d{5,}$/),
  status: z.literal('Draft'),
  version,
  savedAt: z.iso.datetime(),
  content: deliveryContent,
});
export type DeliveryNote = z.infer<typeof deliveryNote>;
export const deliveryResponse = z.strictObject({ data: deliveryNote });
export const deliveryLatest = z.strictObject({ data: deliveryNote.nullable() });
export const deliveryReadiness = z.strictObject({
  data: z.strictObject({
    number: deliveryNote.shape.number,
    version,
    checkedAt: z.iso.datetime(),
    posting: z.literal('disabled'),
  }),
});

export function plannedBase(
  input: string,
  line: Pick<z.infer<typeof pickLine>, 'unit' | 'baseUnit' | 'factor' | 'trackSerial'>,
) {
  const parsed = quantity.safeParse(input);
  if (!parsed.success) return null;
  if (!/[1-9]/.test(parsed.data)) return '0';
  if ((line.trackSerial || line.unit !== line.baseUnit) && /\.\d*[1-9]/.test(parsed.data))
    return null;
  const converted = previewConversion(parsed.data, line.factor, line.trackSerial);
  return converted.ok && converted.quantity.length <= 80 ? converted.quantity : null;
}
