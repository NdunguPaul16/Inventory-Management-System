import type { ClientSession, mongo } from 'mongoose';
import { Decimal } from 'decimal.js';
import {
  combineQuantity,
  cumulativeCents,
  type Receipt,
  type PurchaseOrder,
  type LineProgress,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import {
  CostLayer,
  PostingRequest,
  SerialNumber,
  StockMovement,
} from '../inventory/engine/models.js';
import { orderStorage } from '../purchases/storage.js';
import { stores } from './storage.js';
import { isDeepStrictEqual } from 'node:util';
import { reconcileBalancesInSession } from '../inventory/engine/service.js';
import { AuditLog } from '../audit/model.js';
const D = Decimal.clone({ precision: 120 });

// Both the startup check and an operator's detailed reconciliation use the same
// original line positions, conversion factors and cumulative cent targets.
function addPostedLines(
  order: PurchaseOrder | undefined,
  note: Receipt,
  sum: LineProgress[],
  issues: Set<string>,
) {
  for (const l of note.lines) {
    const current = sum[l.lineIndex],
      line = order?.lines[l.lineIndex];
    if (!current || !line) {
      issues.add('Order line missing');
      continue;
    }
    if (
      !isDeepStrictEqual(current, l.prior) ||
      l.itemId !== line.itemId ||
      l.factor !== line.factor ||
      l.netCents !== line.grossCents - line.discountCents ||
      !new D(l.quantity).mul(l.inBase ? 1 : l.factor).eq(l.baseQuantity) ||
      note.order.version !== order?.version
    )
      issues.add('Order terms or delivery sequence differ');
    current.quantity = combineQuantity(current.quantity, l.baseQuantity);
    current.cents += l.allocatedCents;
    if (
      !new D(current.quantity).lte(line.baseQuantity) ||
      current.cents !== cumulativeCents(l.netCents, line.baseQuantity, current.quantity)
    )
      issues.add('Delivery allocations differ');
  }
}

// Startup checks the order/receipt boundary in one committed snapshot. A missing
// extension is safe only when there is no evidence of prior receipt activity.
export async function fulfillmentReady(db: mongo.Db, installed: boolean) {
  const { orders, history: approvals } = orderStorage(db);
  const { notes, progress, history } = stores(db);
  return db.client.withSession((session) =>
    session.withTransaction(
      async () => {
        const fenced = { receiptFence: { $exists: true } };
        const movements = db.collection('stock_movements');
        const receiptTypes = { $in: ['GOODS_RECEIPT', 'GOODS_RECEIPT_REVERSAL'] };
        if (!installed) {
          const opts = { session, projection: { _id: 1 } };
          return (
            !(await orders.findOne(fenced, opts)) &&
            !(await movements.findOne({ 'sourceDoc.type': receiptTypes }, opts)) &&
            !(await db.collection('audit_logs').findOne({ entityType: 'goods_receipt' }, opts))
          );
        }
        const issues = new Set<string>();
        let positions = 0,
          settled = 0,
          movementCount = 0;
        for await (const { _id, order, receiptFence } of orders.find(fenced, { session })) {
          const tally = await progress.findOne({ _id }, { session });
          if (
            !tally ||
            order.id !== _id ||
            !order.approved ||
            !Number.isSafeInteger(receiptFence) ||
            tally.version !== receiptFence ||
            tally.version < 1
          )
            return false;
          const approval = await approvals.findOne(
            { 'order.id': _id, action: 'approve' },
            { session },
          );
          if (
            !approval ||
            !isDeepStrictEqual(approval.order.lines, order.lines) ||
            (order.status === 'Approved' && !isDeepStrictEqual(approval.order, order))
          )
            return false;
          const sum = order.lines.map(() => ({ quantity: '0', cents: 0 }));
          let version = 0;
          const deliveries = notes
            .find(
              {
                'note.order.orderId': _id,
                'note.status': { $in: ['Posted', 'Reversed'] },
              },
              { session },
            )
            .sort({ 'note.sequence': 1 });
          let previousSequence = 0;
          for await (const row of deliveries) {
            const n = row.note;
            if (
              n.id !== row._id ||
              !n.sequence ||
              n.sequence <= previousSequence ||
              n.sequence > tally.version ||
              n.order.version !== approval.order.version ||
              n.order.warehouseId !== order.warehouse.id ||
              n.supplierId !== order.supplier.id ||
              !n.lines.length ||
              !n.postedAt
            )
              return false;
            previousSequence = n.sequence;
            const reversed = n.status === 'Reversed';
            const saved = await history.findOne(
              { 'note.id': n.id, 'note.version': n.version },
              { session },
            );
            if (
              !saved ||
              saved.action !== (reversed ? 'reverse' : 'post') ||
              !isDeepStrictEqual(saved.note, n)
            )
              return false;
            const links = await movements
              .find(
                { 'sourceDoc.type': receiptTypes, 'sourceDoc.id': n.id },
                {
                  session,
                  projection: {
                    'sourceDoc.type': 1,
                    'sourceDoc.lineId': 1,
                    itemId: 1,
                    locationId: 1,
                    totalCost: 1,
                    quantity: 1,
                  },
                },
              )
              .toArray();
            const byId = new Map(links.map((m) => [String(m._id), m]));
            for (const l of n.lines) {
              for (const id of reversed ? [l.movementId, l.reversalId] : [l.movementId]) {
                const m = id && byId.get(id);
                if (
                  !m ||
                  !byId.delete(id) ||
                  m.sourceDoc.type !==
                    (id === l.movementId ? 'GOODS_RECEIPT' : 'GOODS_RECEIPT_REVERSAL') ||
                  m.sourceDoc.lineId !== String(l.lineIndex) ||
                  String(m.itemId) !== l.itemId ||
                  String(m.locationId) !== n.order.warehouseId ||
                  m.totalCost !== l.allocatedCents ||
                  !new D(m.quantity.toString()).eq(l.baseQuantity)
                )
                  return false;
              }
            }
            if (byId.size) return false;
            const events = reversed ? 2 : 1;
            version += events;
            movementCount += events * n.lines.length;
            settled++;
            if (reversed) continue;
            if (order.status !== 'Approved') return false;
            addPostedLines(order, n, sum, issues);
            if (issues.size) return false;
          }
          if (version !== tally.version || !isDeepStrictEqual(sum, tally.lines)) return false;
          positions++;
        }
        return (
          positions === (await progress.countDocuments({}, { session })) &&
          settled ===
            (await notes.countDocuments(
              { 'note.status': { $in: ['Posted', 'Reversed'] } },
              { session },
            )) &&
          movementCount ===
            (await movements.countDocuments({ 'sourceDoc.type': receiptTypes }, { session }))
        );
      },
      { readConcern: { level: 'snapshot' } },
    ),
  );
}

export async function reconcileReceipt(note: Receipt, session: ClientSession) {
  if (!['Posted', 'Reversed'].includes(note.status))
    throw AppError.conflict('Only posted or reversed receipts have ledger evidence.');
  const id = note.order.orderId;
  const parent = await orderStorage().orders.findOne({ _id: id }, { session });
  const tally = await stores().progress.findOne({ _id: id }, { session });
  const issues = new Set<string>();
  const flag = (ok: unknown, issue: string) => {
    if (!ok) issues.add(issue);
  };
  const receipts = await stores()
    .notes.find({ 'note.order.orderId': id, 'note.status': 'Posted' }, { session })
    .sort({ 'note.sequence': 1 })
    .toArray();
  const approved = await orderStorage().history.findOne(
    { 'order.id': id, 'order.version': note.order.version, action: 'approve' },
    { session },
  );
  flag(
    approved &&
      isDeepStrictEqual(approved.order.lines, parent?.order.lines) &&
      approved.order.warehouse.id === note.order.warehouseId &&
      approved.order.supplier.id === note.supplierId,
    'Approval snapshot differs',
  );
  const history = await stores()
    .history.find({ 'note.id': note.id }, { session })
    .sort({ 'note.version': 1 })
    .toArray();
  const audits = await AuditLog.find({
    entityType: 'goods_receipt',
    entityId: note.id,
    _id: { $in: history.map((h) => h.auditId) },
  })
    .session(session)
    .lean();
  flag(
    history.length === note.version &&
      history.every(
        (h, i) =>
          h.note.version === i + 1 &&
          audits.some(
            (a) =>
              String(a._id) === h.auditId &&
              String(a.actorId) === h.actor &&
              a.action === 'receipt.' + h.action,
          ),
      ),
    'Audit trail differs',
  );
  const balances = await reconcileBalancesInSession(session, {
    locationId: note.order.warehouseId,
    itemId: { $in: note.lines.map((l) => l.itemId) },
  });
  flag(!balances.result.differences.length, 'Stock balances differ');
  const sum = parent?.order.lines.map(() => ({ quantity: '0', cents: 0 })) ?? [];
  for (const row of receipts) addPostedLines(parent?.order, row.note, sum, issues);
  flag(
    parent && tally && parent.receiptFence === tally.version && isDeepStrictEqual(sum, tally.lines),
    'Order fulfillment differs',
  );
  const reversed = note.status === 'Reversed';
  const ids = note.lines.map((l) => l.movementId);
  const posted = await PostingRequest.findById('grn:' + note.id + ':post').session(session);
  flag(isDeepStrictEqual(posted?.movementIds.map(String), ids), 'Posting reference differs');
  if (reversed) {
    const reverse = await PostingRequest.findById('grn:' + note.id + ':reverse').session(session);
    flag(
      isDeepStrictEqual(
        reverse?.movementIds.map(String),
        note.lines.map((l) => l.reversalId),
      ),
      'Reversal reference differs',
    );
  }
  flag(
    (await StockMovement.countDocuments({
      'sourceDoc.id': note.id,
      'sourceDoc.type': { $in: ['GOODS_RECEIPT', 'GOODS_RECEIPT_REVERSAL'] },
    }).session(session)) ===
      ids.length * (reversed ? 2 : 1),
    'Movement count differs',
  );
  for (const l of note.lines) {
    const m = await StockMovement.findById(l.movementId).session(session).lean();
    const layer = await CostLayer.findById(l.layerId).session(session).lean();
    flag(
      m &&
        m.direction === 'IN' &&
        m.movementType === 'GRN' &&
        m.sourceDoc.id === note.id &&
        m.sourceDoc.lineId === String(l.lineIndex) &&
        String(m.itemId) === l.itemId &&
        String(m.locationId) === note.order.warehouseId &&
        String(m.layerCreated) === l.layerId &&
        new D(m.quantity.toString()).eq(l.baseQuantity) &&
        m.totalCost === l.allocatedCents,
      'Movement differs',
    );
    if (!layer) {
      issues.add('Missing FIFO layer');
      continue;
    }
    flag(
      layer.valuation === 'extended' &&
        layer.originalValue === l.allocatedCents &&
        new D(layer.originalQty.toString()).eq(l.baseQuantity) &&
        layer.sourceDoc.id === note.id &&
        String(layer.itemId) === l.itemId &&
        String(layer.locationId) === note.order.warehouseId,
      'FIFO basis differs',
    );
    flag((layer.batch ?? null) === l.batch && (m?.batch ?? null) === l.batch, 'Batch differs');
    let qty = new D(layer.remainingQty.toString()),
      amount = BigInt(layer.remainingValue ?? -1);
    const uses = await StockMovement.find({ 'layersConsumed.layerId': layer._id })
      .session(session)
      .lean();
    for (const movement of uses)
      for (const slice of movement.layersConsumed ?? [])
        if (String(slice.layerId) === l.layerId) {
          qty = qty.plus(slice.quantity.toString());
          flag((slice.batch ?? null) === l.batch, 'Consumed batch differs');
          amount += BigInt(slice.totalCost);
        }
    flag(qty.eq(l.baseQuantity) && amount === BigInt(l.allocatedCents), 'FIFO usage differs');
    const used = new D(l.baseQuantity).minus(layer.remainingQty.toString());
    flag(
      used.gte(0) &&
        used.lte(l.baseQuantity) &&
        layer.remainingValue ===
          l.allocatedCents - cumulativeCents(l.allocatedCents, l.baseQuantity, used.toFixed()),
      'FIFO residual differs',
    );
    if (reversed)
      flag(
        uses.length === 1 &&
          String(uses[0]?.reversalOf) === l.movementId &&
          String(uses[0]?._id) === l.reversalId &&
          uses[0]?.totalCost === l.allocatedCents &&
          new D(layer.remainingQty.toString()).isZero(),
        'Reversal differs',
      );
    flag(isDeepStrictEqual(m?.serialNumbers, l.serials), 'Serial evidence differs');
    if (l.serials.length) {
      const serials = await SerialNumber.find({ serialNo: { $in: l.serials }, itemId: l.itemId })
        .session(session)
        .lean();
      flag(serials.length === l.serials.length, 'Missing serial records');
      const recent = await StockMovement.find({
        _id: { $in: serials.map((s) => s.lastMovementId) },
      })
        .session(session)
        .lean();
      for (const s of serials) {
        const last = recent.find((x) => x._id.equals(s.lastMovementId));
        flag(
          last &&
            last.serialNumbers.includes(s.serialNo) &&
            last.itemId.equals(s.itemId) &&
            last.locationId.equals(s.locationId) &&
            (last.direction === 'IN' ? 'IN_STOCK' : 'ISSUED') === s.status,
          'Serial state differs',
        );
      }
    }
  }
  return { ok: issues.size === 0, issues: [...issues], checkedLines: note.lines.length };
}
