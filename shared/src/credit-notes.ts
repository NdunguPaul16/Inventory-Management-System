import { z } from 'zod';
import { commercialDocument, trialNumber, type CommercialDocument } from './invoice-document.js';
import { simulationRevision, simulationShares, simulationTotal } from './invoice-simulation.js';
import { deliverySelection } from './delivery.js';
import { returnRecord } from './customer-returns.js';
import { commercialRights as g } from './permission-catalogue.js';

export const creditWarning = 'FICTIONAL CREDIT NOTE · SIMULATION ONLY · NO FISCAL VALUE';
export const creditRights = {
  create: g.creditPrepare,
  edit: g.creditPrepare,
  submit: g.creditPrepare,
  withdraw: g.creditPrepare,
  approve: g.creditReview,
  reject: g.creditReview,
  issue: g.creditIssue,
  lookup: g.creditRecover,
  print: g.creditPrint,
  excel: g.creditExport,
} as const;
const reason = simulationRevision.shape.reason.unwrap();
const source = z.union([returnRecord.shape.reference, z.string().regex(/^ERR-[A-Z0-9]{6,24}$/)]);
const common = { binding: z.string().regex(/^[a-f0-9]{64}$/), requestId: z.uuidv4().toLowerCase() };
const target = {
  reference: z.string().regex(/^CD-[A-F0-9]{24}$/),
  version: z.number().int().positive(),
};
const { quantity } = deliverySelection.shape;
const quantities = z
  .array(quantity)
  .min(1)
  .max(100)
  .refine((q) => q.some((v) => /[1-9]/.test(v)));
const number = z.string().regex(/^SIM-CN-\d{8}$/);
export const creditCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('history') }),
  z.strictObject({ ...common, action: z.literal('create'), source, quantities, reason }),
  z.strictObject({ ...common, ...target, action: z.literal('edit'), quantities, reason }),
  z.strictObject({ ...common, ...target, action: z.literal('submit') }),
  z.strictObject({
    ...common,
    ...target,
    action: z.enum(['approve', 'reject', 'withdraw']),
    reason,
  }),
  z.strictObject({ ...common, ...target, action: z.literal('issue'), confirm: z.literal(true) }),
  z.strictObject({ ...common, ...target, action: z.enum(['lookup', 'print', 'excel']), number }),
]);
export type CreditCommand = z.infer<typeof creditCommand>;
export const creditRecord = z.strictObject({
  ...target,
  warning: z.literal(creditWarning),
  invoice: trialNumber,
  source,
  number: number.nullable(),
  status: z.enum([
    'Draft',
    'Submitted',
    'Approved',
    'Rejected',
    'Withdrawn',
    'Pending',
    'Uncertain',
    'Conflict',
    'Declined',
    'Accepted',
  ]),
  reason,
  decision: reason.nullable(),
  at: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
  receipt: z
    .string()
    .regex(/^SIM-CACK-[A-Z0-9]{1,32}$/)
    .nullable(),
  lines: simulationRevision.shape.lines,
  totals: simulationRevision.shape.totals,
  prior: simulationRevision.shape.lines,
  remaining: simulationRevision.shape.lines,
});
export type CreditRecord = z.infer<typeof creditRecord>;
export const creditDesk = z.strictObject({
  warning: z.literal(creditWarning),
  invoice: trialNumber,
  binding: common.binding,
  sources: z.array(
    z.strictObject({
      source,
      delivery: z.string(),
      site: z.string(),
      available: z.array(quantity),
      held: z.array(quantity),
    }),
  ),
  hold: z.string().nullable(),
  history: z.array(creditRecord),
  current: creditRecord.nullable(),
  prior: simulationRevision.shape.lines,
  remaining: simulationRevision.shape.lines,
  whole: z.array(z.boolean()),
  actions: z.array(z.enum(Object.keys(creditRights) as (keyof typeof creditRights)[])),
});
export type CreditDesk = z.infer<typeof creditDesk>;

// Base quantities follow the sparse invoice, never the current catalogue or the order's full total.
export function creditAllocation(
  doc: CommercialDocument,
  whole: boolean[],
  prior: string[],
  take: string[],
) {
  if ([whole, prior, take].some((v) => v.length !== doc.lines.length))
    throw Error('Check all invoice lines.');
  const parts = doc.lines.map((l, i) => {
    const { netCents, taxCents, grossCents } = l;
    return simulationShares(
      { ...l, baseQuantity: l.base },
      { netCents, taxCents, grossCents },
      whole[i]!,
      l.base,
      prior[i]!,
      take[i]!,
    );
  });
  const lines = parts.map((p) => p.draft);
  return {
    lines,
    totals: simulationTotal(lines),
    prior: parts.map((p) => p.prior),
    remaining: parts.map((p) => p.remaining),
  };
}
// Only for the renderer. Do not persist or submit this derived view as an invoice.
export function creditCopy(doc: CommercialDocument, note: CreditRecord) {
  if (
    note.status !== 'Accepted' ||
    !note.receipt ||
    !note.number ||
    doc.lines.length !== note.lines.length
  )
    throw Error('Check accepted credit evidence.');
  return commercialDocument.parse({
    ...doc,
    ...note.totals,
    lines: doc.lines.map((l, i) => ({ ...l, ...note.lines[i]! })).filter((l) => l.base !== '0'),
  });
}
