import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditLog } from '../src/modules/audit/model.js';
import { Role } from '../src/modules/roles/model.js';
import { User } from '../src/modules/users/model.js';
import { createSupplier } from '../src/modules/suppliers/service.js';
import { Supplier } from '../src/modules/suppliers/model.js';
import { createTestApp } from './helpers.js';

const app = createTestApp();
const secret = 'test-access-token-secret-that-is-at-least-32-characters';
let writer = '';
let reader = '';
let actorId = '';
const auth = (id: string) => `Bearer ${jwt.sign({ type: 'access' }, secret, { subject: id })}`;

beforeAll(async () => {
  await Promise.all(
    [AuditLog, Role, User, Supplier].map((model) =>
      model.createCollection().catch(() => undefined),
    ),
  );
  await Promise.all([AuditLog, Role, User, Supplier].map((model) => model.syncIndexes()));
  const role = await Role.create({
    name: 'Supplier write test',
    permissions: [
      'suppliers.read',
      'suppliers.create',
      'suppliers.update',
      'suppliers.activity.read',
    ],
    isSystem: false,
  });
  const readRole = await Role.create({
    name: 'Supplier read test',
    permissions: ['suppliers.read'],
    isSystem: false,
  });
  const user = await User.create({
    name: 'Supplier writer',
    email: 'supplier-writer@example.test',
    passwordHash: 'unused',
    roleIds: [role._id],
  });
  const readUser = await User.create({
    name: 'Supplier reader',
    email: 'supplier-reader@example.test',
    passwordHash: 'unused',
    roleIds: [readRole._id],
  });
  actorId = String(user._id);
  writer = auth(actorId);
  reader = auth(String(readUser._id));
});

describe('supplier lifecycle API', () => {
  it('enforces authentication, permission boundaries and input validation', async () => {
    await request(app).get('/api/v1/suppliers').expect(401);
    await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', reader)
      .send({ name: 'Denied Vendor', supportedCurrencies: ['KES'] })
      .expect(403);
    await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', writer)
      .send({ name: 'X', supportedCurrencies: ['BAD'] })
      .expect(400);
    expect(await Supplier.countDocuments()).toBe(0);
  });

  it('creates, retrieves, edits and preserves an auditable soft-deactivation lifecycle', async () => {
    const created = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', writer)
      .send({
        name: 'Nairobi Timber',
        contactName: 'Private Buyer',
        email: 'BUYING@EXAMPLE.TEST',
        phone: '+254700123456',
        address: '123 Private Road',
        kraPin: ' a123456789z ',
        supportedCurrencies: ['kes', 'usd'],
        paymentTermsDays: 30,
      })
      .expect(201);
    const id = created.body.data.id as string;
    const pinSearch = await request(app)
      .get('/api/v1/suppliers')
      .query({ q: 'a-123' })
      .set('Authorization', reader)
      .expect(200);
    expect(pinSearch.body.data.map((row: { id: string }) => row.id)).toContain(id);
    expect(created.body.data).toMatchObject({
      supplierNo: `SUP-${id.toUpperCase()}`,
      email: 'buying@example.test',
      kraPin: 'A123456789Z',
      isActive: true,
    });
    const log = await AuditLog.findOne({ entityType: 'supplier', entityId: id }).lean();
    expect(log?.after).toMatchObject({ supplierName: 'Nairobi Timber', kraPinLast4: '789Z' });
    expect(JSON.stringify(log?.after)).not.toContain('A123456789Z');
    const detail = await request(app)
      .get(`/api/v1/suppliers/${id}`)
      .set('Authorization', reader)
      .expect(200);
    expect(detail.body.data.id).toBe(id);
    await request(app)
      .patch(`/api/v1/suppliers/${id}`)
      .set('Authorization', writer)
      .send({ isActive: false })
      .expect(200);
    await request(app)
      .patch(`/api/v1/suppliers/${id}`)
      .set('Authorization', writer)
      .send({ isActive: true, kraPin: '' })
      .expect(200);
    expect(await Supplier.countDocuments({ _id: id })).toBe(1);
    const activity = await request(app)
      .get(`/api/v1/suppliers/${id}/activity`)
      .set('Authorization', writer)
      .expect(200);
    expect(activity.body.data).toHaveLength(3);
    expect(activity.body.data[0]).toMatchObject({ entityType: 'supplier', entityId: id });
    const activityJson = JSON.stringify(activity.body);
    for (const privateValue of [
      'Private Buyer',
      'buying@example.test',
      '+254700123456',
      '123 Private Road',
      'A123456789Z',
    ])
      expect(activityJson).not.toContain(privateValue);
    expect(activity.body.data[2].after).toMatchObject({
      supplierNo: `SUP-${id.toUpperCase()}`,
      supplierName: 'Nairobi Timber',
      supportedCurrencies: ['KES', 'USD'],
      paymentTermsDays: 30,
      kraPinLast4: '789Z',
      hasContactDetails: true,
    });
  });

  it('atomically rejects duplicate normalized KRA PINs under concurrent requests', async () => {
    const input = (name: string, pin: string) =>
      request(app)
        .post('/api/v1/suppliers')
        .set('Authorization', writer)
        .send({ name, supportedCurrencies: ['KES'], kraPin: pin });
    const results = await Promise.all([
      input('Parallel One', 'B123456789C'),
      input('Parallel Two', ' b123456789c '),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    const duplicateCandidates = await request(app)
      .get('/api/v1/suppliers/duplicates')
      .query({ kraPin: 'B123456789C' })
      .set('Authorization', reader)
      .expect(200);
    expect(duplicateCandidates.body.data).toHaveLength(1);
  });

  it('searches, filters status and pages deterministically', async () => {
    for (const name of ['Acacia Boards', 'Acacia Timber', 'Bamboo Works'])
      await createSupplier(
        {
          name,
          email: undefined,
          kraPin: undefined,
          supportedCurrencies: ['KES'],
          paymentTermsDays: 0,
        },
        actorId,
      );
    const first = await request(app)
      .get('/api/v1/suppliers')
      .query({ q: 'Acacia', status: 'active', limit: 1 })
      .set('Authorization', reader)
      .expect(200);
    expect(first.body.data).toHaveLength(1);
    expect(first.body.meta.hasMore).toBe(true);
    const second = await request(app)
      .get('/api/v1/suppliers')
      .query({ q: 'Acacia', status: 'active', limit: 1, cursor: first.body.meta.nextCursor })
      .set('Authorization', reader)
      .expect(200);
    expect(second.body.data[0].name).not.toBe(first.body.data[0].name);
    expect(second.body.meta.hasMore).toBe(false);
    expect(second.body.meta.nextCursor).toBeNull();
  });

  it('paginates activity with equal timestamps and a unique id tie-breaker', async () => {
    const supplier = await createSupplier(
      {
        name: 'Timestamp Vendor',
        email: undefined,
        kraPin: undefined,
        supportedCurrencies: ['KES'],
        paymentTermsDays: 0,
      },
      actorId,
    );
    for (let i = 0; i < 3; i++)
      await request(app)
        .patch(`/api/v1/suppliers/${supplier.id}`)
        .set('Authorization', writer)
        .send({ notes: `change ${i}` })
        .expect(200);
    const at = new Date('2026-12-10T08:00:00.000Z');
    await AuditLog.updateMany({ entityType: 'supplier', entityId: supplier.id }, { $set: { at } });
    const ids = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await request(app)
        .get(`/api/v1/suppliers/${supplier.id}/activity`)
        .query({ limit: 1, ...(cursor ? { cursor } : {}) })
        .set('Authorization', writer)
        .expect(200);
      for (const event of page.body.data) ids.add(event.id);
      cursor = page.body.meta.nextCursor ?? undefined;
    } while (cursor);
    expect(ids.size).toBe(4);
  });

  it('redacts planted sensitive legacy activity fields', async () => {
    const supplier = await createSupplier(
      {
        name: 'Legacy Audit Vendor',
        email: undefined,
        kraPin: undefined,
        supportedCurrencies: ['KES'],
        paymentTermsDays: 0,
      },
      actorId,
    );
    await AuditLog.updateOne(
      { entityType: 'supplier', entityId: supplier.id },
      {
        $set: {
          before: { email: 'legacy-private@example.test', notes: 'legacy private note' },
          metadata: { phone: '+254711000000', kraPin: 'A123456789Z', unknown: 'unreviewed value' },
        },
      },
    );
    const response = await request(app)
      .get(`/api/v1/suppliers/${supplier.id}/activity`)
      .set('Authorization', writer)
      .expect(200);
    const serialized = JSON.stringify(response.body);
    for (const sensitive of [
      'legacy-private@example.test',
      'legacy private note',
      '+254711000000',
      'A123456789Z',
      'unreviewed value',
    ])
      expect(serialized).not.toContain(sensitive);
    expect(response.body.data[0].before).toEqual({});
    expect(response.body.data[0].metadata).toEqual({});
  });

  it('rolls back the supplier when its audit event cannot be inserted', async () => {
    const create = vi
      .spyOn(AuditLog, 'create')
      .mockRejectedValueOnce(new Error('simulated audit storage failure'));
    const before = await Supplier.countDocuments();
    await expect(
      createSupplier(
        {
          name: 'Must Roll Back',
          email: undefined,
          kraPin: undefined,
          supportedCurrencies: ['KES'],
          paymentTermsDays: 0,
        },
        actorId,
      ),
    ).rejects.toBeTruthy();
    expect(await Supplier.countDocuments()).toBe(before);
    create.mockRestore();
  });
});

it('[C] reserves an inactive supplier PIN through denied edits and restores the same identity', async () => {
  const path = '/api/v1/suppliers';
  const details = {
    name: 'Fictional Kiln Parts',
    kraPin: 'P648209137Q',
    supportedCurrencies: ['KES'],
  };
  const create = () => request(app).post(path).set('Authorization', writer).send(details);
  const id = (await create().expect(201)).body.data.id as string;
  const update = (token: string, isActive: boolean) =>
    request(app)
      .patch(path + '/' + id)
      .set('Authorization', token)
      .send({ isActive });
  await update(writer, false).expect(200);
  await update(reader, true).expect(403);
  await create().expect(409);
  const search = async (status: string) =>
    (
      await request(app)
        .get(path)
        .query({ q: details.name, status })
        .set('Authorization', reader)
        .expect(200)
    ).body.data;
  expect(await search('active')).toEqual([]);
  expect(await search('inactive')).toMatchObject([{ id, isActive: false }]);
  await update(writer, true).expect(200);
  expect(await search('active')).toMatchObject([{ id, isActive: true }]);
  const events = await request(app)
    .get(path + '/' + id + '/activity')
    .set('Authorization', writer)
    .expect(200);
  expect(events.body.data).toMatchObject([
    { action: 'supplier.update', after: { isActive: true } },
    { action: 'supplier.update', after: { isActive: false } },
    { action: 'supplier.create' },
  ]);
  expect(JSON.stringify(events.body.data)).not.toContain(details.kraPin);
});
