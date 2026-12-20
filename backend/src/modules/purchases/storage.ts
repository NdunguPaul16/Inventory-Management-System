import mongoose, { type mongo, type ClientSession } from 'mongoose';
import { isDeepStrictEqual } from 'node:util';
import type { PurchaseOrder, POCommand } from '@ims/shared';

// Explicit collections on the existing Mongoose connection. Never registered for startup DDL.
export type Header = { _id: string; order: PurchaseOrder; participants: string[] };
export type Revision = {
  order: PurchaseOrder;
  action: POCommand['action'];
  actorId: string;
  requestId: string;
  digest: string;
};
export type Enrollment = {
  _id: string;
  roleId: string;
  approvedBy: string;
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

// No persistent entry point. Only the authenticated, injected test replica can run this rehearsal.
export async function rehearseOrderStorage(db: mongo.Db, interrupt?: () => void) {
  const options = db.client.options;
  const endpoint = options.hosts[0];
  if (
    db !== mongoose.connection.db ||
    !/^test_[0-9a-f]{8}$/.test(db.databaseName) ||
    options.hosts.length !== 1 ||
    endpoint?.host !== '127.0.0.1' ||
    !endpoint.port ||
    [27017, 27018].includes(endpoint.port) ||
    options.credentials?.username !== 'fixture_runner'
  )
    throw new Error('Disposable fixture required');
  const state = await inspectOrders(db);
  if (state === 'ready') return;
  if (state !== 'absent') throw new Error('Unexpected purchasing storage');
  const store = orderStorage(db);
  await db.client.withSession((session) =>
    session.withTransaction(
      async () => {
        for (const name of names) {
          const collection = store[name].collectionName;
          await db.createCollection(collection, { session });
          for (const { key, ...options } of layout[name])
            await db.collection(collection).createIndex(key, { ...options, session });
          interrupt?.();
        }
      },
      { readConcern: { level: 'local' } },
    ),
  );
  if ((await inspectOrders(db)) !== 'ready') throw new Error('Order schema verification failed');
}
export async function revokeEnrollment(
  filter: { _id: string } | { roleId: string },
  session: ClientSession,
) {
  const { authority } = orderStorage();
  if (await authority.findOne({ ...filter, active: true }, { session, projection: { _id: 1 } })) {
    await authority.updateMany(
      { ...filter, active: true },
      { $set: { active: false }, $inc: { fence: 1 } },
      { session },
    );
  }
}
