// No connection string, database selector, account input or live write mode.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { validateTarget } from './diagnose-local.mjs';
import { pilotAssessment, snapshot, labelPlan } from './pilot-local.mjs';

export async function fictionalDatabase(exercise) {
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
    const { orderStorage, layout: orderLayout } =
      await import('../src/modules/purchases/storage.ts');
    for (const [k, definitions] of Object.entries(orderLayout)) {
      const collection = orderStorage(db)[k];
      await db.createCollection(collection.collectionName);
      await collection.createIndexes(definitions);
    }
    const { createItem, updateItem } = await import('../src/modules/inventory/items/service.ts');
    const actor = await db.collection('users').findOne({ email: owner.email });
    // Recreate a legacy conversion only in this brand-new authenticated fixture.
    const item = await createItem(
      {
        sku: 'SHEET-EXERCISE',
        name: 'Fictional sheet',
        type: 'RAW_MATERIAL',
        baseUnit: 'PCS',
        unitConversions: [{ unit: '1 BUNDLE', baseQuantity: '10' }],
      },
      String(actor._id),
      true,
    );
    await labelPlan(db, item.sku);
    await extendFixture(db);
    await labelPlan(db, item.sku);
    const unitConversions = [{ unit: 'BUNDLE', baseQuantity: '10' }];
    const after = await updateItem(
      item.id,
      { version: item.version, unitConversions },
      String(actor._id),
      true,
    );
    assert.deepEqual(after.unitConversions, unitConversions);
    const event = await db
      .collection('audit_logs')
      .findOne({ entityId: item.id, action: 'item.update' });
    assert.deepEqual(event.before.unitConversions, item.unitConversions);
    assert.deepEqual(event.after.unitConversions, unitConversions);
    await assert.rejects(labelPlan(db, item.sku), /PILOT_LABEL/);
    await exercise(db, owner);
  } finally {
    try {
      await mongoose.disconnect();
    } finally {
      await repl.stop();
    }
  }
}

async function extendFixture(db) {
  const { stores, storeKeys, layout, validator } =
    await import('../src/modules/receiving/storage.ts');
  const before = await snapshot(db);
  const names = storeKeys.map((k) => stores(db)[k].collectionName);
  assert.deepEqual(names, [
    'goods_received_notes',
    'goods_receipt_revisions',
    'purchase_fulfillment',
    'receiving_authorities',
  ]);
  async function apply(interrupt) {
    assert.equal(db.databaseName, 'test_ims_preinit_source');
    await validateTarget(db);
    assert.equal((await pilotAssessment(db)).receiving, 'absent');
    assert.deepEqual(await snapshot(db), before);
    await mongoose.connection.transaction(
      async (session) => {
        for (const k of storeKeys) {
          const c = await db.createCollection(stores(db)[k].collectionName, {
            validator: validator(k),
            session,
          });
          if (layout[k].indexes.length) await c.createIndexes(layout[k].indexes, { session });
        }
        if (interrupt) throw new Error('Simulated interruption');
      },
      { readConcern: { level: 'local' }, writeConcern: { w: 'majority' } },
    );
  }
  await assert.rejects(apply(true), /Simulated interruption/);
  assert.deepEqual(await snapshot(db), before);
  await apply(false);
  assert.equal((await pilotAssessment(db)).receiving, 'ready');
  assert.deepEqual(await snapshot(db, names), before);
  for (const name of names) assert.equal(await db.collection(name).countDocuments(), 0);
}
