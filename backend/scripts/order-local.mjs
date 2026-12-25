// Read-only. Never load the maintenance writer, start the application or seed a role.
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import mongoose from 'mongoose';
import {
  inspectOrders,
  layout,
  orderCollections,
  orderStorage,
} from '../src/modules/purchases/storage.ts';
import { checkOwner } from './admin-local.mjs';
import { originalRecords } from './category-backup.mjs';
import { inspectPurchaseAssignments } from './check-local.mjs';
import { inspectItem } from './check-item-local.mjs';
import { checkRuntimeDatabase } from './dev-local.mjs';
import { connectLocal, validate } from './diagnose-local.mjs';
import { guard, safeReason } from './local-diagnostics.mjs';
import { digest } from './local-preinit-backup.mjs';

// Pin the exact reviewed collection names, compound key order, options and partial filter.
const expected = '6553eda9d41eb57738f09f9b7ed0a4df78aa3692e8db6e89b7477dd1fdc7a990';
export function checkLayout(db) {
  const names = Object.fromEntries(
    Object.entries(orderStorage(db)).map(([key, c]) => [key, c.collectionName]),
  );
  guard(
    digest(JSON.stringify([names, layout])) === expected,
    'ORDER_PLAN - definitions changed. Review the approved three collections and nine indexes.',
  );
}

export async function orderSnapshot(db) {
  checkLayout(db);
  const state = await inspectOrders(db);
  guard(
    state !== 'drift',
    'ORDER_DRIFT - incomplete or changed order schema. Keep closed for review.',
  );
  const additions = orderCollections(db);
  const ready = state === 'ready';
  if (ready) {
    for (const name of additions) {
      guard(
        (await db.collection(name).countDocuments()) === 0,
        'ORDER_IN_USE - purchasing records exist. Do not initialize or roll back.',
      );
    }
  }
  return { state, original: await originalRecords(db, additions, ready, 18, 49) };
}

export async function assessOrders(db) {
  await validate(db);
  await checkRuntimeDatabase(db);
  await checkOwner(db);
  const roles = await inspectPurchaseAssignments(db);
  guard(
    roles.systemRoles === 8 &&
      roles.customRoles === 0 &&
      roles.systemDrift === 0 &&
      roles.users === 1 &&
      roles.inactive === 0 &&
      roles.unresolved === 0 &&
      roles.literal === 0 &&
      roles.wildcard === 1 &&
      roles.combinedDuties === 1 &&
      roles.assignmentEditors === 1,
    'ORDER_ROLES - review changed user or authority evidence. Do not adjust permissions.',
  );
  const existing = await db
    .collection('items')
    .findOne(
      { isActive: true, 'unitConversions.0': { $exists: true } },
      { projection: { sku: 1 } },
    );
  guard(
    existing && (await inspectItem(db, existing.sku)).conversionRows > 0,
    'ORDER_CATALOGUE - review the existing active item, conversion and creation event.',
  );
  const result = await orderSnapshot(db);
  await validate(db);
  return result;
}

export async function compareSource(db, before) {
  const after = await assessOrders(db);
  guard(
    isDeepStrictEqual(before, after),
    'ORDER_CHANGED - source records, collection identities or indexes changed. Keep Inventory closed.',
  );
}

async function main() {
  try {
    guard(
      process.env.npm_lifecycle_event === 'orders:check' &&
        !process.env.MONGODB_LOG_PATH &&
        !process.env.DEBUG,
      'ORDER_CHECK - use the private check command with no debugging.',
    );
    await connectLocal();
    const db = mongoose.connection.db;
    const before = await assessOrders(db);
    await compareSource(db, before);
    if (before.state === 'absent') {
      process.stdout.write(
        'PLAN Verified 18 collections, 49 indexes, administrator, roles, item history, audit and stock. Order storage absent. No writes.\n',
      );
      process.exitCode = 2;
    } else
      process.stdout.write(
        'PASS Verified 21 collections, 58 indexes and empty order storage. No writes.\n',
      );
  } catch (error) {
    process.exitCode = 1;
    process.stderr.write('STOP ' + safeReason(error) + ' No writes.\n');
  } finally {
    await mongoose.disconnect();
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
