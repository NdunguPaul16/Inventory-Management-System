import { trialGate } from './modules/sales/trial-gate.js';
import { commercialRoutes } from './modules/sales/commercial-routes.js';
import { reportRoutes } from './modules/reports/routes.js';
import { isolated, type CommercialTrial } from './modules/sales/review-access.js';
import type { StockAssignment } from './modules/inventory/visibility.js';
import { randomUUID } from 'node:crypto';
import express, { Router, type Express, type RequestHandler } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from './config/logger.js';
import { createErrorHandler, notFoundHandler } from './middleware/error-handler.js';
import { healthRoutes } from './modules/health/routes.js';
import { inventoryRoutes } from './modules/inventory/routes.js';
import { authRoutes } from './modules/auth/routes.js';
import { userRoutes } from './modules/users/routes.js';
import { roleRoutes } from './modules/roles/routes.js';
import { customerRoutes } from './modules/customers/routes.js';
import { pricingRoutes } from './modules/pricing/routes.js';
import { salesRoutes } from './modules/sales/routes.js';
import { supplierRoutes } from './modules/suppliers/routes.js';
import { orderRoutes } from './modules/purchases/routes.js';
import { receivingRoutes } from './modules/receiving/routes.js';
import {
  isolatedReview,
  denied,
  type OperationalTrust,
  type Verification,
} from './modules/purchases/policy.js';
import {
  assignStock,
  eligibleOperator,
  restrictUser,
} from './modules/purchases/operational-access.js';
import { auditRoutes } from './modules/audit/routes.js';
import { authenticate } from './middleware/authenticate.js';
import type { AuthConfig } from './modules/auth/service.js';

export interface AppOptions {
  operations?: OperationalTrust | null;
  receiptStorageRehearsal?: Pick<CommercialTrial, 'db'>;
  experienceTrial?: Pick<CommercialTrial, 'db'> & { accounts: ReadonlySet<string> };
  reportTrialAccount?: string;
  stockAssignment?: StockAssignment;
  commercialReview?: CommercialTrial;
  purchasingReview?: Verification;
  logger: Logger;
  environment: 'development' | 'test' | 'production';
  corsOrigins: string[];
  auth: AuthConfig;
  loginLimiter: RequestHandler;
  rateLimitReady: () => boolean;
  databaseReady: () => boolean;
  trustedProxyCidrs: string[];
}

const REQUEST_ID_HEADER = 'x-request-id';

export function createApp(options: AppOptions): Express {
  if (
    (options.environment !== 'test' && options.stockAssignment) ||
    (options.operations &&
      (options.stockAssignment ||
        options.purchasingReview ||
        options.commercialReview ||
        options.experienceTrial))
  )
    throw new Error('Operational assignments cannot use trial providers.');
  if (options.receiptStorageRehearsal) {
    if (options.environment !== 'development' || options.operations !== undefined) throw denied();
    isolated(options.receiptStorageRehearsal);
  }
  const app = express();
  app.set('trust proxy', options.trustedProxyCidrs.length ? options.trustedProxyCidrs : false);

  // Logging goes first so every later middleware (and the error handler) has req.log.
  app.use(
    pinoHttp({
      logger: options.logger,
      // Every log line carries a request id (spec §18); a valid incoming id is reused.
      genReqId: (req, res) => {
        const incoming = req.headers[REQUEST_ID_HEADER];
        const id =
          typeof incoming === 'string' && /^[\w-]{1,100}$/.test(incoming) ? incoming : randomUUID();
        res.setHeader(REQUEST_ID_HEADER, id);
        return id;
      },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
    }),
  );

  app.use(helmet());
  app.use(cors({ origin: options.corsOrigins, credentials: true }));
  // Public health remains observable while startup is pending or has failed.
  app.use(
    '/api/v1/health',
    healthRoutes(options.environment, options.rateLimitReady, options.databaseReady),
  );
  app.use((_req, res, next) => {
    if (options.databaseReady()) return next();
    res
      .status(503)
      .set('Cache-Control', 'no-store')
      .set('Retry-After', '5')
      .json({
        error: { code: 'SERVICE_UNAVAILABLE', message: 'Inventory is temporarily unavailable.' },
      });
  });
  app.use(
    [
      '/api/v1/inventory',
      '/api/v1/audit-logs',
      '/api/v1/purchase-orders',
      '/api/v1/goods-received-notes',
      '/api/v1/sales',
      '/api/v1/reports',
    ],
    (_req, res, next) => {
      res.set('Cache-Control', 'private, no-store');
      next();
    },
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  if (options.commercialReview?.tax) app.use(trialGate(options.commercialReview));
  app.use(authenticate(options.auth));

  const api = Router();
  if (options.operations) {
    const trust = options.operations;
    api.use(async (_req, res, next) => {
      const auth = res.locals.auth;
      if (auth) {
        auth.operations = trust;
        await assignStock(auth);
        if (res.locals.authUser)
          res.locals.authUser = restrictUser(res.locals.authUser, auth.permissions);
      }
      next();
    });
  } else if (options.environment !== 'test') {
    api.use('/purchase-orders', (_req, res, next) => (res.locals.auth ? next(denied()) : next()));
    api.use('/goods-received-notes', (_req, res, next) => {
      if (!res.locals.auth) return next();
      // Only the isolated O01 compatibility test supplies legacy grants.
      if (!options.receiptStorageRehearsal) return next(denied());
      isolated(options.receiptStorageRehearsal);
      next();
    });
  }
  const trial = options.experienceTrial;
  api.use(
    '/auth',
    authRoutes(
      options.auth,
      options.loginLimiter,
      options.operations
        ? eligibleOperator(options.operations)
        : options.environment === 'test' && trial
          ? (id) => {
              isolated(trial);
              return trial.accounts.has(id);
            }
          : undefined,
      options.operations,
    ),
  );
  api.use('/users', userRoutes);
  api.use('/roles', roleRoutes);
  api.use(['/inventory', '/audit-logs', '/sales/drafts'], (_req, res, next) => {
    const actor = res.locals.auth;
    if (actor) {
      const sites = options.stockAssignment?.(String(actor.userId));
      if (sites !== undefined) actor.stockSites = sites;
    }
    next();
  });
  api.use('/audit-logs', auditRoutes);
  api.use('/inventory', inventoryRoutes);
  api.use('/suppliers', supplierRoutes);
  api.use('/customers', customerRoutes);
  api.use('/sales/drafts', salesRoutes);
  api.use('/sales/pricing', pricingRoutes);
  if (options.commercialReview) {
    if (options.environment !== 'test' || !options.stockAssignment)
      throw new Error('Commercial review requires an isolated trial.');
    api.use('/sales/reviews', commercialRoutes(options.commercialReview, options.stockAssignment));
  }
  const review = options.purchasingReview;
  if (review) {
    if (options.environment !== 'test') throw new Error('Purchasing review is unavailable.');
    isolatedReview(review);
    api.use(['/purchase-orders', '/reports'], (_req, res, next) => {
      if (res.locals.auth) res.locals.auth.review = review;
      next();
    });
  }
  api.use('/purchase-orders', orderRoutes);
  if (options.environment === 'test' && options.stockAssignment && options.reportTrialAccount)
    api.use(
      '/reports',
      reportRoutes(options.stockAssignment, options.reportTrialAccount, options.commercialReview),
    );
  api.use('/goods-received-notes', receivingRoutes);
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(createErrorHandler({ exposeInternalErrors: options.environment !== 'production' }));
  return app;
}
