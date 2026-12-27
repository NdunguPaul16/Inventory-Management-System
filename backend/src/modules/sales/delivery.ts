import { Types, type ClientSession } from 'mongoose';
import {
  commercialRights as grant,
  deliveryNote,
  type DeliveryPlan,
  type DeliverySave,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { nextDocumentNumber } from '../counters/service.js';
import { digest } from '../customers/directory.js';
import { warehouseOptions } from './warehouses.js';
import { type ReviewContext, allow, principal } from './review-access.js';
import { clock, transaction } from './review-trial.js';
import { requireOrders } from './order-store.js';
import { requireIssues } from './issue-store.js';
import { requireNotes, type Revision } from './delivery-store.js';
import { ensure, prepareDelivery } from './delivery-plan.js';

type Selection =
  | { kind: 'read'; version?: number }
  | { kind: 'preview'; input: DeliveryPlan }
  | { kind: 'save'; input: DeliverySave }
  | { kind: 'check' | 'print' | 'excel'; version: number };
function required(command: Selection) {
  switch (command.kind) {
    case 'preview':
    case 'save':
      return command.input.version === 0 ? grant.deliveryCreate : grant.deliveryEdit;
    case 'check':
      return grant.deliveryCheck;
    case 'print':
      return grant.deliveryPrint;
    case 'excel':
      return grant.deliveryExport;
    case 'read':
      return grant.deliveryRead;
  }
}
export async function delivery(ctx: ReviewContext, id: string, command: Selection) {
  const orders = await requireOrders(ctx.trial.db);
  const notes = await requireNotes(ctx.trial.db);
  const issues = await requireIssues(ctx.trial.db);
  async function access(session: ClientSession) {
    const who = await principal(ctx, 'picker', session);
    allow(
      who.permissions.includes(grant.deliveryRead) && who.permissions.includes(required(command)),
    );
    const sites = await warehouseOptions(who.sites, session);
    const source = await orders.findOne(
      {
        _id: id,
        'document.status': 'Confirmed',
        'document.warehouseId': { $in: sites.map((s) => s.id) },
      },
      {
        session,
        projection: { 'document.warehouseId': 1, 'document.number': 1, 'document.id': 1 },
      },
    );
    if (!source) throw AppError.notFound();
    ensure(source.document.id === id, 'Review the order reference.');
    const scope = { orderId: id, warehouseId: source.document.warehouseId };
    return { who, scope, orderNumber: source.document.number };
  }
  const write = command.kind !== 'read' && command.kind !== 'preview';
  return transaction(ctx, write, async (session) => {
    const { who, scope, orderNumber } = await access(session);
    function document(row: Revision) {
      const note = deliveryNote.parse(row.note);
      ensure(
        note.content.id === id &&
          note.content.number === orderNumber &&
          row.orderId === id &&
          row.warehouseId === scope.warehouseId,
        'Review the delivery reference.',
      );
      return note;
    }
    const prior = await notes.findOne(
      {
        ...scope,
        ...(command.kind === 'read' && command.version ? { 'note.version': command.version } : {}),
      },
      { session, sort: { 'note.version': -1 } },
    );
    const closed =
      prior &&
      (await issues.findOne({ _id: prior._id, ...scope }, { session, projection: { _id: 1 } }));
    const current =
      prior && (!closed || (command.kind === 'read' && command.version)) ? document(prior) : null;
    if (command.kind === 'read') {
      if (command.version && !current) throw AppError.notFound();
      return { status: 200, body: { data: current } };
    }
    const now = clock(ctx);
    const audit = (row: Revision, action: string) =>
      writeAuditLog({
        actorId: who.id,
        action: 'delivery_draft.' + action,
        entityType: 'delivery_draft',
        entityId: row._id,
        after: { version: row.note.version },
        session,
      });
    const stale = 'The draft has changed. Reload the current revision.';
    if (command.kind === 'save') {
      const { input } = command;
      const retry = await notes.findOne({ actor: who.id, requestId: input.requestId }, { session });
      if (retry) {
        ensure(
          retry.person === who.person && retry.fingerprint === digest([id, input]),
          'This request already identifies another revision.',
        );
        return { status: 200, body: { data: document(retry) } };
      }
    }
    if (command.kind === 'preview' || command.kind === 'save') {
      const { input } = command;
      ensure((current?.version ?? 0) === input.version, stale);
      const { data, proof } = await prepareDelivery(ctx, session, orders, id, input);
      const binding = digest([who.stamp, input.version, prior?._id, proof]);
      if (command.kind === 'preview') return { status: 200, body: { data, binding } };
      ensure(
        'binding' in input && input.binding === binding,
        'The plan changed. Review stock and tracking again.',
      );
      const number = current?.number ?? (await nextDocumentNumber('DN', { date: now, session }));
      const note = deliveryNote.parse({
        number,
        status: 'Draft',
        // Order-wide versions never repeat, including on the next partial shipment.
        version: (prior?.note.version ?? 0) + 1,
        savedAt: now.toISOString(),
        content: data,
      });
      const row = {
        _id: String(new Types.ObjectId()),
        ...scope,
        actor: who.id,
        person: who.person,
        requestId: input.requestId,
        fingerprint: digest([id, input]),
        note,
      };
      await notes.insertOne(row, { session });
      await audit(row, current ? 'edit' : 'create');
      // The trial gate serializes API writers. Also detect changes outside this transaction.
      await transaction(ctx, false, async (check) => {
        const fresh = await access(check);
        const again = await prepareDelivery(ctx, check, orders, id, input);
        ensure(
          fresh.who.stamp === who.stamp && again.proof === proof,
          'Stock or access changed. Review again.',
        );
      });
      return { status: 201, body: { data: note } };
    }
    if (!prior || !current) throw AppError.notFound();
    ensure(command.version === current.version, stale);
    if (command.kind === 'check') {
      allow(
        !(await notes.findOne(
          { ...scope, $or: [{ actor: who.id }, { person: who.person }] },
          { session, projection: { _id: 1 } },
        )),
      );
      const lines = current.content.lines.map(({ line, planned, serials }) => ({
        line,
        quantity: planned,
        serials,
      }));
      const { data } = await prepareDelivery(ctx, session, orders, id, {
        version: current.version,
        lines,
      });
      ensure(
        digest(data) === digest(current.content),
        'Tracking or quantities changed. Revise and check again.',
      );
      await audit(prior, 'check');
      return {
        status: 200,
        body: {
          data: {
            number: current.number,
            version: current.version,
            checkedAt: now.toISOString(),
            posting: 'disabled',
          },
        },
      };
    }
    await audit(prior, command.kind === 'print' ? 'print' : 'export');
    return { status: 200, body: { data: current } };
  });
}
