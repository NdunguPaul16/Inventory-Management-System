import { localTarget } from './local-target.mjs';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { checkedRead } from './local-diagnostics.mjs';
import { inspectSupplierIndexes, SUPPLIER_INDEXES } from './migrate-supplier-indexes.mjs';
import {
  assertStockCountDataIsIndexable,
  planStockCountIndexes,
} from './migrate-stock-count-indexes.mjs';

const address = '127.0.0.1:27017';
const member = /^(localhost|127\.0\.0\.1):27017$/i;

export function isolationProblem(
  hello,
  auth,
  name,
  { database, account, replica } = localTarget(),
) {
  const users = auth?.authenticatedUsers;
  const roles = auth?.authenticatedUserRoles;
  if (name !== database) return 'TARGET_DATABASE — verify the Inventory database selection.';
  if (hello?.setName !== replica) return 'TARGET_SET — verify the local replica set.';
  if (hello.isWritablePrimary !== true) return 'TARGET_PRIMARY — wait for a writable primary.';
  if (
    hello.hosts?.length !== 1 ||
    !member.test(hello.hosts[0]) ||
    !member.test(hello.me) ||
    hello.passives?.length ||
    hello.arbiters?.length
  )
    return 'TARGET_MEMBERS — review the single loopback member and topology.';
  if (users?.length !== 1 || users[0]?.user !== account || users[0]?.db !== database)
    return 'TARGET_USER — check the application identity and authentication source.';
  if (roles?.length !== 1 || roles[0]?.role !== 'readWrite' || roles[0]?.db !== database)
    return 'TARGET_GRANT — review the sole database-scoped application grant with the owner.';
  return null;
}

export function isolated(hello, auth, name, target) {
  return isolationProblem(hello, auth, name, target) === null;
}

export function hiddenPrompt(label = 'Local database application password (hidden): ') {
  return terminalPrompt(label);
}

// Only identity fields opt into terminal echo. Never put either kind of answer in history.
export async function terminalPrompt(label, { visible = false } = {}) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.argv.length !== 2) return;
  const output = visible
    ? process.stdout
    : new Writable({
        write(_chunk, _encoding, done) {
          done();
        },
      });
  const input = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const cancel = new globalThis.AbortController();
  input.once('SIGINT', () => cancel.abort());
  input.once('close', () => cancel.abort());
  try {
    if (!visible) process.stdout.write(label);
    return await input.question(visible ? label : '', { signal: cancel.signal });
  } catch (error) {
    if (!cancel.signal.aborted) throw error;
  } finally {
    input.close();
    if (!visible) process.stdout.write('\n');
  }
}

function matchesIndex(index, [key, options]) {
  const name = options.name ?? Object.entries(key).flat().join('_');
  return (
    index.name === name &&
    isDeepStrictEqual(Object.entries(index.key), Object.entries(key)) &&
    Boolean(index.unique) === Boolean(options.unique) &&
    Boolean(index.sparse) === Boolean(options.sparse) &&
    index.expireAfterSeconds === options.expireAfterSeconds &&
    isDeepStrictEqual(index.partialFilterExpression, options.partialFilterExpression) &&
    !index.hidden &&
    !index.collation &&
    !index.prepareUnique
  );
}

// Register exactly the API's models without invoking its startup entry point.
// The first-install authorization covered only the original 16 models.
export function initialModels() {
  return Object.values(mongoose.models).filter((m) => m.collection.name !== 'categories');
}
export async function inspectCatalog(db, { initial = false } = {}) {
  if (
    db !== mongoose.connection.db ||
    mongoose.get('autoCreate') !== false ||
    mongoose.get('autoIndex') !== false
  )
    throw new Error('Unsafe inspection connection');
  await checkedRead(
    'MODEL_LOAD — run doctor and verify the shared build.',
    () => import('../src/app.ts'),
  );
  const models = new Map(
    (initial ? initialModels() : Object.values(mongoose.models)).map((m) => [m.collection.name, m]),
  );
  const entries = await checkedRead('CATALOG_LIST — check catalog read access.', () =>
    db.listCollections().toArray(),
  );
  const counts = Object.fromEntries([...models.keys(), 'audit_log'].map((n) => [n, null]));
  const { inspectOrders, orderCollections } = await import('../src/modules/purchases/storage.ts');
  const purchaseState = initial
    ? 'absent'
    : await checkedRead('PURCHASE_SCHEMA - verify purchasing collection and index metadata.', () =>
        inspectOrders(db),
      );
  const purchases = new Set(purchaseState === 'ready' ? orderCollections(db) : []);
  const unmatchedKeys = {};
  const unexpected = [];
  const nonstandard = [];
  let extraIndexes = 0;
  for (const { name, type, options } of entries) {
    const known = models.has(name) || purchases.has(name) || name === 'audit_log';
    // Never run a view pipeline or print arbitrary namespace names or definitions.
    if (type !== 'collection' || Object.keys(options ?? {}).length || name.startsWith('system.')) {
      nonstandard.push({ name: known ? name : 'unrecognized', type });
      continue;
    }
    const collection = db.collection(name);
    const documents = await checkedRead(
      'CATALOG_COUNT — check collection read access and stability.',
      () => collection.countDocuments({}),
    );
    const indexes = await checkedRead('CATALOG_INDEXES — verify index metadata access.', () =>
      collection.listIndexes().toArray(),
    );
    if (!known) {
      unexpected.push({ documents, indexes: indexes.length });
      continue;
    }
    counts[name] = documents;
    if (!models.has(name)) continue;
    const specs = [[{ _id: 1 }, { name: '_id_' }], ...models.get(name).schema.indexes()];
    const matched = specs.filter((spec) =>
      indexes.some((index) => matchesIndex(index, spec)),
    ).length;
    unmatchedKeys[name] = specs.length - matched;
    extraIndexes += indexes.length - matched;
  }
  const missingCollections = [];
  for (const [name, model] of models) {
    if (counts[name] === null) {
      missingCollections.push(name);
      unmatchedKeys[name] = model.schema.indexes().length + 1;
    }
  }
  return {
    namespaceCount: entries.length,
    ...(purchaseState !== 'absent' && { purchaseState }),
    counts,
    unexpected,
    nonstandard,
    missingCollections,
    unmatchedKeys,
    extraIndexes,
  };
}

export function needsReview(result) {
  return Boolean(
    result.purchaseState === 'drift' ||
    result.nonstandard.length ||
    result.unexpected.length ||
    result.extraIndexes ||
    result.missingCollections.length ||
    result.pendingRoles ||
    result.counts.audit_log !== null ||
    result.ledgerDifferences ||
    result.missingSupplierIndexes !== 0 ||
    result.missingCountIndexes !== 0 ||
    result.invalidAuditShape ||
    Object.values(result.unmatchedKeys).some(Boolean),
  );
}

export async function inspectInventory(db, options) {
  const catalog = await inspectCatalog(db, options);
  if (catalog.nonstandard.length) return catalog;
  const { counts } = catalog;
  const { DEFAULT_ROLES } = await import('../src/modules/roles/service.ts');
  const { reconcileBalances } = await import('../src/modules/inventory/engine/service.ts');
  const roles = await checkedRead('ROLES_READ — verify role read access.', () =>
    db
      .collection('roles')
      .find({}, { projection: { name: 1, isSystem: 1, permissions: 1 } })
      .toArray(),
  );
  const pendingRoles = DEFAULT_ROLES.filter(
    (def) =>
      !roles.some(
        (role) =>
          role.name === def.name &&
          role.isSystem === true &&
          Array.isArray(role.permissions) &&
          JSON.stringify([...role.permissions].sort()) ===
            JSON.stringify([...def.permissions].sort()),
      ),
  ).length;
  const { checked, differences } = await checkedRead(
    'LEDGER_READ — check snapshot transaction and replica availability.',
    reconcileBalances,
  );
  const result = {
    ...catalog,
    pendingRoles,
    snapshotKeys: checked,
    ledgerDifferences: differences.length,
  };
  try {
    result.missingSupplierIndexes =
      counts.suppliers !== null
        ? (await inspectSupplierIndexes(db)).missing.length
        : SUPPLIER_INDEXES.length;
  } catch {
    result.missingSupplierIndexes = 'inspection failed; review data and definitions';
  }
  try {
    await assertStockCountDataIsIndexable(db);
    result.missingCountIndexes = planStockCountIndexes(
      counts.stock_counts !== null
        ? await db.collection('stock_counts').listIndexes().toArray()
        : [],
    ).length;
  } catch {
    result.missingCountIndexes = 'inspection failed; review data and definitions';
  }
  result.invalidAuditShape = await checkedRead('AUDIT_READ — check audit read access.', () =>
    db.collection('audit_logs').countDocuments({
      $nor: [
        {
          action: { $type: 'string', $ne: '' },
          entityType: { $type: 'string', $ne: '' },
          entityId: { $type: 'string', $ne: '' },
          at: { $type: 'date' },
        },
      ],
    }),
  );
  return result;
}

// Report aggregate exposure only. Never print role names, grants or user identifiers.
export async function inspectPurchaseAssignments(db) {
  const { hasPermission } = await import('../src/middleware/require-permission.ts');
  const { DEFAULT_ROLES } = await import('../src/modules/roles/service.ts');
  const session = db.client.startSession();
  try {
    return await session.withTransaction(
      async () => {
        const roles = await db
          .collection('roles')
          .find({}, { session, projection: { isSystem: 1, name: 1, permissions: 1 } })
          .toArray();
        const byId = new Map(roles.map((r) => [String(r._id), r]));
        const summary = {
          systemRoles: roles.filter((r) => r.isSystem === true).length,
          customRoles: roles.filter((r) => r.isSystem !== true).length,
          systemDrift: DEFAULT_ROLES.filter(
            (def) =>
              !roles.some(
                (role) =>
                  role.isSystem === true &&
                  role.name === def.name &&
                  Array.isArray(role.permissions) &&
                  isDeepStrictEqual([...role.permissions].sort(), [...def.permissions].sort()),
              ),
          ).length,
          customApprovalRoles: 0,
          users: 0,
          inactive: 0,
          unresolved: 0,
          wildcard: 0,
          literal: 0,
          legacy: 0,
          combinedDuties: 0,
          assignmentEditors: 0,
        };
        const approval = 'purchasing.orders.approve';
        for (const role of roles) {
          if (
            !Array.isArray(role.permissions) ||
            role.permissions.some((p) => typeof p !== 'string')
          )
            throw new Error('Invalid role grants');
          if (role.isSystem !== true && hasPermission(role.permissions, approval))
            summary.customApprovalRoles++;
        }
        const users = db
          .collection('users')
          .find({}, { session, projection: { _id: 0, roleIds: 1, isActive: 1 } });
        for await (const user of users) {
          summary.users++;
          if (user.isActive !== true) summary.inactive++;
          if (!Array.isArray(user.roleIds) || !user.roleIds.length) {
            summary.unresolved++;
            continue;
          }
          const assigned = user.roleIds.map((id) => byId.get(String(id)));
          if (assigned.some((role) => !role)) summary.unresolved++;
          const grants = assigned.flatMap((role) => role?.permissions ?? []);
          const allowed = (key) => hasPermission(grants, key);
          if (
            hasPermission(
              grants.filter((p) => p.endsWith('*')),
              approval,
            )
          )
            summary.wildcard++;
          if (grants.includes(approval)) summary.literal++;
          if (grants.includes('purchasing.approve')) summary.legacy++;
          if (
            allowed(approval) &&
            ['purchasing.orders.submit', 'purchasing.drafts.create', 'purchasing.drafts.edit'].some(
              allowed,
            )
          )
            summary.combinedDuties++;
          if (['users.create', 'users.update', 'roles.create', 'roles.update'].some(allowed))
            summary.assignmentEditors++;
        }
        return summary;
      },
      { readConcern: { level: 'snapshot' } },
    );
  } finally {
    await session.endSession();
  }
}

async function main() {
  let stage = 'interactive terminal and hidden input';
  try {
    const { database, account, replica } = localTarget();
    const password = await hiddenPrompt();
    if (!password) throw new Error();
    stage = 'local authentication';
    mongoose.set('autoCreate', false);
    mongoose.set('autoIndex', false);
    await mongoose.connect(`mongodb://${address}/${database}`, {
      directConnection: true,
      replicaSet: replica,
      user: account,
      pass: password,
      authSource: database,
      serverSelectionTimeoutMS: 5000,
      autoCreate: false,
      autoIndex: false,
    });
    stage = 'target and role verification';
    const db = mongoose.connection.db;
    const hello = await db.command({ hello: 1 });
    const { authInfo } = await db.command({ connectionStatus: 1 });
    if (!isolated(hello, authInfo, db.databaseName)) throw new Error();
    process.stdout.write(
      'Verified the approved primary, application identity and single database grant.\n',
    );
    stage = 'Inventory metadata and snapshot reconciliation';
    const result = await inspectInventory(db);
    stage = 'read-only purchasing assignment summary';
    const summary = await inspectPurchaseAssignments(db);
    process.stdout.write('ASSIGNMENTS ' + JSON.stringify(summary) + '\n');
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    if (needsReview(result)) process.exitCode = 2;
    process.stdout.write(
      'Read-only inspection finished. Review gaps and empty collections before any startup.\n',
    );
  } catch {
    process.stderr.write(
      `Inspection stopped at ${stage}. No credential or driver details printed.\n`,
    );
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
