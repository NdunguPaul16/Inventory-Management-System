import { z } from 'zod';
import { trialNumber } from './invoice-document.js';
import { settlementEvidence, settlementScope } from './settlement.js';

const cents = z.number().int().nonnegative();
const amount = cents.positive();
const code = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9/-]{2,39}$/)
  .toUpperCase();
const receipt = z.string().regex(/^SIM-RC-(?!00000000)\d{8}$/);
const credit = z.string().regex(/^SIM-CN-(?!00000000)\d{8}$/);
const source = z.union([receipt, credit]);
const ref = z.string().regex(/^SIM-RD-[A-F0-9]{24}$/);
const requestId = z.uuidv4().toLowerCase();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const scope = settlementScope.shape;
const splits = z.array(z.strictObject({ invoice: trialNumber, cents: amount })).max(100);
export const paymentMethods = ['Cash', 'M-Pesa', 'Bank'] as const;
export const paymentEvidence = z.strictObject({
  ...scope,
  currency: z.literal('KES'),
  method: z.enum(paymentMethods),
  reference: code,
  evidence: code,
  paymentDay: z.iso.date(),
  amountCents: amount,
});
export type PaymentEvidence = z.infer<typeof paymentEvidence>;
export const receiptPlan = z
  .discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('receipt'),
      ...paymentEvidence.omit({ customerId: true, site: true, currency: true }).shape,
      splits,
      corrects: receipt.optional(),
    }),
    z.strictObject({ kind: z.literal('allocate'), source, splits: splits.min(1) }),
    z.strictObject({
      kind: z.literal('reverse'),
      source: receipt,
      reason: z
        .string()
        .trim()
        .min(6)
        .max(160)
        .regex(/^[^\p{Cc}\p{Cf}]+$/u),
    }),
  ])
  .refine(
    (p) =>
      p.kind === 'reverse' ||
      (new Set(p.splits.map((x) => x.invoice)).size === p.splits.length &&
        (p.kind !== 'receipt' ||
          p.splits.reduce((n, x) => n + BigInt(x.cents), 0n) <= BigInt(p.amountCents))),
  );
export type ReceiptPlan = z.infer<typeof receiptPlan>;
const change = { ...scope, binding: hash, requestId };
export const settlementCommand = z.discriminatedUnion('action', [
  z.strictObject({ ...scope, action: z.literal('account'), asOf: z.iso.date().optional() }),
  z.strictObject({
    ...scope,
    action: z.enum(['print', 'excel']),
    asOf: z.iso.date().optional(),
    number: receipt.optional(),
    binding: hash,
  }),
  z.strictObject({ ...scope, action: z.literal('recover'), requestId }),
  z.strictObject({ ...change, action: z.literal('prepare'), plan: receiptPlan }),
  z.strictObject({ ...change, action: z.enum(['approve', 'reject', 'withdraw', 'post']), ref }),
]);
export type SettlementCommand = z.infer<typeof settlementCommand>;
const decision = z.enum(['prepare', 'approve', 'reject', 'withdraw', 'post']);
export const receiptResult = z.strictObject({
  action: decision,
  ref,
  number: receipt.nullable(),
  at: z.iso.datetime(),
  requestId,
});
export type ReceiptResult = z.infer<typeof receiptResult>;
export const allocationLine = z.strictObject({
  id: z.string(),
  source,
  invoice: trialNumber,
  at: z.iso.datetime(),
  ref,
  cents: amount,
  undo: z.string().nullable(),
});
export type AllocationLine = z.infer<typeof allocationLine>;
export const ageingBands = ['0–30', '31–60', '61–90', '91+'] as const;
export function ageInDays(accepted: string, day: string) {
  const age = (Date.parse(day) - Date.parse(accepted)) / 86400000;
  if (!Number.isSafeInteger(age) || age < 0) throw new RangeError('Invalid account dates.');
  return { age, band: ageingBands[age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3] };
}
export function totalCents(values: readonly number[]) {
  const sum = values.reduce((n, c) => n + BigInt(cents.parse(c)), 0n);
  if (sum > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Unsafe statement total.');
  return Number(sum);
}
const row = z.strictObject({
  number: z.union([source, trialNumber]),
  type: z.enum(['Invoice', 'Credit', 'Receipt']),
  at: z.iso.datetime(),
  cents,
  applied: cents,
  remaining: cents,
  invoice: trialNumber.nullable(),
  order: z.string().nullable(),
  reversed: z.boolean(),
  age: z.number().int().nonnegative().nullable(),
  band: z.enum(ageingBands).nullable(),
});
export type StatementRow = z.infer<typeof row>;
export const customerStatement = z.strictObject({
  customer: settlementEvidence.shape.customer,
  warehouse: settlementEvidence.shape.warehouse,
  day: z.iso.date(),
  historical: z.boolean(),
  binding: hash,
  currency: z.literal('KES'),
  due: cents,
  advances: cents,
  unusedCredit: cents,
  paid: cents,
  credited: cents,
  ageing: z.array(cents).length(4),
  rows: z.array(row),
  links: z.array(allocationLine),
  history: z.array(
    z.strictObject({
      ref,
      action: decision,
      at: z.iso.datetime(),
      operator: z.string(),
      number: receipt.nullable(),
      plan: receiptPlan,
    }),
  ),
  queue: z.array(
    z.strictObject({
      ref,
      plan: receiptPlan,
      approvedUntil: z.iso.datetime().nullable(),
      actions: z.array(decision),
      stale: z.boolean(),
    }),
  ),
  print: z.boolean(),
  excel: z.boolean(),
});
export type CustomerStatement = z.infer<typeof customerStatement>;

// Supply only authorized, journal-verified history. Reversals remain separate
// evidence. Gross receipts do not represent the expected closing cash balance.
export function grossCollections(
  history: readonly Pick<CustomerStatement['history'][number], 'action' | 'number' | 'plan'>[],
) {
  const numbers = new Set<string>();
  const values: Record<(typeof paymentMethods)[number], number[]> = {
    Cash: [],
    'M-Pesa': [],
    Bank: [],
  };
  for (const event of history) {
    if (event.action !== 'post' || event.plan.kind !== 'receipt') {
      if (event.number !== null) throw new RangeError('Unexpected receipt number.');
      continue;
    }
    const id = receipt.parse(event.number);
    const p = receiptPlan.parse(event.plan);
    if (p.kind !== 'receipt' || numbers.has(id)) throw new RangeError('Check receipt evidence.');
    numbers.add(id);
    values[p.method].push(p.amountCents);
  }
  const methods = paymentMethods.map((method) => ({
    method,
    count: values[method].length,
    cents: totalCents(values[method]),
  }));
  return { methods, count: numbers.size, cents: totalCents(methods.map((x) => x.cents)) };
}
