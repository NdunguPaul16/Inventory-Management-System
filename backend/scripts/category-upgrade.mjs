// Maintenance only. No API route, setup, stock posting, seeding or automatic repair.
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import mongoose from 'mongoose';
import { checkOwner } from './admin-local.mjs';
import { baseline } from './category-backup.mjs';
import { categoryPreflight } from './category-local.mjs';
import { terminalPrompt } from './check-local.mjs';
import { connectLocal, validate } from './diagnose-local.mjs';
import { checkedRead, guard, safeReason } from './local-diagnostics.mjs';
import {
  latestCategoryArchive,
  proofFolderName,
  verifyCategoryArchive,
} from './local-preinit-backup.mjs';
import { localTarget } from './local-target.mjs';

const phrase = 'CREATE EMPTY CATEGORIES';
const changed = 'CATEGORY_DRIFT - keep the app closed and inspect the original layout and records.';

async function inspect(db) {
  const state = await categoryPreflight(db);
  await checkOwner(db);
  const ready = state === 'ready';
  if (ready) {
    guard(
      (await db.collection('categories').countDocuments()) === 0,
      'CATEGORY_USED - the catalogue is in use. Do not apply or roll back automatically.',
    );
  }
  const original = await baseline(db, ready);
  await validate(db);
  return { state, original };
}

// Explicit creation in a transaction requires local read concern. No automatic
// callback replay. An uncertain commit must be reconciled through review.
async function createStorage(db) {
  const session = db.client.startSession();
  let committing = false;
  try {
    session.startTransaction({ readConcern: { level: 'local' }, writeConcern: { w: 'majority' } });
    await db.createCollection('categories', { session });
    await db
      .collection('categories')
      .createIndex({ nameKey: 1 }, { name: 'category_name_key', unique: true, session });
    await validate(db);
    committing = true;
    await session.commitTransaction();
  } catch {
    if (!committing && session.inTransaction()) {
      await checkedRead(
        'CATEGORY_ABORT - abort uncertain. Keep closed and run categories:review.',
        () => session.abortTransaction(),
      );
    }
    guard(
      false,
      committing
        ? 'CATEGORY_COMMIT - outcome uncertain. Keep closed and run categories:review.'
        : 'CATEGORY_TRANSACTION - creation interrupted. Verify the original layout with categories:review.',
    );
  } finally {
    await session.endSession();
  }
}

async function run(db, id, apply, confirm, report, selectedHash) {
  proofFolderName(id);
  report('exclusive target, administrator, schema, roles, audit and stock');
  const before = await inspect(db);
  report('existing encrypted archive and source fingerprint');
  const recovered = await verifyCategoryArchive(
    id,
    db.databaseName,
    before.original,
    !apply && before.state === 'absent',
    selectedHash,
  );
  if (recovered) report('isolated fallback verified and private comparison saved');
  const write = apply && before.state === 'absent';
  if (write) {
    guard(
      (await confirm()) === phrase,
      'CATEGORY_CANCEL - confirmation incomplete. No change requested.',
    );
  }
  report('unchanged source and exclusive access');
  guard(isDeepStrictEqual(before, await inspect(db)), changed);
  if (!write) return before.state;
  report('atomic category creation');
  await createStorage(db);
  report('post-commit schema and original record comparison');
  const after = await inspect(db);
  guard(after.state === 'ready' && isDeepStrictEqual(before.original, after.original), changed);
  return 'created';
}

// Tests exercise the same writer without exposing an importable live apply function.
export async function rehearseGuardedUpgrade(db, id, apply, confirm, report, selectedHash) {
  guard(
    db === mongoose.connection.db && db.databaseName === 'test_ims_preinit_source',
    'CATEGORY_FIXTURE - use a disposable fixture.',
  );
  return run(db, id, apply, confirm, report, selectedHash);
}

async function main() {
  let stage = 'private terminal and target';
  try {
    const command = process.env.npm_lifecycle_event;
    guard(
      ['categories:review', 'categories:apply'].includes(command) &&
        !process.env.MONGODB_LOG_PATH &&
        !process.env.DEBUG,
      'CATEGORY_COMMAND - use a private npm command with no debug options.',
    );
    const apply = command === 'categories:apply';
    const profile = localTarget();
    process.env.MONGOMS_SYSTEM_BINARY = profile.binary;
    process.env.MONGOMS_VERSION = profile.version;
    process.env.MONGOMS_RUNTIME_DOWNLOAD = 'false';
    await connectLocal();
    const db = mongoose.connection.db;
    guard(
      db.databaseName === profile.database && db.databaseName !== 'test_ims_preinit_source',
      'CATEGORY_TARGET - check the approved local database.',
    );
    stage = 'private backup selection';
    process.stdout.write('Selecting the latest Inventory category backup automatically...\n');
    const { id, hash } = await latestCategoryArchive(db.databaseName);
    const result = await run(
      db,
      id,
      apply,
      () =>
        terminalPrompt(
          'Only after explicit owner approval, type ' +
            phrase +
            ' to create one empty collection and its two indexes: ',
          { visible: true },
        ),
      (label) => {
        stage = label;
        process.stdout.write('Checking ' + label + '...\n');
      },
      hash,
    );
    if (result === 'absent') {
      process.stdout.write(
        'PLAN Verified archive matches 17 collections and 47 indexes. No database writes. Approval required.\n',
      );
      process.exitCode = 2;
    } else {
      process.stdout.write(
        'PASS ' +
          (result === 'created' ? 'Created' : 'Already present') +
          ' empty category storage. 18 collections, 49 indexes. Original records unchanged.\n',
      );
    }
  } catch (error) {
    process.exitCode = 1;
    process.stderr.write(
      'STOP at ' + stage + '. ' + safeReason(error) + ' Keep Inventory closed.\n',
    );
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
