import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { Types, type ClientSession } from 'mongoose';
import {
  checkPreparationTax,
  preparationWarning,
  simulationTotal,
  type PreparationCheck,
  type Simulation,
  type SimulationCommand,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { AuditLog } from '../audit/model.js';
import { writeAuditLog } from '../audit/service.js';
import { digest } from '../customers/directory.js';
import { clock, eventStore } from './review-trial.js';
import { currentPolicy, type Authority, type ReviewContext } from './review-access.js';
import type { StoredOrder } from './order-store.js';
import type { SimulationEvent, Witness } from './invoice-simulation.js';

const kind = 'invoice-preparation';
type Base = {
  ctx: ReviewContext;
  session: ClientSession;
  order: StoredOrder;
  events: SimulationEvent[];
};
export type Snapshot = {
  _id: string;
  kind: typeof kind;
  orderId: string;
  sequence: number;
  preparation: string;
  warning: typeof preparationWarning;
  request: string;
  fingerprint: string;
  auditId: string;
  actor: Witness;
  at: string;
  expiresAt: string;
  reason: string;
  approved: SimulationEvent;
  allocationHistory: string[];
  priorApprovals: string[];
  basis: Simulation['lines'];
  check: NonNullable<PreparationCheck['taxCheck']>;
  policy: { commercialVersion: number; taxVersion: number; allocation: 'cumulative-net-tax-v1' };
};
function requireEvidence(pass: unknown): asserts pass {
  if (!pass) throw AppError.conflict('Recheck preparation, draft approval and tax evidence.');
}
const table = (ctx: ReviewContext) => ctx.trial.db.collection<Snapshot>(eventStore);
const key = (e: SimulationEvent) => kind + ':' + e.record.reference + ':' + e.record.revision;

// A receipt attests to one reviewed revision. It never becomes a second claim.
// Recheck the restricted audit and the exact source event before exposing any receipt.
export async function inspectPreparation(
  input: Base & {
    active: SimulationEvent[];
    settled: Set<string>;
    selected: SimulationEvent | undefined;
    approval: Simulation['approval'];
    eligible: boolean;
    review: boolean;
    reviewer: boolean;
    currentWitness: (w: Witness) => Promise<boolean>;
  },
): Promise<PreparationCheck> {
  const {
    ctx,
    session,
    order,
    events,
    selected,
    approval,
    eligible,
    reviewer,
    currentWitness,
    active,
  } = input;
  const orderId = order._id,
    now = +clock(ctx);
  const saved = await table(ctx)
    .find({ kind, orderId }, { session })
    .sort({ sequence: 1 })
    .toArray();
  const audits = await AuditLog.find({ entityType: 'invoice_preparation', entityId: orderId })
    .session(session)
    .lean();
  requireEvidence(audits.length === saved.length);
  const records: PreparationCheck['records'] = [];
  const holds: PreparationCheck['holds'] = [];
  const matchesPolicy = same(currentPolicy(ctx.trial), order.review.basis.policy);
  if (!matchesPolicy) holds.push('policy');
  if (!eligible) holds.push('evidence');
  const approved =
    selected &&
    active.includes(selected) &&
    selected.action === 'approve' &&
    approval === 'Current';
  if (!approved) holds.push('approval');
  const taxCheck = selected ? checkPreparationTax(order.document, selected.record) : null;
  if (taxCheck && !taxCheck.matches) holds.push('rounding');
  const position = selected ? active.indexOf(selected) : -1;
  const earlier = active.slice(0, Math.max(position, 0));
  for (const portion of earlier) {
    // A finished fictional invoice fixes the earlier share. Its review clock
    // cannot release the quantity or prevent a new review of the remainder.
    if (input.settled.has(portion._id)) continue;
    if (
      portion.action !== 'approve' ||
      !portion.record.expiresAt ||
      now >= Date.parse(portion.record.expiresAt) ||
      !(await currentWitness(portion.prepared)) ||
      !(await currentWitness(portion.actor))
    ) {
      holds.push('stale');
      break;
    }
  }
  if (earlier.some((e) => !checkPreparationTax(order.document, e.record).matches))
    holds.push('earlier');
  for (const [i, snap] of saved.entries()) {
    const prior = snap.approved;
    const audit = audits.find((a) => String(a._id) === snap.auditId);
    requireEvidence(
      snap.sequence === i + 1 &&
        snap._id === key(prior) &&
        prior.action === 'approve' &&
        same(events[prior.sequence - 1], prior) &&
        same(
          snap.allocationHistory,
          events.slice(0, snap.allocationHistory.length).map((e) => digest(e)),
        ) &&
        audit &&
        audit.action === kind + '.prepare' &&
        String(audit.actorId) === snap.actor.id &&
        audit.after?.proof === digest(snap),
    );
    if (input.review && prior.record.reference !== selected?.record.reference) continue;
    // Never extend the 15-minute draft approval by sealing it near its deadline.
    const index = active.findIndex((e) => e._id === prior._id);
    const preceding = active.slice(0, Math.max(0, index));
    let validPrior = same(
      snap.priorApprovals,
      preceding.map((e) => e._id),
    );
    for (const e of preceding) {
      if (input.settled.has(e._id)) continue;
      if (!(await currentWitness(e.prepared)) || !(await currentWitness(e.actor))) {
        validPrior = false;
        break;
      }
    }
    const current =
      eligible &&
      matchesPolicy &&
      index >= 0 &&
      validPrior &&
      (await currentWitness(prior.prepared)) &&
      (await currentWitness(prior.actor)) &&
      (await currentWitness(snap.actor));
    records.push({
      preparation: snap.preparation,
      warning: snap.warning,
      at: snap.at,
      expiresAt: snap.expiresAt,
      reference: prior.record.reference,
      revision: prior.record.revision,
      reason: snap.reason,
      totals: prior.record.totals,
      state: !current ? 'Invalidated' : now >= Date.parse(snap.expiresAt) ? 'Expired' : 'Current',
    });
  }
  const canPrepare = !!(
    reviewer &&
    approved &&
    holds.length === 0 &&
    !saved.some((s) => s._id === key(selected))
  );
  return { warning: preparationWarning, canPrepare, holds, records, taxCheck };
}

export async function savePreparation(
  input: Base & {
    actor: Authority;
    selected: SimulationEvent;
    active: SimulationEvent[];
    command: Extract<SimulationCommand, { action: 'prepare' }>;
    data: Simulation;
    fingerprint: string;
    replayId: string;
  },
) {
  const { ctx, session, order, events, actor, selected, command, data, fingerprint, replayId } =
    input;
  const store = table(ctx);
  const replay = await store.findOne({ kind, request: replayId }, { session });
  if (replay) {
    requireEvidence(
      replay.fingerprint === fingerprint &&
        replay.actor.person === actor.person &&
        replay.orderId === order._id &&
        replay.approved.record.reference === command.reference &&
        data.readiness?.records.some((r) => r.preparation === replay.preparation),
    );
    return false;
  }
  const at = clock(ctx),
    doc = order.document;
  const review = selected.record;
  requireEvidence(
    data.readiness?.canPrepare &&
      data.readiness.taxCheck?.matches &&
      command.binding === data.binding &&
      command.revision === review.revision &&
      review.expiresAt &&
      +at >= Date.parse(review.at) &&
      +at < Date.parse(review.expiresAt) &&
      selected.prepared.person !== actor.person &&
      selected.prepared.id !== actor.id &&
      selected.actor.person !== selected.prepared.person &&
      selected.actor.id !== selected.prepared.id &&
      !events.some((e) => e._id === replayId),
  );
  // The draft already occupies these units. Reconcile the complete order without
  // adding its amounts to the occupied balance again.
  const money = simulationTotal(doc.assessment.lines);
  requireEvidence(
    money.netCents === doc.assessment.netCents &&
      money.taxCents === doc.assessment.taxCents &&
      money.grossCents === doc.assessment.grossCents,
  );
  const preparation = 'PREP-' + randomBytes(12).toString('hex').toUpperCase();
  const _id = key(selected);
  requireEvidence(
    !(await store.findOne(
      { $or: [{ _id }, { _id: replayId }, { kind, preparation }] },
      { session },
    )),
  );
  const auditId = new Types.ObjectId();
  const preceding = input.active.slice(0, input.active.indexOf(selected));
  const snapshot: Snapshot = {
    _id,
    kind,
    orderId: order._id,
    sequence: 1 + (await store.countDocuments({ kind, orderId: order._id }, { session })),
    preparation,
    warning: preparationWarning,
    request: replayId,
    fingerprint,
    auditId: String(auditId),
    actor: {
      id: actor.id,
      person: actor.person,
      stamp: actor.stamp,
      sessionId: String(ctx.auth.sessionId),
    },
    at: at.toISOString(),
    expiresAt: new Date(
      Math.min(
        Date.parse(review.expiresAt),
        ...preceding.map((e) => Date.parse(e.record.expiresAt!)),
      ),
    ).toISOString(),
    reason: command.reason,
    approved: selected,
    allocationHistory: events.map((e) => digest(e)),
    priorApprovals: preceding.map((e) => e._id),
    basis: data.lines,
    check: data.readiness.taxCheck,
    policy: {
      commercialVersion: order.review.basis.policy.version,
      taxVersion: doc.assessment.version,
      allocation: 'cumulative-net-tax-v1',
    },
  };
  await store.insertOne(snapshot, { session });
  await writeAuditLog({
    auditId,
    actorId: actor.id,
    entityType: 'invoice_preparation',
    entityId: order._id,
    action: kind + '.prepare',
    after: { proof: digest(snapshot), revision: review.revision },
    session,
  });
  return true;
}
