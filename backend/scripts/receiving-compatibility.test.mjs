import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { inspectCatalog } from './check-local.mjs';
import { validateTarget, readPrior } from './diagnose-local.mjs';
import { checkRuntimeDatabase } from './dev-local.mjs';

import { pilotAssessment, snapshot } from './pilot-local.mjs';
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

test('[C] O01 compare order-only and receiving runtime guards on a private disposable replica', async (t) => {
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
    const owner = { name: 'Fixture owner', email: randomUUID() + '@example.test', password: key() };
    assert.equal(await bootstrapAdministrator(owner, { preparedSchema: true }), true);
    const { configuredStorageReady } = await import('../src/config/runtime-storage.ts');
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
    const { Item } = await import('../src/modules/inventory/items/model.ts');
    const { Supplier } = await import('../src/modules/suppliers/model.ts');
    const { Location } = await import('../src/modules/inventory/locations/model.ts');
    const { postOpeningStock } = await import('../src/modules/inventory/engine/service.ts');
    const item = await Item.create({
      sku: randomUUID(),
      name: 'Fixture sheets',
      type: 'RAW_MATERIAL',
      baseUnit: 'PCS',
      unitConversions: [{ unit: '1 BUNDLE', baseQuantity: '10' }],
    });
    await Supplier.create({
      name: 'Fixture supplier',
      nameKey: randomUUID(),
      supportedCurrencies: ['KES'],
    });
    const site = await Location.create({
      name: 'Fixture store',
      code: randomUUID(),
      type: 'WAREHOUSE',
    });
    const actor = await db.collection('users').findOne({ email: owner.email });
    await postOpeningStock({
      itemId: String(item._id),
      locationId: String(site._id),
      postedBy: String(actor._id),
      sourceDoc: { type: 'FIXTURE', number: 'OPEN', id: randomUUID() },
      quantity: '3',
      unitCost: 805,
      idempotencyKey: randomUUID(),
    });
    await readOnly(db, [21, 58], async () => {
      const report = await pilotAssessment(db);
      assert.equal(report.receiving, 'absent');
      assert.deepEqual(
        [
          report.users,
          report.warehouses,
          report.items,
          report.unitWarnings,
          report.balances,
          report.layers,
          report.movements,
        ],
        [1, 1, 1, 1, 1, 1, 1],
      );
      for (const privateField of [owner.email, owner.name, item.sku, site.code, String(actor._id)])
        assert.equal(JSON.stringify(report).includes(privateField), false);
      assert.equal(await inspectOrders(db), 'ready');
      assert.equal(await inspectReceiving(db), 'absent');
      assert.equal(await configuredStorageReady(db), true);
      assert.equal((await checkRuntimeDatabase(db)).preview, false);
    });
    const original = await readPrior(db, undefined, true);
    await t.test(
      'rehearses only the audited label edit and rejects edits after first stock use',
      async () => {
        const { updateItem } = await import('../src/modules/inventory/items/service.ts');
        const candidate = await Item.create({
          sku: randomUUID(),
          name: 'Unstocked fixture',
          type: 'RAW_MATERIAL',
          baseUnit: 'PCS',
          unitConversions: [{ unit: '1 BUNDLE', baseQuantity: '10' }],
        });
        const before = await snapshot(db, ['items', 'audit_logs']);
        const input = {
          version: candidate.__v,
          unitConversions: [{ unit: 'BUNDLE', baseQuantity: '10' }],
        };
        const result = await updateItem(String(candidate._id), input, String(actor._id), true);
        assert.deepEqual(result.unitConversions, input.unitConversions);
        await assert.rejects(
          updateItem(String(candidate._id), input, String(actor._id), true),
          /changed/,
        );
        await assert.rejects(
          updateItem(
            String(item._id),
            { unitConversions: input.unitConversions },
            String(actor._id),
            true,
          ),
          /Stocked item/,
        );
        const events = await db
          .collection('audit_logs')
          .find({ action: 'item.update', entityId: String(candidate._id) })
          .toArray();
        assert.equal(events.length, 1);
        assert.deepEqual(events[0].before.unitConversions, [
          { unit: '1 BUNDLE', baseQuantity: '10' },
        ]);
        assert.deepEqual(events[0].after.unitConversions, input.unitConversions);
        assert.deepEqual(await snapshot(db, ['items', 'audit_logs']), before);
      },
    );
    const purchasing = await snapshot(db);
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
    await t.test(
      'aborts the exact four-collection installation before commit and leaves the old snapshot intact',
      async () => {
        assert.equal(db.databaseName, 'test_ims_preinit_source');
        await validateTarget(db);
        assert.equal((await pilotAssessment(db)).receiving, 'absent');
        await assert.rejects(
          mongoose.connection.transaction(
            async (session) => {
              for (const k of storeKeys) {
                const c = await db.createCollection(collections[k].collectionName, {
                  validator: validator(k),
                  session,
                });
                if (layout[k].indexes.length) await c.createIndexes(layout[k].indexes, { session });
              }
              throw new Error('Simulated interruption before commit');
            },
            { readConcern: { level: 'local' }, writeConcern: { w: 'majority' } },
          ),
          /Simulated interruption before commit/,
        );
        assert.deepEqual(await snapshot(db), purchasing);
        assert.equal((await pilotAssessment(db)).receiving, 'absent');
      },
    );
    const drift = async (counts) =>
      readOnly(db, counts, async () => {
        assert.equal(await inspectReceiving(db), 'drift');
        await assert.rejects(pilotAssessment(db), /RUNTIME_CATALOG/);
        await assert.rejects(checkRuntimeDatabase(db), /RUNTIME_CATALOG/);
        await assert.rejects(readPrior(db, undefined, true), /RECEIVING_SCHEMA/);
        assert.equal(await configuredStorageReady(db), false);
      });
    for (const k of storeKeys) {
      const c = await db.createCollection(collections[k].collectionName, {
        validator: validator(k),
      });
      if (k === 'notes') await drift([22, 59]);
      if (k === 'grants') await drift([25, 68]);
      if (layout[k].indexes.length) await c.createIndexes(layout[k].indexes);
    }
    const originals = () =>
      snapshot(
        db,
        storeKeys.map((k) => collections[k].collectionName),
      );
    assert.deepEqual(await originals(), purchasing);
    await readOnly(db, [25, 69], async () => {
      assert.equal(await inspectOrders(db), 'ready');
      assert.equal(await inspectReceiving(db), 'ready');
      const report = await pilotAssessment(db);
      assert.deepEqual(
        [report.receiving, report.collections, report.indexes, report.receipts],
        ['ready', 25, 69, 0],
      );
      const catalog = await inspectCatalog(db);
      assert.equal(catalog.namespaceCount, 25);
      assert.equal(catalog.nonstandard.length, 0);
      assert.equal(catalog.unexpected.length, 1);
      assert.deepEqual(catalog.missingCollections, []);
      assert.equal(catalog.receivingState, 'ready');
      assert.equal(await configuredStorageReady(db), true);
      assert.equal((await checkRuntimeDatabase(db)).preview, false);
      assert.deepEqual(await readPrior(db, undefined, true), original);
      await assert.rejects(readPrior(db, undefined, true, 'absent'), /RECEIVING_SCHEMA/);
    });
    await t.test(
      'rejects same-count receiving substitutions and a missing uniqueness constraint',
      async () => {
        const delivery = layout.notes.indexes.find((i) => i.name === 'grn_delivery');
        await collections.notes.dropIndex(delivery.name);
        await drift([25, 68]);
        for (const bad of [
          { name: delivery.name, key: delivery.key },
          { ...delivery, key: { noteKey: 1, 'note.supplierId': 1 } },
          { ...delivery, key: { 'note.supplierId': 1, noteKey: -1 } },
          { ...delivery, partialFilterExpression: { noteKey: { $exists: true } } },
          { ...delivery, sparse: true },
          { ...delivery, hidden: true },
          { ...delivery, name: 'other_delivery' },
        ]) {
          await collections.notes.createIndexes([bad]);
          await drift([25, 69]);
          await collections.notes.dropIndex(bad.name);
        }
        await collections.notes.createIndexes([delivery]);
        await collections.progress.createIndex({ version: 1 });
        await drift([25, 70]);
        await collections.progress.dropIndex('version_1');
        assert.equal((await checkRuntimeDatabase(db)).preview, false);
        assert.deepEqual(await originals(), purchasing);
      },
    );
    await t.test(
      'preserves the private namespace checks and fails closed on altered system roles',
      async () => {
        const prior = db.collection('preserved_fixture');
        const extra = await prior.insertOne({ _id: randomUUID() });
        await readOnly(db, [25, 69], async () => {
          await assert.rejects(checkRuntimeDatabase(db), /PRIOR_DOCUMENTS/);
        });
        await prior.deleteOne({ _id: extra.insertedId });
        const roles = db.collection('roles');
        await roles.updateOne({ name: 'Admin' }, { $set: { permissions: [] } });
        await readOnly(db, [25, 69], async () => {
          await assert.rejects(checkRuntimeDatabase(db), /RUNTIME_DATA/);
          assert.equal(await configuredStorageReady(db), false);
        });
      },
    );
  } finally {
    try {
      await mongoose.disconnect();
    } finally {
      await repl.stop();
    }
    assert.equal(repl.state, 'stopped');
  }
});
