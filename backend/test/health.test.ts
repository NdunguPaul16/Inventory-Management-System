import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { apiErrorSchema, healthResponseSchema } from '@ims/shared';
import { createTestApp } from './helpers.js';
import { connectDb } from '../src/config/db.js';
import { AuditLog } from '../src/modules/audit/model.js';

const app = createTestApp();

describe('GET /api/v1/health', () => {
  it('blocks business traffic before authentication while preparation is pending or failed', async () => {
    let ready = false;
    const gated = createTestApp(() => ready);
    const before = await AuditLog.countDocuments();
    const pending = await request(gated).get('/api/v1/health').expect(503);
    expect(healthResponseSchema.parse(pending.body).data).toMatchObject({
      status: 'degraded',
      db: { status: 'up' },
      authRateLimit: { status: 'up' },
    });
    for (const path of [
      'suppliers',
      'users',
      'roles',
      'audit-logs',
      'inventory/items',
      'auth/me',
    ]) {
      const res = await request(gated)
        .get('/api/v1/' + path)
        .set('Authorization', 'malformed')
        .expect(503);
      expect(apiErrorSchema.parse(res.body).error.code).toBe('SERVICE_UNAVAILABLE');
      expect(res.headers['cache-control']).toBe('no-store');
    }
    await request(gated)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.test', password: 'wrong' })
      .expect(503);
    expect(await AuditLog.countDocuments()).toBe(before);
    ready = true;
    await request(gated).get('/api/v1/health').expect(200);
    await request(gated).get('/api/v1/suppliers').expect(401);
    ready = false;
    await request(gated).get('/api/v1/suppliers').expect(503);
  });

  it('rejects accidental local initialization through generic entry points before connecting', async () => {
    await expect(connectDb('invalid', { dbName: 'fixture_local' })).rejects.toThrow('guarded');
    await expect(
      connectDb('mongodb://invalid.invalid/fixture_local?x=y', { dbName: 'ims' }),
    ).rejects.toThrow('guarded');
  });
  it('reports the app and an up database in the success envelope', async () => {
    const res = await request(app).get('/api/v1/health').expect(200);

    const body = healthResponseSchema.parse(res.body);
    expect(body.data.status).toBe('ok');
    expect(body.data.app.name).toBe('@ims/server');
    expect(body.data.app.environment).toBe('test');
    expect(body.data.db).toMatchObject({ status: 'up', state: 'connected' });
    expect(body.data.db.latencyMs).toBeGreaterThanOrEqual(0);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('sets a request id header, reusing a valid incoming one', async () => {
    const generated = await request(app).get('/api/v1/health');
    expect(generated.headers['x-request-id']).toMatch(/^[\w-]+$/);

    const reused = await request(app).get('/api/v1/health').set('x-request-id', 'abc-123');
    expect(reused.headers['x-request-id']).toBe('abc-123');
  });

  it('returns 404 in the error envelope for unknown routes', async () => {
    const res = await request(app).get('/api/v1/nope').expect(404);
    expect(apiErrorSchema.parse(res.body).error.code).toBe('NOT_FOUND');
  });

  it('renders malformed JSON bodies as BAD_REQUEST', async () => {
    const res = await request(app)
      .post('/api/v1/health')
      .set('content-type', 'application/json')
      .send('{"oops":')
      .expect(400);
    expect(apiErrorSchema.parse(res.body).error.code).toBe('BAD_REQUEST');
  });

  // Keep last: it closes this file's connection.
  it('returns 503 "degraded" when the database is down', async () => {
    await mongoose.disconnect();
    await request(app).get('/api/v1/suppliers').expect(503);
    const res = await request(app).get('/api/v1/health').expect(503);

    const body = healthResponseSchema.parse(res.body);
    expect(body.data.status).toBe('degraded');
    expect(body.data.db).toEqual({ status: 'down', state: 'disconnected', latencyMs: null });
  });
});
