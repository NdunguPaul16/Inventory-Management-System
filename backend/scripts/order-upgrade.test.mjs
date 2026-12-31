import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, realpath, unlink, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import process from 'node:process';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { assessOrders, checkLayout, orderSnapshot } from './order-local.mjs';
import { rehearseLocalOrders } from './order-upgrade.mjs';
import { safeReason } from './local-diagnostics.mjs';

test('pins the exact layout and refuses foreign connections', async () => {
  assert.throws(
    () => checkLayout({ collection: () => ({ collectionName: 'wrong' }) }),
    /ORDER_PLAN/,
  );
  await assert.rejects(rehearseLocalOrders({}, '', assert.fail, assert.fail), /ORDER_FIXTURE/);
});

test('protected order rehearsal verifies recovery, refusal, interruption, correct installation and no-op', async (t) => {
  const database = 'test_ims_preinit_source',
    replica = 'test_preinit_source',
    user = 'test_inventory';
  const randomValue = () => randomBytes(32).toString('hex');
  const pass = randomValue();
  const profile = process.env.LOCALAPPDATA;
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ims-order-test-')));
  const replicaSet = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60000 }],
    replSet: {
      name: replica,
      count: 1,
      ip: '127.0.0.1',
      auth: {
        enable: true,
        customRootPwd: randomValue(),
        keyfileContent: randomValue(),
        extraUsers: [
          { database, createUser: user, pwd: pass, roles: [{ role: 'readWrite', db: database }] },
        ],
      },
    },
  });
  let stage = 'fixture';
  try {
    process.env.LOCALAPPDATA = root;
    const endpoint = new globalThis.URL(replicaSet.getUri(database));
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
    const { validate } = await import('./diagnose-local.mjs');
    await validate(db);
    await db.collection('preserved_fixture').insertOne({ _id: 'private', value: randomValue() });
    for (const m of Object.values(mongoose.models)) {
      await m.createCollection();
      await m.createIndexes();
    }
    const { seedDefaultRoles } = await import('../src/modules/roles/service.ts');
    await seedDefaultRoles({ initialOnly: true });
    await assert.rejects(assessOrders(db), /ADMIN_RECORD/);
    const { bootstrapAdministrator } = await import('../src/modules/users/service.ts');
    await bootstrapAdministrator(
      { name: 'Fictional Owner', email: randomUUID() + '@example.test', password: randomValue() },
      { preparedSchema: true },
    );
    const actor = (await db.collection('users').findOne())._id;
    const { createItem } = await import('../src/modules/inventory/items/service.ts');
    const { createCategory } = await import('../src/modules/inventory/categories/service.ts');
    const { createSupplier } = await import('../src/modules/suppliers/service.ts');
    const category = await createCategory({ name: 'Fixture category' }, String(actor));
    const item = await createItem(
      {
        name: 'Fixture stock',
        sku: 'FIX-ORDER',
        type: 'RAW_MATERIAL',
        baseUnit: 'PCS',
        categoryId: category.id,
        unitConversions: [{ unit: '1 PACK', baseQuantity: '10' }],
      },
      String(actor),
      true,
    );
    await createSupplier(
      { name: 'Fixture supplier', supportedCurrencies: ['KES'], paymentTermsDays: 14 },
      String(actor),
    );
    const { Location } = await import('../src/modules/inventory/locations/model.ts');
    const location = await Location.create({
      code: 'FIX',
      name: 'Fixture warehouse',
      type: 'WAREHOUSE',
    });
    const { postOpeningStock } = await import('../src/modules/inventory/engine/service.ts');
    await postOpeningStock({
      postedBy: actor,
      locationId: location._id,
      itemId: new mongoose.Types.ObjectId(item.id),
      idempotencyKey: randomUUID(),
      sourceDoc: { type: 'TEST', id: randomUUID(), number: 'FIX-ORDER' },
      quantity: '2',
      unitCost: 100,
    });
    const commands = [];
    db.client.on('commandStarted', (e) => commands.push(e.commandName));
    const readOnly = () =>
      assert.ok(
        !commands.some((c) =>
          [
            'insert',
            'delete',
            'update',
            'findAndModify',
            'create',
            'createIndexes',
            'drop',
            'dropIndexes',
            'collMod',
          ].includes(c),
        ),
      );
    stage = 'read-only assessment';
    const initial = await assessOrders(db);
    assert.equal(initial.state, 'absent');
    readOnly();
    const report = (label) => {
      stage = label;
    };
    const run = (confirm, interrupt) => rehearseLocalOrders(db, pass, confirm, report, interrupt);
    const yes = () => 'CREATE EMPTY ORDER STORAGE';
    await assert.rejects(
      run(() => yes() + ' '),
      /ORDER_CANCEL/,
    );
    assert.deepEqual(await assessOrders(db), initial);
    readOnly();
    await assert.rejects(
      run(async (folder) => {
        assert.equal(stage, 'private confirmation');
        await writeFile(join(folder, 'inventory.archive.gz.dpapi'), 'damaged fixture');
        return yes();
      }),
      /ORDER_BACKUP/,
    );
    readOnly();
    await assert.rejects(
      run(async () => {
        await db.collection('categories').updateOne({}, { $inc: { version: 1 } });
        return yes();
      }),
      /ORDER_CHANGED/,
    );
    const before = await assessOrders(db);
    assert.equal(before.state, 'absent');
    await assert.rejects(
      run(yes, () => {
        throw new Error('interruption');
      }),
      /ORDER_TRANSACTION/,
    );
    assert.deepEqual(await assessOrders(db), before);
    commands.length = 0;
    assert.equal(await run(yes), 'created');
    assert.equal(commands.filter((c) => c === 'create').length, 3);
    assert.equal(commands.filter((c) => c === 'createIndexes').length, 6);
    assert.deepEqual(await assessOrders(db), { ...before, state: 'ready' });
    commands.length = 0;
    assert.equal(await run(assert.fail), 'present');
    readOnly();
    assert.equal((await readdir(root)).length, 5);
    await db.collection('purchase_orders').insertOne({ _id: 'fixture' });
    await assert.rejects(orderSnapshot(db), /ORDER_IN_USE/);
    await db.collection('purchase_authorities').createIndex({ unexpected: 1 });
    await assert.rejects(orderSnapshot(db), /ORDER_DRIFT/);
  } catch (error) {
    t.diagnostic(stage);
    t.diagnostic(safeReason(error));
    if (error.name === 'AssertionError') throw error;
    assert.fail('Review isolated order fixture');
  } finally {
    process.env.LOCALAPPDATA = profile;
    await mongoose.disconnect();
    await replicaSet.stop();
    // Only the files created in this test's unique temporary root.
    for (const name of await readdir(root)) {
      assert.match(name, /^Inventory-orders-[a-f0-9-]{36}$/);
      const folder = join(root, name);
      assert.equal(await realpath(folder), folder);
      for (const file of await readdir(folder)) {
        assert.ok(['inventory.archive.gz.dpapi', 'manifest.json'].includes(file));
        await unlink(join(folder, file));
      }
      await rmdir(folder);
    }
    await rmdir(root);
  }
});
