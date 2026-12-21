// One maintenance session, one fresh backup, one exact confirmation. No automatic retry.
import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';
import mongoose from 'mongoose';
import { layout, orderStorage } from '../src/modules/purchases/storage.ts';
import { inspectCategories } from '../src/modules/inventory/categories/readiness.ts';
import { checkOwner } from './admin-local.mjs';
import { assertPrivateRestore } from './category-backup.mjs';
import { terminalPrompt } from './check-local.mjs';
import { connectLocal, validate } from './diagnose-local.mjs';
import { checkedRead, guard, safeReason } from './local-diagnostics.mjs';
import { backupOrders, verifyOrderBackup } from './local-preinit-backup.mjs';
import { localTarget } from './local-target.mjs';
import { assessOrders, checkLayout, compareSource, orderSnapshot } from './order-local.mjs';

const phrase = 'CREATE EMPTY ORDER STORAGE';
const changed = 'ORDER_COMPARE - original data or schema differs. Keep closed for review.';

async function revision() {
  const git = async (...args) =>
    (
      await promisify(execFile)('git', args, {
        cwd: fileURLToPath(new globalThis.URL('../../', import.meta.url)),
        windowsHide: true,
        timeout: 15000,
      })
    ).stdout.trim();
  const guidance = 'ORDER_REVISION - use the clean reviewed Inventory checkout.';
  return checkedRead(guidance, async () => {
    const head = await git('rev-parse', 'HEAD');
    guard(
      /^[a-f0-9]{40}$/.test(head) &&
        (await git('branch', '--show-current')) === 'work/stage-12-category-review' &&
        !(await git('status', '--porcelain')),
      guidance,
    );
    await git('merge-base', '--is-ancestor', '7b88ec19d06f38800a2e9bc65e68f3b218b95e8f', head);
    return head;
  });
}

// Both the protected copy and the source execute these exact statements.
// Leave driver-level commit handling intact, never replay the whole transaction.
async function install(db, validateTarget, interrupt) {
  await validateTarget(db);
  checkLayout(db);
  const store = orderStorage(db);
  const session = db.client.startSession();
  let committing = false;
  try {
    session.startTransaction({ readConcern: { level: 'local' }, writeConcern: { w: 'majority' } });
    for (const [key, definitions] of Object.entries(layout)) {
      const collection = store[key];
      await db.createCollection(collection.collectionName, { session });
      for (const { key: fields, ...options } of definitions)
        await collection.createIndex(fields, { ...options, session });
      interrupt?.();
    }
    await validateTarget(db);
    committing = true;
    await session.commitTransaction();
  } catch {
    if (!committing && session.inTransaction()) {
      await checkedRead('ORDER_ABORT - uncertain abort. Inspect before proceeding.', () =>
        session.abortTransaction(),
      );
    }
    guard(
      false,
      committing
        ? 'ORDER_COMMIT - outcome uncertain. Keep closed. Use orders:check. Do not retry.'
        : 'ORDER_TRANSACTION - creation interrupted. Use orders:check before review.',
    );
  } finally {
    await session.endSession();
  }
}

async function verifyCopy(copy, original, report) {
  await assertPrivateRestore(copy);
  const restored = await orderSnapshot(copy);
  guard(
    restored.state === 'absent' && isDeepStrictEqual(restored.original.content, original.content),
    changed,
  );
  await checkOwner(copy);
  guard((await inspectCategories(copy)) === 'ready', changed);
  report('exact purchase order installation on the isolated restore only');
  await install(copy, assertPrivateRestore);
  const after = await orderSnapshot(copy);
  guard(after.state === 'ready' && isDeepStrictEqual(restored.original, after.original), changed);
}

async function run(db, password, confirm, report, checkRevision, interrupt) {
  report('exclusive source, administrator, protected record, roles, audit, catalogue and ledger');
  const before = await assessOrders(db);
  if (before.state === 'ready') {
    await compareSource(db, before);
    return 'present';
  }
  const backup = await backupOrders(db, password, report, (copy) =>
    verifyCopy(copy, before.original, report),
  );
  const verify = () =>
    checkedRead(
      'ORDER_BACKUP - private archive, access or checksum changed. Stop for review.',
      () => verifyOrderBackup(db, backup),
    );
  report('fresh encrypted backup, private access and source stability');
  await verify();
  await compareSource(db, before);
  await checkRevision();
  report('private confirmation');
  guard(
    (await confirm(backup.folder)) === phrase,
    'ORDER_CANCEL - exact confirmation missing. Source upgrade not attempted.',
  );
  report('final backup, checkout, record and client checks');
  await verify();
  await checkRevision();
  await compareSource(db, before);
  report('source transaction');
  await install(db, validate, interrupt);
  report('post-commit schema, emptiness, identities, source records and reconciliation');
  await compareSource(db, { ...before, state: 'ready' });
  await verify();
  return 'created';
}

// Only the authenticated, isolated source fixture is callable from tests.
export async function rehearseLocalOrders(db, password, confirm, report, interrupt) {
  guard(
    db === mongoose.connection.db && db.databaseName === 'test_ims_preinit_source',
    'ORDER_FIXTURE - disposable source required.',
  );
  await validate(db);
  return run(db, password, confirm, report, async () => {}, interrupt);
}

async function main() {
  let stage = 'private terminal and reviewed revision';
  try {
    guard(
      process.env.npm_lifecycle_event === 'orders:initialize' &&
        !process.env.MONGODB_LOG_PATH &&
        !process.env.DEBUG &&
        !process.env.MONGOMS_DEBUG,
      'ORDER_COMMAND - use the private initialization command without debug logging.',
    );
    const head = await revision();
    const profile = localTarget();
    process.env.MONGOMS_SYSTEM_BINARY = profile.binary;
    process.env.MONGOMS_VERSION = profile.version;
    process.env.MONGOMS_RUNTIME_DOWNLOAD = 'false';
    const password = await connectLocal();
    const db = mongoose.connection.db;
    guard(
      db.databaseName === profile.database && db.databaseName !== 'test_ims_preinit_source',
      'ORDER_TARGET - verify the pinned local Inventory target.',
    );
    const result = await run(
      db,
      password,
      async (folder) => {
        process.stdout.write(
          'PRIVATE Keep this backup under LocalAppData private: ' + basename(folder) + '\n',
        );
        process.stdout.write(
          'Verified 18 collections and 49 indexes. Both checksums, isolated restore and rehearsal passed.\n',
        );
        return terminalPrompt(
          'At ' +
            head.slice(0, 7) +
            ' type ' +
            phrase +
            ' to add only three empty collections and nine indexes: ',
          { visible: true },
        );
      },
      (label) => {
        stage = label;
        process.stdout.write('Checking ' + label + '...\n');
      },
      async () =>
        guard((await revision()) === head, 'ORDER_REVISION - checkout changed during maintenance.'),
    );
    process.stdout.write(
      result === 'created'
        ? 'PASS Created empty order storage. 21 collections and 58 indexes. Original records and indexes unchanged.\n'
        : 'PASS Empty order storage already present. 21 collections and 58 indexes. No writes.\n',
    );
  } catch (error) {
    process.exitCode = 1;
    process.stderr.write(
      'STOP at ' + stage + '. ' + safeReason(error) + ' Keep Inventory closed. Do not retry.\n',
    );
  } finally {
    await mongoose.disconnect();
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
