import type { ClientSession } from 'mongoose';
import {
  billingAccess,
  billingCopy,
  billingResult,
  billingWarning,
  simulationHolds,
  simulationTotal,
  type BillingQuery,
  type BillingRow,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { digest, nameKey } from '../customers/directory.js';
import { allow, principal, invoiceAudience, type ReviewContext } from './review-access.js';
import { clock } from './review-trial.js';
import { requireOrders } from './order-store.js';
import { warehouseOptions } from './warehouses.js';
import { simulationReader } from './invoice-simulation.js';
import { verifiedReport } from './invoice-workspace.js';

const conflict = () => AppError.conflict('Refresh and verify the delivery evidence.');
type State = Awaited<ReturnType<ReturnType<typeof simulationReader>>>;

// A claim belongs to an order line. Never join drafts to each delivery or group by SKU.
function describe(state: State): BillingRow {
  const { current, order, lines, approval, holds, actions, history, deliveries } = state.body.data;
  const { evidence, active, used, returned, potential } = state;
  const flags: BillingRow['flags'] = [];
  const warnings = holds.map((h) => simulationHolds[h]);
  const pending = current?.status === 'Pending';
  const hasOpen = lines.some((l) => l.unclaimed.base !== '0');
  if (holds.includes('returns')) flags.push('returns');
  if (holds.includes('custody')) flags.push('custody');
  if (holds.includes('correction') || evidence.lines.some((l) => l.corrected !== '0'))
    flags.push('correction');
  if (
    active.some(
      (e) => e.record.expiresAt && Date.parse(e.record.expiresAt) <= Date.parse(evidence.checkedAt),
    )
  )
    flags.push('expired');
  if (pending) flags.push('pending');
  if (history.some((r) => r.status === 'Rejected' || r.status === 'Withdrawn'))
    flags.push('released');
  if (active.length) flags.push(hasOpen ? 'partial' : 'full');
  else if (hasOpen) flags.push('unallocated');
  if (warnings.length) flags.push('blocked');
  else if (!pending && hasOpen) flags.push('ready');
  const latest = new Map(history.map((r) => [r.reference, r]));
  const next = () => {
    if (warnings.length) return 'Check the hold';
    if (pending) return actions.includes('edit') ? 'Open existing draft' : 'Check pending review';
    if (!hasOpen) return 'View allocations';
    return actions.includes('create') ? 'Prepare private draft' : 'View draft evidence';
  };
  return {
    id: order.id,
    order: order.number,
    confirmedAt: order.confirmedAt,
    customer: { name: order.customer.name, customerNo: order.customer.customerNo },
    warehouse: order.warehouse,
    progress: evidence.progress,
    deliveries,
    flags,
    warnings,
    next: next(),
    canIssue: false,
    approval,
    taxDay: order.assessment.day,
    taxVersion: order.assessment.version,
    drafts: Array.from(latest.values(), ({ reference, revision, status, expiresAt }) => ({
      reference,
      revision,
      status,
      expiresAt,
    })),
    lines: order.lines.map((l, i) => ({
      ...l,
      line: i + 1,
      treatment: order.assessment.lines[i]!.treatment,
      issued: evidence.lines[i]!.issued,
      corrected: evidence.lines[i]!.corrected,
      handedOver: lines[i]!.handedOver,
      returned: returned[i]!,
      allocated: used[i]!,
      pending: pending ? current.lines[i]!.base : '0',
      unclaimed: lines[i]!.unclaimed,
    })),
    potential,
  };
}

async function project(ctx: ReviewContext, q: BillingQuery, s: ClientSession) {
  const actor = await principal(ctx, 'reader', s);
  const has = (p: string) => actor.permissions.includes(p);
  allow(actor.sites !== 'all' && billingAccess.every(has));
  const customers = invoiceAudience(ctx, actor.id);
  const canExport = billingCopy.every(has);
  if (q.format === 'excel') allow(canExport);
  const sites = await warehouseOptions(actor.sites, s);
  const allowed = sites.map((w) => w.id).filter((id) => !q.warehouseId || q.warehouseId === id);
  const orders = await requireOrders(ctx.trial.db);
  const candidates = await orders
    .find(
      {
        creator: actor.id,
        person: actor.person,
        'document.customer.id': { $in: customers },
        'document.warehouseId': { $in: allowed },
      },
      {
        session: s,
        projection: { _id: 1, 'document.customer.name': 1, 'document.customer.customerNo': 1 },
      },
    )
    .sort({ 'document.confirmedAt': -1, _id: 1 })
    .toArray();
  const rows: BillingRow[] = [];
  const proofs: string[] = [];
  const search = nameKey(q.reference);
  for (const candidate of candidates) {
    const c = candidate.document.customer;
    if (![c.name, c.customerNo].some((v) => nameKey(v).includes(nameKey(q.customer)))) continue;
    let state: State;
    try {
      state = await simulationReader(ctx, orders, { orderId: candidate._id, billing: true })(s);
    } catch (error) {
      // A return may be held at a different site. Conceal the entire order, even in counts.
      if (error instanceof AppError && [403, 404].includes(error.status)) continue;
      throw conflict();
    }
    if (state.actor.stamp !== actor.stamp) throw conflict();
    if (!state.evidence.deliveries.length) continue;
    const row = describe(state);
    if (q.task && !row.flags.includes(q.task)) continue;
    if (
      search &&
      ![
        row.order,
        ...row.deliveries.map((d) => d.number),
        ...row.drafts.map((d) => d.reference),
      ].some((v) => nameKey(v).includes(search))
    )
      continue;
    rows.push(row);
    proofs.push(digest([state.body.data.binding, state.returnProofs]));
    if (rows.length > 100) throw conflict();
  }
  const snapshot = digest([
    'billing',
    actor.stamp,
    ctx.auth.sessionId,
    sites,
    q.warehouseId,
    q.customer,
    q.reference,
    q.task,
    q.limit,
    proofs,
    rows,
  ]);
  const start = (q.page - 1) * q.limit;
  if ((q.snapshot && q.snapshot !== snapshot) || (start && start >= rows.length)) throw conflict();
  const withFlag = (f: BillingRow['flags'][number]) => rows.filter((r) => r.flags.includes(f));
  const ready = withFlag('ready');
  return billingResult.parse({
    warning: billingWarning,
    checkedAt: clock(ctx).toISOString(),
    snapshot,
    sites,
    canExport,
    format: q.format,
    page: q.page,
    limit: q.limit,
    total: rows.length,
    data: q.format === 'excel' ? rows : rows.slice(start, start + q.limit),
    summary: {
      ready: ready.length,
      pending: withFlag('pending').length,
      blocked: withFlag('blocked').length,
      full: withFlag('full').length,
      readyGrossCents: simulationTotal(ready.map((row) => row.potential)).grossCents,
    },
  });
}

export function billingReadiness(ctx: ReviewContext, q: BillingQuery) {
  return verifiedReport(ctx, q.format, 'billing_readiness', (s) => project(ctx, q, s));
}
