import { randomUUID } from 'node:crypto';
import { previewConversion } from '@ims/shared';
import { assertRepresentableStockQuantity } from '../src/modules/inventory/quantity.js';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import type { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditLog } from '../src/modules/audit/model.js';
import { serializeAuditDetail } from '../src/modules/audit/serialize.js';
import { Counter } from '../src/modules/counters/model.js';
import {
  CostLayer,
  PostingRequest,
  StockBalance,
  StockMovement,
} from '../src/modules/inventory/engine/models.js';
import { postIn } from '../src/modules/inventory/engine/service.js';
import { Item } from '../src/modules/inventory/items/model.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import { Role } from '../src/modules/roles/model.js';
import { DEFAULT_ROLES } from '../src/modules/roles/service.js';
import { User } from '../src/modules/users/model.js';
import { createTestApp } from './helpers.js';

const app = createTestApp();
let adminToken: string;
let storekeeperToken: string;
let adminId: Types.ObjectId;

function token(id: Types.ObjectId) {
  return `Bearer ${jwt.sign({ type: 'access' }, 'test-access-token-secret-that-is-at-least-32-characters', { subject: String(id), expiresIn: 60 })}`;
}

beforeAll(async () => {
  await Promise.all(
    [
      AuditLog,
      Counter,
      Item,
      Location,
      Role,
      User,
      StockBalance,
      StockMovement,
      CostLayer,
      PostingRequest,
    ].map((model) => model.createCollection()),
  );
  await Promise.all(
    [Item, Location, Role, User, StockBalance, StockMovement, CostLayer, PostingRequest].map(
      (model) => model.syncIndexes(),
    ),
  );
});

beforeEach(async () => {
  await Promise.all([
    AuditLog.deleteMany({}),
    Counter.deleteMany({}),
    Item.deleteMany({}),
    Location.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
    StockBalance.deleteMany({}),
    StockMovement.deleteMany({}),
    CostLayer.deleteMany({}),
    PostingRequest.deleteMany({}),
  ]);
  const [adminRole, storeRole] = await Role.create([
    DEFAULT_ROLES.find((role) => role.name === 'Admin')!,
    DEFAULT_ROLES.find((role) => role.name === 'Storekeeper')!,
  ]);
  if (!adminRole || !storeRole) throw new Error('Roles were not created');
  const [admin, storekeeper] = await User.create([
    {
      name: 'Master Data Admin',
      email: 'master-admin@example.com',
      passwordHash: 'unused',
      roleIds: [adminRole._id],
    },
    {
      name: 'Stock Keeper',
      email: 'master-store@example.com',
      passwordHash: 'unused',
      roleIds: [storeRole._id],
    },
  ]);
  if (!admin || !storekeeper) throw new Error('Users were not created');
  adminId = admin._id;
  adminToken = token(admin._id);
  storekeeperToken = token(storekeeper._id);
});

describe('inventory item and location management', () => {
  const url = '/api/v1/inventory/items';
  const packs = {
    sku: 'PACK',
    name: 'Handle',
    type: 'COMPONENT' as const,
    baseUnit: 'PCS',
    unitConversions: [{ unit: 'BOX', baseQuantity: '8' }],
  };
  const change = (id: string, values: object, auth = adminToken) =>
    request(app)
      .patch(url + '/' + id)
      .set('Authorization', auth)
      .send(values);
  it('creates, reads and audits normalized settings and rejects stale or removed choices', async () => {
    const create = (values: object) =>
      request(app)
        .post(url)
        .set('Authorization', adminToken)
        .send({ ...packs, ...values });
    await create({ preferredPurchaseUnit: '1 BOX' }).expect(400);
    await create({ preferredPurchaseUnit: 'BAG' }).expect(400);
    const { id, version } = (
      await create({ preferredPurchaseUnit: ' box ', allowFractionalPacks: true }).expect(201)
    ).body.data;
    const read = await request(app)
      .get(url + '/' + id)
      .set('Authorization', storekeeperToken)
      .expect(200);
    expect(read.body.data).toMatchObject({
      preferredPurchaseUnit: 'BOX',
      allowFractionalPacks: true,
      version: 0,
    });
    await change(id, { allowFractionalPacks: false, version }, storekeeperToken).expect(403);
    await request(app)
      .patch(url + '/' + id)
      .send({ allowFractionalPacks: false, version })
      .expect(401);
    await change(id, { allowFractionalPacks: false }).expect(400);
    await change(id, { preferredPurchaseUnit: 'MISSING', version }).expect(400);
    await change(id, { unitConversions: [], version }).expect(400);
    const updated = [{ unit: 'BOX', baseQuantity: '12' }];
    await change(id, { unitConversions: updated, version }).expect(400);
    const edited = await change(id, {
      unitConversions: updated,
      preferredPurchaseUnit: 'BOX',
      version,
    }).expect(200);
    expect(edited.body.data.version).toBe(1);
    await change(id, { version, allowFractionalPacks: false }).expect(409);
    const cleared = await change(id, {
      unitConversions: [],
      preferredPurchaseUnit: null,
      allowFractionalPacks: false,
      version: 1,
    }).expect(200);
    expect(cleared.body.data).toMatchObject({
      version: 2,
      preferredPurchaseUnit: null,
      allowFractionalPacks: false,
    });
    const events = await AuditLog.find({ entityId: id }).sort({ _id: 1 }).lean();
    expect(events).toHaveLength(3);
    const enabled = { preferredPurchaseUnit: 'BOX', allowFractionalPacks: true };
    expect(serializeAuditDetail(events[0]!)).toMatchObject({ after: enabled });
    expect(serializeAuditDetail(events[1]!).after).toEqual({ isActive: true });
    expect(serializeAuditDetail(events[2]!)).toMatchObject({
      actorId: String(adminId),
      before: enabled,
      after: { preferredPurchaseUnit: null, allowFractionalPacks: false },
    });
    expect(
      serializeAuditDetail({
        ...events[0]!,
        after: {
          ...enabled,
          preferredPurchaseUnit: 'Private name',
          allowFractionalPacks: 'true',
          description: 'private',
        },
      }).after,
    ).toEqual({});
    expect(
      serializeAuditDetail({ ...events[0]!, entityType: 'user', after: enabled }).after,
    ).toEqual({});
  });
  it('preserves unversioned historical rows without guessing an ambiguous unit', async () => {
    const unitConversions = [{ unit: '1 BOX', baseQuantity: '8.00' }];
    const now = new Date();
    const id = String(
      (
        await Item.db.db!.collection('items').insertOne({
          ...packs,
          unitConversions,
          createdAt: now,
          updatedAt: now,
          isActive: true,
          trackSerial: false,
          trackBatch: false,
        })
      ).insertedId,
    );
    const listed = await request(app).get(url).set('Authorization', adminToken).expect(200);
    expect(listed.body.data[0]).toMatchObject({
      preferredPurchaseUnit: null,
      allowFractionalPacks: false,
      version: 0,
      unitConversions,
    });
    expect(await Item.findById(id).lean()).not.toHaveProperty('preferredPurchaseUnit');
    await change(id, { preferredPurchaseUnit: 'BOX', version: 0 }).expect(400);
    await change(id, { name: 'New label', version: 0 }).expect(200);
    const stored = await Item.findById(id).lean();
    expect(stored).toMatchObject({ unitConversions, __v: 1 });
    expect(stored).not.toHaveProperty('allowFractionalPacks');
  });
  it('rejects a second writer with the same version and rolls back an audit failure', async () => {
    const { id } = await Item.create(packs);
    const results = await Promise.all([
      change(id, { version: 0, preferredPurchaseUnit: 'BOX' }),
      change(id, { version: 0, allowFractionalPacks: true }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const prior = await Item.findById(id).lean().orFail();
    expect(prior.__v).toBe(1);
    const failure = vi
      .spyOn(AuditLog, 'create')
      .mockRejectedValueOnce(new Error('fixture rollback'));
    try {
      await change(id, { version: 1, allowFractionalPacks: !prior.allowFractionalPacks }).expect(
        500,
      );
    } finally {
      failure.mockRestore();
    }
    expect(await Item.findById(id).lean()).toEqual(prior);
    expect(await AuditLog.countDocuments({ entityId: id })).toBe(1);
  });
  it('permits preference-only changes on stocked items while preserving immutable stock identity and every ledger record', async () => {
    const item = await Item.create(packs);
    const place = await Location.create({ code: 'SAMPLE', type: 'WAREHOUSE', name: 'Sample' });
    await postIn({
      itemId: item._id,
      locationId: place._id,
      quantity: '16',
      unitCost: 125,
      movementType: 'OPENING',
      sourceDoc: { type: 'TEST', id: randomUUID(), number: 'EXAMPLE' },
      postedBy: adminId,
      idempotencyKey: randomUUID(),
    });
    const snapshot = () =>
      Promise.all([
        StockMovement.find().lean(),
        StockBalance.find().lean(),
        CostLayer.find().lean(),
        PostingRequest.find().lean(),
        Counter.find().lean(),
      ]);
    const before = await snapshot();
    await change(item.id, { preferredPurchaseUnit: 'BOX', version: 0 }).expect(409);
    const saved = await change(item.id, { preferredPurchaseUnit: 'BOX', version: 1 }).expect(200);
    expect(saved.body.data).toMatchObject({
      preferredPurchaseUnit: 'BOX',
      version: 2,
      unitConversions: packs.unitConversions,
    });
    await change(item.id, { version: 2, preferredPurchaseUnit: null, unitConversions: [] }).expect(
      409,
    );
    await change(item.id, { version: 2, baseUnit: 'KG', preferredPurchaseUnit: null }).expect(409);
    expect(await snapshot()).toEqual(before);
  });
  it('keeps conversion configuration and arithmetic out of FIFO and rejects fractional serial postings', async () => {
    const saved = await request(app)
      .post('/api/v1/inventory/items')
      .set('Authorization', adminToken)
      .send({
        sku: 'SERIAL-BOX',
        name: 'Fixture kit',
        type: 'COMPONENT',
        baseUnit: 'PCS',
        trackSerial: true,
        unitConversions: [{ unit: 'BOX', baseQuantity: '8' }],
      })
      .expect(201);
    const item = await Item.findById(saved.body.data.id).lean().orFail();
    const location = await Location.create({
      code: 'SERIAL-WH',
      name: 'Warehouse',
      type: 'WAREHOUSE',
    });
    const before = await AuditLog.find().lean();
    expect(
      previewConversion('0.125', item.unitConversions[0]!.baseQuantity, item.trackSerial),
    ).toEqual({ ok: true, quantity: '1' });
    expect(previewConversion('0.1', '8', true)).toMatchObject({ reason: 'serial' });
    expect(() => assertRepresentableStockQuantity('9'.repeat(34) + '0')).not.toThrow();
    expect(() => assertRepresentableStockQuantity('9'.repeat(35))).toThrow(/decimal range/);
    await expect(
      postIn({
        itemId: item._id,
        locationId: location._id,
        quantity: '0.8',
        unitCost: 100,
        serialNumbers: ['EXAMPLE-1'],
        movementType: 'OPENING',
        sourceDoc: { type: 'TEST', id: randomUUID(), number: 'TEST-SERIAL' },
        postedBy: adminId,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toThrow(/whole unit/);
    expect(await Item.findById(item._id).lean()).toEqual(item);
    expect(await AuditLog.find().lean()).toEqual(before);
    expect(await StockMovement.countDocuments()).toBe(0);
    expect(await CostLayer.countDocuments()).toBe(0);
    expect(await StockBalance.countDocuments()).toBe(0);
    expect(await PostingRequest.countDocuments()).toBe(0);
  });
  it('protects the read-only unit review and retains original factors across pages', async () => {
    const path = '/api/v1/inventory/items/unit-review';
    const restricted = await Role.create({
      name: 'Unrelated',
      permissions: ['inventory.locations.read'],
    });
    const user = await User.create({
      name: 'Other',
      email: 'other@example.com',
      passwordHash: 'unused',
      roleIds: [restricted._id],
    });
    await request(app).get(path).expect(401);
    await request(app).get(path).set('Authorization', token(user._id)).expect(403);
    const read = () => request(app).get(path).set('Authorization', storekeeperToken);
    await read().query({ before: 'bad' }).expect(400);
    await read().query({ write: 'yes' }).expect(400);
    expect((await read().expect(200)).body.data).toEqual({ items: [], next: null });
    const legacy = {
      sku: 'LEGACY',
      baseUnit: ' Pieces ',
      isActive: false,
      trackSerial: true,
      unitConversions: [{ unit: '1 BUNDLE', baseQuantity: '0.00' }],
    };
    await Item.db
      .db!.collection('items')
      .insertOne({ ...legacy, description: 'private', categoryId: adminId });
    await Item.insertMany(
      Array.from({ length: 25 }, (_, i) => ({
        sku: 'FIX-' + i,
        name: 'Example',
        type: 'COMPONENT',
        baseUnit: 'PCS',
      })),
    );
    const first = await read().expect(200);
    expect(first.headers['cache-control']).toContain('no-store');
    expect(first.body.data.items).toHaveLength(25);
    expect((await read().query({ before: first.body.data.next }).expect(200)).body.data).toEqual({
      items: [legacy],
      next: null,
    });
    expect(await AuditLog.countDocuments()).toBe(0);
  });
  it('rejects quantity-bearing codes before writes and preserves existing legacy units on unrelated changes', async () => {
    const path = '/api/v1/inventory/items';
    const fields = {
      sku: 'PACKAGE',
      name: 'Boards',
      type: 'RAW_MATERIAL',
      baseUnit: 'PCS',
    } as const;
    const unitConversions = [{ unit: '1 BUNDLE', baseQuantity: '10' }];
    await request(app)
      .post(path)
      .set('Authorization', adminToken)
      .send({ ...fields, unitConversions })
      .expect(400);
    expect(await Item.countDocuments()).toBe(0);
    const existing = await Item.create({ ...fields, unitConversions });
    const url = path + '/' + String(existing._id);
    await request(app)
      .patch(url)
      .set('Authorization', adminToken)
      .send({ unitConversions })
      .expect(400);
    expect(await AuditLog.countDocuments()).toBe(0);
    const result = await request(app)
      .patch(url)
      .set('Authorization', adminToken)
      .send({ name: 'Updated board' })
      .expect(200);
    expect(result.body.data.unitConversions).toEqual(unitConversions);
    expect((await Item.findById(existing._id).lean().orFail()).unitConversions).toEqual(
      unitConversions,
    );
  });
  it('records item creation without stock and shows the event without catalogue payloads', async () => {
    const saved = await request(app)
      .post('/api/v1/inventory/items')
      .set('Authorization', adminToken)
      .send({
        sku: ' test-board ',
        name: 'Fixture board',
        type: 'RAW_MATERIAL',
        baseUnit: 'PCS',
        description: 'Private fixture notes',
      })
      .expect(201);
    expect(saved.body.data.sku).toBe('TEST-BOARD');
    const entry = await AuditLog.findOne({ entityId: saved.body.data.id }).orFail();
    expect(entry).toMatchObject({
      action: 'item.create',
      entityType: 'item',
      after: { sku: 'TEST-BOARD' },
    });
    expect(await StockMovement.countDocuments()).toBe(0);
    expect(await CostLayer.countDocuments()).toBe(0);
    expect(await StockBalance.countDocuments()).toBe(0);
    const list = await request(app)
      .get('/api/v1/audit-logs')
      .query({ action: 'item.create', entity: 'item' })
      .set('Authorization', adminToken)
      .expect(200);
    expect(list.body.data).toMatchObject([
      { action: 'item.create', entityType: 'item', entityId: saved.body.data.id },
    ]);
    const detail = await request(app)
      .get('/api/v1/audit-logs/' + String(entry._id))
      .set('Authorization', adminToken)
      .expect(200);
    expect(detail.body.data).toMatchObject({ action: 'item.create', entityType: 'item' });
    expect(detail.body.data.after).toEqual({ isActive: true });
    expect(JSON.stringify([list.body, detail.body])).not.toMatch(
      /Private fixture|TEST-BOARD|Fixture board/,
    );
  });
  it('creates all six item types with validated base-unit conversions and replenishment data', async () => {
    for (const type of [
      'RAW_MATERIAL',
      'COMPONENT',
      'FINISHED_GOOD',
      'TRADING_GOOD',
      'CONSUMABLE',
      'SERVICE',
    ]) {
      const created = await request(app)
        .post('/api/v1/inventory/items')
        .set('Authorization', adminToken)
        .send({
          sku: `UNIT-${type}`,
          name: `Unit ${type}`,
          type,
          baseUnit: 'PCS',
          description: 'Master-data fixture',
          unitConversions: [{ unit: 'SET', baseQuantity: '2.5' }],
          reorderLevel: '0',
          reorderQty: '4.5',
          leadTimeDays: 7,
        })
        .expect(201);
      expect(created.body.data).toMatchObject({
        type,
        description: 'Master-data fixture',
        unitConversions: [{ unit: 'SET', baseQuantity: '2.5' }],
        reorderLevel: '0',
        reorderQty: '4.5',
        leadTimeDays: 7,
      });
    }
    for (const unitConversions of [
      [{ unit: 'PCS', baseQuantity: '2' }],
      [{ unit: 'SET', baseQuantity: '0' }],
      [
        { unit: 'SET', baseQuantity: '2' },
        { unit: 'set', baseQuantity: '3' },
      ],
    ]) {
      await request(app)
        .post('/api/v1/inventory/items')
        .set('Authorization', adminToken)
        .send({
          sku: `INVALID-${randomUUID()}`,
          name: 'Invalid conversion',
          type: 'TRADING_GOOD',
          baseUnit: 'PCS',
          unitConversions,
        })
        .expect(400);
    }
    const existing = await Item.findOne({ sku: 'UNIT-RAW_MATERIAL' }).lean();
    if (!existing) throw new Error('Item fixture was not created');
    await request(app)
      .patch(`/api/v1/inventory/items/${existing._id}`)
      .set('Authorization', adminToken)
      .send({ baseUnit: 'SET' })
      .expect(400);
    const cleared = await request(app)
      .patch(`/api/v1/inventory/items/${existing._id}`)
      .set('Authorization', adminToken)
      .send({ reorderLevel: null, reorderQty: null, leadTimeDays: null })
      .expect(200);
    expect(cleared.body.data).toMatchObject({
      reorderLevel: null,
      reorderQty: null,
      leadTimeDays: null,
    });
  });

  it('creates, searches and updates audited master data without weakening Stockkeeper permissions', async () => {
    const item = await request(app)
      .post('/api/v1/inventory/items')
      .set('Authorization', adminToken)
      .send({ sku: ' cue-01 ', name: 'Pool cue', type: 'TRADING_GOOD', baseUnit: 'pcs' })
      .expect(201);
    expect(item.body.data).toMatchObject({
      sku: 'CUE-01',
      baseUnit: 'PCS',
      trackSerial: false,
      isActive: true,
    });
    const location = await request(app)
      .post('/api/v1/inventory/locations')
      .set('Authorization', adminToken)
      .send({ code: ' main-wh ', name: 'Main warehouse', type: 'WAREHOUSE' })
      .expect(201);
    expect(location.body.data.code).toBe('MAIN-WH');
    const itemId = item.body.data.id as string;
    const locationId = location.body.data.id as string;
    const itemSearch = await request(app)
      .get('/api/v1/inventory/items?q=CUE&status=active')
      .set('Authorization', storekeeperToken)
      .expect(200);
    expect(itemSearch.body.data.map((entry: { id: string }) => entry.id)).toEqual([itemId]);
    const locationSearch = await request(app)
      .get('/api/v1/inventory/locations?q=warehouse')
      .set('Authorization', storekeeperToken)
      .expect(200);
    expect(locationSearch.body.data.map((entry: { id: string }) => entry.id)).toEqual([locationId]);
    await request(app)
      .post('/api/v1/inventory/items')
      .set('Authorization', storekeeperToken)
      .send({ sku: 'DENIED', name: 'Denied item', type: 'TRADING_GOOD', baseUnit: 'PCS' })
      .expect(403);
    await request(app)
      .patch(`/api/v1/inventory/locations/${locationId}`)
      .set('Authorization', storekeeperToken)
      .send({ name: 'Denied edit' })
      .expect(403);
    const updated = await request(app)
      .patch(`/api/v1/inventory/items/${itemId}`)
      .set('Authorization', adminToken)
      .send({ name: 'Premium pool cue' })
      .expect(200);
    expect(updated.body.data).toMatchObject({
      sku: 'CUE-01',
      name: 'Premium pool cue',
      trackSerial: false,
    });
    expect(
      (
        await AuditLog.find({ entityType: { $in: ['item', 'location'] } })
          .sort({ at: 1 })
          .lean()
      ).map((entry) => entry.action),
    ).toEqual(['item.create', 'location.create', 'item.update']);
  });

  it('rejects duplicate identities and malformed or empty updates', async () => {
    const input = { sku: 'DUP-1', name: 'First item', type: 'COMPONENT', baseUnit: 'PCS' };
    const created = await request(app)
      .post('/api/v1/inventory/items')
      .set('Authorization', adminToken)
      .send(input)
      .expect(201);
    await request(app)
      .post('/api/v1/inventory/items')
      .set('Authorization', adminToken)
      .send(input)
      .expect(409);
    await request(app)
      .patch(`/api/v1/inventory/items/${created.body.data.id}`)
      .set('Authorization', adminToken)
      .send({})
      .expect(400);
    await request(app)
      .post('/api/v1/inventory/locations')
      .set('Authorization', adminToken)
      .send({ code: 'BAD', name: 'Wrong', type: 'NOT_A_LOCATION' })
      .expect(400);
  });

  it('applies item type with search and status before paginating, rejecting unknown types', async () => {
    const path = '/api/v1/inventory/items';
    for (const [sku, type] of [
      ['A', 'COMPONENT'],
      ['B', 'RAW_MATERIAL'],
      ['C', 'COMPONENT'],
    ]) {
      await request(app)
        .post(path)
        .set('Authorization', adminToken)
        .send({ sku, type, name: 'Test panel', baseUnit: 'PCS' })
        .expect(201);
    }
    const query = { type: 'COMPONENT', q: 'panel', status: 'active', limit: 1 };
    const get = (filter: object) =>
      request(app).get(path).set('Authorization', storekeeperToken).query(filter);
    const first = await get(query).expect(200);
    expect(first.body.data).toMatchObject([{ sku: 'C' }]);
    const next = await get({ ...query, before: first.body.data[0].id }).expect(200);
    expect(next.body.data).toMatchObject([{ sku: 'A' }]);
    expect((await get({ ...query, status: 'inactive' }).expect(200)).body.data).toEqual([]);
    await get({ type: 'UNKNOWN' }).expect(400);
  });

  it('paginates items and allows deactivation only before any stock movement', async () => {
    const first = await request(app)
      .post('/api/v1/inventory/items')
      .set('Authorization', adminToken)
      .send({
        sku: 'PAGE-1',
        name: 'First item',
        type: 'TRADING_GOOD',
        baseUnit: 'PCS',
        trackSerial: true,
      })
      .expect(201);
    const second = await request(app)
      .post('/api/v1/inventory/items')
      .set('Authorization', adminToken)
      .send({ sku: 'PAGE-2', name: 'Second item', type: 'TRADING_GOOD', baseUnit: 'PCS' })
      .expect(201);
    const newest = await request(app)
      .get('/api/v1/inventory/items?limit=1')
      .set('Authorization', storekeeperToken)
      .expect(200);
    expect(newest.body.data.map((record: { id: string }) => record.id)).toEqual([
      second.body.data.id,
    ]);
    const older = await request(app)
      .get(`/api/v1/inventory/items?limit=1&before=${second.body.data.id}`)
      .set('Authorization', storekeeperToken)
      .expect(200);
    expect(older.body.data.map((record: { id: string }) => record.id)).toEqual([
      first.body.data.id,
    ]);
    const inactive = await request(app)
      .patch(`/api/v1/inventory/items/${first.body.data.id}`)
      .set('Authorization', adminToken)
      .send({ isActive: false })
      .expect(200);
    expect(inactive.body.data).toMatchObject({ isActive: false, trackSerial: true });
    const filtered = await request(app)
      .get('/api/v1/inventory/items?status=inactive')
      .set('Authorization', storekeeperToken)
      .expect(200);
    expect(filtered.body.data.map((record: { id: string }) => record.id)).toEqual([
      first.body.data.id,
    ]);
    await request(app)
      .get('/api/v1/inventory/items')
      .set(
        'Authorization',
        token(
          (
            await User.create({
              name: 'No Access',
              email: 'no-access@example.com',
              passwordHash: 'unused',
              roleIds: [],
            })
          )._id,
        ),
      )
      .expect(403);
  });

  it('protects stocked identities while allowing descriptive edits', async () => {
    const item = await Item.create({
      sku: 'STOCKED-1',
      name: 'Stocked item',
      type: 'TRADING_GOOD',
      baseUnit: 'PCS',
    });
    const location = await Location.create({
      code: 'STOCKED-WH',
      name: 'Stocked warehouse',
      type: 'WAREHOUSE',
    });
    await postIn({
      itemId: item._id,
      locationId: location._id,
      quantity: '1',
      unitCost: 125,
      movementType: 'OPENING',
      sourceDoc: { type: 'TEST', id: randomUUID(), number: 'TEST-1' },
      postedBy: adminId,
      idempotencyKey: randomUUID(),
    });
    const snapshot = () =>
      Promise.all([
        Item.find().lean(),
        StockMovement.find().lean(),
        StockBalance.find().lean(),
        CostLayer.find().lean(),
        AuditLog.find().lean(),
      ]);
    const stored = await snapshot();
    await request(app)
      .get('/api/v1/inventory/items/unit-review')
      .set('Authorization', storekeeperToken)
      .expect(200);
    expect(await snapshot()).toEqual(stored);
    for (const change of [
      { sku: 'CHANGED' },
      { type: 'SERVICE' },
      { baseUnit: 'KG' },
      { trackSerial: true },
      { unitConversions: [{ unit: 'ROLL', baseQuantity: '25' }] },
      { isActive: false },
    ]) {
      await request(app)
        .patch(`/api/v1/inventory/items/${item._id}`)
        .set('Authorization', adminToken)
        .send(change)
        .expect(409);
    }
    for (const change of [{ code: 'CHANGED' }, { type: 'SHOWROOM' }, { isActive: false }]) {
      await request(app)
        .patch(`/api/v1/inventory/locations/${location._id}`)
        .set('Authorization', adminToken)
        .send(change)
        .expect(409);
    }
    await request(app)
      .patch(`/api/v1/inventory/locations/${location._id}`)
      .set('Authorization', adminToken)
      .send({ name: 'Updated warehouse' })
      .expect(200);
    const descriptive = await request(app)
      .patch(`/api/v1/inventory/items/${item._id}`)
      .set('Authorization', adminToken)
      .send({ description: 'Updated after stock', reorderLevel: '0', leadTimeDays: 5 })
      .expect(200);
    expect(descriptive.body.data).toMatchObject({
      description: 'Updated after stock',
      reorderLevel: '0',
      leadTimeDays: 5,
    });
    expect(
      (await StockBalance.findOne({ itemId: item._id, locationId: location._id }))?.value,
    ).toBe(125);
  });

  it('prevents a stale first-use deactivation from committing alongside stock', async () => {
    const item = await Item.create({
      sku: 'FIRST-USE',
      name: 'First use',
      type: 'TRADING_GOOD',
      baseUnit: 'PCS',
    });
    const location = await Location.create({
      code: 'FIRST-WH',
      name: 'First warehouse',
      type: 'WAREHOUSE',
    });
    const session = await mongoose.startSession();
    try {
      session.startTransaction();
      const stale = await Item.findById(item._id).session(session);
      expect(stale).not.toBeNull();
      expect(await StockMovement.exists({ itemId: item._id }).session(session)).toBeNull();
      await postIn({
        itemId: item._id,
        locationId: location._id,
        quantity: '1',
        unitCost: 50,
        movementType: 'OPENING',
        sourceDoc: { type: 'TEST', id: randomUUID(), number: 'FIRST-1' },
        postedBy: adminId,
        idempotencyKey: randomUUID(),
      });
      if (!stale) throw new Error('Item missing');
      stale.isActive = false;
      await expect(stale.save({ session })).rejects.toThrow();
      await session.abortTransaction();
      expect((await Item.findById(item._id))?.isActive).toBe(true);
      expect(await StockMovement.countDocuments({ itemId: item._id })).toBe(1);
    } finally {
      if (session.inTransaction()) await session.abortTransaction();
      await session.endSession();
    }
  });

  it('rolls back a first inbound posting when its item lifecycle lock cannot be acquired', async () => {
    const item = await Item.create({
      sku: 'LOCK-FAIL',
      name: 'Lock failure',
      type: 'TRADING_GOOD',
      baseUnit: 'PCS',
    });
    const location = await Location.create({
      code: 'LOCK-WH',
      name: 'Lock warehouse',
      type: 'WAREHOUSE',
    });
    const lockFailure = vi
      .spyOn(Item, 'updateOne')
      .mockResolvedValueOnce({ matchedCount: 0 } as never);
    try {
      await expect(
        postIn({
          itemId: item._id,
          locationId: location._id,
          quantity: '1',
          unitCost: 50,
          movementType: 'OPENING',
          sourceDoc: { type: 'TEST', id: randomUUID(), number: 'LOCK-1' },
          postedBy: adminId,
          idempotencyKey: randomUUID(),
        }),
      ).rejects.toMatchObject({ status: 409 });
    } finally {
      lockFailure.mockRestore();
    }
    expect(await StockMovement.countDocuments({ itemId: item._id })).toBe(0);
  });

  it('rolls back item creation when its audit record fails', async () => {
    const auditFailure = vi
      .spyOn(AuditLog, 'create')
      .mockRejectedValueOnce(new Error('simulated audit failure'));
    try {
      await request(app)
        .post('/api/v1/inventory/items')
        .set('Authorization', adminToken)
        .send({ sku: 'ROLLBACK', name: 'Rollback item', type: 'TRADING_GOOD', baseUnit: 'PCS' })
        .expect(500);
    } finally {
      auditFailure.mockRestore();
    }
    expect(await Item.countDocuments({ sku: 'ROLLBACK' })).toBe(0);
  });
});
