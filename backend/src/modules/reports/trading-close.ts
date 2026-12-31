import type { ClientSession } from 'mongoose';
import {
  closeRead,
  closeStock,
  closePrint,
  closeExcel,
  closeLabels,
  reportRange,
  reportExportLimit,
  reportPageSize,
  tradingClose,
  type CloseTask,
  type CloseRow,
  type CloseQuery,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { digest } from '../customers/directory.js';
import { allow, principal, invoiceAudience, type ReviewContext } from '../sales/review-access.js';
import { clock, transaction } from '../sales/review-trial.js';
import { warehouseOptions } from '../sales/warehouses.js';
import { requireOrders } from '../sales/order-store.js';
import { type Context, access } from './access.js';
import { dayOrder, cents } from './day-orders.js';
import { dayStock } from './day-stock.js';
import { check } from './common.js';

const stale = () => AppError.conflict('Trading evidence changed. Start a fresh review.');
async function project(
  ctx: ReviewContext,
  q: CloseQuery,
  s: ClientSession,
  start: number,
  end: number,
) {
  const actor = await principal(ctx, 'reader', s);
  const has = (p: string) => actor.permissions.includes(p);
  allow(actor.sites !== 'all' && closeRead.every(has));
  const sites = await warehouseOptions(actor.sites, s);
  const warehouse = sites.find((w) => w.id === q.site);
  allow(warehouse);
  const customers = invoiceAudience(ctx, actor.id);
  const valuation = closeStock.every(has);
  const copy = !valuation || has('inventory.balances.export');
  const print = copy && closePrint.every(has),
    excel = copy && closeExcel.every(has);
  allow(q.format === 'screen' || (q.format === 'print' ? print : excel));
  const cutoff = new Date(end).toISOString();
  const orders = await requireOrders(ctx.trial.db);
  const visible = orders
    .find(
      {
        'document.customer.id': { $in: customers },
        'document.warehouseId': q.site,
        'document.confirmedAt': { $lt: cutoff },
        creator: { $ne: actor.id },
        person: { $ne: actor.person },
      },
      { session: s },
    )
    .sort({ 'document.confirmedAt': -1, _id: 1 });
  const rows: CloseRow[] = [],
    numbers = new Set<string>();
  const unique = (n: string) => {
    check(!numbers.has(n));
    numbers.add(n);
  };
  for await (const order of visible) {
    let row;
    try {
      row = await dayOrder(
        ctx,
        s,
        actor,
        order,
        sites.map((w) => w.id),
        start,
        end,
        unique,
      );
    } catch (e) {
      if (e instanceof AppError && [403, 404].includes(e.status)) continue;
      throw AppError.conflict(
        'Totals withheld. Check source and audit links, invoice and credit amounts, and missing or duplicate stock restorations.',
      );
    }
    if (row && (row.activity || row.tasks.length) && (!q.task || row.tasks.includes(q.task))) {
      rows.push(row);
      if (rows.length > 500)
        throw AppError.badRequest('Review up to 500 orders. Narrow the task selection.');
    }
  }
  let stock = null,
    stockWarning = null;
  if (valuation) {
    try {
      stock = await dayStock(s, q.site, start, end);
    } catch {
      stockWarning =
        'Warehouse values withheld. Reconcile balances, FIFO layers and possible duplicate restorations before relying on this review.';
    }
  }
  const snapshot = digest([
    actor.stamp,
    ctx.auth.sessionId,
    sites,
    customers,
    q.day,
    q.site,
    q.task,
    cutoff,
    rows,
    stock,
    stockWarning,
  ]);
  if (q.snapshot && q.snapshot !== snapshot) throw stale();
  const offset = (q.page - 1) * reportPageSize;
  if (offset && offset >= rows.length) throw stale();
  if (q.format !== 'screen' && rows.length + (stock?.length ?? 0) > reportExportLimit)
    throw AppError.badRequest('Copy limited to 500 rows. Narrow the selection.');
  const sum = (key: 'invoiceCents' | 'creditCents') =>
    cents(rows.reduce((n, r) => n + BigInt(r[key]), 0n));
  const invoiceCents = sum('invoiceCents'),
    creditCents = sum('creditCents');
  return tradingClose.parse({
    day: q.day,
    cutoff,
    snapshot,
    warehouse,
    page: q.page,
    print,
    excel,
    total: rows.length,
    invoiceCents,
    creditCents,
    netCents: invoiceCents - creditCents,
    tasks: (Object.keys(closeLabels) as CloseTask[])
      .map((key) => ({
        key,
        orders: rows.filter((r) => r.tasks.includes(key)).length,
        carried: rows.filter((r) => r.carried.includes(key)).length,
      }))
      .filter((t) => t.orders),
    activity: rows.filter((r) => r.activity).length,
    stock,
    stockWarning,
    rows: q.format === 'screen' ? rows.slice(offset, offset + reportPageSize) : rows,
  });
}
export async function tradingDay(context: Context, q: CloseQuery) {
  const { auth, assign, trial } = context;
  allow(trial?.tax);
  const ctx = { auth, assign, trial };
  const initial = await access(context);
  const range = reportRange(q.day, q.day);
  const start = +range.$gte!,
    latest = Math.min(+clock(ctx) + 1, +range.$lt!);
  const end = q.cutoff ? Date.parse(q.cutoff) : latest;
  if (end <= start || end > latest)
    throw AppError.badRequest('Select a Nairobi trading day up to today.');
  // No business fence increment. Only the audit for an authorized copy may be written.
  return transaction(ctx, false, async (s) => {
    const report = await project(ctx, q, s, start, end);
    if (q.format !== 'screen')
      await writeAuditLog({
        actorId: auth.userId,
        entityType: 'trading_report',
        entityId: report.snapshot,
        action: 'trading_report.' + q.format,
        metadata: {
          kind: 'trading_close',
          scope: 'filtered',
          rows: report.total + (report.stock?.length ?? 0),
        },
        session: s,
      });
    await transaction(ctx, false, async (fresh) => {
      const current = await project(ctx, q, fresh, start, end);
      if (report.snapshot !== current.snapshot) throw stale();
    });
    allow((await access(context)).proof === initial.proof);
    return report;
  });
}
