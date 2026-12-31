import { z } from 'zod';
import { documentStatus, documentAction, trialNumber } from './invoice-document.js';
import { invoiceCheckAccess, invoiceCheckResponse, invoiceReasons } from './invoice-check.js';
import { commercialRights as rights } from './permission-catalogue.js';
import { orderDocument } from './sales-orders.js';
import { checkedCents } from './sales-math.js';
import type { SaleTax } from './sale-tax.js';
import { deliverySelection, plannedBase } from './delivery.js';
import { nonnegativeQuantity } from './unit-values.js';

export const simulationAccess = [...invoiceCheckAccess, rights.simulationRead] as const;
export const simulationWarning =
  'Private simulation only. Invalid for fiscal submission or customer settlement.';
export const simulationHolds = {
  ...invoiceReasons,
  supply: 'Ask a reviewer to verify the domestic supply, buyer, seller, timing and prior claims.',
  tax: 'The supply tax evidence differs from the original approval. Reconcile the tax basis.',
  buyer: 'Verify the original customer and current eligibility.',
  changed:
    'Material evidence changed. Review affected drafts newest first. Keep frozen shares intact.',
  frozen: 'An earlier allocation needs reconciliation. Keep its quantity and amounts unchanged.',
  other: 'This supply is linked to another order. Reconcile the original allocation.',
  preparer: 'The preparer must reopen and save the draft with current access before review.',
  allocation:
    'An allocation differs from the approved price or tax calculation. Leave amounts unchanged and request a rounding decision.',
  staleReview:
    'An earlier draft needs a current independent review. Its quantity is still allocated.',
  expiredReview:
    'This review expired. Its quantity remains allocated until an authorized revision or withdrawal.',
  reviewPolicy: 'Check the current policy and approval evidence with an independent reviewer.',
};
const amount = z.number().int().nonnegative();
const money = z.strictObject({ netCents: amount, taxCents: amount, grossCents: amount });
const part = money.extend({ quantity: nonnegativeQuantity, base: nonnegativeQuantity });
const input = deliverySelection.shape.quantity;
const quantities = z
  .array(input)
  .min(1)
  .max(100)
  .refine((rows) => rows.some((v) => /[1-9]/.test(v)));
const id = z.uuidv4().transform((v) => v.toLowerCase());
export const privateReference = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^SIM-[A-F0-9]{24}$/);
const binding = z.string().regex(/^[a-f0-9]{64}$/);
const target = { reference: privateReference, revision: z.number().int().positive() };
const reason = z
  .string()
  .trim()
  .min(3)
  .max(200)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const common = { binding, requestId: id };
const issued = { ...common, ...target, preparation: documentAction, number: trialNumber };
export const simulationCommand = z.discriminatedUnion('action', [
  z.strictObject({
    ...common,
    ...target,
    preparation: documentAction,
    action: z.literal('trialIssue'),
    confirm: z.literal(true),
  }),
  z.strictObject({ ...issued, action: z.literal('trialLookup') }),
  z.strictObject({ ...issued, action: z.literal('trialPrint') }),
  z.strictObject({ ...issued, action: z.literal('trialExcel') }),
  z.strictObject({ ...common, action: z.literal('create'), quantities }),
  z.strictObject({ ...common, ...target, action: z.literal('edit'), quantities }),
  z.strictObject({ ...common, ...target, action: z.literal('withdraw'), reason }),
  z.strictObject({ ...common, ...target, action: z.literal('approve'), reason }),
  z.strictObject({ ...common, ...target, action: z.literal('reject'), reason }),
  z.strictObject({ ...common, ...target, action: z.literal('prepare'), reason }),
  z.strictObject({
    ...common,
    ...target,
    action: z.literal('document'),
    preparation: documentAction,
  }),
  z.strictObject({ ...common, ...target, action: z.literal('mock'), preparation: documentAction }),
  z.strictObject({
    ...common,
    ...target,
    action: z.literal('preview'),
    preparation: documentAction,
  }),
  z.strictObject({ ...common, ...target, action: z.literal('excel'), preparation: documentAction }),
]);
export type SimulationCommand = z.infer<typeof simulationCommand>;
export const simulationRevision = z.strictObject({
  ...target,
  at: z.iso.datetime(),
  status: z.enum(['Pending', 'Reviewed', 'Withdrawn', 'Rejected']),
  reason: reason.nullable(),
  expiresAt: z.iso.datetime().nullable(),
  lines: z.array(part).min(1),
  totals: money,
});
export type SimulationRevision = z.infer<typeof simulationRevision>;
export const preparationWarning =
  'Fictional preparation only. No invoice issued. No fiscal submission or customer settlement.';
export const preparationHolds = {
  evidence: 'Resolve the supply, eligibility or authorization checks before final review.',
  approval: 'A current independent draft approval is required. Check the latest revision.',
  policy: 'The commercial policy has changed. Reconcile the original terms.',
  rounding:
    'Allocated cents differ from the original line or rate calculation. Refer for a rounding decision. Do not adjust the amounts.',
  earlier: 'An earlier portion has a rounding difference. Reconcile it before continuing.',
  stale:
    'An earlier portion needs a current independent review. Reconcile the draft history first.',
};
export const preparationReceipt = z.strictObject({
  ...target,
  preparation: z.string().regex(/^PREP-[A-F0-9]{24}$/),
  at: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  warning: z.literal(preparationWarning),
  reason,
  totals: money,
  state: z.enum(['Current', 'Expired', 'Invalidated']),
});
export const preparationCheck = z.strictObject({
  warning: z.literal(preparationWarning),
  canPrepare: z.boolean(),
  holds: z.array(z.enum(Object.keys(preparationHolds) as (keyof typeof preparationHolds)[])),
  records: z.array(preparationReceipt),
  taxCheck: z
    .object({
      lines: z.array(
        z.strictObject({ expectedTax: amount, allocatedTax: amount, exactNet: z.boolean() }),
      ),
      documentTax: amount,
      groupedTax: amount,
      matches: z.boolean(),
    })
    .strict()
    .nullable(),
});
export type PreparationCheck = z.infer<typeof preparationCheck>;
export const simulationResponse = z.strictObject({
  data: z.strictObject({
    warning: z.literal(simulationWarning),
    canIssue: z.literal(false),
    order: orderDocument,
    checkedAt: z.iso.datetime(),
    binding,
    holds: z.array(z.enum(Object.keys(simulationHolds) as (keyof typeof simulationHolds)[])),
    deliveries: invoiceCheckResponse.shape.data.shape.deliveries,
    history: z.array(simulationRevision),
    current: simulationRevision.nullable(),
    approval: z.enum(['None', 'Current', 'Expired', 'Invalidated']),
    actions: z.array(z.enum(['create', 'edit', 'approve', 'reject', 'withdraw'])),
    readiness: preparationCheck.optional(),
    document: documentStatus.optional(),
    lines: z
      .array(
        z.strictObject({
          whole: z.boolean(),
          handedOver: nonnegativeQuantity,
          prior: part,
          remaining: part,
          available: part,
          unclaimed: part,
        }),
      )
      .min(1),
  }),
});
export type Simulation = z.infer<typeof simulationResponse>['data'];

// All quantity arithmetic uses scaled integers, including subtraction across different scales.
function scaled(values: string[]) {
  const parts = values.map((x) => nonnegativeQuantity.parse(x).split('.'));
  const scale = Math.max(...parts.map((p) => p[1]?.length ?? 0));
  const digits = parts.map(([a, b = '']) => BigInt(a + b.padEnd(scale, '0')));
  const format = (n: bigint) => {
    if (n < 0n) throw Error('Quantity exceeds the remaining supply.');
    const s = n.toString().padStart(scale + 1, '0');
    return scale
      ? s.slice(0, -scale) + ('.' + s.slice(-scale)).replace(/0+$/, '').replace(/\.$/, '')
      : s;
  };
  return { digits, format };
}
export function addSimulationQuantity(a: string, b: string) {
  const { digits, format } = scaled([a, b]);
  return format(digits[0]! + digits[1]!);
}

type Terms = {
  quantity: string;
  unit: string;
  baseUnit: string;
  factor: string;
  baseQuantity: string;
};
type Money = z.infer<typeof money>;
export function simulationShares(
  line: Terms,
  original: Money,
  whole: boolean,
  handedOver: string,
  prior: string,
  requested: string,
) {
  const { digits, format } = scaled([line.baseQuantity, handedOver, prior, input.parse(requested)]);
  const [total, supplied, previous, take] = digits as [bigint, bigint, bigint, bigint];
  if (total <= 0n || supplied > total || previous + take > supplied)
    throw Error('Use only the eligible quantity.');
  const m = money.parse(original);
  if (m.netCents + m.taxCents !== m.grossCents) throw Error('Check the approved totals.');
  const basis = (v: bigint) => {
    const { digits: d } = scaled([format(v), line.factor, '1']);
    if (line.unit === line.baseUnit) {
      if (d[1] !== d[2]) throw Error('Check the base factor.');
      if (whole && format(v).includes('.')) throw Error('Use whole serialized units.');
      return format(v);
    }
    if (!d[1] || d[0]! % d[1] !== 0n) throw Error('Use whole original packs.');
    return (d[0]! / d[1]!).toString();
  };
  if (plannedBase(line.quantity, { ...line, trackSerial: whole }) !== format(total))
    throw Error('Check the approved conversion.');
  const cumulative = (c: number, q: bigint) => (2n * BigInt(c) * q + total) / (2n * total);
  function share(start: bigint, end: bigint) {
    const cents = (c: number) => checkedCents(cumulative(c, end) - cumulative(c, start));
    const netCents = cents(m.netCents),
      taxCents = cents(m.taxCents);
    return {
      quantity: basis(end - start),
      base: format(end - start),
      netCents,
      taxCents,
      grossCents: checkedCents(BigInt(netCents) + BigInt(taxCents)),
    };
  }
  return {
    prior: share(0n, previous),
    available: share(previous, supplied),
    draft: share(previous, previous + take),
    remaining: share(previous + take, total),
    eligibleAfter: share(previous + take, supplied),
  };
}
export function simulationTotal(lines: Money[]) {
  const sum = (field: keyof Money) =>
    checkedCents(lines.reduce((s, l) => s + BigInt(l[field]), 0n));
  return { netCents: sum('netCents'), taxCents: sum('taxCents'), grossCents: sum('grossCents') };
}

// Aggregate rounded line shares without reapplying a group-level rate.
export function simulationGroups(tax: SaleTax, parts: Money[]) {
  if (tax.lines.length !== parts.length) throw Error('Incomplete allocation.');
  const groups = new Map<
    string,
    { treatment: SaleTax['lines'][number]['treatment']; shares: Money[] }
  >();
  for (const [i, line] of tax.lines.entries()) {
    const { netCents, taxCents, grossCents } = parts[i]!;
    const value = money.parse({ netCents, taxCents, grossCents });
    if (netCents + taxCents !== grossCents || netCents > line.netCents || taxCents > line.taxCents)
      throw Error('Unreconciled share.');
    const key = line.treatment.classification + '/' + line.treatment.rateBps;
    const group = groups.get(key) ?? { treatment: line.treatment, shares: [] as Money[] };
    group.shares.push(value);
    groups.set(key, group);
  }
  return Array.from(groups.values(), (g) => ({
    treatment: g.treatment,
    ...simulationTotal(g.shares),
  }));
}
