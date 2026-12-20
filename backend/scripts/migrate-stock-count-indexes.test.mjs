import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  assertProductionTarget,
  ensureStockCountIndexes,
  REQUIRED_STOCK_COUNT_INDEXES,
} from './migrate-stock-count-indexes.mjs';

let server;
let connection;

before(async () => {
  const randomValue = () => randomBytes(32).toString('hex');
  const user = 'fixture_indexes';
  const pass = randomValue();
  server = await MongoMemoryServer.create({
    instance: { ip: '127.0.0.1' },
    auth: {
      enable: true,
      customRootPwd: randomValue(),
      extraUsers: [
        {
          database: 'admin',
          createUser: user,
          pwd: pass,
          roles: [{ role: 'readWriteAnyDatabase', db: 'admin' }],
        },
      ],
    },
  });
  const endpoint = new globalThis.URL(server.getUri());
  assert.equal(endpoint.hostname, '127.0.0.1');
  assert.ok(Number(endpoint.port) > 0 && !['27017', '27018'].includes(endpoint.port));
  connection = await mongoose
    .createConnection(endpoint.href, { autoIndex: false, user, pass, authSource: 'admin' })
    .asPromise();
  const { authInfo } = await connection.db.command({ connectionStatus: 1 });
  assert.deepEqual(authInfo.authenticatedUsers, [{ user, db: 'admin' }]);
});

after(async () => {
  if (connection) await connection.close();
  if (server) await server.stop();
});

function localDb() {
  return connection.client.db(`test_${randomUUID().slice(0, 8)}`);
}

test('production target preflight rejects wrong database, host, override and insecure TLS', () => {
  const host = 'example-cluster.mongodb.net';
  const env = {
    MONGODB_URI: `mongodb+srv://${host}/ims`,
    MONGODB_DB_NAME: 'ims',
    EXPECTED_PRODUCTION_ATLAS_HOST: host,
  };
  assert.equal(assertProductionTarget(env, '--check').dbName, 'ims');
  assert.throws(() =>
    assertProductionTarget({ ...env, MONGODB_DB_NAME: 'ims_staging' }, '--check'),
  );
  assert.throws(() =>
    assertProductionTarget(
      { ...env, EXPECTED_PRODUCTION_ATLAS_HOST: 'other.mongodb.net' },
      '--check',
    ),
  );
  assert.throws(() =>
    assertProductionTarget({ ...env, MONGODB_URI: `mongodb+srv://${host}/other` }, '--check'),
  );
  assert.throws(() =>
    assertProductionTarget(
      { ...env, MONGODB_URI: `mongodb+srv://${host}/ims?dbName=other` },
      '--check',
    ),
  );
  assert.throws(() =>
    assertProductionTarget(
      { ...env, MONGODB_URI: `mongodb+srv://${host}/ims?tlsInsecure=true` },
      '--check',
    ),
  );
  assert.throws(() => assertProductionTarget(env, '--apply'));
  for (const query of [
    'TLS=false',
    'TLS=true&tls=false',
    'SSL=false',
    'TlsInsecure=true',
    'DBNAME=other',
  ]) {
    assert.throws(() =>
      assertProductionTarget(
        { ...env, MONGODB_URI: `mongodb+srv://${host}/ims?${query}` },
        '--check',
      ),
    );
  }
  assert.equal(
    assertProductionTarget(
      { ...env, STOCK_COUNT_INDEX_MIGRATION_APPROVED: 'apply-stock-counts-to-ims' },
      '--apply',
    ).dbName,
    'ims',
  );
});

test('check is read-only; apply creates four compatible indexes and repeats safely', async () => {
  const db = localDb();
  const collection = db.collection('stock_counts');
  await collection.insertOne({ countNo: 'COUNT-1', activeKey: 'item:location', status: 'FROZEN' });
  await collection.insertOne({ countNo: 'COUNT-2', status: 'POSTED' });
  assert.deepEqual(await ensureStockCountIndexes(db), { existing: 0, missing: 4 });
  assert.equal((await collection.listIndexes().toArray()).length, 1);
  assert.deepEqual(await ensureStockCountIndexes(db, { apply: true }), { existing: 0, missing: 4 });
  assert.deepEqual(await ensureStockCountIndexes(db, { apply: true }), { existing: 4, missing: 0 });
  const indexes = await collection.listIndexes().toArray();
  for (const expected of REQUIRED_STOCK_COUNT_INDEXES) {
    const index = indexes.find((entry) => entry.name === expected.name);
    assert.deepEqual(index?.key, expected.key);
    assert.equal(Boolean(index?.unique), expected.unique);
    assert.equal(Boolean(index?.sparse), expected.sparse);
  }
  assert.equal(await collection.countDocuments(), 2);
  await collection.insertOne({ countNo: 'COUNT-3', status: 'POSTED' });
  await assert.rejects(collection.insertOne({ countNo: 'COUNT-3' }), { code: 11000 });
  await assert.rejects(collection.insertOne({ countNo: 'COUNT-4', activeKey: 'item:location' }), {
    code: 11000,
  });
});

test('duplicate and malformed fixture records stop before any index creation', async () => {
  const db = localDb();
  const collection = db.collection('stock_counts');
  await collection.insertMany([{ countNo: 'COUNT-1' }, { countNo: 'COUNT-1' }]);
  await assert.rejects(ensureStockCountIndexes(db, { apply: true }), /duplicate countNo/);
  assert.equal((await collection.listIndexes().toArray()).length, 1);
  await collection.deleteMany({});
  await collection.insertOne({ countNo: 'COUNT-2', activeKey: null });
  await assert.rejects(
    ensureStockCountIndexes(db, { apply: true }),
    /invalid countNo or activeKey/,
  );
  assert.equal((await collection.listIndexes().toArray()).length, 1);
});

test('incompatible existing index stops without replacing or dropping it', async () => {
  const db = localDb();
  const collection = db.collection('stock_counts');
  await collection.createIndex({ countNo: 1 }, { name: 'countNo_1' });
  await assert.rejects(ensureStockCountIndexes(db, { apply: true }), /Incompatible existing/);
  const indexes = await collection.listIndexes().toArray();
  assert.equal(indexes.length, 2);
  assert.equal(Boolean(indexes.find((index) => index.name === 'countNo_1')?.unique), false);
});

test('a partial unique index cannot masquerade as the required full unique index', async () => {
  const db = localDb();
  const collection = db.collection('stock_counts');
  await collection.createIndex(
    { countNo: 1 },
    { name: 'countNo_1', unique: true, partialFilterExpression: { status: 'POSTED' } },
  );
  await assert.rejects(ensureStockCountIndexes(db, { apply: true }), /Incompatible existing/);
  assert.equal((await collection.listIndexes().toArray()).length, 2);
});
