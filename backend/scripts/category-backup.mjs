// The source connection is read-only throughout. Provisioning is confined to a fresh restore.
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import mongoose from 'mongoose';
import { checkOwner } from './admin-local.mjs';
import { categoryPreflight } from './category-local.mjs';
import { inspectItem } from './check-item-local.mjs';
import { hiddenPrompt } from './check-local.mjs';
import { connectLocal, validate } from './diagnose-local.mjs';
import { guard, safeReason } from './local-diagnostics.mjs';
import { backupPopulated } from './local-preinit-backup.mjs';
import { localTarget } from './local-target.mjs';
import { inspectCategories } from '../src/modules/inventory/categories/readiness.ts';

// Never serialize document contents or per-collection hashes to the console or manifest.
// Collection UUIDs may change on restore, but must stay stable on each server.
export async function baseline(db, extended = false) {
  return originalRecords(db, ['categories'], extended, 17, 47);
}

export async function originalRecords(db, additions, extended, collections, indexesExpected) {
  const entries = await db.listCollections().toArray();
  const rows = entries
    .filter((c) => !additions.includes(c.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  guard(
    rows.length === collections &&
      entries.length === collections + (extended ? additions.length : 0),
    'BACKUP_LAYOUT - review the original and restored collection sets.',
  );
  const content = [],
    identities = [];
  let indexCount = 0;
  for (const entry of rows) {
    guard(
      entry.type === 'collection' && !Object.keys(entry.options ?? {}).length && entry.info?.uuid,
      'BACKUP_TYPE - review unexpected collection options or missing identity.',
    );
    const collection = db.collection(entry.name);
    const indexes = (await collection.listIndexes().toArray()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    indexCount += indexes.length;
    const hash = createHash('sha256');
    let count = 0;
    for await (const raw of collection.find({}, { raw: true }).sort({ _id: 1 })) {
      guard(globalThis.Buffer.isBuffer(raw), 'BACKUP_RAW - check raw BSON support.');
      hash.update(raw);
      count++;
    }
    // Preserve compound key order as well as every option including TTL and uniqueness.
    content.push([
      entry.name,
      indexes.map((i) => [Object.entries(i.key), i]),
      count,
      hash.digest('hex'),
    ]);
    identities.push(entry.info.uuid.toString('hex'));
  }
  guard(indexCount === indexesExpected, 'BACKUP_INDEXES - verify all baseline index definitions.');
  return { content, identities };
}

export async function assertPrivateRestore(copy) {
  const hello = await copy.command({ hello: 1 });
  const { authInfo } = await copy.command({ connectionStatus: 1 });
  const name = 'test_ims_preinit';
  guard(
    copy.client !== mongoose.connection.getClient() &&
      copy.databaseName === name &&
      hello.setName === 'test_preinit_restore' &&
      hello.isWritablePrimary &&
      hello.hosts?.length === 1 &&
      hello.me === hello.hosts[0] &&
      /^127\.0\.0\.1:\d+$/.test(hello.me) &&
      !['27017', '27018'].includes(hello.me.split(':')[1]) &&
      isDeepStrictEqual(authInfo.authenticatedUsers, [{ user: 'test_restore', db: name }]) &&
      isDeepStrictEqual(authInfo.authenticatedUserRoles, [{ role: 'readWrite', db: name }]),
    'BACKUP_TARGET - no rehearsal outside the isolated authenticated restore.',
  );
}

export async function verifyOriginalCopy(copy, original) {
  await assertPrivateRestore(copy);
  const restored = await baseline(copy);
  guard(
    isDeepStrictEqual(original.content, restored.content) &&
      (await inspectCategories(copy)) === 'absent',
    'BACKUP_COMPARE - restore differed from the source. Keep the original unchanged.',
  );
  return restored;
}

async function checkCopy(copy, original, report) {
  const restored = await verifyOriginalCopy(copy, original);
  report('category rehearsal on disposable restore only');
  await copy.createCollection('categories');
  await copy
    .collection('categories')
    .createIndex({ nameKey: 1 }, { name: 'category_name_key', unique: true });
  guard(
    (await inspectCategories(copy)) === 'ready' &&
      (await copy.collection('categories').countDocuments()) === 0 &&
      isDeepStrictEqual(restored, await baseline(copy, true)),
    'BACKUP_REHEARSAL - review the isolated index, links and original records.',
  );
}

export async function prepareCategoryBackup(password, sku, report) {
  const source = mongoose.connection.db;
  report('exclusive source, category plan, owner and selected item');
  guard(
    (await categoryPreflight(source)) === 'absent',
    'BACKUP_STATE - expected the complete pre-category layout. Review readiness.',
  );
  await checkOwner(source);
  const item = await inspectItem(source, sku);
  guard(
    item.active && item.conversionRows > 0,
    'BACKUP_ITEM - review the selected item and historical unit rows privately.',
  );
  const original = await baseline(source);
  await validate(source);
  const result = await backupPopulated(source, password, report, (copy) =>
    checkCopy(copy, original, report),
  );
  report('source stability, audit and stock reconciliation');
  guard(
    (await categoryPreflight(source)) === 'absent' &&
      isDeepStrictEqual(original, await baseline(source)),
    'BACKUP_DRIFT - a source record, index or identity changed. Schedule a new quiet window.',
  );
  await validate(source);
  return result;
}

async function main() {
  let stage = 'private environment';
  try {
    guard(
      process.env.npm_lifecycle_event === 'categories:backup' &&
        !process.env.MONGOMS_DEBUG &&
        !process.env.MONGODB_LOG_PATH &&
        !process.env.DEBUG,
      'BACKUP_ENV - use the private backup command without debug settings.',
    );
    process.env.MONGOMS_SYSTEM_BINARY = localTarget().binary;
    process.env.MONGOMS_VERSION = localTarget().version;
    process.env.MONGOMS_RUNTIME_DOWNLOAD = 'false';
    const password = await connectLocal();
    const sku = await hiddenPrompt('Existing item SKU (hidden): ');
    guard(sku?.trim(), 'BACKUP_CANCEL - no item supplied.');
    const result = await prepareCategoryBackup(password, sku, (label) => {
      stage = label;
      process.stdout.write('Checking ' + label + '...\n');
    });
    process.stdout.write(
      'PRIVATE Keep this location local. Under LocalAppData: ' + basename(result.folder) + '\n',
    );
    process.stdout.write(
      'PASS Encrypted backup, both checksums, isolated restore and category rehearsal verified. Source unchanged.\n',
    );
  } catch (error) {
    process.exitCode = 1;
    process.stderr.write(
      'STOP at ' + stage + '. ' + safeReason(error) + ' No source upgrade attempted.\n',
    );
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
