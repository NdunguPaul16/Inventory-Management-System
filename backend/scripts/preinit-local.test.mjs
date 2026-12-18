import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { rm, writeFile, readdir } from 'node:fs/promises';
import { join, basename, dirname, resolve } from 'node:path';
import process from 'node:process';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { rehearse, quietConnections } from './preinit-local.mjs';
import { proofFolderName, selectCategoryArchive, verifyArchive } from './local-preinit-backup.mjs';
import { rehearseGuardedUpgrade } from './category-upgrade.mjs';

test('requires a matched local listener and only this process as a client', () => {
  const rows =
    'TCP 127.0.0.1:27017 0.0.0.0:0 LISTENING 10\nTCP 127.0.0.1:27017 127.0.0.1:40001 ESTABLISHED 10\nTCP 127.0.0.1:40001 127.0.0.1:27017 ESTABLISHED 21';
  assert.ok(quietConnections(rows, 21));
  assert.ok(!quietConnections(rows, 22));
  assert.ok(!quietConnections(rows + '\nTCP 127.0.0.1:40002 127.0.0.1:27017 ESTABLISHED 35', 21));
  assert.ok(!quietConnections('', 21));
});

test('Windows encrypted backup and authenticated restore precede guarded initialization and no-op repeat', async (t) => {
  const database = 'test_ims_preinit_source';
  const user = 'test_inventory';
  const secret = () => randomBytes(32).toString('hex');
  const pwd = secret();
  const replica = 'test_preinit_source';
  const repl = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60_000 }],
    replSet: {
      name: replica,
      count: 1,
      ip: '127.0.0.1',
      auth: {
        enable: true,
        customRootPwd: secret(),
        keyfileContent: secret(),
        extraUsers: [
          { database, createUser: user, pwd, roles: [{ role: 'readWrite', db: database }] },
        ],
      },
    },
  });
  let stage = 'connection';
  let backup, populated;
  try {
    const uri = repl.getUri(database);
    const endpoint = new globalThis.URL(uri);
    assert.ok(
      endpoint.hostname === '127.0.0.1' &&
        Number(endpoint.port) > 0 &&
        !['27017', '27018'].includes(endpoint.port),
    );
    mongoose.set('autoCreate', false);
    mongoose.set('autoIndex', false);
    await mongoose.connect(uri, {
      replicaSet: replica,
      directConnection: true,
      user,
      pass: pwd,
      authSource: database,
      autoCreate: false,
      autoIndex: false,
      monitorCommands: true,
    });
    const db = mongoose.connection.db;
    assert.equal((await db.command({ hello: 1 })).setName, replica);
    const report = (label) => {
      stage = label;
      t.diagnostic(label);
    };
    const prior = db.collection('prior_permission_test');
    await prior.insertOne({ _id: 'example', purpose: 'fixture' });
    await assert.rejects(rehearse(pwd, () => false, report));
    assert.equal(stage, 'private ownership and maintenance confirmation');
    assert.equal((await db.listCollections().toArray()).length, 1);
    const result = await rehearse(pwd, (name) => name === prior.collectionName, report);
    backup = result.backup;
    assert.equal(result.repeat, false);
    assert.equal((await db.listCollections().toArray()).length, 17);
    assert.equal(await db.collection('roles').countDocuments(), 8);
    assert.equal(await db.collection('audit_logs').countDocuments({ action: 'role.seed' }), 8);
    assert.deepEqual(await prior.findOne(), { _id: 'example', purpose: 'fixture' });
    const commands = [];
    mongoose.connection.getClient().on('commandStarted', (e) => commands.push(e.commandName));
    assert.deepEqual(await rehearse(pwd, () => false, report), { repeat: true });
    assert.ok(
      commands.every((c) =>
        [
          'hello',
          'connectionStatus',
          'find',
          'aggregate',
          'listIndexes',
          'listCollections',
          'getMore',
          'killCursors',
          'commitTransaction',
        ].includes(c),
      ),
    );
    const { seedDefaultRoles } = await import('../src/modules/roles/service.ts');
    await assert.rejects(seedDefaultRoles({ initialOnly: true }), /empty role collection/);
    await prior.insertOne({ _id: 'drift' });
    await assert.rejects(rehearse(pwd, () => true, report));
    assert.equal(await db.collection('audit_logs').countDocuments(), 8);
    await prior.deleteOne({ _id: 'drift' });
    report('separate guarded category extension on a nonempty baseline');
    const { categoryPreflight, rehearseCategoryUpgrade } = await import('./category-local.mjs');
    const { checkRuntimeDatabase } = await import('./dev-local.mjs');
    const items = db.collection('items');
    const marker = {
      sku: 'TEST-PANEL',
      name: 'Fixture panel',
      type: 'RAW_MATERIAL',
      baseUnit: 'PCS',
      unitConversions: [{ unit: 'BOX', baseQuantity: '10' }],
      isActive: true,
    };
    await items.insertOne(marker);
    report('populated Inventory-only backup rehearsal');
    const { prepareCategoryBackup } = await import('./category-backup.mjs');
    const { bootstrapAdministrator } = await import('../src/modules/users/service.ts');
    const { createItem } = await import('../src/modules/inventory/items/service.ts');
    const { createSupplier } = await import('../src/modules/suppliers/service.ts');
    const { Location } = await import('../src/modules/inventory/locations/model.ts');
    const { postOpeningStock, postAdjustment } =
      await import('../src/modules/inventory/engine/service.ts');
    await assert.rejects(prepareCategoryBackup(pwd, marker.sku, report), /ADMIN_RECORD/);
    assert.ok(
      await bootstrapAdministrator(
        { name: 'Fixture Owner', email: 'owner@example.test', password: secret() },
        { preparedSchema: true },
      ),
    );
    const actor = (await db.collection('users').findOne())._id;
    const created = await createItem(
      {
        sku: 'QA-CONVERSION',
        name: 'Fictional panels',
        type: 'RAW_MATERIAL',
        baseUnit: 'PCS',
        unitConversions: [{ unit: '1 PACK', baseQuantity: '10' }],
      },
      String(actor),
      true,
    );
    const itemId = new mongoose.Types.ObjectId(created.id);
    const location = await Location.create({ code: 'QA', name: 'Fixture site', type: 'WAREHOUSE' });
    await createSupplier(
      { name: 'Fixture supplier', supportedCurrencies: ['KES'], paymentTermsDays: 14 },
      String(actor),
    );
    const posting = () => ({
      postedBy: actor,
      itemId,
      locationId: location._id,
      idempotencyKey: randomUUID(),
      sourceDoc: { type: 'TEST', id: randomUUID(), number: 'QA-01' },
    });
    for (const unitCost of [100, 200])
      await postOpeningStock({ ...posting(), quantity: '10', unitCost });
    await postAdjustment({
      ...posting(),
      direction: 'OUT',
      quantity: '12',
      reason: 'Fixture reduction',
    });
    await assert.rejects(prepareCategoryBackup(pwd, 'UNKNOWN', report), /ITEM_MISSING/);
    const original = await items.findOne({ _id: itemId });
    commands.length = 0;
    populated = await prepareCategoryBackup(pwd, created.sku, report);
    assert.ok(
      commands.every((c) =>
        [
          'hello',
          'connectionStatus',
          'find',
          'aggregate',
          'listIndexes',
          'listCollections',
          'getMore',
          'killCursors',
          'commitTransaction',
        ].includes(c),
      ),
    );
    assert.equal(await categoryPreflight(db), 'absent');
    assert.deepEqual(await items.findOne({ _id: itemId }), original);
    assert.equal((await db.collection('stock_balances').findOne()).value, 1600);
    assert.equal(await db.collection('stock_movements').countDocuments(), 3);
    assert.equal(await db.collection('cost_layers').countDocuments(), 2);
    assert.equal(await db.collection('suppliers').countDocuments(), 1);
    assert.deepEqual((await readdir(populated.folder)).sort(), [
      'inventory.archive.gz.dpapi',
      'manifest.json',
    ]);
    await verifyArchive(populated.folder, populated.manifest);
    await assert.rejects(verifyArchive(populated.folder, { ...populated.manifest, bytes: 0 }));
    const id = basename(populated.folder);
    const approved = () => 'CREATE EMPTY CATEGORIES';
    const selection = await selectCategoryArchive(database, [id], () => populated.manifest);
    const review = () =>
      rehearseGuardedUpgrade(db, selection.id, false, assert.fail, report, selection.hash);
    const apply = (confirm = approved) =>
      rehearseGuardedUpgrade(db, selection.id, true, confirm, report, selection.hash);
    await assert.rejects(
      rehearseGuardedUpgrade(db, id, false, assert.fail, report, 'changed'),
      /CATEGORY_REPLACED/,
    );
    assert.throws(() => proofFolderName('../' + id), /ARCHIVE_NAME/);
    await assert.rejects(
      rehearseGuardedUpgrade({}, id, true, approved, report),
      /CATEGORY_FIXTURE/,
    );
    await assert.rejects(apply(), /PROOF_REQUIRED/);
    commands.length = 0;
    assert.equal(await review(), 'absent');
    assert.ok(
      !commands.some((c) =>
        ['create', 'createIndexes', 'update', 'drop', 'insert', 'delete'].includes(c),
      ),
    );
    await assert.rejects(
      apply(() => ''),
      /CATEGORY_CANCEL/,
    );
    await items.updateOne({ _id: marker._id }, { $set: { name: 'Changed fixture' } });
    await assert.rejects(apply(), /CATEGORY_CHANGED/);
    await items.updateOne({ _id: marker._id }, { $set: { name: marker.name } });
    await assert.rejects(
      apply(async () => {
        await items.updateOne(
          { _id: marker._id },
          { $set: { name: 'Changed during confirmation' } },
        );
        return approved();
      }),
      /CATEGORY_DRIFT/,
    );
    await items.updateOne({ _id: marker._id }, { $set: { name: marker.name } });
    assert.equal(await categoryPreflight(db), 'absent');
    report('abort between collection creation and index creation');
    const failedIndex = t.mock.method(
      mongoose.mongo.Collection.prototype,
      'createIndex',
      async function (key, options) {
        assert.equal(this.collectionName, 'categories');
        assert.equal(options.session.inTransaction(), true);
        throw new Error('simulated interrupt');
      },
    );
    commands.length = 0;
    try {
      await assert.rejects(apply(), /CATEGORY_TRANSACTION/);
      assert.equal(failedIndex.mock.callCount(), 1);
      assert.ok(commands.includes('create') && commands.includes('abortTransaction'));
    } finally {
      failedIndex.mock.restore();
    }
    assert.equal(await review(), 'absent');
    assert.equal((await db.listCollections().toArray()).length, 17);
    await assert.rejects(rehearseCategoryUpgrade({ databaseName: 'other' }), /CATEGORY_FIXTURE/);
    commands.length = 0;
    assert.equal(await categoryPreflight(db), 'absent');
    await assert.rejects(checkRuntimeDatabase(db), /CATEGORY_REQUIRED/);
    assert.ok(
      !commands.some((c) =>
        ['insert', 'update', 'create', 'createIndexes', 'delete', 'drop'].includes(c),
      ),
    );
    commands.length = 0;
    assert.equal(await rehearseCategoryUpgrade(db), 'created');
    assert.deepEqual(
      commands.filter((c) =>
        ['insert', 'update', 'create', 'createIndexes', 'delete', 'drop'].includes(c),
      ),
      ['create', 'createIndexes'],
    );
    assert.deepEqual(await items.findOne({ _id: marker._id }), marker);
    await assert.rejects(prepareCategoryBackup(pwd, created.sku, report), /BACKUP_STATE/);
    assert.equal((await db.listCollections().toArray()).length, 18);
    assert.deepEqual(await prior.findOne(), { _id: 'example', purpose: 'fixture' });
    const categories = db.collection('categories');
    assert.equal((await categories.listIndexes().toArray()).length, 2);
    commands.length = 0;
    assert.equal(await rehearseCategoryUpgrade(db), 'ready');
    assert.ok(
      !commands.some((c) =>
        ['insert', 'update', 'create', 'createIndexes', 'delete', 'drop'].includes(c),
      ),
    );
    await categories.dropIndex('category_name_key');
    await assert.rejects(rehearseCategoryUpgrade(db), /CATEGORY_DRIFT/);
    await assert.rejects(apply(), /CATEGORY_DRIFT/);
    assert.equal((await categories.listIndexes().toArray()).length, 1);
    // Remove only the deliberately broken test fixture, never a live collection.
    assert.equal(db.databaseName, 'test_ims_preinit_source');
    await categories.drop();
    report('interrupted acknowledgement after a real commit');
    const prototype = mongoose.mongo.ClientSession.prototype;
    const commit = prototype.commitTransaction;
    const uncertain = t.mock.method(prototype, 'commitTransaction', async function (...args) {
      const ddl = this.transaction.options.readConcern?.level === 'local';
      const result = await commit.apply(this, args);
      if (ddl) throw new Error('simulated lost acknowledgement');
      return result;
    });
    commands.length = 0;
    try {
      await assert.rejects(apply(), /CATEGORY_COMMIT/);
    } finally {
      uncertain.mock.restore();
    }
    assert.deepEqual(
      commands.filter((c) =>
        ['create', 'createIndexes', 'update', 'drop', 'insert', 'delete'].includes(c),
      ),
      ['create', 'createIndexes'],
    );
    commands.length = 0;
    assert.equal(await review(), 'ready');
    assert.equal(await apply(assert.fail), 'ready');
    assert.ok(
      !commands.some((c) =>
        ['create', 'createIndexes', 'update', 'drop', 'insert', 'delete'].includes(c),
      ),
    );
    assert.equal((await db.listCollections().toArray()).length, 18);
    assert.equal(await categories.countDocuments(), 0);
    assert.deepEqual(await items.findOne({ _id: itemId }), original);
    assert.equal((await db.collection('stock_balances').findOne()).value, 1600);
    report('acknowledged creation and post-commit comparison');
    assert.equal(db.databaseName, 'test_ims_preinit_source');
    await categories.drop();
    assert.equal(await apply(), 'created');
    const collections = await db.listCollections().toArray();
    assert.equal(collections.length, 18);
    let totalIndexes = 0;
    for (const entry of collections) {
      totalIndexes += (await db.collection(entry.name).listIndexes().toArray()).length;
    }
    assert.equal(totalIndexes, 49);
    assert.equal(await categories.countDocuments(), 0);
    assert.equal(await db.collection('stock_movements').countDocuments(), 3);
    assert.equal(await db.collection('cost_layers').countDocuments(), 2);
    assert.equal(await db.collection('suppliers').countDocuments(), 1);
    await writeFile(join(populated.folder, 'inventory.archive.gz.dpapi'), 'corrupt');
    await assert.rejects(verifyArchive(populated.folder, populated.manifest));
    await assert.rejects(review(), /CATEGORY_ARCHIVE/);
    await writeFile(join(backup.folder, 'inventory.archive.gz.dpapi'), 'corrupt');
    await assert.rejects(verifyArchive(backup.folder, backup.manifest));
  } catch (e) {
    t.diagnostic('stage ' + stage + ' failure class ' + e.name + ' code ' + Number(e.code));
    if (e.name === 'AssertionError') throw e;
    // A child-process exception may contain tool output or connection details.
    assert.fail('Disposable maintenance test failed at ' + stage);
  } finally {
    await mongoose.disconnect();
    await repl.stop();
    if (
      populated &&
      populated.manifest.database === database &&
      dirname(populated.folder) === resolve(process.env.LOCALAPPDATA) &&
      /^Inventory-categories-[a-f0-9-]{36}$/.test(basename(populated.folder))
    ) {
      const proof = join(dirname(populated.folder), proofFolderName(basename(populated.folder)));
      if (dirname(proof) === resolve(process.env.LOCALAPPDATA))
        await rm(proof, { recursive: true, force: true });
      await rm(populated.folder, { recursive: true });
    }
    if (
      backup &&
      backup.manifest.database === database &&
      dirname(backup.folder) === resolve(process.env.LOCALAPPDATA) &&
      /^Inventory-preinit-[a-f0-9-]{36}$/.test(basename(backup.folder))
    ) {
      await rm(backup.folder, { recursive: true });
    }
  }
});
