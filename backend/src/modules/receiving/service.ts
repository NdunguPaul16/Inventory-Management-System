import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import mongoose, { Types, type ClientSession } from 'mongoose';
import {
  receipt,
  receiveLine,
  combineQuantity,
  receiptRow,
  receiptSource,
  receiptViewDetail,
  quantityReceipt,
  progressSchema,
  type Receipt,
  type ReceiptDraft,
  type ReceiptCommand,
  type ReceiptSource,
  summarizeDelivery,
  type receiptOrderRow,
  type receiptOrderQuery,
  type receiptQuery,
  type z,
  type ReceiptAction,
} from '@ims/shared';
import type { AuthContext } from '../../middleware/require-permission.js';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { nextDocumentNumber } from '../counters/service.js';
import { Item } from '../inventory/items/model.js';
import { postReceiptLines, undoReceiptLines } from '../inventory/engine/service.js';
import { orderStorage, type Header as OrderHeader } from '../purchases/storage.js';
import { stores, scope, requireReceipt, type Scope, type Progress } from './storage.js';
import { reconcileReceipt } from './reconcile.js';

function check(
  value: unknown,
  message = 'This delivery or order changed. Refresh and review the current quantities.',
): asserts value {
  if (!value) throw AppError.conflict(message);
}
const literal = (q: string) => new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
type Query = z.infer<typeof receiptQuery>;
const page = (before?: string) => (before ? { _id: { $lt: before } } : {});
type DeliveryRow = OrderHeader & {
  approval: Pick<OrderHeader, 'order'>[];
  fulfillment: Progress[];
};

function deliveryFor({ order, receiptFence, approval, fulfillment }: DeliveryRow) {
  const posted = fulfillment[0];
  if (
    !order.approved ||
    !isDeepStrictEqual(approval[0]?.order, order) ||
    (receiptFence ?? 0) !== (posted?.version ?? 0) ||
    (posted &&
      (!Number.isSafeInteger(posted.version) || posted.version < 1 || !Array.isArray(posted.lines)))
  )
    return null;
  try {
    return summarizeDelivery(
      order.lines,
      posted ? posted.lines : order.lines.map(() => ({ quantity: '0' })),
    );
  } catch {
    // Never interpret missing, malformed or excessive quantities as zero or complete.
    return null;
  }
}

export async function listOrders(
  actor: Scope,
  { q, before, outstanding }: z.infer<typeof receiptOrderQuery>,
) {
  const search = literal(q);
  const { orders, history } = orderStorage();
  const site = { 'order.warehouse.id': actor.warehouseId };
  const pageSize = 20;
  // A post or reversal commits the header and fulfillment together. Read both at one instant.
  const cursor = orders.aggregate<DeliveryRow>(
    [
      {
        $match: {
          ...site,
          'order.status': 'Approved',
          ...page(before),
          $or: [{ 'order.supplier.name': search }, { 'order.number': search }],
        },
      },
      { $sort: { _id: -1 } },
      ...(outstanding ? [] : [{ $limit: pageSize + 1 }]),
      {
        $lookup: {
          from: history.collectionName,
          localField: '_id',
          foreignField: 'order.id',
          let: { version: '$order.version' },
          pipeline: [
            {
              $match: {
                ...site,
                action: 'approve',
                $expr: { $eq: ['$order.version', '$$version'] },
              },
            },
            { $project: { order: 1, _id: 0 } },
          ],
          as: 'approval',
        },
      },
      {
        $lookup: {
          from: stores().progress.collectionName,
          localField: '_id',
          foreignField: '_id',
          as: 'fulfillment',
        },
      },
    ],
    { readConcern: { level: 'snapshot' }, batchSize: pageSize + 1, maxTimeMS: 10000 },
  );

  const data: z.infer<typeof receiptOrderRow>[] = [];
  // Stream past completed orders before counting the page and its one-row lookahead.
  for await (const row of cursor) {
    const { order } = row;
    check(
      order.id === row._id &&
        order.warehouse.id === actor.warehouseId &&
        order.status === 'Approved' &&
        order.number,
    );
    const delivery = deliveryFor(row);
    if (outstanding) {
      check(
        delivery,
        'Cannot verify delivery progress. Show all approved orders and review unavailable progress.',
      );
      if (delivery.status === 'Fully received') continue;
    }
    if (data.length === pageSize) return { data, meta: { before: data[pageSize - 1]!.id } };
    data.push({
      id: order.id,
      number: order.number,
      supplier: order.supplier.name,
      warehouse: order.warehouse.name,
      delivery,
    });
  }
  return { data, meta: { before: null } };
}
export async function listNotes(actor: Scope, { q, status, before }: Query) {
  const search = literal(q);
  const rows = await stores()
    .notes.find({
      'note.order.warehouseId': actor.warehouseId,
      ...page(before),
      ...(status ? { 'note.status': status } : {}),
      $or: [
        { 'note.supplierName': search },
        { 'note.number': search },
        { 'note.orderNumber': search },
        { 'note.deliveryNote': search },
      ],
    })
    .sort({ _id: -1 })
    .limit(21)
    .toArray();
  return {
    data: rows.slice(0, 20).map((r) => receiptRow.parse(r.note)),
    meta: { before: rows.length > 20 ? rows[19]!._id : null },
  };
}
export async function source(actor: Scope, id: string, session?: ClientSession) {
  const row = await orderStorage().orders.findOne(
    { _id: id, 'order.warehouse.id': actor.warehouseId },
    { session },
  );
  if (!row) throw AppError.notFound('Approved order unavailable at this warehouse.');
  const order = row.order;
  check(
    order.id === id && order.status === 'Approved' && order.approved && order.number,
    'The order is no longer approved. Refresh the order list.',
  );
  const approved = await orderStorage().history.findOne(
    { 'order.id': id, 'order.version': order.version, action: 'approve' },
    { session },
  );
  check(
    approved && isDeepStrictEqual(approved.order, order),
    'Approved terms do not match the saved revision.',
  );
  const p = await stores().progress.findOne({ _id: id }, { session });
  check(
    (row.receiptFence ?? 0) === (p?.version ?? 0) && (!p || p.lines.length === order.lines.length),
  );
  return receiptSource.parse({
    order,
    progressVersion: p?.version ?? 0,
    progress: p?.lines ?? order.lines.map(() => ({ quantity: '0', cents: 0 })),
  });
}
async function readNote(actor: Scope, id: string, session?: ClientSession) {
  const row = await stores().notes.findOne(
    { _id: id, 'note.order.warehouseId': actor.warehouseId },
    { session },
  );
  if (!row) throw AppError.notFound('Receipt unavailable at this warehouse.');
  check(row.note.id === id);
  return receipt.parse(row.note);
}
async function independent(actor: Scope, note: Receipt, session?: ClientSession) {
  const rows = await stores()
    .history.find(
      { 'note.id': note.id },
      { session, projection: { actor: 1, person: 1, action: 1, 'note.version': 1 } },
    )
    .sort({ 'note.version': 1 })
    .toArray();
  return (
    rows.length === note.version &&
    rows.every(
      (r, i) =>
        r.note.version === i + 1 &&
        r.actor &&
        r.person &&
        (!['create', 'edit', 'submit', 'post'].includes(r.action) ||
          (r.person !== actor.grant.person && r.actor !== actor.actor)),
    )
  );
}
function visibleNote(actor: Scope, note: Receipt) {
  return actor.actions.includes('costs.read') ? note : quantityReceipt.parse(note);
}
function allowed(s: Scope, n: Receipt, other: boolean) {
  const draft = ['Draft', 'Returned'].includes(n.status);
  return s.actions.filter(
    (a) =>
      ({
        prepare: draft,
        submit: n.status === 'Draft',
        review: other && n.status === 'Submitted',
        post:
          other &&
          n.status === 'Submitted' &&
          s.actions.includes('review') &&
          s.actions.includes('costs.read'),
        reverse: other && n.status === 'Posted',
        read: true,
        'costs.read': true,
        export: true,
        audit: true,
        reconcile:
          s.actions.includes('costs.read') && (n.status === 'Posted' || n.status === 'Reversed'),
      })[a],
  );
}
export async function details(actor: Scope, id: string) {
  const note = await readNote(actor, id);
  return receiptViewDetail.parse({
    note: visibleNote(actor, note),
    actions: allowed(actor, note, await independent(actor, note)),
  });
}
function build(d: ReceiptDraft, src: ReceiptSource) {
  const { order, progress, progressVersion } = src;
  check(
    d.order.orderId === order.id &&
      d.order.warehouseId === order.warehouse.id &&
      d.order.revision === order.revision &&
      d.order.version === order.version &&
      d.progressVersion === progressVersion,
  );
  check(
    d.deliveryDate <= new Date(Date.now() + 10800000).toISOString().slice(0, 10),
    'Delivery date cannot be in the future.',
  );
  const seen = new Set<number>(),
    serials = new Set<string>();
  let total = 0n;
  const lines = d.lines.map((input) => {
    const i = input.lineIndex,
      line = order.lines[i];
    check(line && !seen.has(i), 'Choose each order line once per delivery.');
    seen.add(i);
    for (const s of input.serials) {
      check(!serials.has(s), 'Duplicate serial on this delivery.');
      serials.add(s);
    }
    try {
      const row = receiveLine(line, progress[i]!, input);
      total += BigInt(row.allocatedCents);
      return row;
    } catch (err) {
      throw AppError.badRequest(
        'Line ' +
          (i + 1) +
          ' — ' +
          (err instanceof Error ? err.message : 'Check quantity and tracking.'),
      );
    }
  });
  return {
    ...d,
    lines,
    orderNumber: order.number!,
    supplierId: order.supplier.id,
    supplierName: order.supplier.name,
    warehouseName: order.warehouse.name,
    totalCents: Number(total),
  };
}
async function identities(note: Receipt, session: ClientSession) {
  const ids = note.lines.map((l) => l.itemId);
  const items = await Item.find({ _id: { $in: ids }, isActive: true })
    .session(session)
    .lean();
  for (const line of note.lines) {
    const item = items.find((i) => String(i._id) === line.itemId);
    check(
      item &&
        item.type !== 'SERVICE' &&
        item.baseUnit === line.baseUnit &&
        item.trackSerial === !!line.serials.length &&
        item.trackBatch === !!line.batch,
      'Item inactive or stock identity changed. Check the base unit and tracking.',
    );
  }
  const lock = await Item.updateMany(
    { _id: { $in: ids }, isActive: true },
    { $inc: { __v: 1 } },
    { session, timestamps: false },
  );
  check(lock.modifiedCount === new Set(ids).size);
}
export function draftOf(note: Receipt): ReceiptDraft {
  const { order, progressVersion, deliveryNote, deliveryDate } = note;
  return {
    order,
    progressVersion,
    deliveryNote,
    deliveryDate,
    acceptedOnly: true,
    lines: note.lines.map(({ lineIndex, quantity, batch, serials, inBase }) => ({
      lineIndex,
      quantity,
      batch,
      serials,
      ...(inBase === undefined ? {} : { inBase }),
    })),
  };
}
async function settle(
  note: Receipt,
  actor: Scope,
  src: ReceiptSource,
  undo: boolean,
  session: ClientSession,
) {
  const id = note.order.orderId;
  // A competing PO cancellation writes the same header. The approved order inside never changes.
  check(
    (
      await orderStorage().orders.updateOne(
        { _id: id, 'order.status': 'Approved', 'order.version': note.order.version },
        { $inc: { receiptFence: 1 } },
        { session },
      )
    ).modifiedCount === 1,
  );
  const p: Progress = { _id: id, version: src.progressVersion + 1, lines: src.progress };
  if (undo) {
    const latest = await stores().notes.findOne(
      { 'note.order.orderId': id, 'note.status': 'Posted' },
      { session, sort: { 'note.sequence': -1 } },
    );
    check(latest?._id === note.id, 'A later delivery depends on this receipt.');
    await undoReceiptLines(note, actor.actor, session);
  } else {
    note.sequence = p.version;
    note.postedAt = note.changedAt;
    await postReceiptLines(note, actor.actor, session);
  }
  for (const l of note.lines) {
    const current = p.lines[l.lineIndex]!;
    const after = progressSchema.parse({
      quantity: combineQuantity(l.prior.quantity, l.baseQuantity),
      cents: l.prior.cents + l.allocatedCents,
    });
    check(isDeepStrictEqual(current, undo ? after : l.prior), 'Fulfillment has changed.');
    p.lines[l.lineIndex] = undo ? l.prior : after;
  }
  if (src.progressVersion === 0) await stores().progress.insertOne(p, { session });
  else
    check(
      (
        await stores().progress.replaceOne({ _id: id, version: src.progressVersion }, p, {
          session,
        })
      ).matchedCount === 1,
    );
}
const permission: Record<ReceiptCommand['action'], ReceiptAction> = {
  create: 'prepare',
  edit: 'prepare',
  submit: 'submit',
  return: 'review',
  post: 'post',
  reverse: 'reverse',
};
export async function execute(auth: AuthContext, id: string | undefined, cmd: ReceiptCommand) {
  if ((cmd.action === 'create') !== !id)
    throw AppError.badRequest('Use the matching receipt endpoint.');
  const digest = createHash('sha256')
    .update(JSON.stringify([id, cmd]))
    .digest('hex');
  const store = stores();
  for (let retry = 0; ; retry++) {
    try {
      return await mongoose.connection.transaction(async (session) => {
        const actor = await scope(auth, session);
        const { action, requestId } = cmd;
        const needed = permission[action];
        requireReceipt(
          actor.actions.includes(needed) &&
            (action !== 'post' ||
              (actor.actions.includes('review') && actor.actions.includes('costs.read'))),
        );
        const old = await store.history.findOne({ actor: actor.actor, requestId }, { session });
        if (old) {
          requireReceipt(
            old.person === actor.grant.person &&
              old.note.order.warehouseId === actor.warehouseId &&
              old.grantVersion === actor.grant.version,
          );
          check(old.digest === digest, 'Request already used for different details.');
          return visibleNote(actor, receipt.parse(old.note));
        }
        const prior = id ? await readNote(actor, id, session) : null;
        if (prior) {
          check('version' in cmd && prior.version === cmd.version);
          const current = await store.history.findOne(
            { 'note.id': id, 'note.version': prior.version },
            { session },
          );
          check(
            isDeepStrictEqual(current?.note, prior),
            'Receipt history requires reconciliation.',
          );
          check(
            allowed(actor, prior, true).includes(needed),
            'Action unavailable for this status.',
          );
          if (['post', 'return', 'reverse'].includes(action))
            requireReceipt(await independent(actor, prior, session));
        }
        const stamp = {
          version: (prior?.version ?? 0) + 1,
          changedAt: new Date().toISOString(),
          reason: 'reason' in cmd ? cmd.reason : null,
        };
        let next: Receipt;
        if (cmd.action === 'return') {
          next = { ...prior!, ...stamp, status: 'Returned' };
        } else {
          const d = 'draft' in cmd ? cmd.draft : draftOf(prior!);
          check(
            !prior || isDeepStrictEqual(prior.order, d.order),
            'A receipt cannot switch orders.',
          );
          const src = await source(actor, d.order.orderId, session);
          if (cmd.action === 'reverse') {
            check(
              (await reconcileReceipt(prior!, session)).ok,
              'Reconcile this receipt before reversal.',
            );
            next = { ...prior!, ...stamp, status: 'Reversed' };
            await settle(next, actor, src, true, session);
          } else {
            const terms = build(d, src);
            if (prior && action !== 'edit')
              check(
                isDeepStrictEqual(prior.lines, terms.lines) &&
                  prior.totalCents === terms.totalCents,
              );
            next = receipt.parse({
              ...terms,
              ...stamp,
              id: id ?? String(new Types.ObjectId()),
              number: prior?.number ?? (await nextDocumentNumber('GRN', { session })),
              status: action === 'post' ? 'Posted' : action === 'submit' ? 'Submitted' : 'Draft',
              postedAt: null,
              sequence: null,
            });
            await identities(next, session);
            if (action === 'post') await settle(next, actor, src, false, session);
          }
        }
        const note = receipt.parse(next);
        const row = {
          _id: note.id,
          note,
          noteKey: note.deliveryNote.normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase(),
        };
        if (!prior) await store.notes.insertOne(row, { session });
        else
          check(
            (
              await store.notes.replaceOne({ _id: note.id, 'note.version': prior.version }, row, {
                session,
              })
            ).matchedCount === 1,
          );
        const auditId = new Types.ObjectId();
        await store.history.insertOne(
          {
            actor: actor.actor,
            person: actor.grant.person,
            grantVersion: actor.grant.version,
            requestId,
            digest,
            action,
            note,
            auditId: String(auditId),
          },
          { session },
        );
        await writeAuditLog({
          auditId,
          actorId: actor.actor,
          action: 'receipt.' + action,
          entityType: 'goods_receipt',
          entityId: note.id,
          metadata: { version: note.version, status: note.status, confirmedNet: action === 'post' },
          session,
        });
        return visibleNote(actor, note);
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      if (retry >= 1)
        throw AppError.conflict(
          'Duplicate supplier delivery note, serial number or concurrent posting. Check the saved receipt.',
        );
    }
  }
}
export async function evidence(
  auth: AuthContext,
  id: string,
  kind: 'audit' | 'export' | 'reconcile',
  before?: number,
) {
  return mongoose.connection.transaction(async (session) => {
    const actor = await scope(auth, session);
    requireReceipt(
      actor.actions.includes(kind) &&
        (kind !== 'reconcile' || actor.actions.includes('costs.read')),
    );
    const note = await readNote(actor, id, session);
    const record = await stores().history.findOne(
      { 'note.id': id, 'note.version': note.version },
      { session },
    );
    check(isDeepStrictEqual(record?.note, note), 'Receipt history requires reconciliation.');
    await writeAuditLog({
      actorId: actor.actor,
      action: 'receipt.' + kind,
      entityType: 'goods_receipt',
      entityId: id,
      metadata: { version: note.version },
      session,
    });
    if (kind === 'export') return visibleNote(actor, note);
    if (kind === 'reconcile') return reconcileReceipt(note, session);
    const rows = await stores()
      .history.find(
        { 'note.id': id, ...(before ? { 'note.version': { $lt: before } } : {}) },
        { session },
      )
      .sort({ 'note.version': -1 })
      .limit(11)
      .toArray();
    return {
      entries: rows.slice(0, 10).map(({ action, note, actor: author, auditId }) => ({
        action,
        note: visibleNote(actor, note),
        actor: author,
        auditId,
      })),
      before: rows.length > 10 ? rows[9]!.note.version : null,
    };
  });
}
