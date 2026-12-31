import { z } from 'zod';
import { paymentMethods } from './receivables.js';

export const shiftWarning = 'Fictional shift only. No payments, refunds or balance adjustments.';
const cents = z.number().int().nonnegative();
const code = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9/-]{2,39}$/)
  .toUpperCase();
const number = z.string().regex(/^SIM-SH-\d{8}$/);
const day = z.iso.date();
const at = z.iso.datetime();
const requestId = z.uuidv4().toLowerCase();
const binding = z.string().regex(/^[a-f0-9]{64}$/);
const reason = z
  .string()
  .trim()
  .min(6)
  .max(160)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const method = z.enum(paymentMethods);
const change = { requestId, binding, day };
export const shiftCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('desk'), day: day.optional() }),
  z.strictObject({ action: z.enum(['print', 'excel']), binding, day }),
  z.strictObject({ action: z.literal('recover'), requestId }),
  z.strictObject({ action: z.literal('open'), ...change, evidence: code, float: cents }),
  z.strictObject({
    action: z.literal('count'),
    ...change,
    number,
    cash: cents,
    reason: reason.optional(),
  }),
  z.strictObject({
    action: z.literal('review'),
    ...change,
    number,
    cash: cents,
    evidence: code,
    reason: reason.optional(),
  }),
]);
export type ShiftCommand = z.infer<typeof shiftCommand>;
export const shiftResult = z.strictObject({
  action: z.enum(['open', 'count', 'review']),
  requestId,
  number,
  at,
});
export type ShiftResult = z.infer<typeof shiftResult>;
const difference = z.number().int();
const settlement = z.strictObject({
  method,
  count: cents,
  gross: cents,
  reversed: cents,
  expected: cents,
  actual: cents.nullable(),
  difference: difference.nullable(),
});
const receipt = z.strictObject({ receipt: z.string().regex(/^SIM-RC-\d{8}$/), method, cents, at });
const row = z.strictObject({
  number,
  opened: at,
  deadline: at,
  cashier: z.string(),
  float: cents,
  status: z.enum(['Open', 'Submitted', 'Balanced', 'Flagged']),
  overdue: z.boolean(),
  canCount: z.boolean(),
  canReview: z.boolean(),
  counts: z.array(z.strictObject({ cash: cents, at, reason: reason.nullable() })),
  closed: at.nullable(),
  reviewer: z.string().nullable(),
  reason: reason.nullable(),
  methods: z.array(settlement),
  receipts: z.array(receipt.extend({ reversed: z.boolean() })),
});
export const shiftDesk = z.strictObject({
  today: day,
  day,
  binding,
  till: code,
  warehouse: z.string(),
  duty: z.enum(['cashier', 'reviewer']),
  activeDay: day.nullable(),
  canOpen: z.boolean(),
  canRecover: z.boolean(),
  print: z.boolean(),
  excel: z.boolean(),
  rows: z.array(row),
  late: z.array(receipt.extend({ number })),
  unassigned: cents,
  totals: z.array(
    z.strictObject({ method, count: cents, gross: cents, reversed: cents, net: cents }),
  ),
});
export type ShiftDesk = z.infer<typeof shiftDesk>;
export type ShiftRow = ShiftDesk['rows'][number];
