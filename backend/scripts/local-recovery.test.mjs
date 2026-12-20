import { localTarget } from './local-target.mjs';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import process from 'node:process';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { previewPurchaseEvidence, requiresConversionRevision } from '@ims/shared';
import { createCategory } from '../src/modules/inventory/categories/service.ts';
import { inspectCategories } from '../src/modules/inventory/categories/readiness.ts';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Item } from '../src/modules/inventory/items/model.ts';
import { Location } from '../src/modules/inventory/locations/model.ts';
import {
  postOpeningStock,
  postAdjustment,
  assertStockInvariants,
} from '../src/modules/inventory/engine/service.ts';
import { createSupplier } from '../src/modules/suppliers/service.ts';
import '../src/modules/inventory/count-model.ts';
import { inspectInventory } from './check-local.mjs';

if (process.platform === 'win32' && process.env.npm_lifecycle_event === 'test:recovery') {
  process.env.MONGOMS_SYSTEM_BINARY ??= localTarget().binary;
  process.env.MONGOMS_RUNTIME_DOWNLOAD = 'false';
  process.env.MONGOMS_VERSION ??= localTarget().version;
}

async function snapshot(db) {
  const result = {};
  const names = (await db.listCollections({}, { nameOnly: true }).toArray())
    .map((c) => c.name)
    .sort();
  for (const name of names) {
    const collection = db.collection(name);
    result[name] = {
      documents: await collection.find().sort({ _id: 1 }).toArray(),
      indexes: (await collection.listIndexes().toArray()).sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    };
  }
  return result;
}

test('round trips fictional supplier, audit and FIFO data through MongoDB Database Tools', async () => {
  const source = 'test_ims_dump',
    target = 'test_ims_restore';
  const secret = () => randomBytes(32).toString('hex');
  const user = 'fixture_recovery';
  const pass = secret();
  const login = { user, pass, authSource: source, autoCreate: false, autoIndex: false };
  const repl = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60_000 }],
    replSet: {
      name: 'test_ims_recovery',
      auth: {
        enable: true,
        customRootPwd: secret(),
        keyfileContent: secret(),
        extraUsers: [
          {
            database: source,
            createUser: user,
            pwd: pass,
            roles: [source, target].map((db) => ({ role: 'readWrite', db })),
          },
        ],
      },
      ip: '127.0.0.1',
      count: 1,
    },
  });
  try {
    const uri = repl.getUri(source);
    const endpoint = new globalThis.URL(uri);
    assert.equal(endpoint.hostname, '127.0.0.1');
    assert.ok(Number(endpoint.port) > 0 && !['27017', '27018'].includes(endpoint.port));
    mongoose.set('autoCreate', false);
    mongoose.set('autoIndex', false);
    await import('../src/app.ts');
    await mongoose.connect(uri, login);
    const db = mongoose.connection.db;
    assert.equal(db.databaseName, source);
    const hello = await db.command({ hello: 1 });
    assert.equal(hello.setName, 'test_ims_recovery');
    assert.equal(hello.isWritablePrimary, true);
    assert.equal(hello.hosts.length, 1);
    const restored = mongoose.connection.getClient().db(target);
    assert.deepEqual(await snapshot(restored), {});
    // Include a non-model collection so a model-only backup would fail comparison.
    await db.collection('prior_probe').insertOne({ _id: 'fixture', purpose: 'permission check' });
    for (const model of Object.values(mongoose.models)) {
      await model.createCollection();
      await model.createIndexes();
    }
    const actor = new mongoose.Types.ObjectId();
    await createSupplier(
      { name: 'Fictional Supplier', supportedCurrencies: ['KES'], paymentTermsDays: 14 },
      String(actor),
    );
    const category = await createCategory({ name: 'Fictional panels' }, String(actor));
    const item = await Item.create({
      categoryId: category.id,
      sku: 'QA-01',
      name: 'Demo item',
      type: 'TRADING_GOOD',
      baseUnit: 'PCS',
      unitConversions: [{ unit: 'BOX', baseQuantity: '8.00' }],
    });
    const location = await Location.create({ code: 'DEMO', name: 'Demo store', type: 'WAREHOUSE' });
    const posting = () => ({
      postedBy: actor,
      itemId: item._id,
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
      reason: 'Demo reduction',
    });
    assert.equal((await assertStockInvariants()).checked, 1);
    const original = await snapshot(db);
    const unitSource = (record) => ({
      id: String(record._id),
      sku: record.sku,
      updatedAt: record.updatedAt.toISOString(),
      baseUnit: record.baseUnit,
      isActive: record.isActive,
      trackSerial: record.trackSerial,
      unitConversions: record.unitConversions,
    });
    const evidence = previewPurchaseEvidence(
      unitSource(original.items.documents[0]),
      '0.125',
      'BOX',
      { unitPrice: '12.00', currency: 'KES' },
    );
    assert.equal(evidence.ok, true);
    assert.equal(evidence.evidence.baseQuantity, '1');
    assert.deepEqual(await snapshot(db), original);
    assert.equal(original.suppliers.documents.length, 1);
    assert.ok(original.audit_logs.documents.some((row) => row.action === 'supplier.create'));
    assert.equal(original.stock_balances.documents[0].value, 1600);
    assert.equal(original.stock_balances.documents[0].onHand.toString(), '8');
    assert.equal(String(original.items.documents[0].categoryId), category.id);
    assert.equal(await inspectCategories(db), 'ready');
    const options = [
      '--username',
      user,
      '--authenticationDatabase',
      source,
      '--host',
      '127.0.0.1',
      '--port',
      endpoint.port,
      '--gzip',
      '--archive',
      '--quiet',
    ];
    const run = promisify(execFile);
    const dump = run('mongodump', [...options, '--db', source], {
      encoding: 'buffer',
      windowsHide: true,
      timeout: 30000,
    });
    dump.child.stdin.end(pass + '\n');
    const { stdout: archive } = await dump;
    assert.ok(archive.length);
    // The archive travels on stdin. Only the random fixture password goes in the temporary config.
    const folder = await mkdtemp(join(tmpdir(), 'inventory-recovery-'));
    const config = join(folder, 'fixture.yml');
    await writeFile(config, 'password: "' + pass + '"\n', { flag: 'wx', mode: 0o600 });
    try {
      const restore = run(
        'mongorestore',
        [
          ...options,
          '--config',
          config,
          '--stopOnError',
          '--nsInclude',
          source + '.*',
          '--nsFrom',
          source + '.*',
          '--nsTo',
          target + '.*',
        ],
        { windowsHide: true, timeout: 30000 },
      );
      restore.child.stdin.end(archive);
      await restore;
    } finally {
      await unlink(config);
      await rmdir(folder);
    }
    const recovered = await snapshot(restored);
    assert.deepEqual(recovered, original);
    const sourceAfterRestore = unitSource(recovered.items.documents[0]);
    assert.equal(requiresConversionRevision(evidence.evidence, sourceAfterRestore), false);
    assert.equal(
      requiresConversionRevision(evidence.evidence, {
        ...sourceAfterRestore,
        unitConversions: [{ unit: 'BOX', baseQuantity: '12' }],
      }),
      true,
    );
    assert.equal(evidence.evidence.factor, '8.00');
    assert.deepEqual(await snapshot(restored), original);
    await mongoose.disconnect();
    await mongoose.connect(repl.getUri(target), login);
    assert.equal(mongoose.connection.db.databaseName, target);
    assert.equal(await inspectCategories(mongoose.connection.db), 'ready');
    const report = await inspectInventory(mongoose.connection.db);
    assert.deepEqual(report.unexpected, [{ documents: 1, indexes: 1 }]);
    assert.equal(report.snapshotKeys, 1);
    assert.equal(report.ledgerDifferences, 0);
    assert.equal(report.invalidAuditShape, 0);
    assert.equal(report.missingSupplierIndexes, 0);
    assert.equal(report.missingCountIndexes, 0);
    for (const missing of Object.values(report.unmatchedKeys)) assert.equal(missing, 0);
    // Validate atomic installation on the restored fixture, including populated FIFO data.
    const { rehearseOrderStorage } = await import('../test/order-storage.ts');
    const { orderCollections, inspectOrders } = await import('../src/modules/purchases/storage.ts');
    const copy = mongoose.connection.db;
    await assert.rejects(
      rehearseOrderStorage(copy, () => {
        throw new Error('interrupted');
      }),
      /interrupted/,
    );
    assert.deepEqual(await snapshot(copy), original);
    await rehearseOrderStorage(copy);
    await rehearseOrderStorage(copy);
    assert.equal(await inspectOrders(copy), 'ready');
    const after = await snapshot(copy);
    const added = orderCollections(copy);
    assert.equal(added.length, 3);
    assert.equal(
      added.reduce((n, key) => n + after[key].indexes.length, 0),
      9,
    );
    for (const key of added) {
      assert.deepEqual(after[key].documents, []);
      delete after[key];
    }
    assert.deepEqual(after, original);
    const verified = await inspectInventory(copy);
    assert.equal(verified.purchaseState, 'ready');
    assert.deepEqual(verified.unexpected, report.unexpected);
    assert.equal(verified.ledgerDifferences, 0);
    assert.equal(verified.invalidAuditShape, 0);
    assert.equal((await assertStockInvariants()).checked, 1);
  } finally {
    await mongoose.disconnect();
    await repl.stop();
  }
});
