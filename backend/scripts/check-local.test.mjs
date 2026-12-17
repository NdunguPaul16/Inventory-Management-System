import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyProfile } from './local-target.mjs';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { inspectInventory, isolated, needsReview } from './check-local.mjs';
import { inspectItem } from './check-item-local.mjs';

const fixture = {
  database: 'fixture_local',
  account: 'fixture_app',
  replica: 'fixture_set',
  day: '2001-01-01',
  priorHash: '0'.repeat(64),
};
const hello = {
  setName: 'fixture_set',
  isWritablePrimary: true,
  hosts: ['localhost:27017'],
  me: 'localhost:27017',
};
const auth = {
  authenticatedUsers: [{ user: 'fixture_app', db: 'fixture_local' }],
  authenticatedUserRoles: [{ role: 'readWrite', db: 'fixture_local' }],
};

test('accepts the pinned single primary and rejects alternate targets', () => {
  assert.ok(isolated(hello, auth, 'fixture_local', fixture));
  for (const change of [
    { hosts: ['remote:27017'] },
    { me: 'localhost:27018' },
    { setName: 'other' },
    { isWritablePrimary: false },
    { arbiters: ['remote:27017'] },
  ])
    assert.equal(isolated({ ...hello, ...change }, auth, 'fixture_local', fixture), false);
  assert.equal(isolated(hello, auth, 'ims', fixture), false);
});
test('rejects anonymous, extra, elevated and cross-database grants', () => {
  for (const change of [
    { authenticatedUsers: [] },
    { authenticatedUsers: [{ user: 'other', db: 'fixture_local' }] },
    { authenticatedUserRoles: [...auth.authenticatedUserRoles, { role: 'backup', db: 'admin' }] },
    { authenticatedUserRoles: [{ role: 'dbOwner', db: 'fixture_local' }] },
    { authenticatedUserRoles: [{ role: 'readWrite', db: 'other' }] },
  ])
    assert.equal(isolated(hello, { ...auth, ...change }, 'fixture_local', fixture), false);
});
test('checks a disposable replica snapshot without creating missing collections or writing data', async () => {
  const repl = await MongoMemoryReplSet.create({
    replSet: { count: 1, ip: '127.0.0.1', name: 'test_inspection' },
    // Match the workspace fixture's cold-start budget on Windows, before any inspection.
    instanceOpts: [{ launchTimeout: 60_000 }],
  });
  try {
    mongoose.set('autoCreate', false);
    mongoose.set('autoIndex', false);
    await mongoose.connect(repl.getUri('test_inspection'), {
      autoCreate: false,
      autoIndex: false,
      monitorCommands: true,
    });
    const db = mongoose.connection.db;
    assert.equal(db.databaseName, 'test_inspection');
    assert.equal((await db.command({ hello: 1 })).setName, 'test_inspection');
    await db.collection('audit_logs').insertOne({ action: 'bad' });
    await db.collection('old_fixture').insertOne({ note: 'private marker' });
    await db.collection('bootstrap_locks').insertOne({ _id: 'private marker' });
    await db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 3600 });
    const commands = new Set();
    mongoose.connection
      .getClient()
      .on('commandStarted', (event) => commands.add(event.commandName));
    const report = await inspectInventory(db);
    assert.equal(report.namespaceCount, 4);
    assert.equal(report.counts.bootstrap_locks, 1);
    assert.equal(report.missingCollections.length, 14);
    assert.equal(report.extraIndexes, 1);
    assert.equal(report.unmatchedKeys.sessions, 2);
    assert.deepEqual(report.unexpected, [{ documents: 1, indexes: 1 }]);
    assert.doesNotMatch(JSON.stringify(report), /old_fixture|private marker/);
    assert.equal(needsReview(report), true);
    assert.equal(report.missingSupplierIndexes, 5);
    assert.equal(report.missingCountIndexes, 4);
    assert.equal(report.invalidAuditShape, 1);
    assert.equal(report.snapshotKeys, 0);
    assert.ok(report.pendingRoles > 0);
    assert.ok(commands.has('commitTransaction'));
    for (const cmd of commands)
      assert.ok(
        [
          'listCollections',
          'find',
          'aggregate',
          'listIndexes',
          'getMore',
          'killCursors',
          'commitTransaction',
        ].includes(cmd),
        cmd,
      );
    assert.equal((await db.listCollections().toArray()).length, 4);
    await db.createCollection('users', { viewOn: 'old_fixture', pipeline: [] });
    commands.clear();
    const blocked = await inspectInventory(db);
    assert.equal(blocked.namespaceCount, 6);
    assert.deepEqual(
      blocked.nonstandard.sort((a, b) => a.type.localeCompare(b.type)),
      [
        { name: 'unrecognized', type: 'collection' }, // system.views
        { name: 'users', type: 'view' },
      ],
    );
    assert.equal(needsReview(blocked), true);
    assert.equal(blocked.snapshotKeys, undefined);
    assert.deepEqual([...commands].sort(), ['aggregate', 'listCollections', 'listIndexes']);
    const { insertedId } = await db
      .collection('items')
      .insertOne({ sku: 'TEST-01', isActive: true });
    await assert.rejects(inspectItem(db, 'unknown'), /ITEM_MISSING/);
    await assert.rejects(inspectItem(db, 'TEST-01'), /ITEM_AUDIT/);
    const entry = { entityId: String(insertedId), action: 'item.create', entityType: 'item' };
    await db.collection('audit_logs').insertOne({ ...entry });
    commands.clear();
    assert.deepEqual(await inspectItem(db, ' test-01 '), {
      active: true,
      conversionRows: 0,
      movements: 0,
      balances: 0,
      layers: 0,
    });
    assert.deepEqual([...commands].sort(), ['aggregate', 'find']);
    await db.collection('audit_logs').insertOne({ ...entry });
    await assert.rejects(inspectItem(db, 'TEST-01'), /ITEM_AUDIT/);
  } finally {
    await mongoose.disconnect();
    await repl.stop();
  }
});

test('an untrusted profile is rejected before parsing or connecting', () => {
  for (const input of ['', '{}', JSON.stringify(fixture)])
    assert.throws(() => verifyProfile(input), /LOCAL_PROFILE/);
});
