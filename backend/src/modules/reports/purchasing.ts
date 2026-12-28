import { isDeepStrictEqual } from 'node:util';
import type { ClientSession } from 'mongoose';
import {
  summarizeDelivery,
  combineQuantity,
  cumulativeCents,
  type ReportQuery,
  type ReportRow,
} from '@ims/shared';
import { orderStorage } from '../purchases/storage.js';
import { inspectReceiving, stores } from '../receiving/storage.js';
import { StockMovement } from '../inventory/engine/models.js';
import { cap, check, bounded, decimal, group, dated } from './common.js';
import type { Access } from './access.js';
import mongoose from 'mongoose';

export async function purchasing(
  q: ReportQuery,
  a: Access,
  session: ClientSession,
): Promise<ReportRow[]> {
  check((await inspectReceiving(mongoose.connection.db!)) === 'ready');
  const { orders, history } = orderStorage(),
    { progress, notes } = stores();
  const site = {
    'order.warehouse.id': q.site,
    ...(q.kind === 'purchases' && dated('order.approved.at', q)),
  };
  const rows = bounded(
    await orders
      .find({ ...site, 'order.status': 'Approved' }, { session })
      .limit(cap + 1)
      .toArray(),
  );
  const ids = rows.map((o) => o._id);
  const approvals = bounded(
    await history
      .find({ ...site, action: 'approve', 'order.id': { $in: ids } }, { session })
      .limit(cap + 1)
      .toArray(),
  );
  const approved = new Map(approvals.map((x) => [x.order.id + '/' + x.order.version, x.order]));
  const positions = new Map(
    (await progress.find({ _id: { $in: ids } }, { session }).toArray()).map((x) => [x._id, x]),
  );
  const receipts = bounded(
    await notes
      .find(
        {
          'note.order.warehouseId': q.site,
          'note.status': { $in: ['Posted', 'Reversed'] },
          'note.order.orderId': { $in: ids },
        },
        { session },
      )
      .sort({ 'note.sequence': 1 })
      .limit(cap + 1)
      .toArray(),
  );
  const byOrder = group(receipts, (x) => x.note.order.orderId);
  const moves = bounded(
    await StockMovement.find({
      locationId: q.site,
      'sourceDoc.id': { $in: receipts.map((r) => r._id) },
      'sourceDoc.type': { $in: ['GOODS_RECEIPT', 'GOODS_RECEIPT_REVERSAL'] },
    })
      .limit(cap + 1)
      .session(session)
      .lean(),
  );
  const byId = new Map(moves.map((m) => [String(m._id), m]));
  const result: ReportRow[] = [];
  for (const { _id, order: o, receiptFence } of rows) {
    const tally = positions.get(_id);
    check(
      o.approved &&
        o.number &&
        o.id === _id &&
        isDeepStrictEqual(approved.get(_id + '/' + o.version), o) &&
        (tally?.version ?? 0) === (receiptFence ?? 0),
    );
    const net = o.lines.map(() => ({ quantity: '0', cents: 0 }));
    for (const { note: n } of byOrder.get(_id) ?? []) {
      check(
        n.postedAt &&
          n.orderNumber === o.number &&
          n.supplierId === o.supplier.id &&
          n.order.version === o.version &&
          n.order.revision === o.revision,
      );
      for (const l of n.lines) {
        const line = o.lines[l.lineIndex],
          sum = net[l.lineIndex],
          m = byId.get(l.movementId ?? '');
        check(
          sum &&
            line &&
            l.itemId === line.itemId &&
            l.factor === line.factor &&
            l.baseUnit === line.baseUnit &&
            decimal(l.quantity)
              .times(l.inBase ? '1' : l.factor)
              .eq(l.baseQuantity) &&
            m &&
            m.sourceDoc.id === n.id &&
            m.sourceDoc.lineId === String(l.lineIndex) &&
            m.direction === 'IN' &&
            m.movementType === 'GRN' &&
            String(m.itemId) === l.itemId &&
            decimal(m.quantity).eq(l.baseQuantity) &&
            m.totalCost === l.allocatedCents,
        );
        const reversed = n.status === 'Reversed';
        if (reversed) {
          const back = byId.get(l.reversalId ?? '');
          check(
            back &&
              back.sourceDoc.id === n.id &&
              back.direction === 'OUT' &&
              String(back.itemId) === l.itemId &&
              decimal(back.quantity).eq(l.baseQuantity) &&
              back.totalCost === m.totalCost,
          );
        } else {
          check(isDeepStrictEqual(sum, l.prior));
          sum.quantity = combineQuantity(sum.quantity, l.baseQuantity);
          sum.cents += l.allocatedCents;
          check(
            sum.cents ===
              cumulativeCents(
                line.grossCents - line.discountCents,
                line.baseQuantity,
                sum.quantity,
              ),
          );
        }
        if (q.kind === 'receipts')
          result.push({
            ref: n.number + ' · ' + (l.lineIndex + 1),
            at: n.postedAt,
            status: n.status,
            party: n.supplierName,
            sku: l.sku,
            name: l.name,
            unit: l.baseUnit,
            detail:
              o.number +
              ' · ' +
              n.deliveryNote +
              ' · ' +
              m.movementNo +
              ' · 1 ' +
              l.unit +
              ' = ' +
              l.factor +
              ' ' +
              l.baseUnit +
              (reversed ? ' · Reversed ' + n.changedAt : ''),
            tracking: [l.batch, ...l.serials].filter(Boolean).join(' · '),
            amounts: reversed ? { reversed: l.baseQuantity } : { received: l.baseQuantity },
            ...(a.receiptCosts && {
              money: reversed ? { reversal: l.allocatedCents } : { receipt: l.allocatedCents },
            }),
          });
      }
    }
    check(tally ? isDeepStrictEqual(tally.lines, net) : !byOrder.has(_id));
    const summary = summarizeDelivery(o.lines, net);
    if (q.kind === 'purchases')
      for (const [i, l] of o.lines.entries()) {
        result.push({
          ref: o.number + ' · ' + (i + 1),
          status: summary.status,
          party: o.supplier.name,
          at: o.approved.at,
          sku: l.sku,
          name: l.name,
          unit: l.baseUnit,
          detail:
            'Approved v' +
            o.version +
            ' · Due ' +
            o.expectedDate +
            ' · ' +
            l.quantity +
            ' ' +
            l.unit +
            ' × ' +
            l.factor,
          amounts: {
            ordered: l.baseQuantity,
            completed: net[i]!.quantity,
            outstanding: summary.lines[i]!.outstanding,
          },
          ...(a.orderTerms && { money: { purchase: l.totalCents } }),
        });
      }
  }
  return result;
}
