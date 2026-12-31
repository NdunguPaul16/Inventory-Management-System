import type { ClientSession } from 'mongoose';
import {
  commercialRights as grant,
  returnHistory,
  returnRecord,
  returnResponse,
  returnCosts,
  type CustomerReturn,
  type ReturnCommand,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { Session } from '../auth/model.js';
import { digest } from '../customers/directory.js';
import { nextDocumentNumber } from '../counters/service.js';
import { restoreDelivery } from '../inventory/engine/service.js';
import { ensure } from './delivery-plan.js';
import { requireIssues } from './issue-store.js';
import { requireOrders } from './order-store.js';
import { principal, authority, allow, type ReviewContext } from './review-access.js';
import { transaction, clock, period, stores } from './review-trial.js';
import { warehouseOptions, SaleQuantity as Q } from './warehouses.js';
import type { Witness } from './correction-store.js';
import {
  returnLedger,
  eventsFor,
  conflict,
  returnsKind,
  terminal,
  type ReturnEvent,
} from './return-ledger.js';

const rights = {
  history: grant.returnRead,
  request: grant.returnRequest,
  receive: grant.returnReceive,
  inspect: grant.returnInspect,
  review: grant.returnReview,
  post: grant.returnPost,
  print: grant.returnPrint,
  excel: grant.returnExport,
  costs: grant.returnCosts,
};
const respond = (r: CustomerReturn, status = 200) => ({
  status,
  body: returnResponse.parse({ data: r }),
});
const quantityError =
  'Use remaining base quantities only. Enter zero for skipped rows and whole units for serials.';
const expired = 'Approval expired or the return changed. Reload and request independent review.';
function exact(v: string, x: { serial: string | null }) {
  const n = new Q(v);
  ensure(!x.serial || n.isInteger(), quantityError);
  return n;
}
export async function customerReturn(ctx: ReviewContext, id: string, cmd: ReturnCommand) {
  const db = ctx.trial.db,
    orders = await requireOrders(db),
    posted = await requireIssues(db),
    table = eventsFor(db);
  async function access(s: ClientSession) {
    const actor = await principal(ctx, 'picker', s);
    allow(
      [grant.issued, grant.returnRead, rights[cmd.action]].every((g) =>
        actor.permissions.includes(g),
      ),
    );
    if (cmd.action === 'costs')
      allow(
        actor.permissions.includes(grant.issueCosts) &&
          actor.permissions.includes('inventory.costs.read'),
      );
    const sites = await warehouseOptions(actor.sites, s);
    const order = await orders.findOne(
      {
        _id: id,
        'document.status': 'Confirmed',
        'document.warehouseId': { $in: sites.map((x) => x.id) },
      },
      { session: s },
    );
    if (!order) throw AppError.notFound();
    const origin = sites.find((x) => x.id === order.document.warehouseId)!;
    const row = await posted.findOne(
      {
        orderId: id,
        warehouseId: origin.id,
        'note.number': cmd.number,
        'note.version': cmd.version,
      },
      { session: s },
    );
    if (!row) throw AppError.notFound();
    const site = (value: string) => {
      const found = sites.find((x) => x.id === value);
      allow(found);
      return found;
    };
    if (cmd.action === 'request') site(cmd.destination);
    // Authorize both ends before projecting any history or reconciliation outcome.
    const scope = await table
      .find(
        { kind: returnsKind, deliveryId: row._id },
        { session: s, projection: { 'record.destination.id': 1 } },
      )
      .toArray();
    for (const e of scope) site(e.record.destination.id);
    const ledger = await returnLedger(db, s, order, row, clock(ctx));
    return { actor, sites, origin, row, ledger, site, order };
  }
  return transaction(ctx, cmd.action !== 'history', async (session) => {
    const { actor, sites, origin, row, ledger, site, order } = await access(session);
    const { events, chain, handover, groups } = ledger;
    const last = events.at(-1)?.record;
    const open = last && !terminal(last) ? last : null;
    const now = clock(ctx),
      at = now.toISOString();
    const writer: Witness = {
      actor: actor.id,
      person: actor.person,
      stamp: actor.stamp,
      sessionId: ctx.auth.sessionId!,
    };
    const audit = (entityId: string, r: CustomerReturn, action: string) =>
      writeAuditLog({
        actorId: actor.id,
        entityType: 'customer_return',
        entityId,
        action: 'customer_return.' + action,
        after: {
          reference: r.reference,
          delivery: r.number,
          revision: r.revision,
          status: r.status,
        },
        session,
      });
    if (cmd.action === 'history')
      return {
        status: 200,
        body: returnHistory.parse({
          data: events.map((e) => e.record),
          sites,
          handover,
          remaining: handover && !open ? groups.filter((x) => x.available !== '0') : [],
          binding: chain,
        }),
      };
    ensure(handover, 'Verified customer handover required before a return.');
    if (!('requestId' in cmd)) {
      const e = events.find(
        (x) =>
          x.record.reference === cmd.reference &&
          x.record.revision === cmd.revision &&
          x.record.status === 'Posted',
      );
      if (!e) throw AppError.notFound();
      await audit(e._id, e.record, cmd.action);
      if (cmd.action === 'costs') {
        const report = ledger.reports.get(cmd.reference);
        ensure(report || !e.record.movements.length, conflict);
        return {
          status: 200,
          body:
            report ??
            returnCosts.parse({
              data: { reference: cmd.reference, reconciled: true, restoredCents: 0, slices: [] },
            }),
        };
      }
      return respond(e.record);
    }
    const fingerprint = digest([id, cmd]),
      eventId = digest([returnsKind, actor.id, cmd.requestId]).slice(0, 24);
    const replay = await table.findOne({ _id: eventId, kind: returnsKind }, { session });
    if (replay) {
      ensure(
        replay.fingerprint === fingerprint &&
          replay.deliveryId === row._id &&
          replay.writer.person === actor.person &&
          replay.writer.actor === actor.id,
        conflict,
      );
      return respond(replay.record);
    }
    const isDecision = cmd.action === 'review' || cmd.action === 'post';
    const reject = cmd.action === 'review' && cmd.decision === 'Rejected';
    const participants = events.filter((e) => e.record.reference === open?.reference);
    async function recheck(s: ClientSession) {
      if (!isDecision || !open) return;
      for (const e of participants) {
        const w = e.writer,
          stage = e.record.status;
        if (stage === 'Approved' && cmd.action !== 'post') continue;
        if (stage === 'Approved') {
          ensure(
            open.status === 'Approved' &&
              open.expiresAt &&
              +clock(ctx) >= Date.parse(open.at) &&
              +clock(ctx) < Date.parse(open.expiresAt),
            expired,
          );
          if (e !== participants.at(-1)) continue;
          allow(w.actor === actor.id && w.person === actor.person);
        } else allow(w.actor !== actor.id && w.person !== actor.person);
        if (reject) continue;
        const who = await authority(ctx, w.actor, 'picker', s);
        allow(
          who.stamp === w.stamp &&
            who.person === w.person &&
            who.sites.includes(origin.id) &&
            who.sites.includes(open.destination.id) &&
            (await Session.exists({
              _id: w.sessionId,
              userId: w.actor,
              revokedAt: null,
              expiresAt: { $gt: new Date() },
            }).session(s)),
        );
      }
    }
    let record: CustomerReturn,
      allocations: ReturnEvent['allocations'] = [];
    if (cmd.action === 'request') {
      ensure(
        !open && chain === cmd.binding,
        'An existing claim or changed evidence requires a reload.',
      );
      const lines: CustomerReturn['lines'] = [];
      let previous = 0;
      for (const x of cmd.lines) {
        const group = groups[x.row - 1];
        ensure(group && x.row > previous, quantityError);
        previous = x.row;
        const requested = exact(x.quantity, group);
        ensure(requested.lte(group.available), quantityError);
        if (requested.gt(0))
          lines.push({ ...group, requested: requested.toFixed(), received: null, condition: null });
      }
      ensure(lines.length, quantityError);
      record = returnRecord.parse({
        number: row.note.number,
        version: row.note.version,
        reference: await nextDocumentNumber('RT', { date: now, session }),
        revision: 1,
        status: 'Requested',
        at,
        origin,
        destination: site(cmd.destination),
        order: order.number,
        customer: row.note.content.customer,
        handover,
        reason: cmd.reason,
        lines,
        discrepancy: null,
        inspection: null,
        decisionReason: null,
        expiresAt: null,
        movements: [],
        settlement: 'Separate decision required',
      });
    } else {
      ensure(
        open && open.reference === cmd.reference && open.revision === cmd.revision && at >= open.at,
        expired,
      );
      const next = { ...open, revision: open.revision + 1, at };
      await recheck(session);
      if (cmd.action === 'receive') {
        ensure(open.status === 'Requested' && cmd.counts.length === open.lines.length, conflict);
        let short = false;
        const lines = open.lines.map((x, i) => {
          const count = cmd.counts[i];
          ensure(count && count.row === x.row, quantityError);
          const received = exact(count.quantity, x);
          ensure(received.lte(x.requested), quantityError);
          if (received.lt(x.requested)) short = true;
          return { ...x, received: received.toFixed() };
        });
        ensure(
          !short || cmd.discrepancy,
          'Explain the difference between requested and received quantities.',
        );
        record = returnRecord.parse({
          ...next,
          status: 'Received',
          lines,
          discrepancy: cmd.discrepancy,
        });
      } else if (cmd.action === 'inspect') {
        ensure(open.status === 'Received' && cmd.lines.length === open.lines.length, conflict);
        const lines = open.lines.map((x, i) => {
          const c = cmd.lines[i];
          ensure(c && c.row === x.row && x.received !== null, conflict);
          ensure(
            exact(c.restock, x)
              .plus(exact(c.quarantine, x))
              .plus(exact(c.damaged, x))
              .eq(x.received),
            'Account for every received unit once across the three conditions.',
          );
          return { ...x, condition: c };
        });
        record = returnRecord.parse({
          ...next,
          status: 'Inspected',
          inspection: cmd.inspection,
          lines,
        });
      } else if (cmd.action === 'review') {
        ensure(
          reject ||
            open.status === 'Inspected' ||
            (open.status === 'Approved' && open.expiresAt && +now >= Date.parse(open.expiresAt)),
          expired,
        );
        record = returnRecord.parse({
          ...next,
          status: cmd.decision,
          expiresAt: reject ? null : new Date(+now + period).toISOString(),
          decisionReason: cmd.reason,
        });
        if (!reject) await ledger.posting(record);
      } else {
        ensure(open.status === 'Approved', expired);
        const plan = await ledger.posting(open);
        allocations = plan.allocations;
        const moves = plan.parts.length
          ? await restoreDelivery(
              {
                id: eventId,
                number: open.reference,
                warehouseId: open.destination.id,
                customerReturn: true,
              },
              plan.parts,
              actor.id,
              session,
            )
          : [];
        record = returnRecord.parse({
          ...next,
          status: 'Posted',
          movements: moves.map((m) => ({
            line: Number(m.sourceDoc.lineId),
            reference: m.movementNo,
            quantity: new Q(m.quantity.toString()).toFixed(),
          })),
        });
      }
    }
    const fence = await stores(ctx).fence.findOne({ _id: 'trial' }, { session });
    allow(fence && Number.isSafeInteger(fence.sequence));
    const event = {
      _id: eventId,
      kind: returnsKind,
      deliveryId: row._id,
      sequence: fence.sequence,
      fingerprint,
      writer,
      record,
      prior: chain,
      allocations,
    } as const;
    await table.insertOne({ ...event, seal: digest(event) }, { session });
    await audit(eventId, record, record.status.toLowerCase());
    if (terminal(record)) await returnLedger(db, session, order, row, clock(ctx));
    // Verify committed outside changes before the writer fence is released.
    await transaction(ctx, false, async (s) => {
      const fresh = await access(s);
      allow(fresh.actor.stamp === actor.stamp);
      ensure(fresh.ledger.chain === chain, conflict);
      if (cmd.action === 'post' || (cmd.action === 'review' && !reject))
        await fresh.ledger.posting(record);
      await recheck(s);
    });
    return respond(record, 201);
  });
}
