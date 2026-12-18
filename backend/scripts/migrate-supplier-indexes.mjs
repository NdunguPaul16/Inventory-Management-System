import process from 'node:process';
import mongoose from 'mongoose';

export const SUPPLIER_INDEXES = [
  { name: 'nameKey_1__id_1', key: { nameKey: 1, _id: 1 }, options: {} },
  { name: 'isActive_1_nameKey_1__id_1', key: { isActive: 1, nameKey: 1, _id: 1 }, options: {} },
  {
    name: 'kraPinNormalized_1',
    key: { kraPinNormalized: 1 },
    options: {
      unique: true,
      partialFilterExpression: { kraPinNormalized: { $type: 'string' } },
    },
  },
  { name: 'emailKey_1__id_1', key: { emailKey: 1, _id: 1 }, options: {} },
  { name: 'phoneKey_1__id_1', key: { phoneKey: 1, _id: 1 }, options: {} },
];

export function validateSupplierTarget(env, mode) {
  if (!['--check', '--apply'].includes(mode)) throw new Error('Choose --check or --apply');
  if (!env.MONGODB_URI || !env.MONGODB_DB_NAME || env.MONGODB_DB_NAME === 'ims')
    throw new Error('Production target ims is prohibited by this preparation tool');
  if (mode === '--apply' && !/^test_[A-Za-z0-9_-]+$/.test(env.MONGODB_DB_NAME))
    throw new Error('Index application is restricted to disposable test_* databases');
  const expected = env.SUPPLIER_MIGRATION_EXPECTED_HOST?.toLowerCase();
  const uri = new globalThis.URL(env.MONGODB_URI);
  const localHosts = new Set(['localhost', '127.0.0.1', '::1']);
  const protocolAllowed =
    mode === '--check'
      ? uri.protocol === 'mongodb+srv:'
      : uri.protocol === 'mongodb:' && localHosts.has(uri.hostname.toLowerCase());
  if (
    !expected ||
    uri.hostname.toLowerCase() !== expected ||
    !protocolAllowed ||
    uri.searchParams.get('tls') === 'false'
  )
    throw new Error(
      mode === '--apply'
        ? 'Index application is restricted to an explicitly expected local disposable MongoDB host'
        : 'MongoDB target does not match the explicitly expected non-production SRV host',
    );
  if (mode === '--apply' && env.SUPPLIER_INDEX_MIGRATION_APPROVED !== 'apply-to-disposable-test-db')
    throw new Error('Explicit disposable test database apply token is required');
  return { uri: env.MONGODB_URI, dbName: env.MONGODB_DB_NAME };
}

const same = (a, b) =>
  JSON.stringify(Object.entries(a ?? {})) === JSON.stringify(Object.entries(b ?? {}));
export async function inspectSupplierIndexes(db, { apply = false } = {}) {
  const collection = db.collection('suppliers');
  const rows = await collection
    .find(
      {},
      {
        projection: {
          _id: 1,
          nameKey: 1,
          email: 1,
          emailKey: 1,
          phone: 1,
          phoneKey: 1,
          kraPinNormalized: 1,
          kraPin: 1,
          taxPin: 1,
        },
      },
    )
    .toArray();
  const pins = new Map();
  const missingKeys = [];
  for (const row of rows) {
    if (!row.nameKey)
      throw new Error(
        `Supplier ${row._id} needs a reviewed nameKey backfill before index creation`,
      );
    if (row.kraPin && !row.kraPinNormalized) missingKeys.push(`KRA PIN (${row._id})`);
    if (row.taxPin && !row.kraPinNormalized) missingKeys.push(`legacy tax PIN (${row._id})`);
    if (row.email && !row.emailKey) missingKeys.push(`email search key (${row._id})`);
    if (row.phone && !row.phoneKey) missingKeys.push(`phone search key (${row._id})`);
    const raw = row.kraPinNormalized ?? row.kraPin ?? row.taxPin;
    const pin = typeof raw === 'string' ? raw.toUpperCase().replace(/[\s-]/g, '') : '';
    if (pin) pins.set(pin, [...(pins.get(pin) ?? []), String(row._id)]);
  }
  const duplicatePins = [...pins].filter(([, ids]) => ids.length > 1);
  if (duplicatePins.length)
    throw new Error(
      `Duplicate normalized KRA PINs require manual review (${duplicatePins.length} groups)`,
    );
  if (missingKeys.length)
    throw new Error(
      `Supplier records need reviewed normalized-key backfill before index creation (${missingKeys.length} fields)`,
    );
  const current = await collection.listIndexes().toArray();
  const missing = [];
  for (const required of SUPPLIER_INDEXES) {
    const existing = current.find((index) => index.name === required.name);
    if (
      existing &&
      (!same(existing.key, required.key) ||
        Boolean(existing.unique) !== Boolean(required.options.unique) ||
        Boolean(existing.sparse) !== Boolean(required.options.sparse) ||
        !same(existing.partialFilterExpression, required.options.partialFilterExpression))
    )
      throw new Error(`Existing index ${required.name} has incompatible options`);
    if (!existing) missing.push(required);
  }
  if (apply)
    for (const index of missing)
      await collection.createIndex(index.key, { name: index.name, ...index.options });
  return {
    suppliers: rows.length,
    missing: missing.map(({ name }) => name),
    applied: apply ? missing.length : 0,
  };
}

async function main() {
  const mode = process.argv[2];
  const target = validateSupplierTarget(process.env, mode);
  await mongoose.connect(target.uri, { dbName: target.dbName, autoIndex: false });
  try {
    const result = await inspectSupplierIndexes(mongoose.connection.db, {
      apply: mode === '--apply',
    });
    process.stdout.write(
      `${mode === '--apply' ? 'APPLIED' : 'DRY RUN'} supplier indexes: ${JSON.stringify(result)}\n`,
    );
  } finally {
    await mongoose.disconnect();
  }
}
if (process.argv[1]?.endsWith('migrate-supplier-indexes.mjs'))
  main().catch((error) => {
    const message = String(error?.message ?? 'Unknown error').replace(
      /mongodb(?:\+srv)?:\/\/\S+/gi,
      '[redacted MongoDB URI]',
    );
    process.stderr.write(`Supplier index preparation failed: ${message}\n`);
    process.exitCode = 1;
  });
