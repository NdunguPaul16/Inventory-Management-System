import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { categoryRecordSchema } from '@ims/shared';
import { AuditLog } from '../src/modules/audit/model.js';
import { Category } from '../src/modules/inventory/categories/model.js';
import { Item } from '../src/modules/inventory/items/model.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import { postIn } from '../src/modules/inventory/engine/service.js';
import { getStockValuationAsAt } from '../src/modules/inventory/valuation-service.js';
import { createSupplier } from '../src/modules/suppliers/service.js';
import { Role } from '../src/modules/roles/model.js';
import { User } from '../src/modules/users/model.js';
import { createTestApp } from './helpers.js';
const app = createTestApp();
const path = '/api/v1/inventory/categories';
const items = '/api/v1/inventory/items';
const panel = {
  name: 'Fixture panel',
  sku: 'DEMO-A',
  type: 'RAW_MATERIAL',
  baseUnit: 'PCS',
} as const;
let auth: string;
let actor: string;
async function login(permissions: string[]) {
  const role = await Role.create({ name: randomUUID(), permissions, isSystem: false });
  const user = await User.create({
    name: 'Test user',
    email: randomUUID() + '@example.com',
    passwordHash: 'unused',
    roleIds: [role._id],
  });
  const id = String(user._id);
  return {
    id,
    token:
      'Bearer ' +
      jwt.sign({ type: 'access' }, 'test-access-token-secret-that-is-at-least-32-characters', {
        subject: id,
        expiresIn: 300,
      }),
  };
}
beforeAll(async () => {
  const db = Item.db.db!;
  expect((await db.command({ connectionStatus: 1 })).authInfo.authenticatedUsers).toHaveLength(1);
  await Category.createCollection();
  await Category.createIndexes();
  await Promise.all(Object.values(Item.db.models).map((m) => m.init()));
  const admin = await login(['*']);
  auth = admin.token;
  actor = admin.id;
});
beforeEach(async () => {
  await Promise.all([Category.deleteMany({}), AuditLog.deleteMany({}), Item.deleteMany({})]);
});
async function add(name = 'Sheet Goods') {
  const r = await request(app)
    .post(path)
    .set('Authorization', auth)
    .send({ name, description: 'Private category note' })
    .expect(201);
  return categoryRecordSchema.parse(r.body.data);
}
const patch = (url: string, body: object, token = auth) =>
  request(app).patch(url).set('Authorization', token).send(body);
const get = (url: string, token = auth) => request(app).get(url).set('Authorization', token);
describe('category catalogue', () => {
  it('requires explicit grants for direct reads, mutation, assignment, removal and filtering', async () => {
    const { id } = await add();
    const item = await Item.create({ ...panel, categoryId: new Types.ObjectId(id) });
    const url = items + '/' + String(item._id);
    const editor = (await login(['inventory.items.*'])).token;
    const reader = (await login(['inventory.categories.read'])).token;
    await request(app).get(path).expect(401);
    await get(path, editor).expect(403);
    await get(path + '/' + id, editor).expect(403);
    await get(path, reader).expect(200);
    await request(app).post(path).set('Authorization', reader).send({ name: 'Extra' }).expect(403);
    await patch(path + '/' + id, { version: 0, isActive: false }, reader).expect(403);
    await get(items, reader).expect(403);
    await request(app)
      .post(items)
      .set('Authorization', editor)
      .send({ ...panel, sku: 'SECOND', categoryId: id })
      .expect(403);
    for (const categoryId of [null, id]) await patch(url, { categoryId }, editor).expect(403);
    for (const categoryId of ['uncategorized', id])
      await get(items, editor).query({ categoryId }).expect(403);
    for (const r of [
      await get(items, editor).expect(200),
      await get(url, editor).expect(200),
      await patch(url, { name: 'Revised' }, editor).expect(200),
    ]) {
      expect(JSON.stringify(r.body)).not.toContain(id);
      expect(JSON.stringify(r.body)).not.toContain('category');
    }
    expect(String((await Item.findById(item._id).orFail()).categoryId)).toBe(id);
    await request(app)
      .delete(path + '/' + id)
      .set('Authorization', auth)
      .expect(404);
    expect(await Category.countDocuments()).toBe(1);
  });
  it('normalizes whitespace, enforces unique inactive names, escapes search and pages by ID', async () => {
    const a = await add(' Sheet   Goods ');
    expect(a.name).toBe('Sheet Goods');
    const url = path + '/' + a.id;
    expect((await get(url).expect(200)).body.data).toEqual(a);
    await get(path + '/bad').expect(400);
    await get(path + '/' + String(new Types.ObjectId())).expect(404);
    await patch(url, { version: 0, isActive: false }).expect(200);
    const b = await add('Sheet Goods [kit]');
    await request(app)
      .post(path)
      .set('Authorization', auth)
      .send({ name: ' sheet  GOODS ' })
      .expect(409);
    await patch(path + '/' + b.id, { name: 'SHEET GOODS', version: 0 }).expect(409);
    await patch(url, { name: 'Missing version' }).expect(400);
    for (const [query, expected] of [
      [{ q: 'sHeet   g', limit: 1 }, b.id],
      [{ before: b.id }, a.id],
      [{ status: 'inactive' }, a.id],
      [{ q: '[' }, b.id],
      [{ status: 'active' }, b.id],
    ] as const) {
      expect((await get(path).query(query).expect(200)).body.data).toMatchObject([
        { id: expected },
      ]);
    }
    expect(await AuditLog.countDocuments({ entityType: 'category' })).toBe(3);
  });
  it('admits one concurrent insert and one editor per version with restricted audit fields', async () => {
    const create = (name: string) =>
      request(app).post(path).set('Authorization', auth).send({ name });
    const results = await Promise.all([create(' Pine boards '), create('PINE   BOARDS')]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const original = categoryRecordSchema.parse(results.find((r) => r.status === 201)?.body.data);
    const url = path + '/' + original.id;
    const updates = await Promise.all(
      ['New panel', 'New planks'].map((name) =>
        patch(url, { name, description: 'Private note', version: 0 }),
      ),
    );
    expect(updates.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await get(url)).body.data.version).toBe(1);
    const event = await AuditLog.findOne({ action: 'category.update' }).orFail();
    expect(event).toMatchObject({
      entityType: 'category',
      entityId: original.id,
      before: { version: 0 },
      after: { version: 1 },
      metadata: { nameChanged: true, descriptionChanged: true },
    });
    expect(JSON.stringify(event)).not.toMatch(/New panel|New planks|Private note/);
    await AuditLog.updateOne(
      { _id: event._id },
      {
        $set: {
          'after.description': 'Private note',
          'after.supplierName': 'Injected',
          'metadata.password': 'Secret',
        },
      },
    );
    const detail = await get('/api/v1/audit-logs/' + String(event._id)).expect(200);
    expect(detail.body.data.after).toEqual({ version: 1, isActive: true });
    expect(detail.body.data.metadata).toEqual({ nameChanged: true, descriptionChanged: true });
    expect(detail.body.data.action).toBe('category.update');
    expect(JSON.stringify(detail.body)).not.toMatch(/Injected|Private|Secret/);
  });
  it('retains inactive assignments, handles missing and null references and permits explicit removal', async () => {
    const a = await add();
    const legacy = await Item.create({ ...panel, sku: 'OLD' });
    const legacyUrl = items + '/' + String(legacy._id);
    expect(await Item.collection.findOne({ _id: legacy._id })).not.toHaveProperty('categoryId');
    await patch(legacyUrl, { categoryId: 'bad' }).expect(400);
    await patch(legacyUrl, { categoryId: String(new Types.ObjectId()) }).expect(409);
    const r = await request(app)
      .post(items)
      .set('Authorization', auth)
      .send({ ...panel, categoryId: a.id })
      .expect(201);
    const url = items + '/' + String(r.body.data.id);
    await patch(path + '/' + a.id, { version: 0, isActive: false }).expect(200);
    await patch(url, { description: 'New text' }).expect(200);
    await patch(url, { categoryId: a.id }).expect(200);
    await patch(legacyUrl, { categoryId: a.id }).expect(409);
    await request(app)
      .post(items)
      .set('Authorization', auth)
      .send({ ...panel, sku: 'OTHER', categoryId: a.id })
      .expect(409);
    expect((await get(items).query({ categoryId: a.id })).body.data).toMatchObject([
      { category: { name: a.name, isActive: false } },
    ]);
    expect((await get(url)).body.data.categoryId).toBe(a.id);
    await patch(url, { categoryId: null }).expect(200);
    expect((await get(items).query({ categoryId: 'uncategorized' })).body.data).toHaveLength(2);
    await patch(path + '/' + a.id, { version: 1, isActive: true }).expect(200);
    await patch(legacyUrl, { categoryId: a.id }).expect(200);
    expect(await AuditLog.distinct('action', { entityType: 'category' })).toEqual(
      expect.arrayContaining(['category.create', 'category.deactivate', 'category.activate']),
    );
    const assigned = await AuditLog.findOne({
      action: 'item.update',
      entityId: String(legacy._id),
    }).orFail();
    expect(assigned.after?.categoryId).toBe(a.id);
  });
  it('serializes assignment and deactivation and rejects a stale transaction', async () => {
    const a = await add();
    const item = await Item.create(panel);
    const url = items + '/' + String(item._id);
    const session = await Item.db.startSession();
    try {
      session.startTransaction();
      expect((await Category.findById(a.id).session(session).orFail()).isActive).toBe(true);
      const [assignment, retirement] = await Promise.all([
        patch(url, { categoryId: a.id }),
        patch(path + '/' + a.id, { version: 0, isActive: false }),
      ]);
      expect(retirement.status).toBe(200);
      expect([200, 409]).toContain(assignment.status);
      const accepted = assignment.status === 200;
      expect((await Category.findById(a.id).orFail()).assignmentRevision).toBe(accepted ? 1 : 0);
      expect((await get(url)).body.data.categoryId).toBe(accepted ? a.id : null);
      expect(await AuditLog.countDocuments({ action: 'item.update' })).toBe(accepted ? 1 : 0);
      const { reserveActiveCategory } =
        await import('../src/modules/inventory/categories/service.js');
      await expect(reserveActiveCategory(a.id, session)).rejects.toMatchObject({ code: 112 });
    } finally {
      await session.endSession();
    }
  });
  it('rolls back the category, assignment and internal revision if audit fails', async () => {
    const failure = vi.spyOn(AuditLog, 'create');
    try {
      failure.mockRejectedValueOnce(new Error('audit unavailable'));
      await request(app)
        .post(path)
        .set('Authorization', auth)
        .send({ name: 'No event' })
        .expect(500);
      expect(await Category.countDocuments()).toBe(0);
      const a = await add();
      failure.mockRejectedValueOnce(new Error('audit unavailable'));
      await patch(path + '/' + a.id, { version: 0, isActive: false }).expect(500);
      failure.mockRejectedValueOnce(new Error('audit unavailable'));
      await request(app)
        .post(items)
        .set('Authorization', auth)
        .send({ ...panel, categoryId: a.id })
        .expect(500);
      expect(await Item.countDocuments()).toBe(0);
      expect(await Category.findById(a.id).lean()).toMatchObject({
        version: 0,
        isActive: true,
        assignmentRevision: 0,
      });
      expect(await AuditLog.countDocuments()).toBe(1);
    } finally {
      failure.mockRestore();
    }
  });
  it('keeps stocked item identity, movements, balances, FIFO, valuation and supplier rows intact', async () => {
    const item = await Item.create(panel);
    const location = await Location.create({ code: 'TEST', name: 'Demo store', type: 'WAREHOUSE' });
    await createSupplier(
      {
        name: 'Demo supplier',
        email: undefined,
        kraPin: undefined,
        supportedCurrencies: ['KES'],
        paymentTermsDays: 14,
      },
      actor,
    );
    for (const unitCost of [120, 240])
      await postIn({
        itemId: item._id,
        locationId: location._id,
        quantity: '3',
        unitCost,
        movementType: 'OPENING',
        sourceDoc: { type: 'TEST', id: randomUUID(), number: 'Q' },
        postedBy: new Types.ObjectId(actor),
        idempotencyKey: randomUUID(),
      });
    async function snapshot() {
      const rows = await Promise.all(
        ['stock_movements', 'stock_balances', 'cost_layers', 'suppliers'].map((n) =>
          Item.db.db!.collection(n).find().sort({ _id: 1 }).toArray(),
        ),
      );
      const valuation = await getStockValuationAsAt({ asAt: new Date().toISOString() });
      return { rows, valuation };
    }
    const baseline = await snapshot();
    expect(baseline.rows.map((r) => r.length)).toEqual([2, 1, 2, 1]);
    expect(baseline.valuation).toMatchObject([{ value: 1080, quantity: '6' }]);
    const a = await add();
    await patch(items + '/' + String(item._id), { categoryId: a.id }).expect(200);
    await patch(path + '/' + a.id, { name: 'Boards', version: 0 }).expect(200);
    await patch(path + '/' + a.id, { isActive: false, version: 1 }).expect(200);
    await patch(items + '/' + String(item._id), { baseUnit: 'KG' }).expect(409);
    expect(await snapshot()).toEqual(baseline);
  });
});
