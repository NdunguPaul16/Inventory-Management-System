import test from 'node:test';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { verifyProfile } from './local-target.mjs';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import {
  inspectInventory,
  inspectPurchaseAssignments,
  isolated,
  needsReview,
} from './check-local.mjs';
import { inspectItem } from './check-item-local.mjs';
import { inspectUnits } from './check-units-local.mjs';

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

test('counts assigned and inherited purchasing risks without exposing records or writing', async () => {
  const data = {
    roles: [
      { _id: 'wide', isSystem: true, name: 'Sample', permissions: ['purchasing.*'] },
      { _id: 'custom', name: 'Restricted', permissions: ['purchasing.orders.approve'] },
      {
        _id: 'other',
        permissions: ['purchasing.orders.submit', 'users.update', 'purchasing.approve'],
      },
    ],
    users: [
      { roleIds: ['wide'], isActive: true },
      { roleIds: ['custom', 'other'], isActive: false },
      { roleIds: ['missing'], isActive: true },
    ],
  };
  let closed = false;
  const session = {
    endSession() {
      closed = true;
    },
    withTransaction(fn, options) {
      assert.equal(options.readConcern.level, 'snapshot');
      return fn();
    },
  };
  const db = {
    client: { startSession: () => session },
    collection(name) {
      return {
        find(_filter, options) {
          assert.equal(options.session, session);
          if (name === 'users')
            assert.deepEqual(options.projection, { _id: 0, roleIds: 1, isActive: 1 });
          return name === 'roles' ? { toArray: () => data.roles } : data.users;
        },
      };
    },
  };
  const result = await inspectPurchaseAssignments(db);
  assert.equal(closed, true);
  assert.deepEqual(result, {
    systemRoles: 1,
    customRoles: 2,
    systemDrift: 8,
    customApprovalRoles: 1,
    users: 3,
    inactive: 1,
    unresolved: 1,
    wildcard: 1,
    literal: 1,
    legacy: 1,
    combinedDuties: 2,
    assignmentEditors: 1,
  });
  assert.doesNotMatch(JSON.stringify(result), /Restricted|purchasing\.orders|Sample|missing/);
});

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
  const randomValue = () => randomBytes(32).toString('hex');
  const user = 'fixture_inspection';
  const pass = randomValue();
  const database = 'test_inspection';
  const repl = await MongoMemoryReplSet.create({
    replSet: {
      count: 1,
      ip: '127.0.0.1',
      name: database,
      auth: {
        enable: true,
        customRootPwd: randomValue(),
        keyfileContent: randomValue(),
        extraUsers: [
          { database, createUser: user, pwd: pass, roles: [{ role: 'readWrite', db: database }] },
        ],
      },
    },
    // Match the workspace fixture's cold-start budget on Windows, before any inspection.
    instanceOpts: [{ launchTimeout: 60_000 }],
  });
  try {
    mongoose.set('autoCreate', false);
    mongoose.set('autoIndex', false);
    const endpoint = new globalThis.URL(repl.getUri(database));
    assert.equal(endpoint.hostname, '127.0.0.1');
    assert.ok(Number(endpoint.port) > 0 && !['27017', '27018'].includes(endpoint.port));
    await mongoose.connect(endpoint.href, {
      user,
      pass,
      authSource: database,
      autoCreate: false,
      autoIndex: false,
      monitorCommands: true,
    });
    const db = mongoose.connection.db;
    assert.equal(db.databaseName, 'test_inspection');
    assert.deepEqual((await db.command({ connectionStatus: 1 })).authInfo.authenticatedUsers, [
      { user, db: database },
    ]);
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
    assert.equal((await inspectPurchaseAssignments(db)).users, 0);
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
    await assert.rejects(inspectUnits(db), /UNIT_SCHEMA/);
    for (const name of [
      'locations',
      'categories',
      'suppliers',
      'stock_movements',
      'stock_balances',
      'cost_layers',
      'stock_counts',
      'posting_requests',
      'stock_action_requests',
      'serial_numbers',
      'counters',
    ]) {
      await db.collection(name).insertOne({ note: 'private marker' });
    }
    await db.collection('items').updateOne(
      { _id: insertedId },
      {
        $set: {
          baseUnit: 'PCS',
          trackSerial: false,
          unitConversions: [{ unit: '1 BOX', baseQuantity: '10' }],
        },
      },
    );
    await db.collection('items').insertMany(
      Array.from({ length: 25 }, (_, i) => ({
        sku: 'PRIVATE-' + i,
        isActive: false,
        trackSerial: false,
        baseUnit: 'PCS',
      })),
    );
    commands.clear();
    assert.deepEqual(await inspectUnits(db), {
      reviewed: 26,
      flagged: 1,
      conversions: 1,
      issues: { prefix: 1 },
      distinct: 2,
    });
    assert.deepEqual([...commands].sort(), ['find', 'listCollections']);
  } finally {
    await mongoose.disconnect();
    await repl.stop();
  }
});

test('an untrusted profile is rejected before parsing or connecting', () => {
  for (const input of ['', '{}', JSON.stringify(fixture)])
    assert.throws(() => verifyProfile(input), /LOCAL_PROFILE/);
});
