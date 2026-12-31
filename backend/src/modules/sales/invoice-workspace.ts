import type { ClientSession } from 'mongoose';
import {
  documentWarning,
  commercialRights as grant,
  simulationTotal,
  simulationHolds,
  preparationHolds,
  workspaceResult,
  workspaceAccess,
  workspaceCopy,
  type Simulation,
  type WorkspaceRow,
  type WorkspaceQuery,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { digest, nameKey } from '../customers/directory.js';
import { allow, principal, invoiceAudience, type ReviewContext } from './review-access.js';
import { clock, transaction, eventStore } from './review-trial.js';
import { warehouseOptions } from './warehouses.js';
import { requireOrders } from './order-store.js';
import { simulationReader, type SimulationEvent } from './invoice-simulation.js';
import { creditMatches } from './credit-notes.js';

const conflict = () => AppError.conflict('Refresh and reconcile the private evidence.');
const noticeWindow = 5 * 60 * 1000;
const documentProblems = {
  parties: 'Verify the buyer, seller and warehouse evidence.',
  prior: 'An older copy may overlap this allocation. Check its history.',
  changed: 'The document evidence changed. Ask for independent review.',
};
function describe(data: Simulation, hasAllocations: boolean): WorkspaceRow {
  const { order, document, readiness, current, approval } = data;
  if (!current || !document || !readiness) throw conflict();
  const flags: WorkspaceRow['flags'] = [];
  const warnings: string[] = [];
  const closed = current.status === 'Rejected' || current.status === 'Withdrawn';
  const receipt = readiness.records.find(
    (r) => r.reference === current.reference && r.revision === current.revision,
  );
  const expiresAt = receipt?.expiresAt ?? current.expiresAt;
  const last = document.history.at(-1);
  const matched = last?.state === 'matched' && !!last.receipt;
  const invoice = document.issuance?.invoice;
  const outcome = invoice?.history.at(-1)?.state;
  if (invoice && (outcome !== 'accepted' || invoice.returnReview)) {
    flags.push('recovery');
    warnings.push(
      invoice.returnReview
        ? 'Physical return recorded. Review credit separately.'
        : 'Keep this share frozen. Check the original fictional result.',
    );
  }
  if (outcome === 'accepted') flags.push('issued');
  if (closed) flags.push('closed');
  if (current.status === 'Pending') flags.push('pending');
  if (!invoice && (approval === 'Expired' || receipt?.state === 'Expired')) flags.push('expired');
  else if (
    !invoice &&
    approval === 'Current' &&
    expiresAt &&
    Date.parse(expiresAt) - Date.parse(data.checkedAt) <= noticeWindow
  )
    flags.push('expiring');
  if (hasAllocations && data.lines.some((l) => l.remaining.base !== '0')) flags.push('partial');
  for (const reason of data.holds) warnings.push(simulationHolds[reason]);
  for (const reason of readiness.holds)
    if (reason !== 'approval' && reason !== 'evidence') warnings.push(preparationHolds[reason]);
  if (approval === 'Invalidated' || receipt?.state === 'Invalidated')
    warnings.push('Evidence or authority changed. Recheck the original review.');
  if (document.hold && document.hold !== 'approval') warnings.push(documentProblems[document.hold]);
  if (document.record) {
    if (matched) flags.push('matched');
    else {
      flags.push('unmatched');
      if (last?.state === 'conflict')
        warnings.push(
          'Conflicting amount, identity or repeated acknowledgement. Reconcile the original copy.',
        );
      else if (last?.state === 'uncertain')
        warnings.push('Outcome unknown. Reconcile the original before retrying.');
      else if (!document.canCheck)
        warnings.push('No verified local match. Check the history with a supervisor.');
    }
    if (document.record.revision !== current.revision)
      warnings.push('The earlier copy belongs to another revision. Review its history.');
    else if (
      document.record.netCents !== current.totals.netCents ||
      document.record.taxCents !== current.totals.taxCents ||
      document.record.grossCents !== current.totals.grossCents
    )
      throw conflict();
  }
  if (
    readiness.holds.some((h) => h === 'rounding' || h === 'earlier') ||
    data.holds.includes('tax') ||
    last?.state === 'conflict' ||
    outcome === 'conflict'
  )
    flags.push('discrepancy');
  if (warnings.length) flags.push('blocked');
  if (
    !closed &&
    (!matched || warnings.length || flags.includes('expired') || document.issuance?.canStart)
  )
    flags.push('outstanding');
  const next = () => {
    if (invoice)
      return document.issuance?.canLookup ? 'Look up fictional result' : 'View fictional history';
    if (document.issuance?.canStart) return 'Review fictional issuance';
    if (closed) return 'View history';
    if (warnings.length) return 'Review the hold';
    if (flags.includes('expired'))
      return data.actions.includes('approve')
        ? 'Recheck expired approval'
        : 'Review expired evidence';
    if (current.status === 'Pending') return 'Review draft';
    if (matched) return 'View matched copy';
    if (document.canCheck) return 'Check local result';
    if (document.available) return 'Prepare a fictional copy';
    return readiness.canPrepare ? 'Review for preparation' : 'View evidence';
  };
  return {
    reference: current.reference,
    revision: current.revision,
    at: current.at,
    order: order.number,
    warehouse: order.warehouse,
    customer: { name: order.customer.name, customerNo: order.customer.customerNo },
    status: current.status,
    approval,
    expiresAt,
    preparation: receipt?.state ?? null,
    document: document.record?.reference ?? null,
    acknowledgement: last?.state ?? null,
    ...(invoice &&
      outcome && {
        invoice: { number: invoice.number, state: outcome, returnReview: invoice.returnReview },
      }),
    flags,
    next: next(),
    warnings,
    original: simulationTotal(order.assessment.lines),
    portion: current.totals,
    remaining: simulationTotal(data.lines.map((l) => l.remaining)),
    unclaimed: simulationTotal(data.lines.map((l) => l.unclaimed)),
    deliveryCount: data.deliveries.length,
    handoverCount: data.deliveries.filter((d) => d.handedOverAt).length,
    expectedTax: readiness.taxCheck?.documentTax ?? null,
    groupedTax: readiness.taxCheck?.groupedTax ?? null,
  };
}

// A reviewer must be assigned named customers and active sites before even discovering a reference.
// A free-text filter can narrow this set but never supplies authority.
async function project(ctx: ReviewContext, q: WorkspaceQuery, s: ClientSession) {
  const actor = await principal(ctx, 'reader', s);
  const has = (g: string) => actor.permissions.includes(g);
  const customers = invoiceAudience(ctx, actor.id);
  allow(actor.sites !== 'all' && workspaceAccess.every(has));
  const exportGranted = workspaceCopy.every(has);
  if (q.format === 'excel') allow(exportGranted);
  const sites = await warehouseOptions(actor.sites, s);
  const scope = sites.map((w) => w.id).filter((id) => !q.warehouseId || q.warehouseId === id);
  const orders = await requireOrders(ctx.trial.db);
  const visible = await orders
    .find(
      {
        'document.customer.id': { $in: customers },
        'document.warehouseId': { $in: scope },
        creator: { $ne: actor.id },
        person: { $ne: actor.person },
      },
      {
        session: s,
        projection: { _id: 1, 'document.customer.name': 1, 'document.customer.customerNo': 1 },
      },
    )
    .toArray();
  const ids = visible
    .filter(({ document: { customer: c } }) =>
      [c.name, c.customerNo].some((v) => nameKey(v).includes(nameKey(q.customer))),
    )
    .map((r) => r._id);
  const refs = await ctx.trial.db
    .collection<SimulationEvent>(eventStore)
    .aggregate<{ _id: string; orders: string[] }>(
      [
        { $match: { kind: 'invoice-simulation', orderId: { $in: ids } } },
        {
          $group: {
            _id: '$record.reference',
            orders: { $addToSet: '$orderId' },
            authors: { $addToSet: '$prepared.id' },
            people: { $addToSet: '$prepared.person' },
          },
        },
        { $match: { authors: { $ne: actor.id }, people: { $ne: actor.person } } },
        { $sort: { _id: 1 } },
      ],
      { session: s },
    )
    .toArray();
  const rows: WorkspaceRow[] = [];
  const bindings: string[] = [];
  const receipts = new Set<string>();
  for (const ref of refs) {
    let state;
    try {
      state = await simulationReader(ctx, orders, { reference: ref._id })(s);
    } catch (error) {
      // Return destinations also require scope. Omit the whole record before any count.
      if (error instanceof AppError && [403, 404].includes(error.status)) continue;
      throw error;
    }
    const data = state.body.data;
    if (
      state.actor.stamp !== actor.stamp ||
      ref.orders.length !== 1 ||
      state.order._id !== ref.orders[0] ||
      !customers.includes(data.order.customer.id)
    )
      throw conflict();
    const row = describe(data, state.active.length > 0);
    const receipt = data.document?.history.at(-1)?.receipt;
    if (receipt) {
      if (receipts.has(receipt)) throw conflict();
      receipts.add(receipt);
    }
    if (q.task && !row.flags.includes(q.task)) continue;
    if (
      q.reference &&
      ![row.reference, row.order, row.document ?? '', row.invoice?.number ?? ''].some((r) =>
        nameKey(r).includes(nameKey(q.reference)),
      ) &&
      !(
        has(grant.creditHistory) &&
        row.invoice?.state === 'accepted' &&
        /^(SIM-CN-|CD-|RT-|ERR-)/i.test(q.reference) &&
        (q.format === 'screen' || has(grant.creditExport)) &&
        (await creditMatches(ctx, s, row.reference, row.invoice.number, q.reference))
      )
    )
      continue;
    rows.push(row);
    bindings.push(data.binding);
    if (rows.length > 100) throw conflict();
  }
  rows.sort((a, b) => b.at.localeCompare(a.at) || a.reference.localeCompare(b.reference));
  const canExport = exportGranted && (!rows.some((row) => row.invoice) || has(grant.trialExcel));
  if (q.format === 'excel') allow(canExport);
  const snapshot = digest([
    actor.stamp,
    ctx.auth.sessionId,
    sites,
    q.customer,
    q.warehouseId,
    q.reference,
    q.task,
    q.limit,
    bindings,
    rows,
  ]);
  if (q.snapshot && q.snapshot !== snapshot) throw conflict();
  const start = (q.page - 1) * q.limit;
  if (start && start >= rows.length) throw conflict();
  const count = (flag: WorkspaceRow['flags'][number]) =>
    rows.filter((r) => r.flags.includes(flag)).length;
  const active = rows.filter((r) => !r.flags.includes('closed'));
  return workspaceResult.parse({
    warning: documentWarning,
    checkedAt: clock(ctx).toISOString(),
    snapshot,
    sites,
    canExport,
    format: q.format,
    page: q.page,
    limit: q.limit,
    data: q.format === 'excel' ? rows : rows.slice(start, start + q.limit),
    total: rows.length,
    summary: {
      pending: count('pending'),
      blocked: count('blocked'),
      unmatched: count('unmatched'),
      outstanding: count('outstanding'),
      activeGrossCents: simulationTotal(active.map((r) => r.portion)).grossCents,
    },
  });
}

export async function invoiceWorkspace(ctx: ReviewContext, q: WorkspaceQuery) {
  return verifiedReport(ctx, q.format, 'invoice_reconciliation', (s) => project(ctx, q, s));
}
export async function verifiedReport<T extends { snapshot: string; total: number }>(
  ctx: ReviewContext,
  format: 'screen' | 'excel',
  kind: 'invoice_reconciliation' | 'billing_readiness',
  read: (session: ClientSession) => Promise<T>,
) {
  // The report authorizes a local comparison only. Never call a fiscal adapter or a posting command.
  return transaction(ctx, format === 'excel', async (session) => {
    const result = await read(session);
    if (format === 'excel') {
      if (!result.total) throw conflict();
      await writeAuditLog({
        actorId: ctx.auth.userId,
        entityType: 'trading_report',
        entityId: result.snapshot,
        action: 'trading_report.excel',
        metadata: { kind, scope: 'filtered', rows: result.total },
        session,
      });
    }
    // Recheck the projection in a separate snapshot, including revocation, time boundaries and other sites.
    await transaction(ctx, false, async (fresh) => {
      const again = await read(fresh);
      if (again.snapshot !== result.snapshot) throw conflict();
    });
    return result;
  });
}
