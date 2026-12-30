import { isDeepStrictEqual as same } from 'node:util';
import type { ClientSession } from 'mongoose';
import {
  commercialDocument,
  trialWarning,
  documentWarning,
  trialParties,
  type DocumentStatus,
  type PreparationCheck,
  type SimulationCommand,
  type z,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { AuditLog } from '../audit/model.js';
import { writeAuditLog } from '../audit/service.js';
import { digest } from '../customers/directory.js';
import { clock, eventStore } from './review-trial.js';
import type { ReviewContext, Authority } from './review-access.js';
import type { Snapshot } from './invoice-preparation.js';
import type { SimulationEvent, Witness } from './invoice-simulation.js';
import { mockPayload, reconcileMock, type MockPayload } from './mock-fiscal.js';
import {
  issueStatus,
  lookup,
  nextNumber,
  replayInvoices,
  type IssueEvidence,
} from './invoice-issuance.js';

const kind = 'invoice-document';
type Command = Extract<SimulationCommand, { preparation: string }>;
export type Entry = {
  issue?: IssueEvidence;
  _id: string;
  kind: typeof kind;
  orderId: string;
  sequence: number;
  fingerprint: string;
  action: Command['action'];
  actor: Witness;
  at: string;
  source: string;
  preparation: string;
  evidence: string;
  identity: string;
  payload: MockPayload | null;
  result: DocumentStatus['history'][number] | null;
};
const store = (ctx: ReviewContext) => ctx.trial.db.collection<Entry>(eventStore);
function check(pass: unknown): asserts pass {
  if (!pass)
    throw AppError.conflict('Recheck the fictional document and its preparation evidence.');
}

function compose(
  snap: Snapshot,
  parties: z.infer<typeof trialParties>,
  reference: string,
  generatedAt: string,
) {
  const {
    record,
    snapshot: { order, supply },
  } = snap.approved;
  return commercialDocument.safeParse({
    warning: documentWarning,
    reference,
    generatedAt,
    source: record.reference,
    revision: record.revision,
    preparation: snap.preparation,
    suppliedAt: supply.at,
    reviewedAt: snap.at,
    approvedUntil: snap.expiresAt,
    order: order.number,
    warehouse: order.warehouse,
    deliveries: supply.deliveries,
    seller: parties.seller,
    buyer: parties.buyer,
    customerNo: order.customer.customerNo,
    partyVersion: parties.version,
    currency: order.assessment.currency,
    pricing: order.assessment.pricing,
    discountCents: 0,
    taxVersion: snap.policy.taxVersion,
    commercialVersion: snap.policy.commercialVersion,
    independentReview: true,
    lines: record.lines.flatMap((portion, i) => {
      if (portion.base === '0') return [];
      const { sku, name, unit, baseUnit, factor, unitCents } = order.lines[i]!;
      return [
        {
          line: i + 1,
          sku,
          description: name,
          unit,
          baseUnit,
          factor,
          unitCents,
          treatment: order.assessment.lines[i]!.treatment,
          ...portion,
        },
      ];
    }),
    ...record.totals,
  }).data;
}

type Context = { ctx: ReviewContext; session: ClientSession };
export async function issueLedger(
  ctx: ReviewContext,
  session: ClientSession,
  orderId: string,
  active: SimulationEvent[],
) {
  const entries = await store(ctx)
    .find({ kind, orderId }, { session })
    .sort({ sequence: 1 })
    .toArray();
  const audits = await AuditLog.find({ entityType: 'invoice_document', entityId: orderId })
    .session(session)
    .lean();
  check(
    entries.length === audits.length &&
      entries.every(
        (e, i) =>
          e.sequence === i + 1 &&
          audits.some(
            (a) =>
              a.action === kind + '.' + e.action &&
              String(a.actorId) === e.actor.id &&
              a.after?.sequence === e.sequence &&
              a.after?.proof === digest(e),
          ),
      ),
  );
  return { entries, invoices: replayInvoices(entries, active) };
}
export async function inspectDocument({
  ledger,
  issuer,
  returns,
  ctx,
  session,
  selected,
  active,
  readiness,
  print,
  excel,
  currentWitness,
}: Context & {
  ledger: Awaited<ReturnType<typeof issueLedger>>;
  issuer: Authority | null;
  returns: boolean;
  selected: SimulationEvent;
  active: SimulationEvent[];
  readiness: PreparationCheck;
  print: boolean;
  excel: boolean;
  currentWitness: (actor: Witness) => Promise<boolean>;
}) {
  const {
    orderId,
    record,
    snapshot: { order },
  } = selected;
  const { entries, invoices } = ledger;
  const local = entries.filter((e) => e.source === record.reference);
  const first = local[0];
  const payload = first?.payload;
  if (first) {
    check(
      first.action === 'document' &&
        payload &&
        same(mockPayload(payload.body.document), payload) &&
        local.every(
          (e, i) =>
            e.identity === payload.identity &&
            e.preparation === first.preparation &&
            e.evidence === first.evidence &&
            (!i || !e.payload),
        ),
    );
  }
  const receipt = readiness.records.find(
    (r) => r.reference === record.reference && r.revision === record.revision,
  );
  const snap = receipt
    ? await ctx.trial.db
        .collection<Snapshot>(eventStore)
        .findOne(
          { kind: 'invoice-preparation', orderId, preparation: receipt.preparation },
          { session },
        )
    : null;
  if (receipt) check(snap && same(snap.approved, selected));
  const parties = trialParties.safeParse(ctx.trial.documentParties?.(orderId)).data;
  const evidence = digest([snap, parties]);
  const history = local.flatMap((e) => (e.result ? [e.result] : []));
  const prior = entries.some(
    (e) =>
      e.payload &&
      e.source !== record.reference &&
      !active.some(
        (a) =>
          a.record.reference === e.source &&
          a.record.revision === e.payload!.body.document.revision,
      ),
  );
  let hold: DocumentStatus['hold'] = null;
  if (
    !snap ||
    receipt?.state !== 'Current' ||
    readiness.holds.length ||
    !readiness.taxCheck?.matches ||
    +clock(ctx) < Date.parse(snap.at)
  )
    hold = 'approval';
  else if (
    !parties ||
    parties.orderId !== orderId ||
    parties.customerId !== order.customer.id ||
    parties.warehouseId !== order.warehouseId ||
    parties.buyer.name !== order.customer.name
  )
    hold = 'parties';
  else if (prior) hold = 'prior';
  else if (first && (first.evidence !== evidence || !(await currentWitness(first.actor))))
    hold = 'changed';
  else {
    const rebuilt = compose(
      snap,
      parties,
      payload?.body.document.reference ?? 'MOCK-DOC-00000001',
      first?.at ?? clock(ctx).toISOString(),
    );
    if (!rebuilt || (payload && !same(rebuilt, payload.body.document))) hold = 'changed';
  }
  const state = history.at(-1)?.state;
  const status: DocumentStatus = {
    available: !hold && !first,
    hold,
    record: payload?.body.document ?? null,
    payload: payload?.identity ?? null,
    history,
    canPrint: !!payload && !hold && print,
    canExport: !!payload && !hold && excel && state === 'matched',
    canCheck:
      !hold &&
      (state === 'pending' ||
        state === 'uncertain' ||
        (state === 'retryable' && history.filter((h) => h.state === 'retryable').length < 2)),
  };
  if (issuer && payload && snap)
    status.issuance = issueStatus(
      issuer,
      selected,
      active,
      snap.actor,
      invoices,
      status,
      returns,
      print,
      excel,
    );
  return {
    status,
    entries,
    parties,
    evidence,
    snap,
    payload,
    proof: digest([evidence, status, entries.map((e) => e._id)]),
  };
}

export async function recordDocument({
  ctx,
  session,
  state,
  actor,
  cmd,
  binding,
  replayId,
  fingerprint,
}: Context & {
  state: Awaited<ReturnType<typeof inspectDocument>>;
  actor: Authority;
  cmd: Command;
  binding: string;
  replayId: string;
  fingerprint: string;
}) {
  const { snap, parties, evidence, status, entries } = state;
  const follow = 'number' in cmd;
  check(
    (follow || !status.hold) &&
      snap &&
      (follow || parties) &&
      cmd.reference === snap.approved.record.reference &&
      cmd.revision === snap.approved.record.revision &&
      cmd.preparation === snap.preparation,
  );
  const table = store(ctx);
  const old = await table.findOne({ _id: replayId }, { session });
  if (old) {
    check(
      old.kind === kind &&
        old.fingerprint === fingerprint &&
        old.actor.person === actor.person &&
        old.actor.stamp === actor.stamp &&
        (follow || old.evidence === evidence) &&
        entries.some((e) => e._id === replayId),
    );
    return false;
  }
  check(
    cmd.binding === binding &&
      !(await ctx.trial.db
        .collection(eventStore)
        .findOne({ kind: 'invoice-preparation', request: replayId }, { session })),
  );
  const at = clock(ctx).toISOString();
  let payload = state.payload;
  let result: Entry['result'] = null;
  let issue: IssueEvidence | undefined;
  if (cmd.action === 'trialIssue') {
    check(
      status.issuance?.canStart &&
        !status.issuance.invoice &&
        payload &&
        +clock(ctx) < Date.parse(snap.expiresAt),
    );
    issue = {
      warning: trialWarning,
      number: await nextNumber(ctx, session),
      result: { at, state: 'pending', receipt: null },
    };
  } else if ('number' in cmd) {
    const current = status.issuance;
    check(
      payload &&
        current?.invoice?.number === cmd.number &&
        (cmd.action === 'trialLookup'
          ? current.canLookup
          : cmd.action === 'trialPrint'
            ? current.canPrint
            : current.canExport),
    );
    issue = {
      warning: trialWarning,
      number: cmd.number,
      result:
        cmd.action === 'trialLookup' ? await lookup(ctx, session, payload, cmd.number, at) : null,
    };
  } else if (cmd.action === 'document') {
    check(parties);
    check(status.available && !payload);
    // The trial transaction already holds the shared writer fence. Aborted inserts
    // cannot consume a slot. Cancelled and failed checks keep their original slot.
    const count = await table.countDocuments({ kind, action: 'document' }, { session });
    check(count < 99999999);
    const reference = 'MOCK-DOC-' + String(count + 1).padStart(8, '0');
    check(
      !(await table.findOne({ kind, 'payload.body.document.reference': reference }, { session })),
    );
    const doc = compose(snap, parties, reference, at);
    check(doc);
    payload = mockPayload(doc);
    result = { state: 'pending', at, receipt: null };
  } else if (cmd.action === 'mock') {
    check(status.canCheck && payload);
    const mode = status.history.at(-1)?.state === 'uncertain' ? 'reconcile' : 'check';
    const outcome = reconcileMock({ payload, mode }, ctx.trial.mockResponse);
    const duplicate =
      outcome.receipt &&
      (await table.findOne({ kind, 'result.receipt': outcome.receipt }, { session }));
    result = duplicate ? { state: 'conflict', at, receipt: null } : { at, ...outcome };
  } else check(cmd.action === 'excel' ? status.canExport : status.canPrint);
  check(payload);
  const event: Entry = {
    _id: replayId,
    kind,
    orderId: snap.orderId,
    sequence: entries.length + 1,
    fingerprint,
    action: cmd.action,
    at,
    source: cmd.reference,
    preparation: cmd.preparation,
    evidence: follow ? entries.find((e) => e.source === cmd.reference)!.evidence : evidence,
    ...(issue && { issue }),
    identity: payload.identity,
    actor: {
      id: actor.id,
      person: actor.person,
      stamp: actor.stamp,
      sessionId: String(ctx.auth.sessionId),
    },
    payload: cmd.action === 'document' ? payload : null,
    result,
  };
  await table.insertOne(event, { session });
  await writeAuditLog({
    actorId: actor.id,
    entityType: 'invoice_document',
    entityId: event.orderId,
    action: kind + '.' + cmd.action,
    after: { proof: digest(event), sequence: event.sequence },
    session,
  });
  return true;
}
