import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { Types, type ClientSession } from 'mongoose';
import {
  addSimulationQuantity,
  assessSaleTax,
  billingAccess,
  checkPreparationTax,
  commercialRights as grant,
  pricingDay,
  simulationAccess,
  simulationGroups,
  simulationResponse,
  simulationRevision,
  simulationShares,
  simulationTotal,
  simulationWarning,
  z,
  type Simulation,
  type SimulationCommand,
  type SimulationRevision,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { AuditLog } from '../audit/model.js';
import { writeAuditLog } from '../audit/service.js';
import { Session } from '../auth/model.js';
import { digest } from '../customers/directory.js';
import { customerCollection } from '../customers/model.js';
import {
  allow,
  authority,
  invoiceAudience,
  principal,
  type Authority,
  type ReviewContext,
} from './review-access.js';
import { clock, transaction, eventStore, period } from './review-trial.js';
import { warehouseOptions } from './warehouses.js';
import { requireOrders, type StoredOrder } from './order-store.js';
import { invoiceEvidence } from './invoice-check.js';
import { inspectPreparation, savePreparation } from './invoice-preparation.js';
import { inspectDocument, recordDocument, issueLedger } from './invoice-document.js';
import { accepted } from './invoice-issuance.js';

// This attestation has no HTTP writer. Require an affirmative, order-specific fixture
// statement independent of the stock issue and the external claims sample.
const supply = z.strictObject({
  orderId: z.string(),
  customerId: z.string(),
  warehouseId: z.string(),
  supplyId: z.uuidv4(),
  version: z.number().int().positive(),
  domestic: z.literal(true),
  partiesVerified: z.literal(true),
  singleSupply: z.literal(true),
  earlierEventsExcluded: z.literal(true),
  historyComplete: z.literal(true),
  at: z.iso.datetime(),
  deliveries: z.array(z.string()).min(1),
});
const kind = 'invoice-simulation';
const permissions = {
  create: grant.simulationCreate,
  edit: grant.simulationEdit,
  withdraw: grant.simulationWithdraw,
  approve: grant.simulationReview,
  reject: grant.simulationReview,
  prepare: grant.finalReview,
  document: grant.document,
  mock: grant.document,
  preview: grant.documentPrint,
  excel: grant.documentExport,
  trialIssue: grant.trialIssue,
  trialLookup: grant.trialLookup,
  trialPrint: grant.trialPrint,
  trialExcel: grant.trialExcel,
};
export type Witness = { id: string; person: string; stamp: string; sessionId: string };
export type SimulationEvent = {
  _id: string;
  kind: typeof kind;
  orderId: string;
  sequence: number;
  fingerprint: string;
  action: 'create' | 'edit' | 'withdraw' | 'approve' | 'reject';
  actor: Witness;
  prepared: Witness;
  proof: string;
  record: SimulationRevision;
  snapshot: {
    order: StoredOrder['document'];
    draft: StoredOrder['review']['draft'];
    tax: StoredOrder['review']['basis']['tax'];
    supply: z.infer<typeof supply>;
    deliveries: Simulation['deliveries'];
  };
};
type Event = SimulationEvent;
type Scope = { orderId: string; billing?: true } | { reference: string };
function check(ok: unknown): asserts ok {
  if (!ok) throw AppError.conflict('Refresh invoice evidence.');
}
function authorized(actor: Authority, site: string) {
  return (
    actor.sites !== 'all' &&
    actor.sites.includes(site) &&
    simulationAccess.every((g) => actor.permissions.includes(g))
  );
}
export async function witnessCurrent(
  ctx: ReviewContext,
  s: ClientSession,
  w: Witness,
  site: string,
) {
  try {
    const who = await authority(ctx, w.id, 'reader', s);
    return (
      who.stamp === w.stamp &&
      authorized(who, site) &&
      !!(await Session.exists({
        _id: w.sessionId,
        userId: w.id,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      }).session(s))
    );
  } catch (error) {
    if (error instanceof AppError && error.status === 403) return false;
    throw error;
  }
}

async function source(ctx: ReviewContext, s: ClientSession, order: StoredOrder, sites: string[]) {
  const {
    result: { data },
    proof,
    returned,
    returnProofs,
    returns,
  } = await invoiceEvidence(ctx, order, sites, s);
  const doc = order.document;
  const holds: Simulation['holds'] = data.reasons.filter((r) => r !== 'timing' && r !== 'partial');
  const attestation = supply.safeParse(ctx.trial.invoiceSupply?.(order._id)).data;
  const delivered = data.deliveries.filter((d) => d.handedOverAt);
  if (
    !attestation ||
    attestation.orderId !== order._id ||
    attestation.customerId !== doc.customer.id ||
    attestation.warehouseId !== doc.warehouseId ||
    Date.parse(attestation.at) > Date.parse(data.checkedAt) ||
    !same([...attestation.deliveries].sort(), delivered.map((d) => d.number).sort()) ||
    !delivered.every((d) => Date.parse(d.handedOverAt!) === Date.parse(attestation.at))
  )
    holds.push('supply');
  const customer = await customerCollection().findOne(
    { _id: new Types.ObjectId(doc.customer.id) },
    { session: s, projection: { version: 1, isActive: 1, customerNo: 1, name: 1, type: 1 } },
  );
  if (
    !customer?.isActive ||
    customer.version !== doc.customer.version ||
    customer.name !== doc.customer.name ||
    customer.customerNo !== doc.customer.customerNo ||
    customer.type !== doc.customer.type
  )
    holds.push('buyer');
  const { draft, basis } = order.review;
  if (attestation) {
    if (
      await ctx.trial.db.collection<Event>(eventStore).findOne(
        {
          kind,
          orderId: { $ne: order._id },
          'snapshot.supply.supplyId': attestation.supplyId,
        },
        { session: s, projection: { _id: 1 } },
      )
    )
      holds.push('other');
    // Equality guard only. Never use refreshed amounts in a draft.
    try {
      const at = new Date(attestation.at);
      if (
        pricingDay(at) !== doc.assessment.day ||
        basis.tax?.evidence.buyerEvidence !== 'verified' ||
        !same(assessSaleTax(draft, ctx.trial.tax?.(structuredClone(draft)), at), basis.tax)
      )
        holds.push('tax');
    } catch {
      holds.push('tax');
    }
  }
  return {
    data,
    attestation,
    holds,
    returned,
    returnProofs,
    proof: digest([proof, attestation, holds]),
    // Returns are expected after issue. Every other component must still match.
    originalProof: digest([proof, attestation, holds.filter((h) => h !== 'returns')]),
    returns,
  };
}

function allocate(order: StoredOrder, prior: string[], quantities: string[], handed: string[]) {
  check(quantities.length === order.document.lines.length);
  try {
    return order.document.lines.map((line, i) => {
      const { netCents, taxCents, grossCents } = order.document.assessment.lines[i]!;
      const whole = order.review.draft.lines[i]!.trackSerial;
      return {
        whole,
        handedOver: handed[i]!,
        ...simulationShares(
          line,
          { netCents, taxCents, grossCents },
          whole,
          handed[i]!,
          prior[i]!,
          quantities[i]!,
        ),
      };
    });
  } catch {
    throw AppError.conflict('Use eligible quantities.');
  }
}
export { reconcile as reconcileAllocations };
export async function auditedAllocations(ctx: ReviewContext, id: string, s: ClientSession) {
  const table = ctx.trial.db.collection<Event>(eventStore);
  const events = await table
    .find({ kind, orderId: id }, { session: s })
    .sort({ sequence: 1 })
    .toArray();
  const audits = await AuditLog.find({ entityType: 'invoice_simulation', entityId: id })
    .session(s)
    .lean();
  check(
    audits.length === events.length &&
      events.every((e) =>
        audits.some(
          (a) =>
            String(a.actorId) === e.actor.id &&
            a.action === kind + '.' + e.action &&
            a.after?.sequence === e.sequence &&
            a.after?.proof === digest(e),
        ),
      ),
  );
  return events;
}
function reconcile(order: StoredOrder, events: Event[]) {
  // Only the newest active allocation can change. Replaying from the beginning
  // makes residual cents deterministic without rewriting an older review.
  const active: Event[] = [];
  const empty = order.document.lines.map(() => '0');
  const add = (base: string[], e: Event) =>
    base.map((q, i) => addSimulationQuantity(q, e.record.lines[i]!.base));
  let used = empty;
  const before = new Map<string, string[]>();
  for (const [i, e] of events.entries()) {
    const r = simulationRevision.parse(e.record);
    check(e.sequence === i + 1 && same(e.snapshot.order, order.document));
    const tail = active.at(-1);
    if (e.action === 'create') {
      check(!before.has(r.reference) && r.revision === 1 && tail?.record.status !== 'Pending');
      before.set(r.reference, used);
    } else {
      check(
        tail && tail.record.reference === r.reference && r.revision === tail.record.revision + 1,
      );
      active.pop();
      used = before.get(r.reference)!;
    }
    const shares = allocate(
      order,
      used,
      r.lines.map((l) => l.base),
      order.document.lines.map((l) => l.baseQuantity),
    );
    check(
      same(
        shares.map((l) => l.draft),
        r.lines,
      ) && same(simulationTotal(r.lines), r.totals),
    );
    if (r.status === 'Pending' || r.status === 'Reviewed') {
      active.push(e);
      used = add(used, e);
    }
  }
  return { active, used, before, empty };
}
// The directory and the single-document workflow replay the same evidence in
// their caller's transaction. Keep the writer and its final authorization check separate.
export function simulationReader(
  ctx: ReviewContext,
  orders: Awaited<ReturnType<typeof requireOrders>>,
  scope: Scope,
  cmd?: SimulationCommand,
) {
  const db = ctx.trial.db,
    table = db.collection<Event>(eventStore);
  const review = 'reference' in scope;
  const billing = !review && scope.billing;
  return async function load(s: ClientSession) {
    const actor = await principal(ctx, 'reader', s);
    const has = (p: string) => actor.permissions.includes(p);
    allow(actor.sites !== 'all' && simulationAccess.every(has));
    if (review) allow(has(grant.simulationReview));
    if (billing) allow(billingAccess.every(has) && ctx.trial.invoiceCustomers);
    const documents = review && has(grant.finalReview) && has(grant.document);
    const print = has(grant.print) && has(grant.documentPrint);
    const excel = has(grant.export) && has(grant.documentExport);
    const issuance = documents && has(grant.issueHistory) && !!ctx.trial.invoiceCustomers;
    if (cmd && cmd.action.startsWith('trial'))
      allow(
        issuance &&
          (cmd.action !== 'trialPrint' || print) &&
          (cmd.action !== 'trialExcel' || excel),
      );
    if (cmd && 'preparation' in cmd)
      allow(documents && (cmd.action !== 'preview' || print) && (cmd.action !== 'excel' || excel));
    if (cmd)
      allow(
        has(permissions[cmd.action]) &&
          review ===
            ('preparation' in cmd || ['approve', 'reject', 'prepare'].includes(cmd.action)),
      );
    const sites = (await warehouseOptions(actor.sites, s)).map((l) => l.id);
    const id = review
      ? (await table.findOne({ kind, 'record.reference': scope.reference }, { session: s }))
          ?.orderId
      : scope.orderId;
    if (!id) throw AppError.notFound();
    const order = await orders.findOne(
      {
        _id: id,
        'document.warehouseId': { $in: sites },
        ...(!review && { creator: actor.id, person: actor.person }),
      },
      { session: s },
    );
    if (!order) throw AppError.notFound();
    if (
      ctx.trial.invoiceCustomers &&
      !invoiceAudience(ctx, actor.id).includes(order.document.customer.id)
    )
      throw AppError.notFound();
    if (review) allow(order.creator !== actor.id && order.person !== actor.person);
    const events = await auditedAllocations(ctx, id, s);
    const { active, used, before, empty } = reconcile(order, events);
    const ledger = await issueLedger(ctx, s, id, active);
    const settled = new Set(
      active.filter((e) => accepted(ledger.invoices.get(e.record.reference))).map((e) => e._id),
    );
    const tail = active.at(-1);
    const selected = review
      ? [...events].reverse().find((e) => e.record.reference === scope.reference)
      : tail;
    if (review && !selected) throw AppError.notFound();
    const current = selected?.record ?? null;
    const { data, attestation, proof, holds, returned, returnProofs, originalProof, returns } =
      await source(ctx, s, order, sites);
    const now = clock(ctx),
      site = order.document.warehouseId;
    const relevant = review ? events.filter((e) => e.record.reference === scope.reference) : events;
    if (review)
      allow(
        relevant.every((e) => e.prepared.id !== actor.id && e.prepared.person !== actor.person),
      );
    if (active.some((e) => e.proof !== proof)) holds.push('changed');
    const fresh = selected ? await witnessCurrent(ctx, s, selected.prepared, site) : true;
    let approval: Simulation['approval'] = 'None';
    if (selected && current?.status === 'Reviewed') {
      if (holds.length || !fresh || !(await witnessCurrent(ctx, s, selected.actor, site)))
        approval = 'Invalidated';
      else approval = +now >= Date.parse(current.expiresAt!) ? 'Expired' : 'Current';
    }
    const isLast = !!selected && selected === tail;
    const frozen = !!current && ledger.invoices.has(current.reference);
    if (!review && Array.from(ledger.invoices.values()).some((i) => !accepted(i)))
      holds.push('frozen');
    const pending = current?.status === 'Pending';
    if (review && pending && !fresh) holds.push('preparer');
    const revise =
      !!current &&
      !frozen &&
      isLast &&
      (pending || approval === 'Expired' || approval === 'Invalidated');
    const prior =
      review && current
        ? before.get(current.reference)!
        : revise
          ? before.get(current!.reference)!
          : used;
    const handed = data.lines.map((l) => l.handedOver);
    const rows = allocate(order, prior, empty, handed);
    const open = allocate(order, used, empty, handed);
    const potential = simulationTotal(open.map((l) => l.available));
    const actions: Simulation['actions'] = [];
    if (!review && isLast && !frozen && has(grant.simulationWithdraw)) actions.push('withdraw');
    if (review && isLast && pending) actions.push('reject');
    if (!holds.length) {
      if (review && isLast && !frozen && fresh && (pending || approval === 'Expired'))
        actions.push('approve');
      if (!review && revise && has(grant.simulationEdit)) actions.push('edit');
      if (
        !review &&
        !revise &&
        has(grant.simulationCreate) &&
        rows.some((l) => l.available.base !== '0')
      )
        actions.push('create');
    }
    const readiness = await inspectPreparation({
      settled,
      ctx,
      session: s,
      order,
      active,
      events,
      selected,
      approval,
      review,
      eligible: !holds.length,
      reviewer: review && has(grant.finalReview),
      currentWitness: (w) => witnessCurrent(ctx, s, w, site),
    });
    if (billing) {
      // The seller can compare all unclaimed handovers, never replace the approved
      // price, extend a review or clear a hold through this extra entry point.
      if (readiness.holds.includes('stale')) holds.push('staleReview');
      if (!frozen && approval === 'Expired') holds.push('expiredReview');
      if (
        (!frozen && approval === 'Invalidated') ||
        readiness.holds.includes('policy') ||
        (pending && !fresh)
      )
        holds.push('reviewPolicy');
      if (
        readiness.holds.some((h) => h === 'earlier' || h === 'rounding') ||
        !checkPreparationTax(order.document, {
          lines: open.map((l) => l.available),
          totals: potential,
        }).matches
      )
        holds.push('allocation');
      if (holds.length) {
        const withdraw = actions.includes('withdraw');
        actions.length = 0;
        if (withdraw) actions.push('withdraw');
      }
    }
    const documentState =
      documents && selected
        ? await inspectDocument({
            ledger,
            issuer: issuance ? actor : null,
            returns: holds.includes('returns'),
            ctx,
            session: s,
            selected,
            active,
            readiness,
            print,
            excel,
            currentWitness: (w) => witnessCurrent(ctx, s, w, site),
          })
        : null;
    const binding = digest([
      id,
      actor.stamp,
      scope,
      proof,
      events.length,
      events.at(-1)?._id,
      actions,
      approval,
      readiness,
      ...(ledger.invoices.size ? [Array.from(ledger.invoices)] : []),
      ...(billing ? [holds, returnProofs] : []),
      ...(documentState ? [documentState.proof] : []),
    ]);
    const body = simulationResponse.parse({
      data: {
        warning: simulationWarning,
        canIssue: false,
        order: order.document,
        checkedAt: data.checkedAt,
        binding,
        holds,
        deliveries: data.deliveries,
        history: relevant.map((e) => e.record),
        current,
        approval,
        actions,
        readiness,
        ...(documentState && { document: documentState.status }),
        lines: rows.map(({ whole, handedOver, prior, available }, i) => ({
          whole,
          handedOver,
          prior,
          available,
          remaining: open[i]!.remaining,
          unclaimed: open[i]!.available,
        })),
      },
    });
    return {
      body,
      actor,
      order,
      selected,
      events,
      prior,
      handed,
      proof,
      attestation,
      active,
      evidence: data,
      returned,
      returnProofs,
      returns,
      originalProof,
      used,
      potential,
      documentState,
    };
  };
}
export async function simulate(ctx: ReviewContext, scope: Scope, cmd?: SimulationCommand) {
  const db = ctx.trial.db,
    table = db.collection<Event>(eventStore);
  const load = simulationReader(ctx, await requireOrders(db), scope, cmd);
  const replayId = cmd ? 'simulation:' + digest([String(ctx.auth.userId), cmd.requestId]) : '';
  const fingerprint = digest([scope, cmd]);
  return transaction(ctx, !!cmd, async (session) => {
    const state = await load(session);
    const { actor, body, order, selected, proof, attestation, events } = state;
    const { binding, actions, current } = body.data;
    const verify = async () =>
      transaction(ctx, false, async (s) => {
        const again = await load(s);
        allow(actor.stamp === again.actor.stamp);
        check(again.body.data.binding === binding);
      });
    if (!cmd) {
      await verify();
      return { status: 200, body };
    }
    if ('preparation' in cmd) {
      check(state.documentState);
      const created = await recordDocument({
        ctx,
        session,
        state: state.documentState,
        actor,
        cmd,
        binding,
        replayId,
        fingerprint,
      });
      const after = created ? await load(session) : state;
      check(
        after.documentState?.status.record && ('number' in cmd || !after.documentState.status.hold),
      );
      await verify();
      return { status: created ? 201 : 200, body: after.body };
    }
    if (cmd.action === 'prepare') {
      check(selected && current && cmd.reference === current.reference);
      const created = await savePreparation({
        ctx,
        active: state.active,
        session,
        actor,
        order,
        selected,
        events,
        command: cmd,
        data: body.data,
        fingerprint,
        replayId,
      });
      const after = created ? await load(session) : state;
      if (created)
        check(
          after.body.data.readiness?.records.some(
            (r) =>
              r.reference === current.reference &&
              r.revision === current.revision &&
              r.state === 'Current',
          ),
        );
      await verify();
      return { status: created ? 201 : 200, body: after.body };
    }
    const old = await table.findOne({ _id: replayId }, { session });
    check(
      !(await db
        .collection(eventStore)
        .findOne(
          { kind: 'invoice-preparation', request: replayId },
          { session, projection: { _id: 1 } },
        )),
    );
    if (old) {
      check(
        old.fingerprint === fingerprint &&
          old.actor.person === actor.person &&
          events.some((e) => e._id === old._id),
      );
      await verify();
      return { status: 200, body };
    }
    check(binding === cmd.binding);
    if ('reference' in cmd)
      check(current && cmd.reference === current.reference && cmd.revision === current.revision);
    check(actions.includes(cmd.action));
    const witness: Witness = {
      id: actor.id,
      person: actor.person,
      stamp: actor.stamp,
      sessionId: String(ctx.auth.sessionId),
    };
    const now = clock(ctx);
    let snapshot: Event['snapshot'], lines: SimulationRevision['lines'], prepared: Witness;
    if ('quantities' in cmd) {
      check(attestation);
      snapshot = {
        order: order.document,
        draft: order.review.draft,
        tax: order.review.basis.tax,
        supply: attestation,
        deliveries: body.data.deliveries,
      };
      lines = allocate(order, state.prior, cmd.quantities, state.handed).map((x) => x.draft);
      if ('billing' in scope && scope.billing)
        check(
          checkPreparationTax(order.document, { lines, totals: simulationTotal(lines) }).matches,
        );
      prepared = witness;
    } else {
      check(selected);
      snapshot = selected.snapshot;
      lines = selected.record.lines;
      prepared = selected.prepared;
    }
    const record = simulationRevision.parse({
      reference:
        cmd.action === 'create'
          ? 'SIM-' + randomBytes(12).toString('hex').toUpperCase()
          : cmd.reference,
      revision: cmd.action === 'create' ? 1 : cmd.revision + 1,
      at: now.toISOString(),
      reason: 'reason' in cmd ? cmd.reason : null,
      lines,
      totals: simulationTotal(simulationGroups(order.document.assessment, lines)),
      expiresAt: cmd.action === 'approve' ? new Date(+now + period).toISOString() : null,
      status: (
        {
          create: 'Pending',
          edit: 'Pending',
          approve: 'Reviewed',
          reject: 'Rejected',
          withdraw: 'Withdrawn',
        } as const
      )[cmd.action],
    });
    if (cmd.action === 'create')
      check(!(await table.findOne({ kind, 'record.reference': record.reference }, { session })));
    const event: Event = {
      _id: replayId,
      kind,
      orderId: order._id,
      sequence: events.length + 1,
      fingerprint,
      action: cmd.action,
      actor: witness,
      prepared,
      proof,
      record,
      snapshot,
    };
    await table.insertOne(event, { session });
    await writeAuditLog({
      actorId: actor.id,
      entityType: 'invoice_simulation',
      entityId: order._id,
      action: kind + '.' + cmd.action,
      after: { sequence: event.sequence, revision: record.revision, proof: digest(event) },
      session,
    });
    const after = await load(session);
    await verify();
    return { status: 201, body: after.body };
  });
}
