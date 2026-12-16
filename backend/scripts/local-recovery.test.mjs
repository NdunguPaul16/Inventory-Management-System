import { localTarget } from './local-target.mjs';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import process from 'node:process';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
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
  const repl = await MongoMemoryReplSet.create({
    replSet: { name: 'test_ims_recovery', ip: '127.0.0.1', count: 1 },
  });
  try {
    const uri = repl.getUri(source);
    const endpoint = new globalThis.URL(uri);
    assert.equal(endpoint.hostname, '127.0.0.1');
    assert.ok(Number(endpoint.port) > 0 && !['27017', '27018'].includes(endpoint.port));
    mongoose.set('autoCreate', false);
    mongoose.set('autoIndex', false);
    await import('../src/app.ts');
    await mongoose.connect(uri, { autoCreate: false, autoIndex: false });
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
    const item = await Item.create({
      sku: 'QA-01',
      name: 'Demo item',
      type: 'TRADING_GOOD',
      baseUnit: 'PCS',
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
    assert.equal(original.suppliers.documents.length, 1);
    assert.ok(original.audit_logs.documents.some((row) => row.action === 'supplier.create'));
    assert.equal(original.stock_balances.documents[0].value, 1600);
    assert.equal(original.stock_balances.documents[0].onHand.toString(), '8');
    const options = [
      '--host',
      '127.0.0.1',
      '--port',
      endpoint.port,
      '--gzip',
      '--archive',
      '--quiet',
    ];
    const run = promisify(execFile);
    const { stdout: archive } = await run('mongodump', [...options, '--db', source], {
      encoding: 'buffer',
      windowsHide: true,
      timeout: 30000,
    });
    assert.ok(archive.length);
    const restore = run(
      'mongorestore',
      [
        ...options,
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
    assert.deepEqual(await snapshot(restored), original);
    await mongoose.disconnect();
    await mongoose.connect(repl.getUri(target), { autoCreate: false, autoIndex: false });
    assert.equal(mongoose.connection.db.databaseName, target);
    const report = await inspectInventory(mongoose.connection.db);
    assert.deepEqual(report.unexpected, [{ documents: 1, indexes: 1 }]);
    assert.equal(report.snapshotKeys, 1);
    assert.equal(report.ledgerDifferences, 0);
    assert.equal(report.invalidAuditShape, 0);
    assert.equal(report.missingSupplierIndexes, 0);
    assert.equal(report.missingCountIndexes, 0);
    for (const missing of Object.values(report.unmatchedKeys)) assert.equal(missing, 0);
  } finally {
    await mongoose.disconnect();
    await repl.stop();
  }
});
