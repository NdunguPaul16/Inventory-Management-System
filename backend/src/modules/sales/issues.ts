import { randomUUID } from 'node:crypto';
import { Types, type ClientSession } from 'mongoose';
import {
  commercialRights as grant,
  issueCheck,
  issueList,
  issueResponse,
  postedDelivery,
  issueCosts,
  checkedCents,
  type IssueCommand,
  type issueSelection,
  type issueCopy,
  type z,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { digest } from '../customers/directory.js';
import { writeAuditLog } from '../audit/service.js';
import { Session } from '../auth/model.js';
import { StockMovement } from '../inventory/engine/models.js';
import { postDeliveryLines, reconcileBalancesInSession } from '../inventory/engine/service.js';
import { principal, authority, allow, type ReviewContext } from './review-access.js';
import { transaction, clock, period, stores } from './review-trial.js';
import { requireOrders } from './order-store.js';
import { requireNotes } from './delivery-store.js';
import { releases, requireIssues, type Posted } from './issue-store.js';
import { verifyIssue } from './issue-proof.js';
import { warehouseOptions, SaleQuantity } from './warehouses.js';
import { ensure } from './delivery-plan.js';

type Selection = z.infer<typeof issueSelection>;
type Command =
  | { kind: 'list' }
  | { kind: 'release'; input: Selection }
  | { kind: 'costs'; input: Selection }
  | { kind: 'copy'; input: z.infer<typeof issueCopy> }
  | { kind: 'post'; input: IssueCommand };
const stale = 'Delivery changed or check expired. Reload and request a fresh independent check.';
const reconcile = 'Delivery evidence needs reconciliation. Stop issuing and contact a supervisor.';
async function reconcileSite(session: ClientSession, warehouseId: string, ids: string[]) {
  const { result } = await reconcileBalancesInSession(session, {
    locationId: warehouseId,
    itemId: { $in: [...new Set(ids)] },
  });
  ensure(!result.differences.length, reconcile);
}
export async function financialEvidence(row: Posted, session: ClientSession) {
  const movements = await StockMovement.find({
    'sourceDoc.type': 'SALES_DELIVERY',
    'sourceDoc.id': row._id,
    locationId: row.warehouseId,
  })
    .session(session)
    .lean();
  ensure(movements.length === row.note.movements.length, reconcile);
  await reconcileSite(
    session,
    row.warehouseId,
    movements.map((m) => String(m.itemId)),
  );
  const lines = row.note.movements.map(({ line, reference, quantity }, i) => {
    const m = movements.find((m) => m.movementNo === reference);
    ensure(
      m &&
        m.movementType === 'SALE' &&
        m.direction === 'OUT' &&
        m.sourceDoc.lineId === String(line) &&
        m.sourceDoc.number === row.note.number &&
        new SaleQuantity(m.quantity.toString()).eq(quantity) &&
        m.totalCost === row.costs[i] &&
        m.layersConsumed?.length,
      reconcile,
    );
    const slices = m.layersConsumed.map((l) => ({
      quantity: new SaleQuantity(l.quantity.toString()).toFixed(),
      actualCents: l.totalCost,
    }));
    ensure(
      slices.reduce((s, l) => s + BigInt(l.actualCents), 0n) === BigInt(m.totalCost) &&
        slices.reduce((s, l) => s.plus(l.quantity), new SaleQuantity(0)).eq(quantity),
      reconcile,
    );
    return { line, reference, actualCents: m.totalCost, slices };
  });
  return issueCosts.parse({
    data: {
      number: row.note.number,
      lines,
      actualCents: checkedCents(lines.reduce((s, l) => s + BigInt(l.actualCents), 0n)),
      reconciled: true,
    },
  });
}

export async function issue(ctx: ReviewContext, id: string, command: Command) {
  const db = ctx.trial.db;
  const orders = await requireOrders(db),
    notes = await requireNotes(db),
    posted = await requireIssues(db),
    checks = releases(db);
  const write = command.kind !== 'list' && command.kind !== 'costs';
  const access = async (session: ClientSession) => {
    const actor = await principal(ctx, 'picker', session);
    const has = (permission: string) => actor.permissions.includes(permission);
    allow(has(grant.issued));
    switch (command.kind) {
      case 'post':
        allow(has(grant.deliveryRead) && has(grant.issue));
        break;
      case 'release':
        allow(has(grant.deliveryRead) && has(grant.deliveryCheck) && has(grant.release));
        break;
      case 'copy':
        allow(has(command.input.format === 'print' ? grant.issuePrint : grant.issueExport));
        break;
      case 'costs':
        allow(has(grant.issueCosts) && has('inventory.costs.read'));
        break;
    }
    const sites = await warehouseOptions(actor.sites, session);
    const order = await orders.findOne(
      {
        _id: id,
        'document.status': 'Confirmed',
        'document.warehouseId': { $in: sites.map((s) => s.id) },
      },
      { session },
    );
    if (!order) throw AppError.notFound();
    const scope = { orderId: id, warehouseId: order.document.warehouseId };
    return { actor, order, scope };
  };
  return transaction(ctx, write, async (session) => {
    const { actor, order, scope } = await access(session);
    const audit = (reference: string, version: number, action: string) =>
      writeAuditLog({
        actorId: actor.id,
        action: 'sales_delivery.' + action,
        entityType: 'sales_delivery',
        entityId: reference,
        after: { version },
        session,
      });
    if (command.kind === 'post') {
      const retry = await posted.findOne(
        { actor: actor.id, requestId: command.input.requestId },
        { session },
      );
      if (retry) {
        ensure(
          retry.orderId === id &&
            retry.warehouseId === scope.warehouseId &&
            retry.person === actor.person &&
            retry.fingerprint === digest([id, command.input]),
          'Request already used. Inspect posted deliveries.',
        );
        return { status: 200, body: issueResponse.parse({ data: retry.note }) };
      }
    }
    if (command.kind === 'copy' || command.kind === 'costs') {
      const row = await posted.findOne(
        { ...scope, 'note.number': command.input.number, 'note.version': command.input.version },
        { session },
      );
      if (!row) throw AppError.notFound();
      if (command.kind === 'costs')
        return { status: 200, body: await financialEvidence(row, session) };
      await audit(row._id, row.note.version, command.input.format);
      return { status: 200, body: issueResponse.parse({ data: row.note }) };
    }
    const revision = await notes.findOne(scope, { session, sort: { 'note.version': -1 } });
    const closed =
      revision &&
      (await posted.findOne({ _id: revision._id }, { session, projection: { _id: 1 } }));
    const latest =
      revision && !closed
        ? await checks.findOne(
            { kind: 'issue-check', orderId: id, revisionId: revision._id },
            { session, sort: { sequence: -1 } },
          )
        : null;
    const now = clock(ctx);
    if (command.kind === 'list') {
      const data = await posted
        .find(scope, { session, projection: { note: 1 } })
        .sort({ 'note.version': -1 })
        .toArray();
      const check =
        latest &&
        actor.permissions.includes(grant.issue) &&
        actor.permissions.includes(grant.deliveryRead) &&
        Date.parse(latest.check.expiresAt) > +now
          ? latest.check
          : null;
      return { status: 200, body: issueList.parse({ data: data.map((r) => r.note), check }) };
    }
    const { input } = command;
    ensure(
      revision &&
        !closed &&
        revision.note.version === input.version &&
        revision.note.number === input.number,
      stale,
    );
    const current = await verifyIssue(ctx, session, order, revision, actor);
    if (command.kind === 'release') {
      const check = issueCheck.parse({
        ...input,
        checkedAt: now.toISOString(),
        expiresAt: new Date(+now + period).toISOString(),
        checkId: randomUUID(),
      });
      const fence = await stores(ctx).fence.findOne({ _id: 'trial' }, { session });
      allow(fence && Number.isSafeInteger(fence.sequence));
      await checks.insertOne(
        {
          _id: String(new Types.ObjectId()),
          kind: 'issue-check',
          sequence: fence.sequence,
          orderId: id,
          revisionId: revision._id,
          actor: actor.id,
          person: actor.person,
          sessionId: ctx.auth.sessionId!,
          stamp: actor.stamp,
          proof: current.proof,
          check,
        },
        { session },
      );
      await audit(revision._id, input.version, 'release');
      return { status: 201, body: { data: check } };
    }
    ensure(
      latest && latest.check.checkId === command.input.checkId && latest.proof === current.proof,
      stale,
    );
    const fresh = async (s: ClientSession) => {
      const at = +clock(ctx);
      ensure(
        at >= Date.parse(latest.check.checkedAt) && at < Date.parse(latest.check.expiresAt),
        stale,
      );
      const checker = await authority(ctx, latest.actor, 'picker', s);
      allow(
        checker.person === latest.person &&
          checker.stamp === latest.stamp &&
          checker.sites.includes(scope.warehouseId) &&
          [grant.deliveryCheck, grant.deliveryRead, grant.release, grant.issued].every((p) =>
            checker.permissions.includes(p),
          ),
      );
      allow(
        await Session.exists({
          _id: latest.sessionId,
          userId: checker.id,
          revokedAt: null,
          expiresAt: { $gt: new Date() },
        }).session(s),
      );
    };
    await fresh(session);
    const movements = await postDeliveryLines(
      { id: revision._id, number: input.number, warehouseId: scope.warehouseId },
      current.selection,
      actor.id,
      session,
    );
    const references = movements.map((m, i) => {
      const line = current.selection[i]!,
        expected = current.stock.lines[i]!;
      ensure(
        m.totalCost === expected.costCents &&
          m.layersConsumed?.length === expected.slices.length &&
          m.layersConsumed?.every((slice, j) => {
            const projected = expected.slices[j]!;
            return (
              String(slice.layerId) === projected.layerId &&
              slice.totalCost === projected.costCents &&
              new SaleQuantity(slice.quantity.toString()).eq(projected.quantity)
            );
          }),
        reconcile,
      );
      return { reference: m.movementNo, line: line.line, quantity: line.quantity };
    });
    const complete = revision.note.content.lines.every((l) =>
      new SaleQuantity(l.remaining).isZero(),
    );
    const note = postedDelivery.parse({
      ...revision.note,
      status: 'Posted',
      postedAt: now.toISOString(),
      checkedAt: latest.check.checkedAt,
      progress: complete ? 'Fully delivered' : 'Partially delivered',
      movements: references,
    });
    const row = {
      _id: revision._id,
      ...scope,
      actor: actor.id,
      person: actor.person,
      requestId: command.input.requestId,
      checkId: latest.check.checkId,
      fingerprint: digest([id, command.input]),
      note,
      costs: movements.map((m) => m.totalCost),
    };
    await posted.insertOne(row, { session });
    await financialEvidence(row, session);
    await audit(row._id, note.version, 'post');
    // See the last committed state outside the uncommitted issue. Competing
    // ledger writers also conflict on the shared balance and layer documents.
    await transaction(ctx, false, async (s) => {
      const again = await access(s);
      allow(again.actor.stamp === actor.stamp);
      await fresh(s);
      const previous = await notes.findOne(scope, { session: s, sort: { 'note.version': -1 } });
      ensure(
        previous?._id === revision._id &&
          (await verifyIssue(ctx, s, again.order, previous, again.actor)).proof === current.proof,
        stale,
      );
    });
    return { status: 201, body: issueResponse.parse({ data: note }) };
  });
}
