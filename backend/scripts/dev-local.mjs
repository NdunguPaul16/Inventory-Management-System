import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import process from 'node:process';
import { pino } from 'pino';
import mongoose from 'mongoose';
import { inspectInventory } from './check-local.mjs';
import { connectLocal, readPrior, validateTarget, verifyCategoryPlan } from './diagnose-local.mjs';
import { checkedRead, guard, safeReason } from './local-diagnostics.mjs';
import { startRedis } from './dev-redis.mjs';
import { registerStop } from './dev-control.mjs';
import { stamp } from './runtime-status.mjs';

const host = '127.0.0.1';
const frontend = fileURLToPath(new globalThis.URL('../../frontend/', import.meta.url));
const signingKey = () => randomBytes(48).toString('base64url');

export async function checkRuntimeDatabase(db) {
  const { preview, categories } = await inspectRuntimePlan(db);
  guard(
    categories === 'ready',
    'CATEGORY_REQUIRED - request the reviewed category upgrade. Do not rerun first setup.',
  );
  return { preview };
}

// A read-only migration assessment can recognize the earlier layout. Startup requires the extension.
export async function inspectRuntimePlan(db) {
  await validateTarget(db);
  const r = await inspectInventory(db);
  const baseline = r.missingCollections.length === 1 && r.missingCollections[0] === 'categories';
  const purchasing = r.purchaseState === 'ready';
  const receiving = r.receivingState === 'ready';
  const expectedCount = baseline ? 17 : receiving ? 25 : purchasing ? 21 : 18;
  guard(
    !r.nonstandard.length &&
      r.purchaseState !== 'drift' &&
      r.receivingState !== 'drift' &&
      (!receiving || purchasing) &&
      (!baseline || !purchasing) &&
      r.namespaceCount === expectedCount &&
      (baseline || !r.missingCollections.length) &&
      r.counts.audit_log === null &&
      r.unexpected.length === 1,
    'RUNTIME_CATALOG — inspect the catalogue, purchase orders and receiving definitions. Do not rerun setup.',
  );
  await readPrior(db, undefined, purchasing, r.receivingState ?? 'absent');
  const { DEFAULT_ROLES } = await import('../src/modules/roles/service.ts');
  const specs = Object.values(mongoose.models)
    .map((m) => [m.collection.name, m.schema.indexes()])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  verifyCategoryPlan(specs, DEFAULT_ROLES);
  const { inspectCategories } = await import('../src/modules/inventory/categories/readiness.ts');
  const categories = await checkedRead(
    'CATEGORY_DRIFT - inspect category records, references and the unique index before proceeding.',
    () => inspectCategories(db),
  );
  guard(
    categories === (baseline ? 'absent' : 'ready'),
    'CATEGORY_DRIFT - recheck catalogue stability.',
  );
  guard(
    !r.extraIndexes &&
      Object.entries(r.unmatchedKeys).every(
        ([name, n]) => n === (baseline && name === 'categories' ? 2 : 0),
      ) &&
      r.missingSupplierIndexes === 0 &&
      r.missingCountIndexes === 0,
    'RUNTIME_INDEX — inspect index and data compatibility.',
  );
  guard(
    !r.pendingRoles && !r.invalidAuditShape && !r.ledgerDifferences,
    'RUNTIME_DATA — inspect roles, audit history and ledger consistency.',
  );
  const { fulfillmentReady } = await import('../src/modules/receiving/reconcile.ts');
  const guidance =
    'RUNTIME_FULFILLMENT - check order quantities, receipt history and stock evidence. Do not retry setup.';
  guard(await checkedRead(guidance, () => fulfillmentReady(db, receiving)), guidance);
  const roles = await db
    .collection('roles')
    .find({ isSystem: true }, { projection: { _id: 1 } })
    .toArray();
  const events = await db
    .collection('audit_logs')
    .find(
      { action: 'role.seed', entityType: 'role', 'metadata.source': 'startup' },
      { projection: { entityId: 1 } },
    )
    .toArray();
  guard(
    roles.length === 8 &&
      events.length === 8 &&
      roles.every((role) => events.some((e) => e.entityId === String(role._id))),
    'RUNTIME_SEED — check the eight system roles and linked initialization events.',
  );
  const preview = r.counts.users === 0;
  guard(
    !preview || !r.purchaseState,
    'RUNTIME_ADMIN - order storage requires an existing administrator.',
  );
  if (!preview) {
    const admin = await db.collection('roles').findOne({ name: 'Admin', isSystem: true });
    guard(
      admin &&
        (await db
          .collection('users')
          .findOne({ isActive: true, roleIds: admin._id }, { projection: { _id: 1 } })),
      'RUNTIME_ADMIN — no active system administrator. Stop for account recovery review.',
    );
  }
  return { preview, categories };
}

const healthPath = '/api/v1/health';

function probe(url) {
  return globalThis.fetch(url, {
    signal: globalThis.AbortSignal.timeout(5000),
    redirect: 'error',
  });
}

async function health(origin) {
  const response = await probe(origin + healthPath);
  const { data } = await response.json();
  guard(
    response.ok &&
      data?.app?.environment === 'development' &&
      data.status === 'ok' &&
      data.db?.status === 'up' &&
      data.authRateLimit?.status === 'up',
    'RUNTIME_HEALTH — database or limiter unavailable.',
  );
}

// The caller owns the database connection. Shutdown closes only this session's handles.
export async function launch(db, { webPort = 5173, apiPort = 4000 } = {}, openRedis = startRedis) {
  const { preview } = await checkedRead('RUNTIME_READ — inspect local MongoDB access.', () =>
    checkRuntimeDatabase(db),
  );
  const { createApp } = await import('../src/app.ts');
  const { readMandate, verifyRuntime } =
    await import('../src/modules/purchases/operating-proof.ts');
  const handoff = await checkedRead(
    'RUNTIME_TRUST - verify independent signatures, active directory and local target.',
    async () => {
      const signed = await readMandate();
      await verifyRuntime(db, signed);
      return signed;
    },
  );
  const { parseEnv } = await import('../src/config/env.ts');
  const { loginRateLimiter } = await import('../src/modules/auth/rate-limit.ts');
  const { createRedisRateLimitStore } =
    await import('../src/modules/auth/redis-rate-limit-store.ts');
  const origin = 'http://' + host + ':' + webPort;
  const config = parseEnv({
    NODE_ENV: 'development',
    AUTH_ACCESS_TOKEN_SECRET: signingKey(),
    AUTH_REFRESH_TOKEN_SECRET: signingKey(),
    CORS_ORIGINS: origin,
  });
  const logger = pino({ level: 'silent' });
  const redis = await openRedis();
  let store, api, web;
  // Start health-only. The local session and isolated rehearsal opt in after checks.
  let serving = false;
  let closing;
  function close() {
    return (closing ??= shutdown());
  }
  async function shutdown() {
    serving = false;
    try {
      await web?.close();
    } finally {
      try {
        if (api?.listening) {
          const done = new Promise((resolve) => api.close(resolve));
          api.closeIdleConnections();
          await done;
        }
      } finally {
        try {
          await store?.close();
        } finally {
          await redis.close();
        }
      }
    }
  }
  try {
    store = createRedisRateLimitStore(redis.url, logger);
    await checkedRead('RUNTIME_LIMITER — cannot start authenticated rate limiting.', () =>
      store.connect(),
    );
    const app = createApp({
      operations: handoff?.operations ?? null,
      logger,
      environment: 'development',
      corsOrigins: [origin],
      trustedProxyCidrs: [],
      databaseReady: () => mongoose.connection.readyState === 1,
      rateLimitReady: () => store.isReady(),
      loginLimiter: loginRateLimiter({
        store,
        keySecret: config.AUTH_ACCESS_TOKEN_SECRET,
        policy: {
          perIpMinute: config.AUTH_LOGIN_LIMIT_PER_IP_MINUTE,
          perIpHour: config.AUTH_LOGIN_LIMIT_PER_IP_HOUR,
          perAccountFifteenMinutes: config.AUTH_LOGIN_LIMIT_PER_ACCOUNT_15_MIN,
        },
      }),
      auth: {
        accessTokenSecret: config.AUTH_ACCESS_TOKEN_SECRET,
        refreshTokenSecret: config.AUTH_REFRESH_TOKEN_SECRET,
        secureCookies: false,
      },
    });
    const build = stamp();
    api = createServer((req, res) => {
      if (
        req.headers.host !== host + ':' + api.address().port ||
        (req.headers.origin && req.headers.origin !== origin)
      ) {
        res.writeHead(403).end();
        return;
      }
      // Even an unsuccessful sign-in normally creates an audit event.
      const blocked = serving
        ? preview && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
        : req.method !== 'GET' || req.url !== healthPath;
      if (blocked) {
        res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(
          JSON.stringify({
            error: {
              code: 'SERVICE_UNAVAILABLE',
              message: serving
                ? 'Account setup pending. Local preview is read-only.'
                : 'Only the local health check is available.',
            },
          }),
        );
        return;
      }
      if (req.url === healthPath && build) {
        res.setHeader('X-Inventory-Revision', build.revision);
        res.setHeader('X-Inventory-Checkout', build.checkout);
        res.setHeader('X-Inventory-State', build.state);
        res.setHeader('X-Inventory-Serving', serving ? 'yes' : 'no');
      }
      app(req, res);
    });
    await checkedRead(
      'RUNTIME_API — check the local API port. No other process was stopped.',
      async () => {
        api.listen(apiPort, host);
        await once(api, 'listening');
      },
    );
    const target = 'http://' + host + ':' + api.address().port;
    await checkedRead('RUNTIME_FRONTEND — verify Vite and the frontend port.', async () => {
      const vite = await import('vite');
      web = await vite.createServer({
        root: frontend,
        envFile: false,
        logLevel: 'silent',
        clearScreen: false,
        server: {
          host,
          port: webPort,
          strictPort: true,
          open: false,
          cors: false,
          proxy: { '/api': { target, changeOrigin: true } },
        },
      });
      await web.listen();
    });
    await checkedRead('RUNTIME_PROXY — verify API health and frontend forwarding.', async () => {
      await health(target);
      await health(origin);
    });
    const guidance = 'RUNTIME_ENTRY — check the frontend HTML and Vite entry module.';
    await checkedRead(guidance, async () => {
      const home = await probe(origin);
      guard(home.ok && (await home.text()).includes('src="/src/main.tsx"'), guidance);
      const entry = await probe(origin + '/src/main.tsx');
      guard(
        entry.ok &&
          entry.headers.get('content-type')?.includes('javascript') &&
          (await entry.text()).trim().length > 0,
        guidance,
      );
    });
    const ready = () => !closing && store.isReady() && mongoose.connection.readyState === 1;
    const ended = redis.ended.then(() => {
      serving = false;
    });
    guard(ready(), 'RUNTIME_READY — database or rate limiter lost during startup.');
    return {
      origin,
      apiPort: api.address().port,
      preview,
      close,
      ended,
      enableServing() {
        guard(ready(), 'RUNTIME_READY — restart only after a healthy verification.');
        serving = true;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function supervise(runtime, signal) {
  try {
    guard(
      (await Promise.race([signal, runtime.ended.then(() => 'redis')])) === 'signal',
      'RUNTIME_REDIS_EXIT — the owned Redis process ended. Closing Inventory.',
    );
  } finally {
    await runtime.close();
  }
}

async function main() {
  let runtime, unregister;
  const stop = Promise.withResolvers();
  const interrupt = () => stop.resolve('signal');
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    const serving = process.env.npm_lifecycle_event === 'dev:local';
    guard(
      serving || process.env.npm_lifecycle_event === 'dev:check',
      'Use npm run dev:check or npm run dev:local from the candidate root.',
    );
    await connectLocal();
    runtime = await launch(mongoose.connection.db);
    process.stdout.write(
      'PASS Inventory account, replica, indexes, roles, audit, reconciliation, authenticated Redis, frontend entry and health proxy.\n',
    );
    if (!serving) return;
    unregister = await checkedRead(
      'RUNTIME_CONTROL — check for a previous Inventory session.',
      () => registerStop(interrupt),
    );
    runtime.enableServing();
    process.stdout.write(
      'Inventory ' +
        runtime.origin +
        (runtime.preview ? ' — read-only preview, account setup pending' : '') +
        '\nStop with Ctrl+C or npm run dev:stop.\n',
    );
    await supervise(runtime, stop.promise);
  } finally {
    try {
      await runtime?.close();
    } finally {
      try {
        await mongoose.disconnect();
      } finally {
        await unregister?.();
      }
    }
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    if (runtime)
      process.stdout.write('Inventory session closed. Shared MongoDB service left running.\n');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    process.stderr.write('STOP ' + safeReason(error) + '\n');
    process.exitCode = 1;
  });
