import mongoose from 'mongoose';
import { pino } from 'pino';
import type { RequestHandler } from 'express';
import { createApp } from '../src/app.js';

export const silentLogger = pino({ level: 'silent' });
export const unlimitedTestLoginLimiter: RequestHandler = (_req, _res, next) => next();

export function createTestApp(
  databaseReady: () => boolean = () => mongoose.connection.readyState === 1,
) {
  return createApp({
    databaseReady,
    logger: silentLogger,
    environment: 'test',
    corsOrigins: ['http://localhost:5173'],
    trustedProxyCidrs: [],
    loginLimiter: unlimitedTestLoginLimiter,
    rateLimitReady: () => true,
    auth: {
      accessTokenSecret: 'test-access-token-secret-that-is-at-least-32-characters',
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
