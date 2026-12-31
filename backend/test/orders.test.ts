import { randomUUID } from 'node:crypto';
import { downstreamState } from './order-effects.js';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { it, expect, vi, beforeAll } from 'vitest';
import { poPermissions, type POAction, type PODraft, type PurchaseOrder } from '@ims/shared';
import { createApp } from '../src/app.js';
import { silentLogger, unlimitedTestLoginLimiter } from './helpers.js';
import { inspectOrders, orderStorage } from '../src/modules/purchases/storage.js';
import { rehearseOrderStorage } from './order-storage.js';
import { Supplier } from '../src/modules/suppliers/model.js';
import { Item } from '../src/modules/inventory/items/model.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import { User } from '../src/modules/users/model.js';
import { Role } from '../src/modules/roles/model.js';
import { fixtureAdminRole } from './system-admin-fixture.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { Counter } from '../src/modules/counters/model.js';
import { Session } from '../src/modules/auth/model.js';

const signing = randomUUID();
const app = createApp({
  logger: silentLogger,
  environment: 'test',
  corsOrigins: [],
  trustedProxyCidrs: [],
  loginLimiter: unlimitedTestLoginLimiter,
  databaseReady: () => true,
  rateLimitReady: () => true,
  auth: { accessTokenSecret: signing, refreshTokenSecret: randomUUID(), secureCookies: false },
});
const base = '/api/v1/purchase-orders';
const identity = () => String(new Types.ObjectId());
async function person(actions: POAction[], other: string[] | 'systemAdmin' = [], enroll = true) {
  const permissions = [
    ...actions.map((a) => poPermissions[a]),
    ...(other === 'systemAdmin' ? ['*'] : other),
  ];
  const role =
    other === 'systemAdmin'
      ? await fixtureAdminRole()
      : await Role.create({ name: randomUUID(), permissions });
  const user = await User.create({
    name: 'Fictional operator',
    email: randomUUID() + '@example.test',
    passwordHash: randomUUID(),
    roleIds: [role._id],
  });
  const id = String(user._id);
  if (enroll)
    await orderStorage().authority.insertOne({
      _id: id,
      roleId: String(role._id),
      approvedBy: identity(),
      requestedBy: identity(),
      requesterRoleId: identity(),
      state: 'active',
      version: 2,
      previouslyApproved: true,
      permissions,
      warehouseIds: [draft.warehouseId],
      active: true,
      fence: 0,
    });
  const session = await Session.create({
    userId: id,
    tokenHash: randomUUID(),
    expiresAt: new Date(Date.now() + 1800000),
  });
  const bearer =
    'Bearer ' +
    jwt.sign({ type: 'access', sid: String(session._id) }, signing, {
      subject: id,
      expiresIn: '30m',
    });
  return { id, bearer, role: String(role._id) };
}
type Person = Awaited<ReturnType<typeof person>>;
let buyer: Person, reviewer: Person, admin: Person, draft: PODraft;
const get = (p: Person, path = '') =>
  request(app)
    .get(base + path)
    .set('Authorization', p.bearer);
const send = (p: Person, path: string, data: object) =>
  request(app)
    .post(base + path)
    .set('Authorization', p.bearer)
    .send(data);
const create = (requestId = randomUUID(), terms = draft) =>
  send(buyer, '', { action: 'create', draft: terms, requestId });
function step(actor: Person, o: PurchaseOrder, action: string, extra: object = {}) {
  return send(actor, '/' + o.id + '/actions', {
    requestId: randomUUID(),
    action,
    version: o.version,
    ...extra,
  });
}
async function order() {
  const r = await create().expect(201);
  return r.body.data.order as PurchaseOrder;
}
async function stock() {
  const db = mongoose.connection.db!;
  return {
    downstream: await downstreamState(),
    catalogue: await Promise.all(
      ['items', 'locations', 'suppliers'].map((n) => db.collection(n).find().toArray()),
    ),
  };
}
beforeAll(async () => {
  const db = mongoose.connection.db!;
  await Promise.all(
    [AuditLog, Counter, Role, User, Item, Supplier, Location].map((m) => m.createCollection()),
  );
  const s = await Supplier.create({
    name: 'Fictional Hardware',
    nameKey: 'fictional',
    supportedCurrencies: ['KES'],
  });
  const w = await Location.create({ name: 'Store', code: 'WH', type: 'WAREHOUSE' });
  const i = await Item.create({
    name: 'Handles',
    sku: 'SAMPLE',
    baseUnit: 'PCS',
    type: 'RAW_MATERIAL',
    unitConversions: [{ unit: 'BOX', baseQuantity: '24' }],
    preferredPurchaseUnit: 'BOX',
    allowFractionalPacks: true,
  });
  draft = {
    supplierId: String(s._id),
    supplierUpdatedAt: s.updatedAt.toISOString(),
    warehouseId: String(w._id),
    warehouseUpdatedAt: w.updatedAt.toISOString(),
    expectedDate: '2027-02-14',
    currency: 'KES',
    lines: [
      {
        itemId: String(i._id),
        itemUpdatedAt: i.updatedAt.toISOString(),
        unit: 'BOX',
        quantity: '0.5',
        unitPrice: '150',
        discount: '5',
        tax: '10',
      },
    ],
  };
  admin = await person([], 'systemAdmin', false);
  expect((await get(admin, '/access')).body.data).toEqual([]);
  expect(await inspectOrders(db)).toBe('absent');
  await expect(
    rehearseOrderStorage(db, () => {
      throw new Error('interrupted');
    }),
  ).rejects.toThrow('interrupted');
  expect(await inspectOrders(db)).toBe('absent');
  await rehearseOrderStorage(db);
  await rehearseOrderStorage(db);
  buyer = await person(['read', 'create', 'edit', 'submit']);
  reviewer = await person(['read', 'approve', 'reject', 'cancel', 'audit', 'export']);
}, 30000);
it('requires scoped enrollment and preserves the existing collections through atomic installation', async () => {
  expect(await inspectOrders(mongoose.connection.db!)).toBe('ready');
  await request(app).get(base).expect(401);
  for (const actor of [
    admin,
    await person([], ['purchasing.*'], false),
    await person(['read'], [], false),
  ])
    await get(actor).expect(403);
  const r = await get(buyer, '/choices?kind=supplier&q=ware').expect(200);
  expect(r.body.data[0].id).toBe(draft.supplierId);
  expect(r.body.data[0].email).toBeUndefined();
  expect((await get(buyer, '/choices?kind=item&q=sample')).body.data[0].preferredPurchaseUnit).toBe(
    'BOX',
  );
  await get(reviewer, '/choices?kind=item').expect(403);
  await request(app)
    .patch('/api/v1/users/' + admin.id)
    .set('Authorization', admin.bearer)
    .send({ roleIds: [admin.role, reviewer.role] })
    .expect(403);
  await request(app)
    .post('/api/v1/roles')
    .set('Authorization', admin.bearer)
    .send({ name: 'Unreviewed', permissions: [poPermissions.approve] })
    .expect(403);
});
it('rejects self enrollment and extra permissions from a separate role', async () => {
  const actor = await person(['read']);
  const extra = await Role.create({ name: randomUUID(), permissions: [poPermissions.approve] });
  await User.updateOne({ _id: actor.id }, { $push: { roleIds: extra._id } });
  const authority = orderStorage().authority;
  await authority.updateOne(
    { _id: actor.id },
    { $addToSet: { permissions: poPermissions.approve } },
  );
  expect((await get(actor, '/access').expect(200)).body.data).toEqual([]);
  await User.updateOne({ _id: actor.id }, { $pull: { roleIds: extra._id } });
  await authority.updateOne({ _id: actor.id }, { $set: { permissions: [poPermissions.read] } });
  expect((await get(actor, '/access').expect(200)).body.data).toEqual(['read']);
  await authority.updateOne({ _id: actor.id }, { $set: { approvedBy: actor.id } });
  await get(actor).expect(403);
  await authority.updateOne({ _id: actor.id }, { $set: { approvedBy: identity(), fence: -1 } });
  await get(actor).expect(403);
});
it('submits once, rejects stale decisions, tracks revisions and never posts stock', async () => {
  const before = await stock();
  const saved = await order();
  expect(saved).toMatchObject({
    number: null,
    status: 'Draft',
    totalCents: 8000,
    lines: [{ factor: '24', baseQuantity: '12', sku: 'SAMPLE' }],
  });
  const submitted = (await step(buyer, saved, 'submit').expect(200)).body.data.order;
  expect(submitted.number).toMatch(/^PO-\d{4}-\d{5}$/);
  await step(buyer, submitted, 'approve').expect(403);
  await step(reviewer, submitted, 'reject', { reason: ' ' }).expect(400);
  const rejected = (
    await step(reviewer, submitted, 'reject', { reason: 'Confirm quantity' }).expect(200)
  ).body.data.order;
  const edited = (await step(buyer, rejected, 'edit', { draft }).expect(200)).body.data.order;
  expect(edited.revision).toBe(2);
  const resub = (await step(buyer, edited, 'submit').expect(200)).body.data.order;
  expect(resub.number).toBe(submitted.number);
  await step(reviewer, submitted, 'approve').expect(409);
  const approved = (await step(reviewer, resub, 'approve').expect(200)).body.data.order;
  expect(approved.approved.by).toBe(reviewer.id);
  await step(buyer, approved, 'edit', { draft }).expect(409);
  await get(buyer, '/' + saved.id + '/history').expect(403);
  await send(buyer, '/' + saved.id + '/export', {}).expect(403);
  expect((await send(reviewer, '/' + saved.id + '/export', {}).expect(200)).body.data).toEqual(
    approved,
  );
  const cancelled = (
    await step(reviewer, approved, 'cancel', { reason: 'Vendor unable to deliver' }).expect(200)
  ).body.data.order;
  expect(cancelled.approved).toEqual(approved.approved);
  await step(reviewer, cancelled, 'approve').expect(409);
  const events = (await get(reviewer, '/' + saved.id + '/history').expect(200)).body.data.entries;
  expect(events).toHaveLength(7);
  expect(events[1].order).toEqual(approved);
  expect(events[0].digest).toBeUndefined();
  expect(await AuditLog.findById(approved.auditId).lean()).toMatchObject({
    action: 'purchase.approve',
    entityId: saved.id,
  });
  const generic = await request(app)
    .get('/api/v1/audit-logs')
    .set('Authorization', admin.bearer)
    .expect(200);
  expect(JSON.stringify(generic.body)).not.toContain(approved.auditId);
  // A subsequent unsuccessful lookup creates its own audit record referencing the requested ID.
  await request(app)
    .get('/api/v1/audit-logs/' + approved.auditId)
    .set('Authorization', admin.bearer)
    .expect(404);
  const attempt = await AuditLog.findOne({
    action: 'audit.history.read',
    entityId: approved.auditId,
  }).lean();
  expect(attempt?.metadata).toMatchObject({ resultCount: 0 });
  expect((await get(buyer, '?q=' + submitted.number + '&status=Cancelled')).body.data).toHaveLength(
    1,
  );
  expect(await stock()).toEqual(before);
});
it('deduplicates racing retries, numbers concurrent submissions and serializes decisions', async () => {
  const key = randomUUID();
  const retries = await Promise.all([create(key), create(key)]);
  expect(retries.map((r) => r.status)).toEqual([201, 201]);
  expect(retries[0]!.body.data.order.id).toBe(retries[1]!.body.data.order.id);
  await create(key, { ...draft, expectedDate: '2027-02-28' }).expect(409);
  const buyers = await Promise.all([person(['read', 'submit']), person(['read', 'submit'])]);
  const drafts = await Promise.all([order(), order()]);
  const submitted = await Promise.all(
    drafts.map((o, i) => step(buyers[i]!, o, 'submit').expect(200)),
  );
  expect(new Set(submitted.map((r) => r.body.data.order.number)).size).toBe(2);
  const o = submitted[0]!.body.data.order;
  const responses = await Promise.all([
    step(reviewer, o, 'approve'),
    step(await person(['read', 'reject']), o, 'reject', { reason: 'Changed' }),
  ]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  const race = await order();
  const edits = await Promise.all([
    step(buyer, race, 'edit', { draft }),
    step(buyer, race, 'edit', { draft }),
  ]);
  expect(edits.map((r) => r.status).sort()).toEqual([200, 409]);
});
it('rolls back the counter, revision and status on audit failure', async () => {
  const d = await order();
  const before = await Counter.find().lean();
  const failure = vi
    .spyOn(AuditLog, 'create')
    .mockRejectedValueOnce(new Error('simulated audit failure'));
  try {
    await step(buyer, d, 'submit').expect(500);
  } finally {
    failure.mockRestore();
  }
  expect(await Counter.find().lean()).toEqual(before);
  expect((await get(buyer, '/' + d.id)).body.data.order).toEqual(d);
  expect(await orderStorage().history.countDocuments({ 'order.id': d.id })).toBe(1);
});
it('denies maker decisions, conflicts, expired site scope and withdrawal even with an existing sign-in', async () => {
  const d = await order();
  const o = (await step(buyer, d, 'submit')).body.data.order;
  await step(await person(['read', 'approve', 'edit']), o, 'approve').expect(403);
  const actor = await person(['read', 'approve']);
  const other = await Location.create({ name: 'Other', code: 'SECOND', type: 'WAREHOUSE' });
  await orderStorage().authority.updateOne(
    { _id: actor.id },
    { $set: { warehouseIds: [String(other._id)] } },
  );
  await get(actor, '/' + d.id).expect(404);
  await step(actor, o, 'approve').expect(404);
  await Role.updateOne({ _id: actor.role }, { $set: { permissions: [poPermissions.read] } });
  await step(actor, o, 'approve').expect(403);
  await User.updateOne({ _id: actor.id }, { $set: { isActive: false } });
  await step(actor, o, 'approve').expect(401);
  const former = await person(['read', 'create']);
  const created = (
    await send(former, '', { action: 'create', requestId: randomUUID(), draft }).expect(201)
  ).body.data.order;
  const forwarded = (await step(buyer, created, 'submit')).body.data.order;
  await Role.updateOne(
    { _id: former.role },
    { $set: { permissions: [poPermissions.read, poPermissions.approve] } },
  );
  await orderStorage().authority.updateOne(
    { _id: former.id },
    { $set: { permissions: [poPermissions.read, poPermissions.approve] } },
  );
  expect((await get(former, '/access')).body.data).toContain('approve');
  await step(former, forwarded, 'approve').expect(403);
  const checker = await person(['read', 'approve']);
  await request(app)
    .patch('/api/v1/users/' + checker.id)
    .set('Authorization', admin.bearer)
    .send({ isActive: false })
    .expect(200);
  expect((await orderStorage().authority.findOne({ _id: checker.id }))!.active).toBe(false);
});
it('retains exact approved multi-line copies when supplier and pack details subsequently change', async () => {
  const supplier = await Supplier.create({
    name: 'Sample fittings',
    nameKey: 'sample fittings',
    supportedCurrencies: ['KES'],
    paymentTermsDays: 14,
  });
  const part = await Item.create({
    name: 'Sample clips',
    sku: 'CLIP',
    type: 'RAW_MATERIAL',
    baseUnit: 'PCS',
    unitConversions: [{ unit: 'BAG', baseQuantity: '8' }],
    preferredPurchaseUnit: 'BAG',
    allowFractionalPacks: true,
  });
  const terms = {
    ...draft,
    supplierId: String(supplier._id),
    supplierUpdatedAt: supplier.updatedAt.toISOString(),
    lines: [
      draft.lines[0]!,
      {
        itemId: String(part._id),
        itemUpdatedAt: part.updatedAt.toISOString(),
        quantity: '1.25',
        unit: 'BAG',
        unitPrice: '20.04',
        discount: '1.05',
        tax: '0.20',
      },
    ],
  };
  const before = await stock();
  const created = (await create(randomUUID(), terms).expect(201)).body.data.order;
  const submitted = (await step(buyer, created, 'submit').expect(200)).body.data.order;
  const approved: PurchaseOrder = (await step(reviewer, submitted, 'approve').expect(200)).body.data
    .order;
  expect(approved).toMatchObject({
    status: 'Approved',
    revision: 1,
    version: 3,
    currency: 'KES',
    grossCents: 10005,
    discountCents: 605,
    taxCents: 1020,
    totalCents: 10420,
    supplier: { name: 'Sample fittings', paymentTermsDays: 14 },
    lines: [
      { unit: 'BOX', factor: '24', baseQuantity: '12', totalCents: 8000 },
      { unit: 'BAG', factor: '8', baseQuantity: '10', totalCents: 2420 },
    ],
  });
  expect(await stock()).toEqual(before);
  await Item.updateOne(
    { _id: part._id },
    { $set: { name: 'New pack', unitConversions: [{ unit: 'BAG', baseQuantity: '12' }] } },
  );
  await Supplier.updateOne(
    { _id: supplier._id },
    { $set: { name: 'New supplier label', paymentTermsDays: 60 } },
  );
  expect((await Item.findById(part._id))?.unitConversions[0]?.baseQuantity).toBe('12');
  expect((await Supplier.findById(supplier._id))?.paymentTermsDays).toBe(60);
  const afterEdits = await stock();
  const path = '/' + approved.id;
  expect((await get(reviewer, path).expect(200)).body.data.order).toEqual(approved);
  expect((await send(reviewer, path + '/export', {}).expect(200)).body.data).toEqual(approved);
  expect(
    (await get(reviewer, path + '/history').expect(200)).body.data.entries.map(
      (entry: { order: PurchaseOrder }) => entry.order,
    ),
  ).toEqual([approved, submitted, created]);
  expect(
    await AuditLog.findOne({
      action: 'purchase.export',
      entityId: approved.id,
      actorId: reviewer.id,
    }).lean(),
  ).toMatchObject({ metadata: { version: 3 } });
  expect(await stock()).toEqual(afterEdits);
});
it('rejects unauthorized inputs, unsupported cents and stale sources without rewriting history', async () => {
  for (const patch of [
    { quantity: '0' },
    { unit: 'CARTON' },
    { unitPrice: '0.01' },
    { tax: '0.001' },
    { factor: '2' },
  ]) {
    await create(randomUUID(), { ...draft, lines: [{ ...draft.lines[0]!, ...patch }] }).expect(400);
  }
  await create(randomUUID(), { ...draft, warehouseId: identity() }).expect(403);
  const d = await order();
  const o = (await step(buyer, d, 'submit')).body.data.order;
  await Item.updateOne({ _id: draft.lines[0]!.itemId }, { $set: { name: 'Different name' } });
  await step(reviewer, o, 'approve').expect(409);
  expect((await get(reviewer, '/' + d.id)).body.data.order).toEqual(o);
  await create().expect(409);
});
