import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  connectionProblem,
  historicalName,
  readPrior,
  verifyCatalog,
  verifyPlan,
  verifyCategoryPlan,
} from './diagnose-local.mjs';
import { isolationProblem } from './check-local.mjs';
import { checkedRead, safeReason } from './local-diagnostics.mjs';

const fixture = {
  database: 'fixture_local',
  account: 'fixture_app',
  replica: 'fixture_set',
  day: '2001-01-01',
  priorHash: '0'.repeat(64),
};
const listener = 'TCP 127.0.0.1:27017 0.0.0.0:0 LISTENING 12';
const pair = (port, pid) =>
  'TCP 127.0.0.1:27017 127.0.0.1:' +
  port +
  ' ESTABLISHED 12\r\nTCP 127.0.0.1:' +
  port +
  ' 127.0.0.1:27017 ESTABLISHED ' +
  pid;
const single = [listener, pair(40000, 21), pair(40001, 21)].join('\r\n');

test('two probe sockets plus six sockets from another process block the preflight', () => {
  const other = Array.from({ length: 6 }, (_, i) => pair(41000 + i, 59));
  assert.match(connectionProblem([single, ...other].join('\n'), 21), /^SOCKET_OTHER_CLIENT/);
  assert.equal(connectionProblem(single, 21), null);
  assert.equal(
    connectionProblem(single + '\nTCP 127.0.0.1:46000 127.0.0.1:27017 TIME_WAIT 0', 21),
    null,
  );
});

test('only paired loopback sockets owned by the verified listener can accompany the probe', () => {
  const self = [pair(41101, 12), pair(41102, 12), pair(41103, 12)].join('\n');
  const socketSet = single + '\n' + self;
  assert.equal(connectionProblem(socketSet, 21, '12'), null);
  for (const pid of [undefined, '0', '34'])
    assert.match(connectionProblem(socketSet, 21, pid), /^SOCKET_OTHER_CLIENT/);
  assert.match(
    connectionProblem(socketSet + '\n' + pair(42000, 55), 21, '12'),
    /^SOCKET_OTHER_CLIENT/,
  );
  assert.match(connectionProblem(listener + '\n' + self, 21, '12'), /^SOCKET_MISSING/);
  assert.match(
    connectionProblem(socketSet.replaceAll('127.0.0.1:41102', '192.0.2.1:41102'), 21, '12'),
    /^SOCKET_OTHER_CLIENT/,
  );
  assert.match(
    connectionProblem(socketSet.replace('41102 ESTABLISHED 12', '41102 ESTABLISHED 45'), 21, '12'),
    /^SOCKET_PAIR/,
  );
  assert.match(connectionProblem(socketSet + '\n' + pair(41102, 12), 21, '12'), /^SOCKET_PAIR/);
  assert.match(
    connectionProblem(socketSet.replace('41101 ESTABLISHED', '41101 CLOSE_WAIT'), 21, '12'),
    /^SOCKET_TRANSITION/,
  );
});

test('netstat diagnostics separate missing listener, missing client, transition and unmatched peer', () => {
  assert.match(connectionProblem('', 21), /^SOCKET_LISTENER/);
  assert.match(connectionProblem(single + '\n' + listener, 21), /^SOCKET_LISTENER/);
  assert.match(connectionProblem(listener, 21), /^SOCKET_MISSING/);
  assert.match(
    connectionProblem(single.replace('ESTABLISHED', 'CLOSE_WAIT'), 21),
    /^SOCKET_TRANSITION/,
  );
  assert.match(
    connectionProblem(single.replace('ESTABLISHED 12', 'ESTABLISHED 88'), 21),
    /^SOCKET_PAIR/,
  );
});

test('database, topology, identity and grant checks identify the failing boundary', () => {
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
  const check = (h = {}, a = {}, name = 'fixture_local') =>
    isolationProblem({ ...hello, ...h }, { ...auth, ...a }, name, fixture);
  assert.equal(check(), null);
  assert.match(check({}, {}, 'other'), /^TARGET_DATABASE/);
  assert.match(check({ setName: 'other' }), /^TARGET_SET/);
  assert.match(check({ isWritablePrimary: false }), /^TARGET_PRIMARY/);
  assert.match(check({ passives: ['other'] }), /^TARGET_MEMBERS/);
  assert.match(check({}, { authenticatedUsers: [] }), /^TARGET_USER/);
  assert.match(check({}, { authenticatedUserRoles: [] }), /^TARGET_GRANT/);
});

test('untrusted errors and historical names stay out of public reasons', async () => {
  const raw = new Error('private-marker');
  assert.doesNotMatch(safeReason(raw), /private-marker/);
  await assert.rejects(
    checkedRead('CATALOG_COUNT — inspect access.', () => {
      throw raw;
    }),
    (e) => safeReason(e) === 'CATALOG_COUNT — inspect access.',
  );
  const rows = [20320, 20345].map((id) =>
    JSON.stringify({
      id,
      t: { $date: '2001-01-01' },
      attr: { namespace: 'fixture_local.private-marker' },
    }),
  );
  await assert.rejects(
    historicalName(['not json', ...rows], fixture),
    (e) => /^HISTORY_MISSING/.test(safeReason(e)) && !safeReason(e).includes('private-marker'),
  );
});

test('protected collection failures stop before disclosure or record access', async () => {
  const entry = {
    name: 'private-marker',
    type: 'collection',
    options: {},
    info: { uuid: 'fixture' },
  };
  const inspect = (entries, databaseName = 'fixture_local', indexes = [], records = []) =>
    readPrior(
      {
        databaseName,
        listCollections: () => ({ toArray: async () => entries }),
        collection: () => ({
          listIndexes: () => ({ toArray: async () => indexes }),
          find: () => ({ limit: () => ({ toArray: async () => records }) }),
        }),
      },
      fixture,
    );
  await assert.rejects(inspect([]), /PRIOR_COUNT/);
  await assert.rejects(inspect([{ ...entry, type: 'view' }]), /PRIOR_TYPE/);
  await assert.rejects(inspect([{ ...entry, info: {} }]), /PRIOR_UUID/);
  await assert.rejects(
    inspect([entry]),
    (e) => /^PRIOR_NAME/.test(safeReason(e)) && !safeReason(e).includes('private-marker'),
  );
  await assert.rejects(inspect([entry], 'test_ims_preinit_source'), /PRIOR_INDEX/);
  const index = [{ name: '_id_', key: { _id: 1 } }];
  await assert.rejects(inspect([entry], 'test_ims_preinit_source', index), /PRIOR_DOCUMENTS/);
  await assert.rejects(inspect([entry], 'test_ims_preinit_source', index, [{}]), /PRIOR_BSON/);
});

test('approved model and role definitions match the pinned plan and drift is rejected', async () => {
  mongoose.set('autoCreate', false);
  mongoose.set('autoIndex', false);
  await import('../src/app.ts');
  const { DEFAULT_ROLES } = await import('../src/modules/roles/service.ts');
  const all = Object.values(mongoose.models)
    .map((m) => [m.collection.name, m.schema.indexes()])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  verifyCategoryPlan(all, DEFAULT_ROLES);
  const specs = all.filter(([name]) => name !== 'categories');
  assert.throws(() => verifyCategoryPlan(specs, DEFAULT_ROLES), /CATEGORY_PLAN/);
  assert.throws(
    () => verifyCategoryPlan([...specs, ['categories', []]], DEFAULT_ROLES),
    /CATEGORY_PLAN/,
  );
  assert.equal(specs.length, 16);
  assert.equal(
    specs.reduce((n, [, indexes]) => n + indexes.length, 0),
    30,
  );
  assert.equal(DEFAULT_ROLES.length, 8);
  verifyPlan(specs, DEFAULT_ROLES);
  assert.throws(() => verifyPlan(specs.slice(1), DEFAULT_ROLES), /PLAN_DRIFT/);
  assert.throws(() => verifyPlan(specs, DEFAULT_ROLES.slice(1)), /PLAN_DRIFT/);
});

test('catalog, ledger, audit and role changes fail closed with targeted guidance', () => {
  const r = {
    counts: { audit_log: null, roles: null },
    nonstandard: [],
    unexpected: [{ documents: 1, indexes: 1 }],
    extraIndexes: 0,
    ledgerDifferences: 0,
    snapshotKeys: 0,
    invalidAuditShape: 0,
    namespaceCount: 1,
    missingCollections: Array(16),
    pendingRoles: 8,
    missingSupplierIndexes: 5,
    missingCountIndexes: 4,
  };
  const check = (changes) => verifyCatalog({ ...r, ...changes }, [['roles']]);
  assert.equal(check({}), 'before');
  for (const [changes, code] of [
    [{ nonstandard: [{}] }, 'CATALOG_TYPE'],
    [{ counts: { audit_log: 0 } }, 'LEGACY_AUDIT'],
    [{ unexpected: [] }, 'CATALOG_PRIOR'],
    [{ extraIndexes: 1 }, 'CATALOG_EXTRA_INDEX'],
    [{ ledgerDifferences: 1 }, 'LEDGER_DRIFT'],
    [{ snapshotKeys: 1 }, 'LEDGER_POPULATED'],
    [{ invalidAuditShape: 1 }, 'AUDIT_SHAPE'],
    [{ namespaceCount: 3 }, 'SCHEMA_PARTIAL'],
    [{ missingCollections: [] }, 'SCHEMA_COLLECTIONS'],
    [{ pendingRoles: 1 }, 'ROLE_BASELINE'],
    [{ missingSupplierIndexes: 'failed' }, 'SUPPLIER_INDEXES'],
    [{ missingCountIndexes: 3 }, 'COUNT_INDEXES'],
    [{ counts: { audit_log: null, roles: 1 } }, 'SCHEMA_BASELINE'],
  ])
    assert.throws(
      () => check(changes),
      (e) => safeReason(e).startsWith(code),
    );
  const schema = {
    namespaceCount: 17,
    counts: { audit_log: null, roles: 0 },
    missingCollections: [],
    missingSupplierIndexes: 0,
    missingCountIndexes: 0,
    unmatchedKeys: { roles: 0 },
  };
  assert.equal(check(schema), 'schema');
  assert.throws(() => check({ ...schema, unmatchedKeys: { roles: 1 } }), /SCHEMA_INDEXES/);
  assert.throws(() => check({ ...schema, pendingRoles: 4 }), /ROLE_PARTIAL/);
  assert.throws(() => check({ ...schema, pendingRoles: 0 }), /SCHEMA_RECORDS/);
});
