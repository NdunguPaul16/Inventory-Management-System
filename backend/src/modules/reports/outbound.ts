import mongoose, { type ClientSession } from 'mongoose';
import {
  orderDocument,
  postedDelivery,
  returnRecord,
  type ReportQuery,
  type ReportRow,
} from '@ims/shared';
import { requireOrders } from '../sales/order-store.js';
import { requireIssues } from '../sales/issue-store.js';
import { corrections, kind, remainingFor } from '../sales/correction-store.js';
import { eventsFor, returnsKind } from '../sales/return-ledger.js';
import { deliveryState } from '../sales/picking.js';
import { gross } from '../sales/margin.js';
import { digest } from '../customers/directory.js';
import { StockMovement, CostLayer } from '../inventory/engine/models.js';
import { reconcileBalancesInSession } from '../inventory/engine/service.js';
import { bounded, cap, check, decimal, group, dated } from './common.js';
import type { Access } from './access.js';

type Line = { sku: string; name: string; baseUnit: string; unit: string; factor: string };
const item = (l: Line) => ({ sku: l.sku, name: l.name, unit: l.baseUnit });
const conversion = (l: Line) => '1 ' + l.unit + ' = ' + l.factor + ' ' + l.baseUnit;
const tracking = (l: { serials: string[]; batches: { batch: string; quantity: string }[] }) =>
  [...l.serials, ...l.batches.map((x) => x.batch + ' × ' + x.quantity)].join(' · ');

async function returnRows(q: ReportQuery, a: Access, session: ClientSession) {
  const db = mongoose.connection.db!;
  const sites = a.options.find((o) => o.kind === q.kind)!.sites.map((s) => s.id);
  const events = bounded(
    await eventsFor(db)
      .find(
        { kind: returnsKind, 'record.destination.id': q.site, 'record.origin.id': { $in: sites } },
        { session },
      )
      .sort({ sequence: 1 })
      .limit(cap + 1)
      .toArray(),
  );
  const latest = new Map<string, (typeof events)[number]>(),
    received = new Map<string, string>();
  const notes = new Map(
    (
      await (
        await requireIssues(db)
      )
        .find(
          { _id: { $in: events.map((e) => e.deliveryId) }, warehouseId: { $in: sites } },
          { session },
        )
        .toArray()
    ).map((d) => [d._id, d]),
  );
  for (const e of events) {
    const { seal, ...entry } = e,
      r = returnRecord.parse(e.record),
      dn = notes.get(e.deliveryId);
    const prev = latest.get(r.reference);
    check(
      digest(entry) === seal &&
        dn &&
        dn.warehouseId === r.origin.id &&
        dn.note.number === r.number &&
        dn.note.content.number === r.order &&
        dn.note.content.customer.customerNo === r.customer.customerNo &&
        r.revision === (prev?.record.revision ?? 0) + 1 &&
        (!prev || prev.seal === e.prior),
    );
    if (r.status === 'Received') received.set(r.reference, r.at);
    latest.set(r.reference, e);
  }
  const rows: ReportRow[] = [];
  for (const { record: r } of latest.values()) {
    for (const l of r.lines) {
      const n = decimal(l.received ?? '0'),
        posted = r.status === 'Posted',
        c = l.condition;
      const restocked = posted ? c!.restock : '0';
      const held = n.minus(restocked);
      check(held.gte(0));
      if (q.kind === 'custody' && held.isZero()) continue;
      rows.push({
        ...item(l),
        ref: r.reference + ' · ' + l.row,
        status: r.status,
        at: r.at,
        party: r.customer.customerNo + ' · ' + r.customer.name,
        tracking: [l.serial, l.batch].filter(Boolean).join(' · '),
        detail: [
          r.number,
          r.order,
          r.origin.name + ' → ' + r.destination.name,
          conversion(l),
          'Revision ' + r.revision,
          received.has(r.reference) ? 'Custody ' + received.get(r.reference) : '',
          c ? 'Inspected saleable ' + c.restock + ' ' + l.baseUnit : '',
          ...r.movements.filter((m) => m.line === l.line).map((m) => m.reference),
        ]
          .filter(Boolean)
          .join(' · '),
        amounts: {
          requested: l.requested,
          received: n.toFixed(),
          restocked,
          quarantine: c?.quarantine ?? '0',
          damaged: c?.damaged ?? '0',
          held: held.toFixed(),
        },
      });
    }
  }
  return rows;
}

export async function outbound(
  q: ReportQuery,
  a: Access,
  session: ClientSession,
): Promise<ReportRow[]> {
  if (q.kind === 'returns' || q.kind === 'custody') return returnRows(q, a, session);
  const db = mongoose.connection.db!,
    orders = await requireOrders(db),
    issues = await requireIssues(db);
  const own = q.kind === 'orders' || q.kind === 'margin';
  const sales = bounded(
    await orders
      .find(
        {
          'document.warehouseId': q.site,
          'document.status': 'Confirmed',
          ...(own && { creator: a.id, person: a.person }),
          ...((own || q.kind === 'sales') && dated('document.confirmedAt', q)),
        },
        { session },
      )
      .limit(cap + 1)
      .toArray(),
  );
  const ids = sales.map((o) => o._id);
  const notes = bounded(
    await issues
      .find({ orderId: { $in: ids }, warehouseId: q.site }, { session })
      .sort({ 'note.version': 1 })
      .limit(cap + 1)
      .toArray(),
  );
  const byOrder = group(notes, (x) => x.orderId);
  const changes = bounded(
    await corrections(db)
      .find(
        { kind, orderId: { $in: ids }, warehouseId: q.site, 'record.status': 'Posted' },
        { session },
      )
      .sort({ sequence: 1 })
      .limit(cap + 1)
      .toArray(),
  );
  const byDelivery = group(changes, (e) => e.deliveryId);
  const financial = q.kind === 'costs' || q.kind === 'margin';
  const sites = a.options.find((o) => o.kind === q.kind)!.sites.map((s) => s.id);
  const events = financial
    ? bounded(
        await eventsFor(db)
          .find(
            {
              kind: returnsKind,
              ...(own
                ? { deliveryId: { $in: notes.map((n) => n._id) } }
                : {
                    'record.destination.id': q.site,
                    'record.origin.id': { $in: sites },
                    'record.status': 'Posted',
                  }),
            },
            { session },
          )
          .limit(cap + 1)
          .toArray(),
      )
    : [];
  const sources = [...notes, ...changes, ...(own ? [] : events)].map((e) => e._id);
  const movementRows = financial
    ? bounded(
        await StockMovement.find({
          locationId: q.site,
          'sourceDoc.id': { $in: sources },
          'sourceDoc.type': { $in: ['SALES_DELIVERY', 'DELIVERY_REVERSAL', 'CUSTOMER_RETURN'] },
        })
          .limit(cap + 1)
          .session(session)
          .lean(),
      )
    : [];
  const movements = new Map(movementRows.map((m) => [m.movementNo, m]));
  const incoming = movementRows.filter((m) => m.direction === 'IN');
  const restored = new Map(
    (incoming.length
      ? await CostLayer.find({
          _id: {
            $in: incoming.map((m) => {
              check(m.layerCreated);
              return m.layerCreated;
            }),
          },
          locationId: q.site,
        })
          .session(session)
          .lean()
      : []
    ).map((l) => [String(l._id), l]),
  );
  function verifyRestoration(reference: string, number: string, source: string, line: number) {
    const m = movements.get(reference),
      l = restored.get(String(m?.layerCreated));
    check(
      m &&
        l &&
        m.sourceDoc.number === number &&
        Number(m.sourceDoc.lineId) === line &&
        l.sourceDoc.number === number &&
        l.itemId.equals(m.itemId) &&
        l.batch === m.batch &&
        l.originalValue === m.totalCost &&
        decimal(l.originalQty).eq(decimal(m.quantity)) &&
        String(l.createdFromLayerId) === source,
    );
  }
  if (financial) {
    check(
      movements.size ===
        notes.reduce((n, d) => n + d.note.movements.length, 0) +
          changes.reduce((n, d) => n + d.record.movements.length, 0) +
          (own ? 0 : events.reduce((n, d) => n + d.record.movements.length, 0)),
    );
    const reconciliation = await reconcileBalancesInSession(session, {
      locationId: q.site,
      itemId: { $in: [...new Set(movementRows.map((m) => String(m.itemId)))] },
    });
    check(!reconciliation.result.differences.length);
  }
  const rows: ReportRow[] = [];
  const returned = new Set<string>();
  if (financial) {
    for (const { seal, ...event } of events) {
      check(seal === digest(event));
      const r = event.record;
      for (const l of r.lines) returned.add(r.order + '/' + l.line);
      if (!own)
        for (const [i, ref] of r.movements.entries()) {
          const m = movements.get(ref.reference),
            allocation = event.allocations[i],
            l = r.lines.find((l) => l.line === ref.line);
          check(
            m &&
              l &&
              m.sourceDoc.id === event._id &&
              m.direction === 'IN' &&
              m.movementType === 'SALE_RETURN' &&
              m.totalCost === allocation?.cents &&
              decimal(m.quantity).eq(ref.quantity),
          );
          verifyRestoration(ref.reference, r.reference, allocation.source, ref.line);
          rows.push({
            ...item(l),
            ref: m.movementNo,
            at: r.at,
            status: 'Return restored',
            party: r.customer.name,
            amounts: { restocked: ref.quantity },
            money: { restoredCost: m.totalCost },
            detail: [r.reference, r.number, r.order, allocation.issue].join(' · '),
          });
        }
    }
  }
  let matched = 0;
  for (const order of sales) {
    const d = orderDocument.parse(order.document),
      party = d.customer.customerNo + ' · ' + d.customer.name;
    const completed = d.lines.map(() => decimal('0')),
      costs = d.lines.map(() => 0n);
    for (const note of byOrder.get(order._id) ?? []) {
      const dn = postedDelivery.parse(note.note);
      check(
        dn.content.id === order._id &&
          dn.content.number === d.number &&
          dn.content.customer.customerNo === d.customer.customerNo &&
          dn.content.lines.length === d.lines.length,
      );
      const reversals = byDelivery.get(note._id) ?? [];
      matched += reversals.length;
      const net = remainingFor(dn, reversals);
      for (const [i, l] of dn.content.lines.entries()) {
        const original = d.lines[i]!;
        check(
          l.line === i + 1 &&
            original.factor === l.factor &&
            original.baseUnit === l.baseUnit &&
            original.sku === l.sku &&
            decimal(l.planned).times(l.factor).eq(l.plannedBase),
        );
        completed[i] = completed[i]!.plus(net[i]!.base);
        if (decimal(l.plannedBase).isZero()) continue;
        const moveIndex = dn.movements.findIndex((m) => m.line === l.line);
        const ref = dn.movements[moveIndex];
        check(ref && decimal(ref.quantity).eq(l.plannedBase));
        const base = {
          ...item(l),
          party,
          at: dn.postedAt,
          detail: [d.number, dn.number, ref.reference, conversion(l)].join(' · '),
        };
        if (q.kind === 'deliveries')
          rows.push({
            ...base,
            ref: dn.number + ' · ' + l.line,
            status: 'Posted',
            tracking: tracking(l),
            amounts: { issued: l.plannedBase },
          });
        if (financial) {
          const m = movements.get(ref.reference);
          check(
            m &&
              m.sourceDoc.id === note._id &&
              m.sourceDoc.number === dn.number &&
              m.sourceDoc.lineId === String(l.line) &&
              m.movementType === 'SALE' &&
              m.direction === 'OUT' &&
              decimal(m.quantity).eq(ref.quantity) &&
              m.totalCost === note.costs[moveIndex] &&
              m.layersConsumed?.length &&
              m.layersConsumed.reduce((n, v) => n + BigInt(v.totalCost), 0n) ===
                BigInt(m.totalCost) &&
              m.layersConsumed
                .reduce((n, v) => n.plus(decimal(v.quantity)), decimal('0'))
                .eq(ref.quantity),
          );
          costs[i] = costs[i]! + BigInt(m.totalCost);
          if (!own)
            rows.push({
              ...base,
              ref: m.movementNo,
              status: 'Issued',
              amounts: { issued: ref.quantity },
              money: { issuedCost: m.totalCost },
            });
        }
      }
      for (const e of reversals) {
        const r = e.record;
        check(r.number === dn.number && r.version === dn.version && r.order === d.number);
        for (const l of r.lines) {
          const src = dn.content.lines[l.line - 1];
          check(src && l.sku === src.sku && src.factor === l.factor && l.baseUnit === src.baseUnit);
          if (q.kind === 'corrections')
            rows.push({
              ...item(l),
              ref: r.reference + ' · ' + l.line,
              party,
              status: 'Corrected',
              at: r.at,
              tracking: tracking(l),
              detail: [d.number, r.number, l.original, conversion(l)].join(' · '),
              amounts: { corrected: l.restore },
            });
        }
        if (financial)
          for (const [i, ref] of r.movements.entries()) {
            const m = movements.get(ref.reference),
              l = r.lines.find((x) => x.line === ref.line);
            check(
              m &&
                l &&
                m.sourceDoc.id === e._id &&
                m.direction === 'IN' &&
                m.movementType === 'SALE_REVERSAL' &&
                m.totalCost === e.allocations[i]?.cents &&
                decimal(m.quantity).eq(ref.quantity) &&
                m.reversalOf?.equals(movements.get(l.original)?._id),
            );
            verifyRestoration(ref.reference, r.reference, e.allocations[i]!.source, ref.line);
            costs[ref.line - 1] = costs[ref.line - 1]! - BigInt(m.totalCost);
            if (!own)
              rows.push({
                ...item(l),
                ref: m.movementNo,
                party,
                status: 'Correction restored',
                at: r.at,
                amounts: { corrected: ref.quantity },
                money: { restoredCost: m.totalCost },
                detail: [r.reference, d.number, r.number, l.original].join(' · '),
              });
          }
      }
    }
    const progress = deliveryState(
      d.lines.map((l) => l.baseQuantity),
      completed.map((n) => n.toFixed()),
    );
    if (['sales', 'orders', 'margin'].includes(q.kind))
      for (const [i, l] of d.lines.entries()) {
        const status = progress.progress,
          line = progress.lines[i]!;
        const base = {
          ...item(l),
          party,
          ref: d.number + ' · ' + (i + 1),
          at: d.confirmedAt,
          status,
          detail: d.draftNumber + ' · ' + l.quantity + ' ' + l.unit + ' × ' + l.factor,
        };
        const tax = d.assessment.lines[i];
        check(
          tax && tax.netCents === l.totalCents && tax.grossCents === tax.netCents + tax.taxCents,
        );
        if (q.kind === 'margin') {
          if (line.outstanding !== '0' || returned.has(d.number + '/' + (i + 1)) || !tax.netCents)
            continue;
          const g = gross(tax.netCents, Number(costs[i]), 0);
          rows.push({
            ...base,
            margin: g.margin,
            status: 'Provisional',
            amounts: { completed: line.delivered! },
            money: { net: g.netCents, cost: g.costCents, profit: g.profitCents },
          });
        } else
          rows.push({
            ...base,
            amounts: {
              ordered: l.baseQuantity,
              completed: line.delivered!,
              outstanding: line.outstanding,
            },
            ...(own && { money: { net: tax.netCents, tax: tax.taxCents, gross: tax.grossCents } }),
          });
      }
  }
  check(matched === changes.length);
  return rows;
}
