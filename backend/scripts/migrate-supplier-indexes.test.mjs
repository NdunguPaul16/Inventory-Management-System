import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  inspectSupplierIndexes,
  SUPPLIER_INDEXES,
  validateSupplierTarget,
} from './migrate-supplier-indexes.mjs';

function fakeDb(rows = [], indexes = [{ name: '_id_', key: { _id: 1 } }]) {
  const created = [];
  return {
    created,
    collection: () => ({
      find: () => ({ toArray: async () => rows }),
      listIndexes: () => ({ toArray: async () => indexes }),
      createIndex: async (key, options) => {
        created.push({ key, options });
      },
    }),
  };
}

const validEnv = {
  MONGODB_URI:
    'mongodb+srv://supplier-user:secret@staging.example.net/ims_staging?retryWrites=true',
  MONGODB_DB_NAME: 'ims_staging',
  SUPPLIER_MIGRATION_EXPECTED_HOST: 'staging.example.net',
};

test('migration target requires a matching explicit non-production SRV host and apply token', () => {
  assert.deepEqual(validateSupplierTarget(validEnv, '--check').dbName, 'ims_staging');
  assert.throws(
    () => validateSupplierTarget({ ...validEnv, MONGODB_DB_NAME: 'ims' }, '--check'),
    /prohibited/,
  );
  assert.throws(
    () =>
      validateSupplierTarget(
        { ...validEnv, SUPPLIER_MIGRATION_EXPECTED_HOST: 'other.example.net' },
        '--check',
      ),
    /does not match/,
  );
  const localApply = {
    ...validEnv,
    MONGODB_URI: 'mongodb://127.0.0.1:27017/test_supplier_indexes',
    MONGODB_DB_NAME: 'test_supplier_indexes',
    SUPPLIER_MIGRATION_EXPECTED_HOST: '127.0.0.1',
  };
  assert.throws(
    () => validateSupplierTarget(localApply, '--apply'),
    /Explicit disposable test database apply token/,
  );
  assert.throws(
    () =>
      validateSupplierTarget(
        {
          ...validEnv,
          MONGODB_DB_NAME: 'test_supplier_indexes',
          SUPPLIER_INDEX_MIGRATION_APPROVED: 'apply-to-disposable-test-db',
        },
        '--apply',
      ),
    /local disposable MongoDB host/,
  );
  assert.equal(
    validateSupplierTarget(
      {
        ...localApply,
        SUPPLIER_INDEX_MIGRATION_APPROVED: 'apply-to-disposable-test-db',
      },
      '--apply',
    ).dbName,
    'test_supplier_indexes',
  );
});

test('dry run reports indexes without writing and apply is repeat-safe', async () => {
  const db = fakeDb([{ _id: 'supplier-1', nameKey: 'sample', kraPinNormalized: 'A12345678' }]);
  const result = await inspectSupplierIndexes(db);
  assert.equal(result.suppliers, 1);
  assert.deepEqual(
    result.missing,
    SUPPLIER_INDEXES.map((index) => index.name),
  );
  assert.equal(db.created.length, 0);
  assert.equal(
    (await inspectSupplierIndexes(db, { apply: true })).applied,
    SUPPLIER_INDEXES.length,
  );
});

test('duplicate normalized KRA PINs and missing normalized name keys block all writes', async () => {
  const duplicateDb = fakeDb([
    { _id: 'one', nameKey: 'one', kraPin: ' a-12345678 ' },
    { _id: 'two', nameKey: 'two', kraPinNormalized: 'A12345678' },
  ]);
  await assert.rejects(
    inspectSupplierIndexes(duplicateDb, { apply: true }),
    /Duplicate normalized KRA PINs/,
  );
  assert.equal(duplicateDb.created.length, 0);
  const backfillDb = fakeDb([{ _id: 'old-record', name: 'Legacy supplier' }]);
  await assert.rejects(
    inspectSupplierIndexes(backfillDb, { apply: true }),
    /reviewed nameKey backfill/,
  );
  assert.equal(backfillDb.created.length, 0);
  const contactDb = fakeDb([
    { _id: 'old-contact', nameKey: 'legacy', email: 'legacy@example.test' },
  ]);
  await assert.rejects(
    inspectSupplierIndexes(contactDb, { apply: true }),
    /normalized-key backfill/,
  );
  assert.equal(contactDb.created.length, 0);
});

test('an incompatible named index blocks changes and is preserved', async () => {
  const db = fakeDb(
    [{ _id: 'one', nameKey: 'one' }],
    [
      { name: '_id_', key: { _id: 1 } },
      { name: 'kraPinNormalized_1', key: { kraPinNormalized: 1 }, unique: false },
    ],
  );
  await assert.rejects(inspectSupplierIndexes(db, { apply: true }), /incompatible options/);
  assert.equal(db.created.length, 0);
});

test('disposable MongoDB enforces the prepared partial unique index', async () => {
  const server = await MongoMemoryServer.create();
  const connection = await mongoose
    .createConnection(server.getUri(), { autoIndex: false })
    .asPromise();
  try {
    const db = connection.client.db(`test_supplier_index_${Date.now()}`);
    const collection = db.collection('suppliers');
    await collection.insertMany([
      { nameKey: 'one', kraPinNormalized: 'A12345678' },
      { nameKey: 'two' },
      { nameKey: 'three' },
    ]);
    const dryRun = await inspectSupplierIndexes(db);
    assert.equal(dryRun.missing.length, SUPPLIER_INDEXES.length);
    assert.equal((await collection.listIndexes().toArray()).length, 1);
    assert.equal(
      (await inspectSupplierIndexes(db, { apply: true })).applied,
      SUPPLIER_INDEXES.length,
    );
    assert.equal((await inspectSupplierIndexes(db, { apply: true })).applied, 0);
    await assert.rejects(collection.insertOne({ nameKey: 'four', kraPinNormalized: 'A12345678' }), {
      code: 11000,
    });
    await collection.insertOne({ nameKey: 'four' });
    assert.equal(await collection.countDocuments(), 4);
  } finally {
    await connection.close();
    await server.stop();
  }
});
