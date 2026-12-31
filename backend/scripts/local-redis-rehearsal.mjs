// Disposable fixture only. Each child uses the real Express router, limiter and Redis store.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, createConnection } from 'node:net';
import process from 'node:process';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { pino } from 'pino';
import { validateTarget } from './diagnose-local.mjs';
import { startRedis } from './dev-redis.mjs';

const host = '127.0.0.1';
const secret = () => randomBytes(32).toString('hex');

async function runApi({ dbPort, pwd, redisPort, redisPassword, shared }) {
  assert.ok(Number.isInteger(dbPort) && dbPort > 0 && ![27017, 27018].includes(dbPort));
  assert.ok(Number.isInteger(redisPort) && redisPort > 0);
  const dbName = 'test_ims_preinit_source';
  mongoose.set('autoCreate', false);
  mongoose.set('autoIndex', false);
  await mongoose.connect('mongodb://' + host + ':' + dbPort + '/' + dbName, {
    user: 'test_inventory',
    pass: pwd,
    authSource: dbName,
    replicaSet: 'test_preinit_source',
    directConnection: true,
  });
  await validateTarget(mongoose.connection.db);
  const { createApp } = await import('../src/app.ts');
  const { createRedisRateLimitStore } =
    await import('../src/modules/auth/redis-rate-limit-store.ts');
  const { loginRateLimiter } = await import('../src/modules/auth/rate-limit.ts');
  const logger = pino({ level: 'silent' });
  const store = createRedisRateLimitStore(
    'redis://:' + redisPassword + '@' + host + ':' + redisPort,
    logger,
  );
  await store.connect();
  const app = createApp({
    logger,
    environment: 'test',
    corsOrigins: [],
    trustedProxyCidrs: [],
    auth: { accessTokenSecret: secret(), refreshTokenSecret: secret(), secureCookies: false },
    databaseReady: () => mongoose.connection.readyState === 1,
    rateLimitReady: () => store.isReady(),
    loginLimiter: loginRateLimiter({
      store,
      keySecret: shared,
      policy: { perIpMinute: 20, perIpHour: 30, perAccountFifteenMinutes: 2 },
    }),
  });
  const server = app.listen(0, host);
  await once(server, 'listening');
  process.send(server.address().port);
  await once(process, 'disconnect');
  server.close();
  server.closeAllConnections();
  await store.close();
  await mongoose.disconnect();
}

if (process.send && process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.once('message', (config) => runApi(config).catch(() => process.exit(1)));
}

export async function rehearseRedis(db, pwd, report = () => {}) {
  assert.equal(db.databaseName, 'test_ims_preinit_source');
  await validateTarget(db);
  const redis = await startRedis();
  const upstream = new globalThis.URL(redis.url);
  const sockets = new Set();
  let offline = false;
  // Drop only test client connections. Keeping the Redis instance alive lets us verify counter continuity.
  const relay = createServer((client) => {
    if (offline) return client.destroy();
    const target = createConnection(Number(upstream.port), host);
    for (const side of [client, target]) {
      sockets.add(side);
      side.on('error', () => side.destroy());
      side.once('close', () => {
        sockets.delete(side);
        client.destroy();
        target.destroy();
      });
    }
    client.pipe(target).pipe(client);
  });
  const children = [];
  try {
    relay.listen(0, host);
    await once(relay, 'listening');
    const config = {
      dbPort: mongoose.connection.port,
      pwd,
      redisPort: relay.address().port,
      redisPassword: upstream.password,
      shared: secret(),
    };
    async function start() {
      const child = fork(new globalThis.URL(import.meta.url), [], {
        execArgv: ['--import', 'tsx'],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        windowsHide: true,
      });
      children.push(child);
      // Keep generated fixture credentials out of command arguments and logs.
      child.send(config);
      const [port] = await Promise.race([
        once(child, 'message', { signal: globalThis.AbortSignal.timeout(60000) }),
        once(child, 'exit').then(() => {
          throw new Error('Fixture API exited');
        }),
      ]);
      assert.ok(Number.isInteger(port) && port > 0);
      return 'http://' + host + ':' + port + '/api/v1/';
    }
    report('Starting both test API processes');
    const apis = await Promise.all([start(), start()]);
    report('Checking initial shared counters');
    assert.notEqual(apis[0], apis[1]);
    const login = async (api, email = 'limit@example.test') =>
      (
        await globalThis.fetch(api + 'auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, password: secret() }),
          signal: globalThis.AbortSignal.timeout(5000),
        })
      ).status;
    async function health(expected) {
      for (let i = 0; i < 120; i++) {
        const results = await Promise.all(
          apis.map(
            async (api) =>
              (
                await globalThis.fetch(api + 'health', {
                  signal: globalThis.AbortSignal.timeout(3000),
                })
              ).status,
          ),
        );
        if (results.every((status) => status === expected)) return;
        await wait(125);
      }
      assert.fail('Both API health responses must reach ' + expected);
    }
    await health(200);
    assert.equal(await login(apis[0]), 401);
    assert.equal(await login(apis[1]), 401);
    assert.equal(await login(apis[0]), 429);
    assert.equal(await login(apis[1]), 429);
    const failed = () =>
      db.collection('audit_logs').countDocuments({ action: 'auth.login.failed' });
    const before = await failed();
    assert.equal(before, 2);
    report('Checking disconnected clients fail closed');
    offline = true;
    for (const socket of sockets) socket.destroy();
    await health(503);
    for (const api of apis) assert.equal(await login(api, 'offline@example.test'), 503);
    assert.equal(await failed(), before);
    report('Checking preserved counters after reconnect');
    offline = false;
    await health(200);
    for (const api of apis) assert.equal(await login(api), 429);
    assert.equal(await login(apis[1], 'restored@example.test'), 401);
    assert.equal(await failed(), before + 1);
  } finally {
    await Promise.all(
      children.map(async (child) => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        const exit = once(child, 'exit', { signal: globalThis.AbortSignal.timeout(5000) });
        if (child.connected) child.disconnect();
        try {
          await exit;
        } catch {
          child.kill();
        }
      }),
    );
    relay.close();
    for (const socket of sockets) socket.destroy();
    await redis.close();
  }
}
