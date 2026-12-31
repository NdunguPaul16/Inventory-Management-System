import { localTarget } from './local-target.mjs';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual, promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import process from 'node:process';
import mongoose from 'mongoose';
import { hiddenPrompt, isolationProblem, inspectInventory, initialModels } from './check-local.mjs';
import { checkedRead, guard, safeReason } from './local-diagnostics.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const endpoint = '127.0.0.1:27017';
// Fingerprints of the privately reviewed permission-test namespace and candidate definitions.
const planHash = '3fff5d52c3697c3ecdce46a1949ab8d57b4f648abaf1b8ef3d03f0066d0d52ea';

export function connectionProblem(output, pid, servicePid) {
  const rows = output
    .split(/\r?\n/)
    .map((row) => row.trim().split(/\s+/))
    .filter((row) => row[0] === 'TCP');
  const listening = rows.filter((row) => row[1] === endpoint && row[3] === 'LISTENING');
  const clients = rows.filter((row) => row[2] === endpoint && row[3] !== 'TIME_WAIT');
  const peers = rows.filter(
    (row) => row[1] === endpoint && !['LISTENING', 'TIME_WAIT'].includes(row[3]),
  );

  if (listening.length !== 1)
    return 'SOCKET_LISTENER — check the local MongoDB listener and Windows netstat output.';
  // Only a verified Windows service owning this exact listener may connect to itself.
  // Every socket still needs a unique reverse peer, including internal sockets.
  const server = listening[0][4];
  const probe = String(pid);
  if (!/^[1-9]\d*$/.test(server) || server === probe || !/^[1-9]\d*$/.test(probe))
    return 'SOCKET_LISTENER — invalid listener or operator identity.';
  const allowed = (row) =>
    row[4] === probe ||
    (servicePid === server && row[4] === server && /^127\.0\.0\.1:\d+$/.test(row[1]));
  if (clients.some((row) => row[3] === 'ESTABLISHED' && !allowed(row)))
    return 'SOCKET_OTHER_CLIENT — another process is connected. Check your shells, GUI clients and API. Arrange a quiet window.';
  if (!clients.some((row) => row[4] === probe))
    return 'SOCKET_MISSING — no operator client was visible. Check netstat visibility.';
  if (
    clients.some((row) => row[3] !== 'ESTABLISHED' || !allowed(row)) ||
    peers.some((row) => row[3] !== 'ESTABLISHED')
  )
    return 'SOCKET_TRANSITION — wait for connections to finish opening or closing.';
  if (
    clients.length !== peers.length ||
    new Set(clients.map((row) => row[1])).size !== clients.length ||
    !clients.every(
      (row) =>
        /^127\.0\.0\.1:\d+$/.test(row[1]) &&
        peers.some((peer) => peer[2] === row[1] && peer[4] === server),
    )
  )
    return 'SOCKET_PAIR — cannot match client and server sockets. Review listener ownership and client activity.';
  return null;
}

export async function validateTarget(db) {
  guard(
    db === mongoose.connection.db && mongoose.connection.host === '127.0.0.1',
    'TARGET_HOST — check the active loopback connection.',
  );
  const hello = await checkedRead('HELLO_READ — verify MongoDB availability.', () =>
    db.command({ hello: 1 }),
  );
  const { authInfo } = await checkedRead('SESSION_READ — verify the authenticated session.', () =>
    db.command({ connectionStatus: 1 }),
  );
  if (db.databaseName === 'test_ims_preinit_source') {
    guard(
      ![27017, 27018].includes(Number(mongoose.connection.port)) &&
        hello.setName === 'test_preinit_source' &&
        hello.isWritablePrimary &&
        isDeepStrictEqual(hello.hosts, ['127.0.0.1:' + mongoose.connection.port]) &&
        isDeepStrictEqual(authInfo.authenticatedUsers, [
          { user: 'test_inventory', db: db.databaseName },
        ]) &&
        isDeepStrictEqual(authInfo.authenticatedUserRoles, [
          { role: 'readWrite', db: db.databaseName },
        ]),
      'FIXTURE_TARGET — check the isolated test primary, identity and grant.',
    );
    return;
  }

  guard(
    Number(mongoose.connection.port) === 27017,
    'TARGET_PORT — verify the approved loopback port.',
  );
  const problem = isolationProblem(hello, authInfo, db.databaseName);
  guard(!problem, problem);
}

export async function validate(db) {
  await validateTarget(db);
  if (db.databaseName === 'test_ims_preinit_source') return;
  const { stdout } = await checkedRead(
    'SOCKET_READ — verify Windows netstat access and timeout.',
    () =>
      promisify(execFile)('C:/Windows/System32/netstat.exe', ['-ano', '-p', 'TCP'], {
        windowsHide: true,
        timeout: 10000,
        maxBuffer: 8 * 1024 * 1024,
      }),
  );
  let socketProblem = connectionProblem(stdout, process.pid);
  if (socketProblem?.startsWith('SOCKET_OTHER_CLIENT')) {
    const service = await checkedRead(
      'SOCKET_SERVICE — cannot verify the local MongoDB service. Keep other clients closed.',
      () =>
        promisify(execFile)('C:/Windows/System32/sc.exe', ['queryex', 'MongoDB'], {
          windowsHide: true,
          timeout: 5000,
        }),
    );
    const matches = [...service.stdout.matchAll(/^[ \t]*PID[ \t]*:[ \t]*([1-9]\d*)[ \t]*\r?$/gm)];
    if (matches.length === 1) socketProblem = connectionProblem(stdout, process.pid, matches[0][1]);
  }
  guard(!socketProblem, socketProblem);
}

export async function readPrior(db, expected = undefined, purchases = false, expectedReceiving) {
  const models = new Set(Object.values(mongoose.models).map((m) => m.collection.name));
  if (purchases) {
    const { orderCollections } = await import('../src/modules/purchases/storage.ts');
    const { inspectProcurement, receivingCollections } =
      await import('../src/modules/receiving/storage.ts');
    const { purchaseState, receivingState } = await inspectProcurement(db);
    guard(purchaseState === 'ready', 'PURCHASE_SCHEMA - recheck order indexes.');
    guard(
      receivingState !== 'drift' &&
        (expectedReceiving === undefined || receivingState === expectedReceiving),
      'RECEIVING_SCHEMA - receipt storage changed or is incomplete. Keep closed for review.',
    );
    for (const name of orderCollections(db)) models.add(name);
    if (receivingState === 'ready') for (const name of receivingCollections(db)) models.add(name);
  }
  const entries = await checkedRead('PRIOR_LIST — verify the catalog can be read again.', () =>
    db.listCollections().toArray(),
  );
  const unknown = entries.filter((c) => !models.has(c.name));
  guard(
    unknown.length === 1,
    'PRIOR_COUNT — expected one non-model collection. Compare the catalog with the owner.',
  );
  const [c] = unknown;
  guard(
    c.type === 'collection' && Object.keys(c.options ?? {}).length === 0,
    'PRIOR_TYPE — review the collection type and options.',
  );
  guard(c.info?.uuid, 'PRIOR_UUID — verify collection identity metadata.');
  if (!['test_ims_preinit', 'test_ims_preinit_source'].includes(db.databaseName))
    guard(
      digest(c.name) === (expected ?? localTarget()).priorHash,
      'PRIOR_NAME — the live name differs from the historical fingerprint. Stop for owner review.',
    );
  const collection = db.collection(c.name);
  const indexes = await checkedRead('PRIOR_INDEX_READ — verify prior index access.', () =>
    collection.listIndexes().toArray(),
  );
  guard(
    indexes.length === 1 &&
      indexes[0].name === '_id_' &&
      isDeepStrictEqual(indexes[0].key, { _id: 1 }),
    'PRIOR_INDEX — compare the original identity index. Preserve all indexes.',
  );
  const docs = await checkedRead('PRIOR_READ — verify access to the protected record.', () =>
    collection.find({}, { raw: true }).limit(2).toArray(),
  );
  guard(
    docs.length === 1,
    'PRIOR_DOCUMENTS — the protected record count changed. Preserve the collection.',
  );
  guard(globalThis.Buffer.isBuffer(docs[0]), 'PRIOR_BSON — check the driver raw BSON mode.');
  return {
    uuid: c.info.uuid.toString('hex'),
    content: { name: c.name, options: c.options, indexes, rawSha256: digest(docs[0]) },
  };
}

export function verifyPlan(specs, roles) {
  guard(
    digest(JSON.stringify([specs, roles])) === planHash,
    'PLAN_DRIFT — compare the approved collection, index and system role definitions with this candidate.',
  );
}

export function verifyCategoryPlan(specs, roles) {
  const baseline = specs.filter(([name]) => name !== 'categories');
  verifyPlan(baseline, roles);
  const extension = specs.filter(([name]) => name === 'categories');
  guard(
    isDeepStrictEqual(extension, [
      ['categories', [[{ nameKey: 1 }, { unique: true, name: 'category_name_key' }]]],
    ]),
    'CATEGORY_PLAN - inspect the dedicated category definition and unique index.',
  );
}

export function verifyCatalog(r, specs, categoryPlan = false) {
  guard(
    !r.nonstandard.length,
    'CATALOG_TYPE — review views, system collections or custom collection options privately.',
  );
  guard(
    r.counts.audit_log === null,
    'LEGACY_AUDIT — review the legacy collection before any migration.',
  );
  guard(
    isDeepStrictEqual(r.unexpected, [{ documents: 1, indexes: 1 }]),
    'CATALOG_PRIOR — the protected collection counts differ. Compare the baseline.',
  );
  guard(r.extraIndexes === 0, 'CATALOG_EXTRA_INDEX — review additional or incompatible indexes.');
  guard(
    r.ledgerDifferences === 0,
    'LEDGER_DRIFT — investigate reconciliation differences before setup.',
  );
  guard(r.snapshotKeys === 0, 'LEDGER_POPULATED — existing stock needs a separate plan.');
  guard(r.invalidAuditShape === 0, 'AUDIT_SHAPE — review malformed audit history.');
  const empty = r.namespaceCount === 1;
  guard(
    empty || r.namespaceCount === (categoryPlan ? 18 : 17),
    'SCHEMA_PARTIAL — unexpected namespace count. Review the partial state.',
  );
  guard(
    r.missingCollections.length === (empty ? (categoryPlan ? 17 : 16) : 0),
    'SCHEMA_COLLECTIONS — review missing application collections.',
  );
  guard(
    r.missingSupplierIndexes === (empty ? 5 : 0),
    'SUPPLIER_INDEXES — check supplier index compatibility and data.',
  );
  guard(
    r.missingCountIndexes === (empty ? 4 : 0),
    'COUNT_INDEXES — check stock-count index compatibility and data.',
  );
  if (empty) {
    guard(r.pendingRoles === 8, 'ROLE_BASELINE — review the initial role definitions.');
    guard(
      Object.values(r.counts).every((n) => n === null),
      'SCHEMA_BASELINE — unexpected application data. Review the original catalog.',
    );
    return 'before';
  }
  guard(
    !Object.values(r.unmatchedKeys).some(Boolean),
    'SCHEMA_INDEXES — review missing or incompatible application indexes.',
  );
  const seeded = r.pendingRoles === 0;
  guard(
    seeded || r.pendingRoles === 8,
    'ROLE_PARTIAL — inspect incomplete or changed system roles.',
  );
  for (const [name] of specs) {
    const n = seeded && ['roles', 'audit_logs'].includes(name) ? 8 : 0;
    guard(r.counts[name] === n, 'SCHEMA_RECORDS — review unexpected application document counts.');
  }
  return seeded ? 'complete' : 'schema';
}

export async function inspect(db, { categoryPlan = false } = {}) {
  await validate(db);
  const r = await checkedRead(
    'CATALOG_READ — verify the read-only connection and compiled modules.',
    () => inspectInventory(db, { initial: !categoryPlan }),
  );
  guard(
    !r.nonstandard.length,
    'CATALOG_TYPE — review views, system collections or custom collection options privately.',
  );
  guard(
    r.counts.audit_log === null,
    'LEGACY_AUDIT — review the legacy collection before any migration.',
  );
  const prior = await readPrior(db);
  const { DEFAULT_ROLES } = await checkedRead(
    'ROLE_LOAD — check the shared build and role module.',
    () => import('../src/modules/roles/service.ts'),
  );
  const specs = (categoryPlan ? Object.values(mongoose.models) : initialModels())
    .map((m) => [m.collection.name, m.schema.indexes()])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  if (categoryPlan) verifyCategoryPlan(specs, DEFAULT_ROLES);
  else verifyPlan(specs, DEFAULT_ROLES);
  const state = verifyCatalog(r, specs, categoryPlan);
  if (state !== 'complete') return { state, prior };
  const roles = await checkedRead('ROLE_VERIFY — verify seeded role read access.', () =>
    db.collection('roles').find().sort({ _id: 1 }).toArray(),
  );
  const events = await checkedRead('EVENT_VERIFY — verify seed event read access.', () =>
    db.collection('audit_logs').find().sort({ _id: 1 }).toArray(),
  );
  guard(
    roles.length === 8 && events.length === 8,
    'SEED_COUNT — review role and audit event totals.',
  );
  for (const role of roles) {
    const id = String(role._id);
    const [event] = events.filter((e) => e.entityId === id);
    guard(
      event?.action === 'role.seed' &&
        event.entityType === 'role' &&
        event.metadata?.source === 'startup' &&
        event.at instanceof Date &&
        isDeepStrictEqual(event.after, {
          id,
          name: role.name,
          description: role.description,
          permissions: [...role.permissions].sort(),
          isSystem: true,
        }),
      'SEED_LINK — compare role snapshots with their eight initialization events.',
    );
  }
  return { state: 'complete', prior, records: digest(JSON.stringify([roles, events])) };
}

export async function connectLocal() {
  guard(
    process.platform === 'win32' &&
      process.stdin.isTTY &&
      process.stdout.isTTY &&
      process.argv.length === 2 &&
      !process.env.MONGODB_URI &&
      !process.env.MONGODB_DB_NAME &&
      !process.env.NODE_OPTIONS &&
      !process.env.MONGODB_LOG_ALL &&
      !process.env.MONGODB_LOG_COMMAND &&
      !process.env.MONGOMS_DEBUG &&
      !process.env.NODE_DEBUG &&
      !/mongo|\*/i.test(process.env.DEBUG ?? '') &&
      [undefined, 'development'].includes(process.env.NODE_ENV),
    'ENVIRONMENT — use a private Windows terminal without extra arguments, debug logging or target overrides.',
  );

  const { database, account, replica } = localTarget();
  const password = await hiddenPrompt();
  guard(password, 'LOGIN_INPUT — a private nonempty password is required.');
  mongoose.set('autoCreate', false);
  mongoose.set('autoIndex', false);
  await checkedRead(
    'LOGIN_CONNECT — check the local service and the existing application credential.',
    () =>
      mongoose.connect('mongodb://' + endpoint + '/' + database, {
        user: account,
        pass: password,
        authSource: database,
        replicaSet: replica,
        directConnection: true,
        serverSelectionTimeoutMS: 5000,
        autoCreate: false,
        autoIndex: false,
      }),
  );
  return password;
}

// Historical lookup never opens a database connection or prints arbitrary log fields.
export async function historicalName(lines, { database, day, priorHash } = localTarget()) {
  const evidence = new Set();
  let name;
  for await (const line of lines) {
    if (!line.includes(database + '.')) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const ns = event?.attr?.namespace;
    if (
      typeof ns !== 'string' ||
      !ns.startsWith(database + '.') ||
      !event.t?.$date?.startsWith(day)
    )
      continue;
    const candidate = ns.slice(database.length + 1);
    if (digest(candidate) !== priorHash) continue;
    name = candidate;
    evidence.add(event.id);
  }
  guard(
    name && evidence.has(20320) && evidence.has(20345),
    'HISTORY_MISSING — check the archived creation and index log.',
  );
  return name;
}

async function main() {
  try {
    guard(
      process.stdout.isTTY && process.stdin.isTTY,
      'PRIVATE_TERMINAL — use an interactive private terminal without redirection.',
    );
    if (process.argv.length === 3 && process.argv[2] === '--history') {
      const name = await checkedRead(
        'HISTORY_READ — verify read access to the local MongoDB log.',
        () =>
          historicalName(
            createInterface({
              input: createReadStream(localTarget().log),
              crlfDelay: Infinity,
            }),
          ),
      );
      process.stdout.write(
        'PRIVATE historical permission-test collection: ' +
          name +
          '\nHistorical evidence only. No database connection.\n',
      );
      return;
    }
    await connectLocal();
    const result = await inspect(mongoose.connection.db);
    process.stdout.write(
      'PRIVATE verified live permission-test collection: ' + result.prior.content.name + '\n',
    );
    guard(
      result.state !== 'schema',
      'SCHEMA_UNSEEDED — inspect the existing schema before any further setup.',
    );
    process.stdout.write(
      'Read-only checks passed. State: ' + result.state + '. No initialization attempted.\n',
    );
  } catch (error) {
    process.exitCode = 1;
    process.stderr.write('STOP ' + safeReason(error) + ' No initialization attempted.\n');
  } finally {
    await mongoose.disconnect();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
