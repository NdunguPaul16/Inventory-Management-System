import { readMandate, verifyRuntime } from './modules/purchases/operating-proof.js';
import { createApp } from './app.js';
import mongoose from 'mongoose';
import { appInfo } from './config/app-info.js';
import { connectDbWithRetry, disconnectDb } from './config/db.js';
import { configuredStorageReady } from './config/runtime-storage.js';
import { EnvValidationError, loadEnvFile, parseEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import { auditReady } from './modules/audit/readiness.js';
import { Category } from './modules/inventory/categories/model.js';
import { inspectCategories } from './modules/inventory/categories/readiness.js';
import { seedDefaultRoles } from './modules/roles/service.js';
import { loginRateLimiter, MemoryRateLimitStore } from './modules/auth/rate-limit.js';
import { createRedisRateLimitStore } from './modules/auth/redis-rate-limit-store.js';

async function main(): Promise<void> {
  loadEnvFile();
  const env = parseEnv(process.env);
  const logger = createLogger(env);
  const handoff = await readMandate();
  if (handoff && (env.NODE_ENV !== 'development' || !env.MONGODB_URI))
    throw new Error('Local operating target required');
  let redisStore: ReturnType<typeof createRedisRateLimitStore> | undefined;
  if (env.AUTH_RATE_LIMIT_REDIS_URL) {
    try {
      redisStore = createRedisRateLimitStore(env.AUTH_RATE_LIMIT_REDIS_URL, logger);
      await redisStore.connect();
    } catch {
      await redisStore?.close();
      throw new Error('Authentication rate-limit store connection failed');
    }
  }
  const loginLimiter = loginRateLimiter({
    store: redisStore ?? new MemoryRateLimitStore(),
    keySecret: env.AUTH_ACCESS_TOKEN_SECRET,
    policy: {
      perIpMinute: env.AUTH_LOGIN_LIMIT_PER_IP_MINUTE,
      perIpHour: env.AUTH_LOGIN_LIMIT_PER_IP_HOUR,
      perAccountFifteenMinutes: env.AUTH_LOGIN_LIMIT_PER_ACCOUNT_15_MIN,
    },
  });

  let mongoUri = env.MONGODB_URI;
  let stopInMemoryDb: (() => Promise<unknown>) | undefined;
  if (!mongoUri) {
    // Only reachable in development/test: production requires MONGODB_URI (see env.ts).
    logger.warn(
      'MONGODB_URI is not set: starting an in-memory replica set. Data will NOT persist.',
    );
    const { MongoMemoryReplSet } = await import('mongodb-memory-server');
    const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    mongoUri = replSet.getUri();
    stopInMemoryDb = () => replSet.stop();
  }

  let prepared = false;
  const app = createApp({
    operations: handoff?.operations ?? null,
    databaseReady: () => prepared && mongoose.connection.readyState === 1,
    logger,
    environment: env.NODE_ENV,
    corsOrigins: env.CORS_ORIGINS,
    trustedProxyCidrs: env.AUTH_TRUSTED_PROXY_CIDRS,
    loginLimiter,
    rateLimitReady: () => redisStore?.isReady() ?? true,
    auth: {
      accessTokenSecret: env.AUTH_ACCESS_TOKEN_SECRET,
      refreshTokenSecret: env.AUTH_REFRESH_TOKEN_SECRET,
      secureCookies: env.NODE_ENV === 'production',
    },
  });
  const server = app.listen(env.PORT, () => {
    logger.info(
      { port: env.PORT, env: env.NODE_ENV, version: appInfo.version },
      `API listening on http://localhost:${env.PORT}/api/v1`,
    );
  });

  // Connect in the background so /health can report the DB as down instead of the API crashing.
  void connectDbWithRetry(mongoUri, {
    dbName: env.MONGODB_DB_NAME,
    // Only an ephemeral replica created by this process may bootstrap itself.
    autoCreate: Boolean(stopInMemoryDb),
    autoIndex: Boolean(stopInMemoryDb),
    logger,
  })
    .then(async () => {
      await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
      if (stopInMemoryDb) {
        await Category.createCollection();
        await Category.createIndexes();
      }
      const db = mongoose.connection.db;
      if (db && !stopInMemoryDb && !(await configuredStorageReady(db))) {
        logger.error(
          'Storage or system role definitions require review. Automatic setup is disabled.',
        );
        return;
      }
      if (!db || (await inspectCategories(db)) !== 'ready') {
        logger.error('Category storage requires a separate approved initialization.');
        return;
      }
      if (!(await auditReady(db, logger))) return;
      if (stopInMemoryDb) await seedDefaultRoles({ initialOnly: true });
      await verifyRuntime(db, handoff);
      prepared = true;
    })
    .catch(() =>
      logger.error(
        'Database preparation failed. Business routes remain unavailable. Check the target and initialization diagnostics.',
      ),
    );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down');
    server.close();
    await disconnectDb().catch((err: unknown) => logger.error({ err }, 'DB disconnect failed'));
    await redisStore?.close();
    await stopInMemoryDb?.();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  // The logger may not exist yet (e.g. invalid env), so fall back to stderr.
  const message =
    err instanceof EnvValidationError
      ? err.message
      : 'API startup failed. Verify runtime configuration and service availability.';
  // eslint-disable-next-line no-console
  console.error(message);
  process.exit(1);
});
