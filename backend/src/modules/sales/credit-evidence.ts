import { isDeepStrictEqual as same } from 'node:util';
import {
  checkPreparationTax,
  creditAllocation,
  creditRecord,
  deliverySelection,
  simulationTotal,
  z,
  type CommercialDocument,
  type CreditRecord,
  type CreditDesk,
} from '@ims/shared';
import type { ClientSession } from 'mongoose';
import { AppError } from '../../lib/errors.js';
import { digest } from '../customers/directory.js';
import type { ReviewContext } from './review-access.js';
import type { simulationReader } from './invoice-simulation.js';
import { SaleQuantity as Q } from './warehouses.js';
import { eventStore } from './review-trial.js';
import type { Lookup } from './invoice-issuance.js';

type State = Awaited<ReturnType<ReturnType<typeof simulationReader>>>;
export function check(ok: unknown): asserts ok {
  if (!ok)
    throw AppError.conflict(
      'Refresh the fictional credit and check eligibility, tax, quantities and review evidence.',
    );
}
const errorEvidence = z
  .strictObject({
    reference: z.string().regex(/^ERR-[A-Z0-9]{6,24}$/),
    invoice: z.string(),
    order: z.string(),
    delivery: z.string(),
    customerNo: z.string(),
    warehouseId: z.string(),
    line: z.number().int().positive(),
    base: deliverySelection.shape.quantity,
    independentlyVerified: z.literal(true),
    kind: z.literal('quantity-overbilled'),
    taxAgreed: z.literal(true),
  })
  .array()
  .max(100);

export function evidence(ctx: ReviewContext, state: State) {
  const doc = state.documentState?.status.record;
  const invoice = state.documentState?.status.issuance?.invoice;
  check(doc && invoice && invoice.history.at(-1)?.state === 'accepted');
  const site = state.order.document.warehouseId;
  const whole = doc.lines.map((l) => state.order.review.draft.lines[l.line - 1]!.trackSerial);
  const source = state.documentState!.entries.find((e) => e.source === doc.source);
  const errors = errorEvidence.safeParse(
    ctx.trial.creditErrors ? ctx.trial.creditErrors(invoice.number) : [],
  ).data;
  const sources: CreditDesk['sources'] = [];
  const zero = () => doc.lines.map(() => '0');
  let hold: string | null = null;
  if (
    state.selected?.proof !== state.originalProof ||
    source?.evidence !== state.documentState!.evidence ||
    !state.active.some((e) => e._id === state.selected?._id) ||
    state.body.data.holds.some((h) => !['returns', 'changed'].includes(h))
  )
    hold = 'Resolve original invoice evidence before preparing a credit.';
  for (const r of state.returns) {
    if (r.status === 'Rejected') continue;
    if (r.status !== 'Posted') {
      hold = 'Finish the physical return review first.';
      continue;
    }
    check(
      r.customer.customerNo === doc.customerNo &&
        r.order === doc.order &&
        r.origin.id === site &&
        doc.deliveries.includes(r.number),
    );
    const available = zero(),
      held = zero();
    for (const part of r.lines) {
      const i = doc.lines.findIndex((l) => l.line === part.line);
      if (i < 0) continue;
      const l = doc.lines[i]!,
        v = part.condition;
      check(v && part.sku === l.sku && part.baseUnit === l.baseUnit && part.factor === l.factor);
      if (state.active.filter((e) => e.record.lines[l.line - 1]!.base !== '0').length > 1)
        hold = 'More than one allocation uses this returned line. Resolve attribution separately.';
      available[i] = new Q(available[i]!).plus(v.restock).toFixed();
      held[i] = new Q(held[i]!).plus(v.quarantine).plus(v.damaged).toFixed();
    }
    sources.push({
      source: r.reference,
      delivery: r.number,
      site: r.destination.name,
      available,
      held,
    });
  }
  if (!errors) hold = 'Reconcile commercial correction evidence.';
  for (const e of errors ?? []) {
    const i = doc.lines.findIndex((l) => l.line === e.line);
    if (
      i < 0 ||
      e.invoice !== invoice.number ||
      e.order !== doc.order ||
      e.customerNo !== doc.customerNo ||
      e.warehouseId !== site ||
      !doc.deliveries.includes(e.delivery) ||
      !new Q(e.base).gt(0) ||
      new Q(e.base).gt(doc.lines[i]!.base)
    ) {
      hold = 'Reconcile commercial correction evidence.';
      continue;
    }
    const available = zero();
    available[i] = e.base;
    sources.push({
      source: e.reference,
      delivery: e.delivery,
      site: doc.warehouse,
      available,
      held: zero(),
    });
  }
  if (new Set(sources.map((s) => s.source)).size !== sources.length)
    hold = 'Reconcile repeated source references.';
  const proof = digest([
    doc,
    invoice.number,
    state.originalProof,
    state.returnProofs,
    errors ?? null,
    state.active.map((e) => e._id),
    hold,
  ]);
  return {
    doc,
    invoice: invoice.number,
    whole,
    zero,
    site,
    sources,
    hold,
    proof,
    order: state.order.document,
  };
}
export type Evidence = ReturnType<typeof evidence>;

// Reconcile in invoice order. A second, independent calculation uses the full order
// tax schedule, inserting zeroes for lines that were never on this invoice.
export function allocation(e: Evidence, prior: string[], take: string[]) {
  try {
    const result = creditAllocation(e.doc, e.whole, prior, take);
    const lines = e.order.lines.map(
      (_, i) =>
        result.lines[e.doc.lines.findIndex((l) => l.line === i + 1)] ?? {
          base: '0',
          quantity: '0',
          netCents: 0,
          taxCents: 0,
          grossCents: 0,
        },
    );
    check(checkPreparationTax(e.order, { lines, totals: result.totals }).matches);
    return result;
  } catch {
    throw AppError.conflict(
      'Use eligible base quantities and whole original packs. Hold any price or tax discrepancy.',
    );
  }
}
export function reconcile(e: Evidence, accepted: CreditRecord[]) {
  const prior = e.zero();
  const sources = structuredClone(e.sources);
  let hold = e.hold;
  for (const note of accepted) {
    const original = allocation(
      e,
      prior,
      note.lines.map((l) => l.base),
    );
    for (const k of ['prior', 'remaining', 'lines', 'totals'] as const)
      check(same(original[k], note[k]));
    const source = sources.find((s) => s.source === note.source);
    note.lines.forEach((part, i) => {
      prior[i] = new Q(prior[i]!).plus(part.base).toFixed();
      if (!source || new Q(source.available[i]!).lt(part.base))
        hold = 'A credited source changed. Reconcile before continuing.';
      else source.available[i] = new Q(source.available[i]!).minus(part.base).toFixed();
    });
  }
  const totals = allocation(e, prior, e.zero());
  const { netCents, taxCents, grossCents } = e.doc;
  check(
    same(simulationTotal([...accepted.map((n) => n.totals), ...totals.remaining]), {
      netCents,
      taxCents,
      grossCents,
    }),
  );
  for (const s of sources)
    s.available = s.available.map((q, i) => Q.min(q, totals.remaining[i]!.base).toFixed());
  return { prior: totals.prior, remaining: totals.remaining, sources, hold };
}
export async function nextCredit(ctx: ReviewContext, session: ClientSession) {
  const table = ctx.trial.db.collection<{
    _id: string;
    credits?: number;
    kind?: string;
    action?: string;
    record?: CreditRecord;
  }>(eventStore);
  const n = (
    await table.findOneAndUpdate(
      { _id: 'trial' },
      { $inc: { credits: 1 } },
      { session, returnDocument: 'after' },
    )
  )?.credits;
  check(n && Number.isSafeInteger(n) && n > 0 && n <= 99999999);
  const number = 'SIM-CN-' + String(n).padStart(8, '0');
  check(
    (await table.countDocuments({ kind: 'invoice-credit', action: 'issue' }, { session })) ===
      n - 1 &&
      !(await table.findOne({ kind: 'invoice-credit', 'record.number': number }, { session })),
  );
  return number;
}
export const localCredit = (q: Lookup) => ({
  ...q,
  state: 'accepted',
  receipt: 'SIM-CACK-' + q.number.slice(-8),
});
const reply = z.strictObject({
  number: z.string(),
  reference: z.string(),
  identity: z.string(),
  currency: z.literal('KES'),
  ...creditRecord.shape.totals.shape,
  state: z.enum(['accepted', 'rejected']),
  receipt: creditRecord.shape.receipt,
});
export async function outcome(
  ctx: ReviewContext,
  session: ClientSession,
  doc: CommercialDocument,
  pending: CreditRecord,
) {
  const expected: Lookup = {
    number: pending.number!,
    reference: pending.reference,
    currency: 'KES',
    ...pending.totals,
    identity: digest([doc, pending]),
  };
  let raw: unknown;
  try {
    raw = (ctx.trial.creditOutcome ?? localCredit)({ ...expected });
  } catch {
    raw = null;
  }
  if (raw == null) return { status: 'Uncertain', receipt: null };
  const result = reply.safeParse(raw).data;
  if (result) {
    const { receipt, state, ...actual } = result;
    if (
      same(expected, actual) &&
      (state === 'accepted') === !!receipt &&
      (!receipt ||
        !(await ctx.trial.db
          .collection(eventStore)
          .findOne({ kind: 'invoice-credit', 'record.receipt': receipt }, { session })))
    )
      return { status: receipt ? 'Accepted' : 'Declined', receipt };
  }
  return { status: 'Conflict', receipt: null };
}
