import type { CommercialTrial } from '../src/modules/sales/review-access.js';
import type { StockAssignment } from '../src/modules/inventory/visibility.js';
import { randomBytes } from 'node:crypto';
import { Session } from '../src/modules/auth/model.js';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { pino } from 'pino';
import type { RequestHandler } from 'express';
import { createApp } from '../src/app.js';

export const silentLogger = pino({ level: 'silent' });
export const unlimitedTestLoginLimiter: RequestHandler = (_req, _res, next) => next();

const testAccessKey = 'test-access-token-secret-that-is-at-least-32-characters';

// Permission fixtures still pass the real server-side session check. No usable refresh cookie.
export async function fixtureAccessToken(
  subject: string | mongoose.Types.ObjectId,
  expiresIn = 60,
  key = testAccessKey,
) {
  const userId = String(subject);
  const session = await Session.create({
    userId,
    tokenHash: randomBytes(32).toString('hex'),
    expiresAt: new Date(Date.now() + expiresIn * 1000),
  });
  return jwt.sign({ type: 'access', sid: String(session._id) }, key, {
    subject: userId,
    expiresIn,
  });
}

// Backdate the signed fixture only. Changing the process clock also ages the database heartbeat.
export function expiredTestBearer(bearer: string) {
  const claims = jwt.verify(bearer.slice('Bearer '.length), testAccessKey);
  if (typeof claims === 'string' || claims.type !== 'access' || !claims.exp || !claims.iat)
    throw new Error('Expected an expiring fixture access token');
  const age = claims.exp - claims.iat + 1;
  return (
    'Bearer ' + jwt.sign({ ...claims, iat: claims.iat - age, exp: claims.exp - age }, testAccessKey)
  );
}

export function createTestApp(
  databaseReady: () => boolean = () => mongoose.connection.readyState === 1,
  stockAssignment: StockAssignment = () => 'all',
  commercialReview?: CommercialTrial,
  experienceAccounts?: ReadonlySet<string>,
) {
  const db = mongoose.connection.db;
  return createApp({
    ...(db && experienceAccounts && { experienceTrial: { db, accounts: experienceAccounts } }),
    reportTrialAccount: mongoose.connection.db?.databaseName.startsWith('test_sales_')
      ? 'fixture_sales'
      : 'fixture_runner',
    databaseReady,
    stockAssignment,
    ...(commercialReview && { commercialReview }),
    logger: silentLogger,
    environment: 'test',
    corsOrigins: ['http://localhost:5173'],
    trustedProxyCidrs: [],
    loginLimiter: unlimitedTestLoginLimiter,
    rateLimitReady: () => true,
    auth: {
      accessTokenSecret: testAccessKey,
      refreshTokenSecret: 'test-refresh-token-secret-that-is-at-least-32-characters',
      secureCookies: false,
    },
  });
}

export async function snapshotStockState() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('Test database is unavailable');
  const collections = [
    'audit_logs',
    'counters',
    'cost_layers',
    'items',
    'locations',
    'posting_requests',
    'serial_numbers',
    'stock_action_requests',
    'stock_balances',
    'stock_counts',
    'stock_movements',
  ];
  return Promise.all(
    collections.map((name) => db.collection(name).find().sort({ _id: 1 }).toArray()),
  );
}
