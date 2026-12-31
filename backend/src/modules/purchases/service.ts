import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import mongoose, { Types, type ClientSession } from 'mongoose';
import {
  poOrder,
  poItem,
  poSupplier,
  poSite,
  priceOrderLine,
  sumOrder,
  permittedSteps,
  poRow,
  type POCommand,
  type PODraft,
  type POTerms,
  type PurchaseOrder,
  type poQuery,
  type poLookup,
  type z,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import type { AuthContext } from '../../middleware/require-permission.js';
import { Supplier, type SupplierDoc } from '../suppliers/model.js';
import { Location, type LocationDoc } from '../inventory/locations/model.js';
import { Item, type ItemDoc } from '../inventory/items/model.js';
import { nextDocumentNumber } from '../counters/service.js';
import { writeAuditLog } from '../audit/service.js';
import { maker, orderScope, requireAction, type OrderScope } from './authority.js';
import { orderStorage, type Header } from './storage.js';
import { stores } from '../receiving/storage.js';

const changed = () =>
  AppError.conflict(
    'Terms or availability changed. Reload and review the supplier, warehouse and items.',
  );
function supplierInfo(x: SupplierDoc) {
  return poSupplier.parse({
    id: String(x._id),
    name: x.name,
    updatedAt: x.updatedAt.toISOString(),
    paymentTermsDays: x.paymentTermsDays,
  });
}
function siteInfo(x: LocationDoc & { _id: Types.ObjectId }) {
  return poSite.parse({
    id: String(x._id),
    name: x.name,
    updatedAt: x.updatedAt.toISOString(),
    code: x.code,
  });
}
function itemInfo(x: ItemDoc & { _id: Types.ObjectId }) {
  return poItem.parse({
    ...x,
    id: String(x._id),
    updatedAt: x.updatedAt.toISOString(),
    preferredPurchaseUnit: x.preferredPurchaseUnit ?? null,
    allowFractionalPacks: x.allowFractionalPacks ?? false,
  });
}
const literal = (q: string) => new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
export async function lookup(scope: OrderScope, { kind, q }: z.infer<typeof poLookup>) {
  if (!scope.actions.some((a) => a === 'create' || a === 'edit')) throw AppError.forbidden();
  const search = literal(q);
  if (kind === 'supplier')
    return (
      await Supplier.find({ isActive: true, supportedCurrencies: 'KES', name: search })
        .sort({ nameKey: 1, _id: 1 })
        .limit(30)
        .lean()
    ).map(supplierInfo);
  if (kind === 'warehouse')
    return (
      await Location.find({
        _id: { $in: scope.sites },
        isActive: true,
        type: 'WAREHOUSE',
        $or: [{ name: search }, { code: search }],
      })
        .sort({ code: 1 })
        .limit(30)
        .lean()
    ).map(siteInfo);
  return (
    await Item.find({ isActive: true, $or: [{ name: search }, { sku: search }] })
      .sort({ sku: 1 })
      .limit(30)
      .lean()
  ).map(itemInfo);
}
async function resolveTerms(
  draft: PODraft,
  scope: OrderScope,
  session: ClientSession,
): Promise<POTerms> {
  if (!scope.sites.includes(draft.warehouseId)) throw AppError.forbidden();
  const s = await Supplier.findOne({
    _id: draft.supplierId,
    isActive: true,
    supportedCurrencies: 'KES',
  })
    .session(session)
    .lean();
  const w = await Location.findOne({ _id: draft.warehouseId, isActive: true, type: 'WAREHOUSE' })
    .session(session)
    .lean();
  if (
    !s ||
    !w ||
    s.updatedAt.toISOString() !== draft.supplierUpdatedAt ||
    w.updatedAt.toISOString() !== draft.warehouseUpdatedAt
  )
    throw changed();
  const items = await Item.find({ _id: { $in: draft.lines.map((l) => l.itemId) }, isActive: true })
    .session(session)
    .lean();
  const lines = draft.lines.map((l, i) => {
    const row = items.find((x) => String(x._id) === l.itemId);
    if (!row || row.updatedAt.toISOString() !== l.itemUpdatedAt) throw changed();
    const item = itemInfo(row);
    try {
      return priceOrderLine(item, l);
    } catch (e) {
      throw AppError.badRequest('Line ' + (i + 1) + ' — ' + (e as Error).message);
    }
  });
  try {
    return {
      supplier: supplierInfo(s),
      warehouse: siteInfo(w),
      expectedDate: draft.expectedDate,
      currency: 'KES',
      lines,
      ...sumOrder(lines),
    };
  } catch {
    throw AppError.badRequest('Check the order total and supplier details.');
  }
}
async function confirmTerms(o: PurchaseOrder, scope: OrderScope, session: ClientSession) {
  const draft: PODraft = {
    supplierId: o.supplier.id,
    supplierUpdatedAt: o.supplier.updatedAt,
    warehouseId: o.warehouse.id,
    warehouseUpdatedAt: o.warehouse.updatedAt,
    expectedDate: o.expectedDate,
    currency: o.currency,
    lines: o.lines.map(({ itemId, itemUpdatedAt, quantity, unit, unitPrice, tax, discount }) => ({
      itemId,
      itemUpdatedAt,
      quantity,
      unit,
      unitPrice,
      tax,
      discount,
    })),
  };
  const fresh = await resolveTerms(draft, scope, session);
  if (!isDeepStrictEqual({ ...o, ...fresh }, o)) throw changed();
}
export async function listOrders(
  scope: OrderScope,
  { q, status, before }: z.infer<typeof poQuery>,
) {
  const rows = await orderStorage()
    .orders.find({
      'order.warehouse.id': { $in: scope.sites },
      ...(status && { 'order.status': status }),
      ...(before && { _id: { $lt: before } }),
      ...(q && {
        $or: [
          { 'order.supplier.name': literal(q) },
          { 'order.number': literal(q) },
          { 'order.lines.sku': literal(q) },
        ],
      }),
    })
    .sort({ _id: -1 })
    .limit(26)
    .toArray();
  return {
    data: rows.slice(0, 25).map((r) => poRow.parse(r.order)),
    meta: { before: rows.length > 25 ? rows[24]!._id : null },
  };
}
async function current(id: string, scope: OrderScope, session?: ClientSession) {
  const doc = await orderStorage().orders.findOne(
    { _id: id, 'order.warehouse.id': { $in: scope.sites } },
    { session },
  );
  if (!doc) throw AppError.notFound('Order unavailable.');
  return doc;
}
function detail(row: Header, scope: OrderScope) {
  return {
    order: row.order,
    actions: [
      ...permittedSteps(row.order.status, scope.actions, maker(scope, row.participants)),
      ...scope.actions.filter((a) => a === 'audit' || a === 'export'),
    ],
  };
}
export async function orderDetails(id: string, scope: OrderScope) {
  return detail(await current(id, scope), scope);
}
export async function evidence(
  id: string,
  auth: AuthContext,
  kind: 'audit' | 'export',
  before?: number,
) {
  return mongoose.connection.transaction(async (session) => {
    const scope = await orderScope(auth, session);
    const { actorId } = scope;
    requireAction(scope, kind);
    const { order } = await current(id, scope, session);
    await writeAuditLog({
      actorId,
      entityId: id,
      entityType: 'purchase_order',
      action: 'purchase.' + kind,
      metadata: { version: order.version },
      session,
    });
    if (kind === 'export') return order;
    const rows = await orderStorage()
      .history.find(
        {
          'order.id': id,
          'order.warehouse.id': { $in: scope.sites },
          ...(before && { 'order.version': { $lt: before } }),
        },
        { session, projection: { order: 1, action: 1, _id: 0 } },
      )
      .sort({ 'order.version': -1 })
      .limit(11)
      .toArray();
    return { entries: rows.slice(0, 10), before: rows.length > 10 ? rows[9]!.order.version : null };
  });
}

const target = {
  create: 'Draft',
  edit: 'Draft',
  submit: 'Submitted',
  approve: 'Approved',
  reject: 'Rejected',
  cancel: 'Cancelled',
} as const;
export async function executeOrder(auth: AuthContext, id: string | undefined, cmd: POCommand) {
  const actorId = String(auth.userId);
  const { orders, history } = orderStorage();
  const action = cmd.action;
  if ((action === 'create') !== (id === undefined))
    throw AppError.badRequest('Use the correct order action.');
  const digest = createHash('sha256')
    .update(JSON.stringify([id, cmd]))
    .digest('hex');
  const stamp = { by: actorId, at: new Date().toISOString() };
  const orderId = id ?? new Types.ObjectId().toString();
  const auditId = new Types.ObjectId();
  const attempt = () =>
    mongoose.connection.transaction(async (session) => {
      const scope = await orderScope(auth, session);
      requireAction(scope, action);
      const retry = await history.findOne({ actorId, requestId: cmd.requestId }, { session });
      if (retry) {
        if (retry.digest !== digest)
          throw AppError.conflict('Request already used for different terms.');
        const latest = await current(retry.order.id, scope, session);
        if (!scope.sites.includes(retry.order.warehouse.id)) throw AppError.forbidden();
        return {
          order: retry.order,
          actions:
            latest.order.version === retry.order.version ? detail(latest, scope).actions : [],
        };
      }
      const prior = id ? await current(id, scope, session) : null;
      const old = prior?.order;
      if (prior && action === 'cancel' && prior.receiptFence) {
        const progress = await stores().progress.findOne({ _id: prior._id }, { session });
        if (
          !progress ||
          progress.version !== prior.receiptFence ||
          progress.lines.some((l) => l.quantity !== '0' || l.cents !== 0) ||
          (await stores().notes.findOne(
            { 'note.order.orderId': prior._id, 'note.status': 'Posted' },
            { session },
          ))
        )
          throw AppError.conflict('Reconcile posted deliveries before cancelling this order.');
      }
      const participants = new Set(prior?.participants);
      if (scope.owners && prior && (action === 'approve' || action === 'reject')) {
        // Check the append-only revisions too. A missing maker on the header
        // must never let a replacement account review that person's work.
        const revisions = await history
          .find(
            { 'order.id': prior._id },
            { session, projection: { action: 1, actorId: 1, 'order.version': 1 } },
          )
          .sort({ 'order.version': 1 })
          .toArray();
        if (
          revisions.length !== prior.order.version ||
          revisions.some((r, i) => r.order.version !== i + 1)
        )
          throw AppError.forbidden();
        for (const revision of revisions)
          if (['create', 'edit', 'submit'].includes(revision.action))
            participants.add(revision.actorId);
        if (!prior.participants.length || maker(scope, [...participants]))
          throw AppError.forbidden();
      }
      if (cmd.action !== 'create') {
        if (!old || cmd.version !== old.version)
          throw AppError.conflict('This revision changed. Reopen the order.');
        if (!permittedSteps(old.status, scope.actions, false).includes(action))
          throw AppError.conflict('This step is unavailable for the current order status.');
        if (
          !permittedSteps(old.status, scope.actions, maker(scope, [...participants])).includes(
            action,
          )
        )
          throw AppError.forbidden('An independent reviewer is required.');
      }
      const terms = 'draft' in cmd ? await resolveTerms(cmd.draft, scope, session) : old!;
      if (action === 'submit' || action === 'approve') await confirmTerms(old!, scope, session);
      if (action === 'create' || action === 'edit' || action === 'submit')
        participants.add(actorId);
      const number =
        old?.number ??
        (action === 'submit'
          ? await nextDocumentNumber('PO', { session, date: new Date(stamp.at) })
          : null);
      const order = poOrder.parse({
        ...terms,
        id: orderId,
        number,
        version: (old?.version ?? 0) + 1,
        revision: (old?.revision ?? 0) + ('draft' in cmd ? 1 : 0),
        status: target[action],
        created: old?.created ?? stamp,
        changed: stamp,
        submitted: 'draft' in cmd ? null : action === 'submit' ? stamp : (old?.submitted ?? null),
        approved: action === 'approve' ? stamp : (old?.approved ?? null),
        reason: 'reason' in cmd ? cmd.reason : null,
        auditId: String(auditId),
      });
      const row = {
        _id: orderId,
        order,
        participants: [...participants],
        ...(prior?.receiptFence ? { receiptFence: prior.receiptFence } : {}),
      };
      if (!old) await orders.insertOne(row, { session });
      else {
        const saved = await orders.replaceOne({ _id: orderId, 'order.version': old.version }, row, {
          session,
        });
        if (saved.modifiedCount !== 1)
          throw AppError.conflict('Revision changed. Reload this order.');
      }
      await history.insertOne(
        { actorId, requestId: cmd.requestId, digest, action, order },
        { session },
      );
      await writeAuditLog({
        auditId,
        actorId,
        action: 'purchase.' + action,
        entityType: 'purchase_order',
        entityId: orderId,
        before: old ? { status: old.status, version: old.version } : undefined,
        after: { status: order.status, version: order.version, revision: order.revision },
        session,
      });
      return detail(row, scope);
    });
  // A competing first counter upsert can abort the entire transaction.
  for (let n = 0; ; n++) {
    try {
      return await attempt();
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      if (n === 2)
        throw AppError.conflict('Conflicting number or request. Check the order before retrying.');
    }
  }
}
