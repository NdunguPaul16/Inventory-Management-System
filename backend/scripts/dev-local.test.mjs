import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import process from 'node:process';
import mongoose from 'mongoose';
import { bootstrapAdminSchema } from '@ims/shared';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { launch, checkRuntimeDatabase, supervise } from './dev-local.mjs';
import { startRedis } from './dev-redis.mjs';
import { registerStop, requestStop } from './dev-control.mjs';
import { safeReason } from './local-diagnostics.mjs';
import { createOwner, ownerInput, verifyOwnerSession } from './admin-local.mjs';
import { rehearseBrowser, rehearseWorkflows } from './local-workflows.mjs';
import { rehearseRedis } from './local-redis-rehearsal.mjs';
import { mkdir, mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { fetch } = globalThis;

async function freePort() {
  const s = createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const port = s.address().port;
  await new Promise((resolve) => s.close(resolve));
  return port;
}

test('owner fields retry separately, normalize identity and use private fixed guidance', async () => {
  const password = ' ' + randomBytes(8).toString('hex') + ' ';
  const name = '  Fictional Owner  ';
  const email = '  TEST.owner@example.test  ';
  const answers = [
    '',
    'X',
    'x'.repeat(121),
    name,
    'missing-domain@',
    'bad address@example.test',
    email,
    password,
    password,
    'CREATE ADMIN',
  ];
  const prompts = [];
  const messages = [];
  const result = await ownerInput(
    (label, { visible }) => {
      prompts.push({ label, visible });
      return answers.shift();
    },
    undefined,
    (line) => messages.push(line),
  );
  assert.deepEqual(result, { name: 'Fictional Owner', email: 'test.owner@example.test', password });
  assert.deepEqual(bootstrapAdminSchema.parse(result), result);
  assert.equal(answers.length, 0);
  assert.deepEqual(
    messages.map((line) => line.split(' ')[0]),
    ['ADMIN_NAME', 'ADMIN_NAME', 'ADMIN_NAME', 'ADMIN_EMAIL', 'ADMIN_EMAIL', 'ADMIN_EMAIL_TRIMMED'],
  );
  assert.deepEqual(
    prompts.map((p) => p.visible),
    [true, true, true, true, true, true, true, false, false, false],
  );
  for (const value of [
    name.trim(),
    email.trim(),
    'missing-domain@',
    'bad address@example.test',
    password.trim(),
  ]) {
    assert.ok(!JSON.stringify({ prompts, messages }).includes(value));
  }
});

test('local password floor exceeds the shared minimum and invalid attempts never change the identity', async () => {
  const email = 'Owner.Test@example.test';
  const name = 'Fictional Owner Long';
  const databasePassword = randomBytes(32).toString('hex');
  const valid = randomBytes(8).toString('hex');
  const short = valid.slice(0, 15);
  assert.ok(bootstrapAdminSchema.shape.password.safeParse(short).success);
  assert.equal(bootstrapAdminSchema.shape.email.safeParse(' ' + email).success, false);
  const inputs = [
    name,
    email,
    short,
    short + ' ',
    valid + '\t',
    'x'.repeat(1025),
    databasePassword,
    name,
    email,
    email.toLowerCase(),
    valid,
    'different',
    valid,
    valid,
    'CREATE ADMIN',
  ];
  const messages = [];
  let visibleCount = 0;
  const owner = await ownerInput(
    (_label, { visible }) => {
      if (visible) visibleCount++;
      return inputs.shift();
    },
    databasePassword,
    (line) => messages.push(line),
  );
  assert.equal(visibleCount, 2);
  assert.equal(inputs.length, 0);
  assert.equal(owner.password, valid);
  assert.deepEqual(
    messages.map((line) => line.split(' ')[0]),
    [
      'ADMIN_PASSWORD_SHORT',
      'ADMIN_PASSWORD_SHORT',
      'ADMIN_PASSWORD_CONTROL',
      'ADMIN_PASSWORD_LONG',
      'ADMIN_REUSE',
      'ADMIN_REUSE',
      'ADMIN_REUSE',
      'ADMIN_REUSE',
      'ADMIN_CONFIRM',
    ],
  );
  for (const value of [name, email, short, databasePassword, 'different'])
    assert.ok(!messages.join('').includes(value));
});

test('owner accepts exact maximums and preserves the full password', async () => {
  const password = 'Z'.repeat(1024);
  const answers = ['N'.repeat(120), 'user@example.test', password, password, 'CREATE ADMIN'];
  const owner = await ownerInput(() => answers.shift(), undefined, assert.fail);
  assert.equal(owner.password.length, 1024);
  assert.equal(owner.name.length, 120);
});

test('interrupted prompts and inexact creation confirmation fail closed without leaking input', async () => {
  const value = randomBytes(24).toString('hex');
  const answers = ['Fixture Owner', 'owner@example.test', value, value];
  for (const sequence of [
    [],
    answers.slice(0, 1),
    answers.slice(0, 2),
    answers.slice(0, 3),
    answers,
    [...answers, ''],
    [...answers, 'create admin'],
    [...answers, 'CREATE ADMIN '],
  ]) {
    const pending = [...sequence];
    await assert.rejects(
      ownerInput(() => pending.shift(), undefined, assert.fail),
      (error) => safeReason(error) === 'ADMIN_CANCEL — no account attempted.',
    );
  }
});

test('Windows preview, prepared administrator, real sign-in and scoped shutdown on an isolated replica', async (t) => {
  const database = 'test_ims_preinit_source';
  const replica = 'test_preinit_source';
  const user = 'test_inventory';
  const key = () => randomBytes(32).toString('hex');
  const pwd = key();
  const repl = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 60_000 }],
    replSet: {
      name: replica,
      count: 1,
      ip: '127.0.0.1',
      auth: {
        enable: true,
        customRootPwd: key(),
        keyfileContent: key(),
        extraUsers: [
          { database, createUser: user, pwd, roles: [{ role: 'readWrite', db: database }] },
        ],
      },
    },
  });
  let session, unregister;
  try {
    const uri = repl.getUri(database);
    const endpoint = new globalThis.URL(uri);
    assert.ok(
      endpoint.hostname === '127.0.0.1' &&
        Number(endpoint.port) > 0 &&
        !['27017', '27018'].includes(endpoint.port),
    );
    mongoose.set('autoCreate', false);
    mongoose.set('autoIndex', false);
    await mongoose.connect(uri, {
      replicaSet: replica,
      directConnection: true,
      user,
      pass: pwd,
      authSource: database,
      autoCreate: false,
      autoIndex: false,
      monitorCommands: true,
    });
    const db = mongoose.connection.db;
    assert.equal((await db.command({ hello: 1 })).setName, replica);
    await assert.rejects(checkRuntimeDatabase(db), /RUNTIME_CATALOG/);
    await db.collection('prior_permission_test').insertOne({ _id: 'protected' });
    for (const model of Object.values(mongoose.models)) {
      await model.createCollection();
      await model.createIndexes();
    }
    await assert.rejects(checkRuntimeDatabase(db), /RUNTIME_DATA/);
    const { seedDefaultRoles } = await import('../src/modules/roles/service.ts');
    await seedDefaultRoles({ initialOnly: true });
    const commands = new Set();
    mongoose.connection.getClient().on('commandStarted', (e) => commands.add(e.commandName));
    const webPort = await freePort();
    session = await launch(db, { webPort, apiPort: 0 });
    const { inspectRuntime, stamp } = await import('./runtime-status.mjs');
    const build = stamp();
    assert.ok(build);
    const mismatch = async (override) =>
      inspectRuntime(webPort, session.apiPort, { ...build, ...override });
    assert.equal((await mismatch({ revision: 'wrong' })).proxy, 'different revision');
    assert.equal((await mismatch({ checkout: 'wrong' })).api, 'other worktree');
    assert.equal(
      (await mismatch({})).proxy,
      build.state === 'clean' ? 'health only' : 'modified checkout',
    );
    assert.equal(session.preview, true);
    const home = await fetch(session.origin);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /src\/main.tsx/);
    const entry = await fetch(session.origin + '/src/main.tsx');
    assert.equal(entry.status, 200);
    assert.match(entry.headers.get('content-type'), /javascript/);
    assert.match(await entry.text(), /createRoot/);
    assert.equal((await fetch(session.origin + '/api/v1/suppliers')).status, 503);
    session.enableServing();
    const get = await fetch(session.origin + '/api/v1/suppliers');
    assert.equal(get.status, 401);
    const denied = await fetch(session.origin + '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(denied.status, 503);
    assert.match((await denied.json()).error.message, /read-only/);
    assert.equal(await db.collection('audit_logs').countDocuments(), 8);
    assert.equal(await db.collection('users').countDocuments(), 0);
    function assertOnlyReads() {
      for (const cmd of commands)
        assert.ok(
          [
            'hello',
            'connectionStatus',
            'find',
            'aggregate',
            'listIndexes',
            'listCollections',
            'getMore',
            'killCursors',
            'commitTransaction',
            'ping',
          ].includes(cmd),
          cmd,
        );
    }
    assertOnlyReads();
    const profile = process.env.LOCALAPPDATA;
    const scratch = await mkdtemp(join(tmpdir(), 'ims-stop-'));
    const directory = join(scratch, 'InventoryInc');
    await mkdir(directory);
    try {
      process.env.LOCALAPPDATA = scratch;
      let requested = false;
      unregister = await registerStop(() => {
        requested = true;
      });
      await promisify(execFile)(process.execPath, ['backend/scripts/dev-control.mjs'], {
        windowsHide: true,
        timeout: 10000,
      });
      assert.equal(requested, true);
      await unregister();
      unregister = undefined;
      await assert.rejects(requestStop());
    } finally {
      try {
        await unregister?.();
        unregister = undefined;
      } finally {
        process.env.LOCALAPPDATA = profile;
        await rmdir(directory);
        await rmdir(scratch);
      }
    }
    await session.close();
    await assert.rejects(fetch(session.origin));
    session = undefined;
    assert.equal((await db.command({ ping: 1 })).ok, 1);
    assert.equal(await db.collection('prior_permission_test').countDocuments(), 1);

    const owner = { name: 'Fixture Owner', email: 'owner@example.test', password: key() };
    const answers = [
      'X',
      owner.name,
      'bad',
      ' ' + owner.email + ' ',
      'short',
      owner.password,
      owner.password,
      'CREATE ADMIN',
    ];
    const reports = [];
    commands.clear();
    await createOwner(
      db,
      pwd,
      () => answers.shift(),
      (line) => reports.push(line),
      { webPort, apiPort: 0 },
    );
    assert.ok(reports.at(-1).startsWith('PASS One active administrator'));
    for (const code of ['ADMIN_NAME', 'ADMIN_EMAIL', 'ADMIN_EMAIL_TRIMMED', 'ADMIN_PASSWORD_SHORT'])
      assert.ok(reports.some((line) => line.startsWith(code + ' ')));
    for (const privateValue of [owner.password, owner.email, owner.name, pwd])
      assert.ok(!reports.join('').includes(privateValue));
    assert.ok(!commands.has('create') && !commands.has('createIndexes'));
    await assert.rejects(
      createOwner(db, pwd, assert.fail, assert.fail, { webPort, apiPort: 0 }),
      /ADMIN_EXISTS/,
    );
    await assert.rejects(verifyOwnerSession(db), /ADMIN_SESSION/);
    // Only the complete additive layout is compatible. Keep the private collection check intact.
    await checkRuntimeDatabase(db);
    const { orderStorage, layout } = await import('../src/modules/purchases/storage.ts');
    const store = orderStorage(db);
    for (const [name, definitions] of Object.entries(layout)) {
      const collection = store[name];
      await db.createCollection(collection.collectionName);
      await assert.rejects(checkRuntimeDatabase(db), /RUNTIME_CATALOG/);
      for (const { key, ...options } of definitions) await collection.createIndex(key, options);
    }
    await checkRuntimeDatabase(db);
    assert.equal(await store.authority.countDocuments(), 0);
    assert.equal(await db.collection('prior_permission_test').countDocuments(), 1);
    commands.clear();
    const apiPort = await freePort();
    session = await launch(db, { webPort, apiPort });
    assert.equal(session.preview, false);
    for (const base of [session.origin, 'http://127.0.0.1:' + apiPort]) {
      assert.equal((await fetch(base + '/api/v1/health')).status, 200);
      assert.equal((await fetch(base + '/api/v1/suppliers')).status, 503);
      const blocked = await fetch(base + '/api/v1/auth/login', { method: 'POST' });
      assert.equal(blocked.status, 503);
      assert.match((await blocked.json()).error.message, /health/i);
    }
    assert.equal(await db.collection('audit_logs').countDocuments(), 9);
    assert.equal(await db.collection('users').countDocuments(), 1);
    session.enableServing();
    assert.equal((await fetch(session.origin + '/api/v1/suppliers')).status, 401);
    assertOnlyReads();
    const auth = session.origin + '/api/v1/auth/';
    const login = await fetch(auth + 'login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: owner.email, password: owner.password }),
    });
    assert.equal(login.status, 200);
    const { data } = await login.json();
    assert.deepEqual(data.user.permissions, ['*']);
    const authorization = 'Bearer ' + data.accessToken;
    assert.equal((await fetch(auth + 'me', { headers: { authorization } })).status, 200);
    const cookie = (response) => response.headers.get('set-cookie').split(';')[0];
    const post = (path, response) =>
      fetch(auth + path, { method: 'POST', headers: { cookie: cookie(response) } });
    const refreshed = await post('refresh', login);
    assert.equal(refreshed.status, 200);
    assert.equal((await post('refresh', login)).status, 401);
    await assert.rejects(verifyOwnerSession(db), /ADMIN_SESSION/);
    assert.equal((await post('logout', refreshed)).status, 204);
    assert.equal((await post('refresh', refreshed)).status, 401);
    await verifyOwnerSession(db);
    const fresh = await fetch(auth + 'login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: owner.email, password: owner.password }),
    });
    assert.equal(fresh.status, 200);
    await rehearseWorkflows(db, session.origin, 'Bearer ' + (await fresh.json()).data.accessToken);
    assert.equal((await post('logout', fresh)).status, 204);
    t.diagnostic('Users, access restrictions, supplier lifecycle and audit redaction passed');
    if (process.env.IMS_BROWSER_TEST === '1') {
      await session.close();
      session = await launch(db, { webPort, apiPort: 0 });
      session.enableServing();
      await rehearseBrowser(db, session.origin, owner, (line) => t.diagnostic(line));
    }
    await session.close();
    session = undefined;
    const users = db.collection('users');
    const ownerFilter = { email: owner.email };
    assert.equal(
      (await users.updateOne(ownerFilter, { $set: { isActive: false } })).modifiedCount,
      1,
    );
    await assert.rejects(checkRuntimeDatabase(db), /RUNTIME_ADMIN/);
    await users.updateOne(ownerFilter, { $set: { isActive: true } });
    // Exercise the actual development launcher with a full receiving extension and no grants.
    const {
      stores,
      layout: receiptLayout,
      storeKeys,
      validator,
    } = await import('../src/modules/receiving/storage.ts');
    const receipts = stores(db);
    for (const key of storeKeys) {
      const c = await db.createCollection(receipts[key].collectionName, {
        validator: validator(key),
      });
      if (receiptLayout[key].indexes.length) await c.createIndexes(receiptLayout[key].indexes);
    }
    commands.clear();
    let owned;
    session = await launch(db, { webPort, apiPort: 0 }, async () => {
      owned = await startRedis();
      return owned;
    });
    session.enableServing();
    const access = session.origin + '/api/v1/goods-received-notes/access';
    assert.equal((await fetch(access)).status, 401);
    assertOnlyReads();
    const beforeLoss = await fetch(auth + 'login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: owner.email, password: owner.password }),
    });
    assert.equal(beforeLoss.status, 200);
    const loginToken = (await beforeLoss.json()).data.accessToken;
    const headers = { authorization: 'Bearer ' + loginToken };
    assert.equal((await fetch(auth + 'me', { headers })).status, 200);
    assert.equal((await fetch(access, { headers })).status, 403);
    for (const c of Object.values(receipts)) assert.equal(await c.countDocuments(), 0);
    t.diagnostic('Receiving layout opened without writes. Missing and wildcard authority denied.');
    const countBefore = await db.collection('audit_logs').countDocuments();
    const interrupted = assert.rejects(
      supervise(session, new Promise(() => {})),
      /RUNTIME_REDIS_EXIT/,
    );
    await owned.close();
    await interrupted;
    await assert.rejects(fetch(session.origin));
    assert.throws(() => session.enableServing(), /RUNTIME_READY/);
    assert.equal((await db.command({ ping: 1 })).ok, 1);
    session = await launch(db, { webPort, apiPort: 0 });
    assert.equal((await fetch(session.origin + '/api/v1/health')).status, 200);
    assert.equal((await fetch(session.origin + '/api/v1/suppliers')).status, 503);
    session.enableServing();
    assert.equal((await fetch(session.origin + '/api/v1/auth/me', { headers })).status, 401);
    assert.equal(await db.collection('audit_logs').countDocuments(), countBefore);
    const recovered = await fetch(session.origin + '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: owner.email, password: owner.password }),
    });
    assert.equal(recovered.status, 200);
    assert.equal((await post('logout', recovered)).status, 204);
    await session.close();
    session = undefined;
    t.diagnostic('Owned Redis loss closed Inventory and a guarded restart accepted fresh sign-in');
    t.diagnostic('Checking shared limits, interruption and recovery on two child APIs');
    await rehearseRedis(db, pwd, (line) => t.diagnostic(line));
    t.diagnostic('Both API processes recovered and preserved shared limits');
  } catch (error) {
    t.diagnostic(safeReason(error));
    if (['AbortError', 'TimeoutError'].includes(error.name))
      t.diagnostic('Fixture deadline exceeded');
    if (error.name === 'AssertionError') throw error;
    assert.fail('Local preview rehearsal failed');
  } finally {
    await unregister?.();
    await session?.close();
    await mongoose.disconnect();
    await repl.stop();
  }
});
