import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import mongoose from 'mongoose';

export const REQUIRED_STOCK_COUNT_INDEXES = [
  { name: 'countNo_1', key: { countNo: 1 }, unique: true, sparse: false },
  { name: 'activeKey_1', key: { activeKey: 1 }, unique: true, sparse: true },
  {
    name: 'status_1_createdAt_-1__id_-1',
    key: { status: 1, createdAt: -1, _id: -1 },
    unique: false,
    sparse: false,
  },
  {
    name: 'itemId_1_locationId_1_createdAt_-1',
    key: { itemId: 1, locationId: 1, createdAt: -1 },
    unique: false,
    sparse: false,
  },
];

class MigrationPreflightError extends Error {}

function fail(message) {
  throw new MigrationPreflightError(message);
}

/** Validate the effective production target before opening a connection. */
export function assertProductionTarget(env, mode) {
  if (mode !== '--check' && mode !== '--apply') fail('Choose --check or --apply');
  if (env.MONGODB_DB_NAME !== 'ims') fail('Expected production database is ims');
  const expectedHost = env.EXPECTED_PRODUCTION_ATLAS_HOST?.trim().toLowerCase();
  if (!expectedHost || !/^[a-z0-9][a-z0-9.-]*\.mongodb\.net$/.test(expectedHost)) {
    fail('A separately verified production Atlas SRV hostname is required');
  }
  if (!env.MONGODB_URI) fail('MongoDB URI is required');
  let target;
  try {
    target = new URL(env.MONGODB_URI);
  } catch {
    fail('MongoDB URI is malformed');
  }
  const options = [...target.searchParams].map(([key, value]) => [key.toLowerCase(), value]);
  const databaseOptions = options.filter(([key]) => key === 'dbname');
  if (
    target.protocol !== 'mongodb+srv:' ||
    target.hostname.toLowerCase() !== expectedHost ||
    target.port ||
    target.hash ||
    !['', '/', '/ims'].includes(target.pathname) ||
    databaseOptions.some(([, name]) => name !== 'ims') ||
    databaseOptions.length > 1 ||
    options.some(
      ([key, value]) =>
        (['tls', 'ssl'].includes(key) && value !== 'true') ||
        ['tlsinsecure', 'tlsallowinvalidcertificates', 'tlsallowinvalidhostnames'].includes(key),
    )
  ) {
    fail('MongoDB connection target does not match the approved production target');
  }
  if (
    mode === '--apply' &&
    env.STOCK_COUNT_INDEX_MIGRATION_APPROVED !== 'apply-stock-counts-to-ims'
  ) {
    fail('Explicit stock-count index migration approval is required');
  }
  return { uri: env.MONGODB_URI, dbName: 'ims' };
}

function sameKeys(left, right) {
  return JSON.stringify(Object.entries(left)) === JSON.stringify(Object.entries(right));
}

function matchesSpec(index, required) {
  return (
    sameKeys(index.key, required.key) &&
    Boolean(index.unique) === required.unique &&
    Boolean(index.sparse) === required.sparse &&
    !index.partialFilterExpression &&
    index.expireAfterSeconds === undefined &&
    !index.hidden &&
    (!index.collation || index.collation.locale === 'simple')
  );
}

async function existingIndexes(db) {
  const present = await db.listCollections({ name: 'stock_counts' }, { nameOnly: true }).hasNext();
  return present ? db.collection('stock_counts').listIndexes().toArray() : [];
}

/** Inspect names, key order and options; never replace an incompatible index. */
export function planStockCountIndexes(existing) {
  const missing = [];
  for (const required of REQUIRED_STOCK_COUNT_INDEXES) {
    const named = existing.find((index) => index.name === required.name);
    const keyed = existing.filter((index) => sameKeys(index.key, required.key));
    if (
      (named && !matchesSpec(named, required)) ||
      keyed.some((index) => !matchesSpec(index, required))
    ) {
      fail(`Incompatible existing stock_counts index for ${required.name}`);
    }
    if (!named && keyed.length === 0) missing.push(required);
  }
  return missing;
}

/** Read-only preflight: reject invalid or duplicate values before a unique build. */
export async function assertStockCountDataIsIndexable(db) {
  const present = await db.listCollections({ name: 'stock_counts' }, { nameOnly: true }).hasNext();
  if (!present) return;
  const collection = db.collection('stock_counts');
  const malformed = await collection
    .aggregate([
      {
        $project: {
          countNo: 1,
          activeKey: 1,
          countNoType: { $type: '$countNo' },
          activeKeyType: { $type: '$activeKey' },
        },
      },
      {
        $match: {
          $expr: {
            $or: [
              { $ne: ['$countNoType', 'string'] },
              { $eq: ['$countNo', ''] },
              {
                $and: [
                  { $ne: ['$activeKeyType', 'missing'] },
                  { $ne: ['$activeKeyType', 'string'] },
                ],
              },
              { $eq: ['$activeKey', ''] },
            ],
          },
        },
      },
      { $limit: 1 },
    ])
    .hasNext();
  if (malformed) fail('stock_counts contains an invalid countNo or activeKey');
  for (const field of ['countNo', 'activeKey']) {
    const duplicate = await collection
      .aggregate([
        ...(field === 'activeKey' ? [{ $match: { activeKey: { $exists: true } } }] : []),
        { $group: { _id: `$${field}`, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 1 },
      ])
      .hasNext();
    if (duplicate) fail(`stock_counts contains duplicate ${field} values`);
  }
}

/** A check performs no writes; apply adds only missing compatible indexes. */
export async function ensureStockCountIndexes(db, { apply = false } = {}) {
  if (db.databaseName !== 'ims' && !db.databaseName.startsWith('test_')) {
    fail('Unexpected migration database');
  }
  const before = await existingIndexes(db);
  const missing = planStockCountIndexes(before);
  await assertStockCountDataIsIndexable(db);
  if (apply) {
    const collection = db.collection('stock_counts');
    for (const index of missing) {
      await collection.createIndex(index.key, {
        name: index.name,
        ...(index.unique ? { unique: true } : {}),
        ...(index.sparse ? { sparse: true } : {}),
      });
    }
    const remaining = planStockCountIndexes(await existingIndexes(db));
    if (remaining.length > 0) fail('Stock-count index verification failed');
  }
  return {
    existing: REQUIRED_STOCK_COUNT_INDEXES.length - missing.length,
    missing: missing.length,
  };
}

async function main() {
  const mode = process.argv[2];
  const target = assertProductionTarget(process.env, mode);
  let connection;
  try {
    connection = mongoose.createConnection(target.uri, {
      dbName: target.dbName,
      autoIndex: false,
      serverSelectionTimeoutMS: 10_000,
    });
    await connection.asPromise();
    const db = connection.db;
    if (!db || db.databaseName !== target.dbName) fail('Effective database did not match ims');
    const result = await ensureStockCountIndexes(db, { apply: mode === '--apply' });
    process.stdout.write(
      `${
        mode === '--apply'
          ? `PASS: verified four stock_counts indexes; created ${result.missing}`
          : `CHECK: ${result.existing} compatible indexes exist; ${result.missing} need creation`
      }\n`,
    );
  } finally {
    if (connection) await connection.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    // Driver errors can contain connection details. Never print the exception.
    process.stderr.write(
      error instanceof MigrationPreflightError
        ? `Stock-count index migration stopped: ${error.message}\n`
        : 'Stock-count index migration failed. Inspect Atlas activity and recheck existing indexes before retrying.\n',
    );
    process.exitCode = 1;
  });
}
