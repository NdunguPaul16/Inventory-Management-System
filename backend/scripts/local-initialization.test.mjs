import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { URL } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { inspectInventory, needsReview } from './check-local.mjs';

const database = 'test_ims_init';
const replica = 'test_init_rs';
const account = 'test_inventory';
const roles = [{ role: 'readWrite', db: database }];
const secret = () => randomBytes(32).toString('hex');

// Expected secondary indexes. Every collection also has its own _id index.
const plan = {
  audit_logs: 3,
  bootstrap_locks: 0,
  categories: 1,
  cost_layers: 2,
  counters: 0,
  items: 1,
  locations: 1,
  posting_requests: 0,
  roles: 1,
  serial_numbers: 2,
  sessions: 2,
  stock_action_requests: 2,
  stock_balances: 1,
  stock_counts: 4,
  stock_movements: 5,
  suppliers: 5,
  users: 1,
};

async function snapshot(db, existing) {
  const result = {};
  const expected = existing ? { ...plan, prior_probe: 0 } : plan;
  for (const name of Object.keys(expected)) {
    const collection = db.collection(name);
    const indexes = await collection.listIndexes().toArray();
    assert.equal(indexes.length, expected[name] + 1, name);
    result[name] = {
      indexes: indexes.sort((a, b) => a.name.localeCompare(b.name)),
      rows: await collection.find().sort({ _id: 1 }).toArray(),
    };
  }
  return result;
}

for (const existing of [false, true]) {
  test(
    'authenticated setup and repeat with ' +
      (existing ? 'one prior test collection' : 'an empty catalog'),
    async (t) => {
      const pwd = secret();
      const repl = await MongoMemoryReplSet.create({
        instanceOpts: [{ launchTimeout: 60_000 }],
        replSet: {
          name: replica,
          ip: '127.0.0.1',
          count: 1,
          auth: {
            enable: true,
            customRootPwd: secret(),
            keyfileContent: secret(),
            extraUsers: [{ database, createUser: account, pwd, roles }],
          },
        },
      });
      try {
        const uri = repl.getUri(database);
        const endpoint = new URL(uri);
        assert.equal(endpoint.hostname, '127.0.0.1');
        assert.ok(Number(endpoint.port) > 0 && !['27017', '27018'].includes(endpoint.port));
        mongoose.set('autoCreate', false);
        mongoose.set('autoIndex', false);
        await mongoose.connect(uri, {
          autoCreate: false,
          autoIndex: false,
          directConnection: true,
          replicaSet: replica,
          user: account,
          pass: pwd,
          authSource: database,
          monitorCommands: true,
        });
        const db = mongoose.connection.db;
        assert.equal(db.databaseName, database);
        const hello = await db.command({ hello: 1 });
        assert.equal(hello.setName, replica);
        assert.equal(hello.isWritablePrimary, true);
        assert.deepEqual(hello.hosts, [endpoint.host]);
        const { authInfo } = await db.command({ connectionStatus: 1 });
        assert.deepEqual(authInfo.authenticatedUsers, [{ user: account, db: database }]);
        assert.deepEqual(authInfo.authenticatedUserRoles, roles);
        assert.deepEqual(await db.listCollections().toArray(), []);
        // A synthetic, explicitly identified stand-in for a pre-existing collection.
        const probe = db.collection('prior_probe');
        const marker = { _id: 'fixture', purpose: 'permission check' };
        if (existing) await probe.insertOne({ ...marker });
        const previous = existing
          ? { rows: [marker], indexes: await probe.listIndexes().toArray() }
          : null;
        const expectedUnknown = existing ? [{ documents: 1, indexes: 1 }] : [];
        const before = await inspectInventory(db);
        assert.equal(before.namespaceCount, expectedUnknown.length);
        assert.deepEqual(before.unexpected, expectedUnknown);
        assert.equal(before.pendingRoles, 8);
        assert.equal(before.snapshotKeys, 0);
        assert.equal(needsReview(before), true);
        assert.deepEqual(
          before.unmatchedKeys,
          Object.fromEntries(Object.entries(plan).map(([name, n]) => [name, n + 1])),
        );
        const { seedDefaultRoles } = await import('../src/modules/roles/service.ts');
        const commands = [];
        const inserts = [];
        mongoose.connection.getClient().on('commandStarted', ({ commandName, command }) => {
          commands.push(commandName);
          if (commandName === 'insert') {
            inserts.push({
              collection: command.insert,
              transactional: command.autocommit === false,
              transaction: command.txnNumber?.toString(),
              session: command.lsid?.id.toString('hex'),
            });
          }
        });
        // Test-only: never accept an external target or invoke any migration.
        for (const model of Object.values(mongoose.models)) {
          await model.createCollection();
          await model.createIndexes();
        }
        const schema = await inspectInventory(db);
        assert.equal(schema.pendingRoles, 8);
        assert.equal(schema.namespaceCount, 17 + expectedUnknown.length);
        assert.deepEqual(schema.missingCollections, []);
        assert.deepEqual(schema.unexpected, expectedUnknown);
        assert.deepEqual(schema.nonstandard, []);
        assert.equal(schema.extraIndexes, 0);
        assert.ok(Object.values(schema.unmatchedKeys).every((n) => n === 0));
        assert.equal(schema.missingCountIndexes, 0);
        assert.equal(schema.missingSupplierIndexes, 0);
        assert.ok(Object.values(schema.counts).every((n) => n === 0 || n === null));
        commands.length = 0;
        await seedDefaultRoles();
        assert.equal(commands.filter((c) => c === 'commitTransaction').length, 1);
        assert.deepEqual(
          new Set(inserts.map((i) => i.collection)),
          new Set(['roles', 'audit_logs']),
        );
        assert.ok(
          inserts.every(
            (i) =>
              i.transactional &&
              i.session &&
              i.transaction &&
              i.transaction === inserts[0].transaction &&
              i.session === inserts[0].session,
          ),
        );
        const first = await inspectInventory(db);
        assert.equal(first.namespaceCount, 17 + expectedUnknown.length);
        assert.deepEqual(first.unexpected, expectedUnknown);
        assert.equal(needsReview(first), existing);
        assert.equal(first.pendingRoles, 0);
        assert.equal(first.ledgerDifferences, 0);
        assert.equal(first.invalidAuditShape, 0);
        assert.equal(first.missingCountIndexes, 0);
        assert.equal(first.missingSupplierIndexes, 0);
        assert.ok(Object.values(first.unmatchedKeys).every((n) => n === 0));
        assert.equal(first.snapshotKeys, 0);
        for (const name of Object.keys(plan)) {
          assert.equal(first.counts[name], ['roles', 'audit_logs'].includes(name) ? 8 : 0, name);
        }
        const saved = await snapshot(db, existing);
        if (existing) assert.deepEqual(saved.prior_probe, previous);
        const events = saved.audit_logs.rows;
        for (const role of saved.roles.rows) {
          const matching = events.filter(
            (e) =>
              e.action === 'role.seed' &&
              e.entityType === 'role' &&
              e.entityId === String(role._id),
          );
          assert.equal(matching.length, 1);
          assert.equal(matching[0].after.name, role.name);
          assert.deepEqual(matching[0].after.permissions, [...role.permissions].sort());
        }
        // Exercise the actual repeat calls as well as comparing final state.
        commands.length = 0;
        for (const model of Object.values(mongoose.models)) {
          await model.createCollection();
          await model.createIndexes();
        }
        await seedDefaultRoles();
        assert.equal(
          commands.some((c) =>
            [
              'insert',
              'update',
              'delete',
              'drop',
              'dropIndexes',
              'findAndModify',
              'bulkWrite',
            ].includes(c),
          ),
          false,
        );
        assert.deepEqual(await inspectInventory(db), first);
        assert.deepEqual(await snapshot(db, existing), saved);
        t.diagnostic(
          '16 application collections, 46 application indexes, 8 system roles and 8 linked audit events unchanged on repeat',
        );
      } finally {
        await mongoose.disconnect();
        await repl.stop();
      }
    },
  );
}
