// No persistent write mode. Only the isolated Windows fixture can rehearse the DDL.
import { pathToFileURL } from 'node:url';
import process from 'node:process';
import mongoose from 'mongoose';
import { connectLocal, validate } from './diagnose-local.mjs';
import { inspectRuntimePlan, checkRuntimeDatabase } from './dev-local.mjs';
import { guard, safeReason } from './local-diagnostics.mjs';

export async function categoryPreflight(db) {
  await validate(db);
  const { categories } = await inspectRuntimePlan(db);
  await validate(db);
  return categories;
}

export async function rehearseCategoryUpgrade(db) {
  guard(
    db === mongoose.connection.db && db.databaseName === 'test_ims_preinit_source',
    'CATEGORY_FIXTURE - only the isolated test database is supported.',
  );
  if ((await categoryPreflight(db)) === 'ready') return 'ready';
  // validate also pins the replica, single loopback host, non-service port and application grant.
  const { Category } = await import('../src/modules/inventory/categories/model.ts');
  await validate(db);
  await db.createCollection('categories');
  await Category.createIndexes();
  await checkRuntimeDatabase(db);
  return 'created';
}

async function main() {
  try {
    guard(
      process.argv.length === 2 && process.stdin.isTTY && process.stdout.isTTY,
      'CATEGORY_TERMINAL - use a private terminal without arguments.',
    );
    await connectLocal();
    const state = await categoryPreflight(mongoose.connection.db);
    process.stdout.write(
      state === 'ready'
        ? 'PASS Category storage and references verified. No writes.\n'
        : 'PLAN Category storage absent. One collection and two indexes require separate approval. No writes.\n',
    );
    if (state === 'absent') process.exitCode = 2;
  } catch (e) {
    process.stderr.write('STOP ' + safeReason(e) + ' No writes.\n');
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
