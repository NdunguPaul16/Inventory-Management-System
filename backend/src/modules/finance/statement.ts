import {
  ageingBands,
  ageInDays,
  pricingDay,
  reportRange,
  totalCents,
  type AllocationLine,
  type ReceiptPlan,
  type StatementRow,
} from '@ims/shared';
import { verify, type Source } from './commercial.js';
import type { Entry } from './journal.js';

export function validatePlan(rows: StatementRow[], plan: ReceiptPlan) {
  const get = (number: string) => rows.find((r) => r.number === number);
  if (plan.kind === 'reverse') {
    const paid = get(plan.source);
    verify(paid && paid.type === 'Receipt' && !paid.reversed);
    return;
  }
  let available: number;
  let only: string | null = null;
  if (plan.kind === 'receipt') {
    available = plan.amountCents;
    if (plan.corrects) verify(get(plan.corrects)?.reversed);
  } else {
    const src = get(plan.source);
    verify(src && !src.reversed && src.type !== 'Invoice');
    available = src.remaining;
    only = src.invoice;
  }
  for (const split of plan.splits) {
    const invoice = get(split.invoice);
    verify(
      invoice?.type === 'Invoice' &&
        (!only || only === invoice.number) &&
        split.cents <= invoice.remaining &&
        split.cents <= available,
    );
    available -= split.cents;
  }
}

// Project originals and applications separately. Clearing an advance never creates new money.
export function project(
  documents: Source[],
  history: Entry[],
  allocations: AllocationLine[],
  day: string,
) {
  const end = reportRange(day, day).$lt!.toISOString();
  const rows: StatementRow[] = [];
  const add = (r: StatementRow) => {
    verify(!rows.some((x) => x.number === r.number));
    rows.push(r);
  };
  for (const d of documents) {
    if (d.at >= end) continue;
    add({
      number: d.number,
      at: d.at,
      cents: d.cents,
      remaining: d.cents,
      applied: 0,
      type: d.invoice ? 'Credit' : 'Invoice',
      order: d.order,
      invoice: d.invoice,
      reversed: false,
      ...(d.invoice ? { age: null, band: null } : ageInDays(pricingDay(new Date(d.at)), day)),
    });
  }
  const links = allocations.filter((l) => l.at < end);
  const events = history.filter((e) => e.at < end);
  for (const e of events) {
    if (e.action !== 'post') continue;
    const p = e.plan;
    validatePlan(rows, p);
    if (p.kind === 'receipt') {
      verify(e.number);
      add({
        number: e.number,
        at: e.at,
        cents: p.amountCents,
        applied: 0,
        remaining: p.amountCents,
        type: 'Receipt',
        order: null,
        invoice: null,
        reversed: false,
        age: null,
        band: null,
      });
    }
    for (const l of links.filter((l) => l.ref === e.ref)) {
      for (const n of [l.source, l.invoice]) {
        const row = rows.find((r) => r.number === n);
        verify(row && row.at <= l.at && !row.reversed);
        const delta = l.undo ? -l.cents : l.cents;
        row.applied += delta;
        row.remaining -= delta;
        verify(row.applied >= 0 && row.remaining >= 0 && row.applied + row.remaining === row.cents);
      }
    }
    if (p.kind === 'reverse') {
      const payment = rows.find((r) => r.number === p.source)!;
      verify(payment.applied === 0);
      payment.remaining = 0;
      payment.reversed = true;
    }
  }
  rows.sort((a, b) => a.at.localeCompare(b.at) || a.number.localeCompare(b.number));
  const total = (type: StatementRow['type'], key: 'applied' | 'remaining') =>
    totalCents(rows.filter((r) => r.type === type).map((r) => r[key]));
  const paid = total('Receipt', 'applied'),
    credited = total('Credit', 'applied');
  verify(totalCents([paid, credited]) === total('Invoice', 'applied'));
  return {
    rows,
    links,
    history: events.map(({ ref, action, at, operator, number, plan }) => ({
      ref,
      action,
      at,
      operator,
      number,
      plan,
    })),
    paid,
    credited,
    due: total('Invoice', 'remaining'),
    advances: total('Receipt', 'remaining'),
    unusedCredit: total('Credit', 'remaining'),
    ageing: ageingBands.map((b) =>
      totalCents(rows.filter((r) => r.band === b).map((r) => r.remaining)),
    ),
  };
}
