import type { ClientSession } from 'mongoose';
import {
  commercialRights as grant,
  trialInvoice,
  trialResult,
  trialWarning,
  z,
  type DocumentStatus,
  type TrialInvoice,
  type TrialResult,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { digest } from '../customers/directory.js';
import { eventStore } from './review-trial.js';
import type { Authority, ReviewContext } from './review-access.js';
import type { MockPayload } from './mock-fiscal.js';
import type { SimulationEvent } from './invoice-simulation.js';
import type { Entry } from './invoice-document.js';

// Each change is an append-only, restricted document event. The sealed payload
// lives in its original authenticated document entry, never in a mutable balance.
export type IssueEvidence = {
  number: string;
  warning: typeof trialWarning;
  result: TrialResult | null;
};
export type Lookup = {
  number: string;
  identity: string;
  reference: string;
  currency: 'KES';
  netCents: number;
  taxCents: number;
  grossCents: number;
};
const amount = z.number().int().nonnegative();
const response = z.strictObject({
  number: trialInvoice.shape.number,
  identity: z.string(),
  reference: z.string(),
  currency: z.literal('KES'),
  netCents: amount,
  taxCents: amount,
  grossCents: amount,
  state: z.enum(['accepted', 'rejected']),
  receipt: trialResult.shape.receipt,
});
// Local deterministic status fixture. No transport or submission callback.
export const localOutcome = (query: Lookup) => ({
  ...query,
  state: 'accepted',
  receipt: 'SIM-ACK-' + query.number.slice(-8),
});
function requireValid(ok: unknown): asserts ok {
  if (!ok)
    throw AppError.conflict('Check the original fictional invoice and its reconciliation history.');
}
export function replayInvoices(entries: Entry[], active: SimulationEvent[]) {
  const bySource = new Map<string, TrialInvoice>();
  for (const e of entries) {
    const issue = e.issue;
    requireValid(!!issue === e.action.startsWith('trial'));
    if (!issue) continue;
    const { number, warning, result } = issue;
    const previous = bySource.get(e.source);
    const first = entries.find((a) => a.source === e.source);
    const source = active.find((a) => a.record.reference === e.source);
    requireValid(
      first?.payload &&
        source?.action === 'approve' &&
        first.payload.body.document.revision === source.record.revision &&
        first.identity === e.identity &&
        first.evidence === e.evidence &&
        first.preparation === e.preparation &&
        e.actor.person !== source.prepared.person &&
        e.actor.id !== source.prepared.id &&
        warning === trialWarning &&
        (!result || result.at === e.at),
    );
    if (e.action === 'trialIssue')
      requireValid(
        !previous &&
          result?.state === 'pending' &&
          !Array.from(bySource.values()).some((v) => v.number === number),
      );
    else {
      requireValid(previous?.number === number);
      if (e.action === 'trialLookup') requireValid(result);
      else requireValid(!result && previous.history.at(-1)?.state === 'accepted');
    }
    const invoice = trialInvoice.safeParse({
      number,
      warning,
      returnReview: false,
      history: [...(previous?.history ?? []), ...(result ? [result] : [])],
    }).data;
    requireValid(invoice);
    bySource.set(e.source, invoice);
  }
  return bySource;
}
export const accepted = (v?: TrialInvoice) => v?.history.at(-1)?.state === 'accepted';
export function issueStatus(
  actor: Authority,
  selected: SimulationEvent,
  active: SimulationEvent[],
  reviewer: Pick<Authority, 'id' | 'person'>,
  invoices: Map<string, TrialInvoice>,
  status: DocumentStatus,
  returns: boolean,
  print: boolean,
  excel: boolean,
) {
  const has = (g: string) => actor.permissions.includes(g);
  const source = selected.record.reference;
  const invoice = invoices.get(source);
  const position = active.indexOf(selected);
  const priorHold =
    position < 0 ||
    active.slice(0, position).some((e) => !accepted(invoices.get(e.record.reference)));
  const last = status.history.at(-1);
  const own = reviewer.id === actor.id && reviewer.person === actor.person;
  const canStart = !!(
    has(grant.trialIssue) &&
    !invoice &&
    !status.hold &&
    !priorHold &&
    own &&
    status.record &&
    last?.state === 'matched' &&
    last.receipt &&
    !returns
  );
  const complete = accepted(invoice);
  return {
    invoice: invoice ? { ...invoice, returnReview: returns } : null,
    priorHold,
    canStart,
    canLookup:
      !!invoice &&
      ['pending', 'uncertain'].includes(invoice.history.at(-1)!.state) &&
      has(grant.trialLookup),
    canPrint: complete && print && has(grant.trialPrint),
    canExport: complete && excel && has(grant.trialExcel),
  };
}
export async function nextNumber(ctx: ReviewContext, session: ClientSession) {
  // The same transaction owns the trial writer fence, reference, audit and pending result.
  const db = ctx.trial.db;
  const counter = await db
    .collection<{ _id: string; invoices?: number }>(eventStore)
    .findOneAndUpdate(
      { _id: 'trial' },
      { $inc: { invoices: 1 } },
      { session, returnDocument: 'after' },
    );
  const n = counter?.invoices;
  requireValid(n && Number.isSafeInteger(n) && n > 0 && n <= 99999999);
  const table = db.collection<Entry>(eventStore);
  const number = 'SIM-INV-' + String(n).padStart(8, '0');
  requireValid(
    (await table.countDocuments(
      { kind: 'invoice-document', action: 'trialIssue' },
      { session },
    )) ===
      n - 1 &&
      !(await table.findOne({ kind: 'invoice-document', 'issue.number': number }, { session })),
  );
  return number;
}
export async function lookup(
  ctx: ReviewContext,
  session: ClientSession,
  payload: MockPayload,
  number: string,
  at: string,
): Promise<TrialResult> {
  const { reference, currency, netCents, taxCents, grossCents } = payload.body.document;
  const identity = digest([trialWarning, number, payload.identity]);
  const expected = { number, identity, reference, currency, netCents, taxCents, grossCents };
  let raw: unknown;
  try {
    raw = (ctx.trial.invoiceOutcome ?? localOutcome)({ ...expected });
  } catch {
    return { state: 'uncertain', receipt: null, at };
  }
  if (raw == null) return { state: 'uncertain', receipt: null, at };
  const reply = response.safeParse(raw).data;
  const conflict = { state: 'conflict', receipt: null, at } as const;
  if (!reply) return conflict;
  const { state, receipt, ...actual } = reply;
  if (digest(actual) !== digest(expected) || (state === 'accepted') !== !!receipt) return conflict;
  if (
    receipt &&
    (await ctx.trial.db
      .collection<Entry>(eventStore)
      .findOne({ kind: 'invoice-document', 'issue.result.receipt': receipt }, { session }))
  )
    return conflict;
  return { state, receipt, at };
}
