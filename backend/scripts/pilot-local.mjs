// A private, read-only operating baseline. No application startup or write mode.
import { createHash } from 'node:crypto';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import mongoose from 'mongoose';
import { checkRuntimeDatabase } from './dev-local.mjs';
import { connectLocal, validate } from './diagnose-local.mjs';
import { inspectPurchaseAssignments } from './check-local.mjs';
import { inspectUnits } from './check-units-local.mjs';
import { guard, safeReason } from './local-diagnostics.mjs';

// Only the digest is compared. Never report raw records, credentials or URIs.
export async function snapshot(db, exclude = []) {
  const hash = createHash('sha256');
  const entries = (await db.listCollections().toArray()).filter((e) => !exclude.includes(e.name));
  let indexes = 0;
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    guard(
      entry.type === 'collection' && !entry.name.startsWith('system.'),
      'PILOT_NAMESPACE - unexpected storage type.',
    );
    const c = db.collection(entry.name);
    const keys = await c.listIndexes().toArray();
    indexes += keys.length;
    hash.update(JSON.stringify([entry.name, entry.info.uuid, entry.options, keys]));
    for await (const row of c.find({}, { raw: true }).sort({ _id: 1 })) hash.update(row);
  }
  return { collections: entries.length, indexes, digest: hash.digest('hex') };
}

export async function pilotAssessment(db) {
  await validate(db);
  guard(
    mongoose.get('autoCreate') === false && mongoose.get('autoIndex') === false,
    'PILOT_DRIVER - disable automatic storage changes.',
  );
  const before = await snapshot(db);
  const runtime = await checkRuntimeDatabase(db);
  const { inspectProcurement } = await import('../src/modules/receiving/storage.ts');
  const { purchaseState, receivingState } = await inspectProcurement(db);
  guard(
    !runtime.preview && purchaseState === 'ready',
    'PILOT_STORAGE - existing owner and purchase storage required.',
  );
  const receiving = receivingState === 'ready';
  guard(
    before.collections === (receiving ? 25 : 21) && before.indexes === (receiving ? 69 : 58),
    'PILOT_LAYOUT - review storage before commissioning.',
  );
  const roles = await inspectPurchaseAssignments(db);
  guard(
    !roles.unresolved && !roles.systemDrift,
    'PILOT_ROLES - inspect unresolved role references or changes.',
  );
  const units = await inspectUnits(db);
  const count = (name, query = {}) => db.collection(name).countDocuments(query);
  const summary = {
    collections: before.collections,
    indexes: before.indexes,
    receiving: receivingState,
    users: roles.users,
    inactive: roles.inactive,
    customRoles: roles.customRoles,
    warehouses: await count('locations', { type: 'WAREHOUSE', isActive: true }),
    suppliers: await count('suppliers', { isActive: true }),
    items: units.reviewed,
    unitWarnings: units.flagged,
    batch: await count('items', { trackBatch: true }),
    serialized: await count('items', { trackSerial: true }),
    orders: await count('purchase_orders'),
    receipts: receiving ? await count('goods_received_notes') : 0,
    purchaseGrants: await count('purchase_authorities', { active: true }),
    receiptGrants: receiving ? await count('receiving_authorities', { active: true }) : 0,
    balances: await count('stock_balances'),
    layers: await count('cost_layers'),
    movements: await count('stock_movements'),
    auditEvents: await count('audit_logs'),
  };
  guard(
    isDeepStrictEqual(before, await snapshot(db)),
    'PILOT_CHANGED - data changed during inspection. Review concurrent activity.',
  );
  await validate(db);
  return summary;
}

async function main() {
  try {
    guard(
      process.env.npm_lifecycle_event === 'pilot:check' &&
        !process.env.MONGODB_LOG_PATH &&
        !process.env.DEBUG,
      'PILOT_TERMINAL - run the private pilot check without debug logging.',
    );
    await connectLocal();
    const result = await pilotAssessment(mongoose.connection.db);
    process.stdout.write(
      'PASS Read-only baseline. No writes or operating approval. ' + JSON.stringify(result) + '\n',
    );
  } catch (error) {
    process.exitCode = 1;
    process.stderr.write('STOP ' + safeReason(error) + ' No writes.\n');
  } finally {
    await mongoose.disconnect();
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
