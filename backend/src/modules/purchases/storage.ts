import mongoose, { type mongo, type ClientSession } from 'mongoose';
import { isDeepStrictEqual } from 'node:util';
import type { PurchaseOrder, POCommand } from '@ims/shared';
import { writeAuditLog } from '../audit/service.js';
import { Session } from '../auth/model.js';

// Explicit collections on the existing Mongoose connection. Never registered for startup DDL.
export type Header = {
  _id: string;
  order: PurchaseOrder;
  participants: string[];
  receiptFence?: number;
};
export type Revision = {
  order: PurchaseOrder;
  action: POCommand['action'];
  actorId: string;
  requestId: string;
  digest: string;
};
export type Enrollment = {
  policyVersion?: number;
  _id: string;
  roleId: string;
  requestedBy: string;
  requesterRoleId: string;
  approvedBy: string | null;
  state: 'pending' | 'active' | 'withdrawn' | 'declined';
  version: number;
  previouslyApproved: boolean;
  permissions: string[];
  warehouseIds: string[];
  active: boolean;
  fence: number;
};
export function orderStorage(db: mongo.Db = mongoose.connection.db!) {
  return {
    orders: db.collection<Header>('purchase_orders'),
    history: db.collection<Revision>('purchase_order_revisions'),
    authority: db.collection<Enrollment>('purchase_authorities'),
  };
}
type Definition = {
  key: Record<string, 1 | -1>;
  name: string;
  unique?: true;
  partialFilterExpression?: Record<string, unknown>;
};
export const layout: Record<keyof ReturnType<typeof orderStorage>, Definition[]> = {
  orders: [
    {
      key: { 'order.number': 1 },
      name: 'po_number',
      unique: true,
      partialFilterExpression: { 'order.number': { $type: 'string' } },
    },
    { key: { 'order.warehouse.id': 1, 'order.status': 1, _id: -1 }, name: 'po_site_status' },
    { key: { 'order.warehouse.id': 1, _id: -1 }, name: 'po_site_list' },
  ],
  history: [
    { key: { 'order.id': 1, 'order.version': -1 }, name: 'po_version', unique: true },
    { key: { actorId: 1, requestId: 1 }, name: 'po_retry', unique: true },
  ],
  authority: [{ key: { roleId: 1 }, name: 'po_reviewed_role' }],
};
const names = Object.keys(layout) as (keyof typeof layout)[];
export async function inspectOrders(db: mongo.Db) {
  const store = orderStorage(db);
  const entries = await db
    .listCollections({ name: { $in: names.map((n) => store[n].collectionName) } })
    .toArray();
  if (!entries.length) return 'absent';
  for (const name of names) {
    const entry = entries.find((e) => e.name === store[name].collectionName);
    if (
      !entry ||
      entry.type !== 'collection' ||
      !('options' in entry) ||
      Object.keys(entry.options ?? {}).length
    )
      return 'drift';
    const indexes = await store[name].listIndexes().toArray();
    if (
      indexes.length !== layout[name].length + 1 ||
      !indexes.some((i) => i.name === '_id_' && isDeepStrictEqual(i.key, { _id: 1 }))
    )
      return 'drift';
    for (const def of layout[name]) {
      const index = indexes.find((i) => i.name === def.name);
      if (
        !index ||
        !isDeepStrictEqual(Object.entries(index.key), Object.entries(def.key)) ||
        !!index.unique !== !!def.unique ||
        !isDeepStrictEqual(index.partialFilterExpression, def.partialFilterExpression) ||
        index.sparse ||
        index.hidden ||
        index.collation ||
        index.expireAfterSeconds !== undefined ||
        index.prepareUnique
      )
        return 'drift';
    }
  }
  return 'ready';
}

export function orderCollections(db: mongo.Db) {
  return names.map((name) => orderStorage(db)[name].collectionName);
}

export async function endPurchasingSessions(userId: string, session: ClientSession) {
  await Session.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    { session },
  );
}

export function recordAccess(
  row: Enrollment,
  actorId: string,
  event: 'requested' | 'declined' | 'enrolled' | 'renewed' | 'withdrawn' | 'reviewed',
  session: ClientSession,
) {
  return writeAuditLog({
    actorId,
    action: 'purchase.access.' + event,
    entityType: 'purchase_authority',
    entityId: row._id,
    metadata: {
      ...(row.policyVersion ? { policyVersion: row.policyVersion } : {}),
      version: row.version,
      roleId: row.roleId,
      warehouseIds: row.warehouseIds,
      permissions: row.permissions,
      requestedBy: row.requestedBy,
      approvedBy: row.approvedBy,
    },
    session,
  });
}

// Changes to an operator or a site also invalidate pending reviews. A former
// requester's outstanding requests cannot be approved after they lose access.
export async function revokeEnrollment(
  filter: { _id: string } | { roleId: string } | { warehouseIds: string },
  actorId: string,
  session: ClientSession,
) {
  const { authority } = orderStorage();
  const selector: mongo.Filter<Enrollment> = {
    $or: [
      { ...filter, state: { $in: ['pending', 'active'] } },
      ...('_id' in filter
        ? [{ requestedBy: filter._id, state: 'pending' as const }]
        : 'roleId' in filter
          ? [{ requesterRoleId: filter.roleId, state: 'pending' as const }]
          : []),
    ],
  };
  for (const row of await authority.find(selector, { session }).toArray()) {
    await authority.updateOne(
      { _id: row._id },
      { $set: { active: false, state: 'withdrawn' }, $inc: { version: 1, fence: 1 } },
      { session },
    );
    await endPurchasingSessions(row._id, session);
    await recordAccess({ ...row, version: row.version + 1 }, actorId, 'withdrawn', session);
  }
}
