import type { ClientSession } from 'mongoose';
import { checkPreparationTax, type CloseRow, type CloseTask, type CreditRecord } from '@ims/shared';
import { invoiceEvidence } from '../sales/invoice-check.js';
import { remainingFor } from '../sales/correction-store.js';
import { SaleQuantity as Q } from '../sales/warehouses.js';
import {
  auditedAllocations,
  reconcileAllocations,
  simulationReader,
} from '../sales/invoice-simulation.js';
import { issueLedger } from '../sales/invoice-document.js';
import { accepted, replayInvoices } from '../sales/invoice-issuance.js';
import { creditLedger } from '../sales/credit-notes.js';
import { evidence, reconcile } from '../sales/credit-evidence.js';
import { type Authority, type ReviewContext } from '../sales/review-access.js';
import { requireOrders, type StoredOrder } from '../sales/order-store.js';
import { eventStore } from '../sales/review-trial.js';
import { check } from './common.js';

export function cents(n: bigint) {
  const value = Number(n);
  check(Number.isSafeInteger(value));
  return value;
}
export async function dayOrder(
  ctx: ReviewContext,
  s: ClientSession,
  actor: Authority,
  order: StoredOrder,
  sites: string[],
  start: number,
  end: number,
  unique: (key: string) => void,
) {
  const doc = order.document;
  // Conceal the complete order before checking amounts, even when a grant overlaps roles.
  const db = ctx.trial.db;
  if (
    await db.collection(eventStore).findOne(
      {
        kind: 'invoice-simulation',
        orderId: order._id,
        $or: [{ 'prepared.id': actor.id }, { 'prepared.person': actor.person }],
      },
      { session: s, projection: { _id: 1 } },
    )
  )
    return;
  const physical = await invoiceEvidence(ctx, order, sites, s);
  const allocations = await auditedAllocations(ctx, order._id, s);
  const { entries, invoices } = await issueLedger(
    ctx,
    s,
    order._id,
    reconcileAllocations(order, allocations).active,
  );
  const credits = new Map<
    string,
    { history: CreditRecord[]; mapping: number[]; hold: string | null }
  >();
  const orders = await requireOrders(ctx.trial.db);
  for (const [reference, invoice] of invoices) {
    if (!accepted(invoice)) continue;
    const state = await simulationReader(ctx, orders, { reference })(s);
    check(state.actor.stamp === actor.stamp && state.order._id === order._id);
    const ev = evidence(ctx, state);
    const { history } = await creditLedger(ctx, s, reference, invoice.number);
    const { hold } = reconcile(
      ev,
      history.filter((r) => r.status === 'Accepted'),
    );
    check(history.every((r) => Date.parse(r.at) >= Date.parse(invoice.history.at(-1)!.at)));
    credits.set(reference, { history, mapping: ev.doc.lines.map((l) => l.line - 1), hold });
  }
  check(
    !(await ctx.trial.db
      .collection(eventStore)
      .findOne(
        { kind: 'invoice-credit', orderId: order._id, source: { $nin: [...credits.keys()] } },
        { session: s },
      )),
  );
  // Replay the same validated streams at both boundaries. Each task keeps its source key
  // so replacing yesterday's claim with today's does not make the new task a carry-over.
  function projection(stop: number) {
    const before = (at: string) => Date.parse(at) < stop;
    const tasks = new Map<CloseTask, Set<string>>();
    function flag(task: CloseTask, key: string) {
      const set = tasks.get(task) ?? new Set<string>();
      set.add(key);
      tasks.set(task, set);
    }
    const row: CloseRow = {
      order: doc.number,
      customer: doc.customer.customerNo + ' · ' + doc.customer.name,
      events: [],
      warnings: [],
      tasks: [],
      carried: [],
      activity: false,
      invoiceCents: 0,
      creditCents: 0,
      netCents: 0,
      lines: doc.lines.map((l) => ({
        sku: l.sku,
        unit: l.baseUnit,
        selling: l.unit,
        factor: l.factor,
        unitCents: l.unitCents,
        ordered: l.baseQuantity,
        issued: '0',
        handed: '0',
        outstanding: l.baseQuantity,
        billed: '0',
        unbilled: '0',
        restocked: '0',
        credited: '0',
        awaiting: '0',
      })),
    };
    if (!before(doc.confirmedAt)) return { tasks, row };
    function warn(message: string, key: string) {
      flag('difference', key);
      if (!row.warnings.includes(message)) row.warnings.push(message);
    }
    function log(
      at: string,
      ref: string,
      action: string,
      money?: { netCents: number; taxCents: number },
    ) {
      if (Date.parse(at) >= start) row.activity = true;
      row.events.push({
        at,
        ref,
        action,
        ...(money && { net: money.netCents, tax: money.taxCents }),
      });
    }
    log(doc.confirmedAt, doc.number, 'Order confirmed', doc.assessment);
    for (const claim of physical.claims.filter((c) => before(c.at))) {
      warn(
        'Earlier billing evidence needs independent reconciliation. Do not issue again.',
        claim.reference,
      );
      if (claim.state !== 'issued') flag('lookup', claim.reference);
    }
    const payment = physical.result.data.external?.firstPaymentAt;
    if (payment && before(payment))
      warn('Check the earlier payment and supply timing separately.', doc.number);
    const add = (a: string, b: string) => new Q(a).plus(b).toFixed();
    const sub = (a: string, b: string) => {
      const n = new Q(a).minus(b);
      check(n.gte(0));
      return n.toFixed();
    };
    const { deliveries } = physical.result.data;
    for (const [i, p] of physical.list.entries()) {
      const n = p.note;
      if (!before(n.postedAt)) continue;
      log(n.postedAt, n.number, 'Issued');
      const prior = physical.changes.filter((c) => c.deliveryId === p._id && before(c.record.at));
      for (const { record: r } of prior) log(r.at, r.reference, 'Correction · ' + r.status);
      if (['Pending', 'Approved'].includes(prior.at(-1)?.record.status ?? ''))
        warn('Check the pending delivery correction.', n.number);
      const at = deliveries[i]!.handedOverAt;
      const handed = at && before(at);
      if (handed) log(at, n.number, 'Handed over');
      for (const part of remainingFor(n, prior)) {
        const line = row.lines[part.line - 1]!;
        line.issued = add(line.issued, part.base);
        if (handed) line.handed = add(line.handed, part.base);
        else if (new Q(part.base).gt(0)) flag('handover', n.number);
      }
    }
    const claims = new Map<string, string[]>();
    const returns = physical.returnEvents.map((e) => e.record).filter((r) => before(r.at));
    for (const r of returns)
      log(r.at, r.reference, 'Return · ' + r.status + ' · ' + r.destination.name);
    for (const [key, r] of new Map(returns.map((r) => [r.reference, r]))) {
      if (r.status === 'Rejected') continue;
      if (r.status !== 'Posted') {
        flag('inspection', key);
        continue;
      }
      const available = doc.lines.map(() => '0');
      for (const part of r.lines) {
        const i = part.line - 1,
          v = part.condition!,
          line = row.lines[i]!;
        line.restocked = add(line.restocked, v.restock);
        available[i] = add(available[i]!, v.restock);
        if (new Q(v.quarantine).plus(v.damaged).gt(0)) flag('inspection', key);
      }
      claims.set(key, available);
    }
    const events = allocations.filter((e) => before(e.record.at));
    const { active } = reconcileAllocations(order, events);
    const docs = entries.filter((e) => before(e.at));
    const trial = replayInvoices(docs, active);
    for (const { record: r } of events) log(r.at, r.reference, 'Invoice draft · ' + r.status);
    for (const e of docs) if (e.result) log(e.at, e.source, 'Document check · ' + e.result.state);
    for (const { record: r } of active) {
      const key = r.reference,
        invoice = trial.get(key);
      if (!checkPreparationTax(doc, r).matches)
        warn('Price or tax allocation differs from the approved terms.', key);
      if (!invoice) {
        flag(r.status === 'Pending' ? 'approval' : 'issue', key);
        if (r.expiresAt && before(r.expiresAt))
          warn('Invoice review expired. Recheck before continuing.', key);
        const status = docs.filter((e) => e.source === key && e.result).at(-1)?.result?.state;
        if (status && status !== 'matched') flag('lookup', key);
        continue;
      }
      if (stop === end) unique(invoice.number);
      for (const h of invoice.history)
        log(
          h.at,
          invoice.number,
          'Invoice · ' + h.state,
          h.state === 'accepted' ? r.totals : undefined,
        );
      if (!accepted(invoice)) {
        flag('lookup', key);
        continue;
      }
      const at = invoice.history.at(-1)!.at;
      if (Date.parse(at) >= start)
        row.invoiceCents = cents(BigInt(row.invoiceCents) + BigInt(r.totals.grossCents));
      r.lines.forEach((v, i) => {
        const l = row.lines[i]!;
        l.billed = add(l.billed, v.base);
      });
      const ledger = credits.get(key)!;
      if (
        ledger.hold &&
        stop === end &&
        returns.length === physical.returnEvents.length &&
        events.length === allocations.length
      )
        warn(
          'Current source check requires independent review. Keep the historical amount unchanged.',
          key,
        );
      const notes = ledger.history.filter((n) => before(n.at));
      for (const n of notes)
        log(
          n.at,
          n.number ?? n.reference,
          'Credit · ' + n.status + ' · ' + n.source,
          n.status === 'Accepted' ? n.totals : undefined,
        );
      for (const [ref, n] of new Map(notes.map((n) => [n.reference, n]))) {
        if (n.number && stop === end) unique(n.number);
        if (n.status === 'Rejected' || n.status === 'Withdrawn') continue;
        if (n.status !== 'Accepted') {
          flag(n.number ? 'recovery' : n.status === 'Approved' ? 'release' : 'credit', ref);
          if (!n.number && n.expiresAt && before(n.expiresAt))
            warn('Credit approval expired.', ref);
          continue;
        }
        if (Date.parse(n.at) >= start)
          row.creditCents = cents(BigInt(row.creditCents) + BigInt(n.totals.grossCents));
        n.lines.forEach((v, i) => {
          const j = ledger.mapping[i]!,
            l = row.lines[j]!;
          l.credited = add(l.credited, v.base);
          const claim = claims.get(n.source);
          if (claim) claim[j] = sub(claim[j]!, v.base);
          else check(n.source.startsWith('ERR-'));
        });
      }
    }
    for (const [key, parts] of claims)
      parts.forEach((v, i) => {
        const l = row.lines[i]!;
        l.awaiting = add(l.awaiting, v);
        if (new Q(v).gt(0)) flag('returns', key);
      });
    row.lines.forEach((l, i) => {
      l.outstanding = sub(l.ordered, l.issued);
      l.unbilled = sub(l.handed, l.billed);
      if (new Q(l.outstanding).gt(0)) flag('deliveries', String(i));
      if (new Q(l.unbilled).gt(0)) flag('billing', String(i));
      if (new Q(l.awaiting).gt(sub(l.billed, l.credited)))
        warn('Return exceeds remaining billed quantity. Check attribution.', String(i));
    });
    row.events.sort((a, b) => a.at.localeCompare(b.at));
    row.netCents = row.invoiceCents - row.creditCents;
    row.tasks = [...tasks.keys()];
    return { row, tasks };
  }
  const opening = projection(start),
    { row, tasks } = projection(end);
  row.carried = row.tasks.filter((k) =>
    [...tasks.get(k)!].some((ref) => opening.tasks.get(k)?.has(ref)),
  );
  return row;
}
