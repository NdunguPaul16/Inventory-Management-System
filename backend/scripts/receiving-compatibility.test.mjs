import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { inspectCatalog } from './check-local.mjs';
import { validateTarget, readPrior } from './diagnose-local.mjs';
import { checkRuntimeDatabase } from './dev-local.mjs';

// Only the digest is compared. Never report raw records, credentials or URIs.
async function snapshot(db) {
  const hash = createHash('sha256');
  const entries = await db.listCollections().toArray();
  let indexes = 0;
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const c = db.collection(entry.name);
    const keys = await c.listIndexes().toArray();
    indexes += keys.length;
    hash.update(JSON.stringify([entry.name, entry.info.uuid, entry.options, keys]));
    for await (const row of c.find({}, { raw: true }).sort({ _id: 1 })) hash.update(row);
  }
  return { collections: entries.length, indexes, digest: hash.digest('hex') };
}
async function readOnly(db, counts, exercise) {
  const before = await snapshot(db);
  assert.deepEqual([before.collections, before.indexes], counts);
  const writes = [];
  const monitor = ({ commandName }) => {
    if (
      /^(insert|update|delete|findAndModify|bulkWrite|create|createIndexes|drop|dropDatabase|dropIndexes|renameCollection|collMod)$/i.test(
        commandName,
      )
    )
      writes.push(commandName);
  };
  db.client.on('commandStarted', monitor);
  try {
    await exercise();
  } finally {
    db.client.off('commandStarted', monitor);
    assert.deepEqual(writes, []);
    assert.deepEqual(await snapshot(db), before);
  }
}

test('[A] O01 compare order-only and receiving runtime guards on a private disposable replica', async () => {
  // These are the existing fixture-only identity values required by validateTarget.
  const database = 'test_ims_preinit_source',
    replica = 'test_preinit_source',
    user = 'test_inventory';
  const key = () => randomBytes(32).toString('hex');
  const pass = key();
  const repl = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60000 }],
    replSet: {
      name: replica,
      count: 1,
      ip: '127.0.0.1',
      auth: {
        enable: true,
        customRootPwd: key(),
        keyfileContent: key(),
        extraUsers: [
          { database, createUser: user, pwd: pass, roles: [{ role: 'readWrite', db: database }] },
        ],
      },
    },
  });
  try {
    const endpoint = new globalThis.URL(repl.getUri(database));
    assert.equal(endpoint.hostname, '127.0.0.1');
    assert.ok(Number(endpoint.port) > 0 && !['27017', '27018'].includes(endpoint.port));
    mongoose.set('autoCreate', false);
    mongoose.set('autoIndex', false);
    await import('../src/app.ts');
    await mongoose.connect(endpoint.href, {
      replicaSet: replica,
      directConnection: true,
      user,
      pass,
      authSource: database,
      autoCreate: false,
      autoIndex: false,
      monitorCommands: true,
    });
    const db = mongoose.connection.db;
    await validateTarget(db);
    assert.equal(db.databaseName, database);
    await db.collection('preserved_fixture').insertOne({ _id: randomUUID() });
    for (const model of Object.values(mongoose.models)) {
      await model.createCollection();
      await model.createIndexes();
    }
    const { seedDefaultRoles } = await import('../src/modules/roles/service.ts');
    const { bootstrapAdministrator } = await import('../src/modules/users/service.ts');
    await seedDefaultRoles({ initialOnly: true });
    await bootstrapAdministrator(
      { name: 'Fixture owner', email: randomUUID() + '@example.test', password: key() },
      { preparedSchema: true },
    );
    const {
      orderStorage,
      layout: orderLayout,
      inspectOrders,
    } = await import('../src/modules/purchases/storage.ts');
    const { stores, layout, storeKeys, validator, inspectReceiving } =
      await import('../src/modules/receiving/storage.ts');
    await readOnly(db, [18, 49], async () => {
      assert.equal((await checkRuntimeDatabase(db)).preview, false);
    });
    for (const [k, definitions] of Object.entries(orderLayout)) {
      const collection = orderStorage(db)[k];
      await db.createCollection(collection.collectionName);
      await collection.createIndexes(definitions);
    }
    await readOnly(db, [21, 58], async () => {
      assert.equal(await inspectOrders(db), 'ready');
      assert.equal(await inspectReceiving(db), 'absent');
      assert.equal((await checkRuntimeDatabase(db)).preview, false);
    });
    const collections = stores(db);
    assert.deepEqual(
      storeKeys.map((k) => collections[k].collectionName),
      [
        'goods_received_notes',
        'goods_receipt_revisions',
        'purchase_fulfillment',
        'receiving_authorities',
      ],
    );
    for (const k of storeKeys) {
      const c = await db.createCollection(collections[k].collectionName, {
        validator: validator(k),
      });
      if (k === 'notes') {
        await readOnly(db, [22, 59], async () => {
          assert.equal(await inspectReceiving(db), 'drift');
          await assert.rejects(checkRuntimeDatabase(db), /RUNTIME_CATALOG/);
        });
      }
      if (layout[k].indexes.length) await c.createIndexes(layout[k].indexes);
    }
    await readOnly(db, [25, 69], async () => {
      assert.equal(await inspectOrders(db), 'ready');
      assert.equal(await inspectReceiving(db), 'ready');
      const catalog = await inspectCatalog(db);
      assert.equal(catalog.namespaceCount, 25);
      assert.equal(catalog.nonstandard.length, 4);
      assert.equal(catalog.unexpected.length, 1);
      assert.deepEqual(catalog.missingCollections, []);
      // Current incompatibility, not desired acceptance. Change to a positive check with Stage 4.
      await assert.rejects(checkRuntimeDatabase(db), /RUNTIME_CATALOG/);
      await assert.rejects(readPrior(db, undefined, true), /PRIOR_COUNT/);
    });
    await collections.progress.createIndex({ version: 1 });
    await readOnly(db, [25, 70], async () => {
      assert.equal(await inspectReceiving(db), 'drift');
      await assert.rejects(checkRuntimeDatabase(db), /RUNTIME_CATALOG/);
    });
  } finally {
    try {
      await mongoose.disconnect();
    } finally {
      await repl.stop();
    }
    assert.equal(repl.state, 'stopped');
  }
});
