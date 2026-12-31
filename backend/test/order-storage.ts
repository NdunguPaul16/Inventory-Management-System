import mongoose, { type mongo } from 'mongoose';
import { inspectOrders, layout, orderStorage } from '../src/modules/purchases/storage.js';
const names = Object.keys(layout) as (keyof typeof layout)[];

// No persistent entry point. Only the authenticated, injected test replica can run this rehearsal.
export async function rehearseOrderStorage(db: mongo.Db, interrupt?: () => void) {
  const options = db.client.options;
  const endpoint = options.hosts[0];
  const workspace =
    /^test_[0-9a-f]{8}$/.test(db.databaseName) &&
    options.credentials?.username === 'fixture_runner';
  const restored =
    db.databaseName === 'test_ims_restore' &&
    options.credentials?.username === 'fixture_recovery' &&
    options.credentials.source === 'test_ims_dump' &&
    options.replicaSet === 'test_ims_recovery';
  if (
    db !== mongoose.connection.db ||
    !(workspace || restored) ||
    options.hosts.length !== 1 ||
    endpoint?.host !== '127.0.0.1' ||
    !endpoint.port ||
    [27017, 27018].includes(endpoint.port)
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
