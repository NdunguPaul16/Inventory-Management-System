import type { ClientSession } from 'mongoose';
import {
  grossCollections,
  paymentMethods,
  pricingDay,
  totalCents,
  shiftRights as g,
  settlementExcel,
  settlementPrint,
  shiftDesk,
  type ShiftRow,
  type ShiftDesk,
} from '@ims/shared';
import { digest } from '../customers/directory.js';
import { allow, type ReviewContext } from '../sales/review-access.js';
import { clock } from '../sales/review-trial.js';
import { access } from './access.js';
import { verify } from './commercial.js';
import { entries, kind, journal, owns, independent, type Entry } from './journal.js';
import { assignment, shiftHistory, deadline, type Shift } from './shift-history.js';

const date = (e: Entry) => pricingDay(new Date(e.at));
function reconcile(x: Shift, posts: Entry[], day: string, late: ShiftDesk['late']) {
  const lines = posts.filter((e) => e.shift === x.start.number);
  const gross = grossCollections(lines);
  const first = x.counts[0]?.frozen;
  const reversed: string[] = [];
  const receipts: ShiftRow['receipts'] = [];
  for (const e of lines) {
    const p = e.plan;
    verify(
      e.number &&
        p.kind === 'receipt' &&
        e.at >= x.start.at &&
        Date.parse(e.at) < deadline(x.start),
    );
    const correction = posts.find((r) => r.plan.kind === 'reverse' && r.plan.source === e.number);
    const included =
      !!correction &&
      Date.parse(correction.at) < deadline(x.start) &&
      (!first || first.reversed.includes(e.number));
    const original = { receipt: e.number, method: p.method, cents: p.amountCents };
    if (included) reversed.push(e.number);
    else if (correction && date(correction) === day)
      late.push({ ...original, number: x.start.number, at: correction.at });
    receipts.push({ ...original, at: e.at, reversed: included });
  }
  const frozen = { proof: digest(receipts), reversed };
  verify(!first || digest(first) === digest(frozen));
  const methods = gross.methods.map(({ method, count, cents }) => {
    const amount = totalCents(
      receipts.filter((r) => r.method === method && r.reversed).map((r) => r.cents),
    );
    const expected = totalCents([cents - amount, method === 'Cash' ? x.start.cmd.float : 0]);
    return { method, count, gross: cents, reversed: amount, expected };
  });
  return { methods, receipts, frozen };
}
type Expected = ReturnType<typeof reconcile>['methods'];
export function compare(
  methods: Expected,
  cash: number,
  match: { mpesa: number; bank: number },
  count: number,
) {
  const values = methods.map((m) => {
    const actual = m.method === 'Cash' ? cash : m.method === 'Bank' ? match.bank : match.mpesa;
    return { ...m, actual, difference: actual - m.expected };
  });
  return { values, flag: count !== cash || values.some((m) => m.difference !== 0) };
}
export async function report(ctx: ReviewContext, s: ClientSession, requested?: string) {
  const who = await access(ctx, s);
  const a = assignment(ctx, who.witness);
  const warehouse = who.options.sites.find((w) => w.id === a.site);
  allow(warehouse && who.has(g.read));
  const { events, shifts, evidence } = await shiftHistory(ctx, s);
  const now = clock(ctx);
  const today = pricingDay(now);
  const visible = (x: Shift) =>
    x.start.assignment.site === a.site &&
    x.start.assignment.till === a.till &&
    (a.duty === 'reviewer'
      ? independent(x.start.actor, who.witness)
      : owns(x.start.actor, who.witness));
  const active = Array.from(shifts.values()).filter((x) => !x.close);
  const current = active.find(visible);
  const activeDay = current?.start.cmd.day ?? null;
  const day = requested ?? activeDay ?? today;
  verify(day <= today);
  const canOpen =
    day === today &&
    a.duty === 'cashier' &&
    who.has(g.open) &&
    !active.some(
      (x) => x.start.assignment.till === a.till || !independent(x.start.actor, who.witness),
    );
  const selected = Array.from(shifts.values()).filter(visible);
  const numbers = selected.map((x) => x.start.number);
  const customers = who.options.customers.map((c) => c.id).sort();
  // Do not produce a partial till report when account scope has narrowed.
  allow(
    !(await entries(ctx).findOne(
      { kind, action: 'post', shift: { $in: numbers }, customerId: { $nin: customers } },
      { session: s },
    )),
  );
  const posts: Entry[] = [];
  for (const customerId of customers) {
    const { history } = await journal(ctx, s, { customerId, site: a.site });
    for (const e of history) {
      if (e.action !== 'post') continue;
      verify(Date.parse(e.at) <= +now);
      if (e.shift) {
        const x = shifts.get(e.shift);
        const maker = history.find((m) => m.ref === e.ref && m.action === 'prepare');
        verify(
          x && x.start.assignment.site === a.site && maker && owns(maker.actor, x.start.actor),
        );
      }
      posts.push(e);
    }
  }
  const late: ShiftDesk['late'] = [];
  const rows: ShiftRow[] = [];
  const snapshots = new Map<string, ReturnType<typeof reconcile>>();
  for (const x of selected) {
    const { start, counts, close } = x;
    const data = reconcile(x, posts, day, late);
    if (start.cmd.day !== day) continue;
    snapshots.set(start.number, data);
    const cutoff = deadline(start);
    const overdue = (close ? Date.parse(close.at) : +now) >= cutoff;
    const last = counts.at(-1);
    // A revised cashier count must remain blind until independent close.
    const disclose = last && (close || a.duty === 'reviewer');
    const values: ShiftRow['methods'] = disclose
      ? data.methods.map((m) => ({ ...m, actual: null, difference: null }))
      : [];
    let status: ShiftRow['status'] = last ? 'Submitted' : 'Open';
    if (close) {
      verify(last && close.voucher?.kind === 'match');
      const check = compare(data.methods, close.cmd.cash, close.voucher, last.cmd.cash);
      verify(!check.flag || close.cmd.reason);
      status = check.flag ? 'Flagged' : 'Balanced';
      values.splice(0, values.length, ...check.values);
    }
    rows.push({
      number: start.number,
      opened: start.at,
      deadline: new Date(cutoff).toISOString(),
      cashier: start.operator,
      float: start.cmd.float,
      status,
      overdue,
      canCount:
        !close &&
        a.duty === 'cashier' &&
        who.has(g.count) &&
        digest(start.assignment) === digest(a) &&
        start.actor.stamp === who.witness.stamp,
      canReview: !!last && !close && a.duty === 'reviewer' && who.has(g.review),
      counts: counts.map((e) => ({ cash: e.cmd.cash, at: e.at, reason: e.cmd.reason ?? null })),
      closed: close?.at ?? null,
      reviewer: close?.operator ?? null,
      reason: close?.cmd.reason ?? null,
      methods: values,
      receipts: disclose ? data.receipts : [],
    });
  }
  const done = rows.every((x) => !!x.closed);
  const totals = done
    ? paymentMethods.map((method) => {
        const pieces = rows.flatMap((x) => x.methods.filter((m) => m.method === method));
        const gross = totalCents(pieces.map((x) => x.gross));
        const reversed = totalCents(pieces.map((x) => x.reversed));
        return {
          method,
          count: totalCents(pieces.map((x) => x.count)),
          gross,
          reversed,
          net: gross - reversed,
        };
      })
    : [];
  const unassigned =
    a.duty === 'reviewer' ? posts.filter((p) => p.number && !p.shift && date(p) === day).length : 0;
  const data = {
    day,
    today,
    warehouse: warehouse.name,
    till: a.till,
    duty: a.duty,
    activeDay,
    canOpen,
    canRecover: who.has(g.recover),
    rows,
    totals,
    late,
    unassigned,
    print: done && who.has(g.print) && settlementPrint.every(who.has),
    excel: done && who.has(g.excel) && settlementExcel.every(who.has),
  };
  const binding = digest([who.stamp, a, data, events.at(-1) ?? null, posts]);
  return {
    desk: shiftDesk.parse({ ...data, binding }),
    a,
    who,
    events,
    shifts,
    evidence,
    snapshots,
    now,
  };
}
