import { AuditLog } from '../src/modules/audit/model.js';
import { Session } from '../src/modules/auth/model.js';
import { randomUUID } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, beforeEach, it, expect, vi } from 'vitest';
import {
  commercialRights as rights,
  kesText,
  draftRights,
  pricingRights,
  type SaleSnapshot,
} from '@ims/shared';
import { createTestApp, fixtureAccessToken, snapshotStockState } from './helpers.js';
import {
  customerCollection,
  customerIndexes,
  customerValidator,
} from '../src/modules/customers/model.js';
import { createCustomer } from '../src/modules/customers/service.js';
import { draftCollection, draftIndexes, pricedDraftValidator } from '../src/modules/sales/model.js';
import {
  pricingCollection,
  pricingIndexes,
  pricingValidator,
} from '../src/modules/pricing/model.js';
import { Item } from '../src/modules/inventory/items/model.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import {
  StockBalance,
  StockMovement,
  SerialNumber,
  CostLayer,
} from '../src/modules/inventory/engine/models.js';
import { estimate } from '../src/modules/sales/estimate.js';
import { Role } from '../src/modules/roles/model.js';
import { User } from '../src/modules/users/model.js';

const base = [
  'customers.read',
  'inventory.items.read',
  'inventory.balances.read',
  draftRights.read,
  pricingRights.resolve,
];
const author = [
  ...base,
  rights.request,
  ...Object.values(draftRights).filter((g) => g !== draftRights.read),
  pricingRights.override,
];
async function person(permissions: string[]) {
  const role = await Role.create({ name: randomUUID(), permissions });
  const user = await User.create({
    name: 'Example',
    email: randomUUID() + '@example.test',
    roleIds: [role._id],
    passwordHash: randomUUID(),
  });
  return {
    id: String(user._id),
    role: role._id,
    token: 'Bearer ' + (await fixtureAccessToken(user._id, 900)),
  };
}
type Actor = Awaited<ReturnType<typeof person>>;
const app = createTestApp();
let maker: Actor, warehouseId: string, itemId: string, customerId: string;
beforeAll(async () => {
  const db = mongoose.connection.db!;
  await db
    .collection<{ _id: string; sequence: number }>('sales_review_events')
    .insertOne({ _id: 'trial', sequence: 0 });
  await db.createCollection('customers', { validator: customerValidator });
  await customerCollection().createIndexes(customerIndexes);
  await db.createCollection(draftCollection().collectionName, { validator: pricedDraftValidator });
  await draftCollection().createIndexes(draftIndexes);
  await db.createCollection(pricingCollection().collectionName, { validator: pricingValidator });
  await pricingCollection().createIndexes(pricingIndexes);
});
beforeEach(async () => {
  maker = await person(author);
  const key = randomUUID().slice(0, 8).toUpperCase();
  const warehouse = await Location.create({
    code: key,
    name: 'Training warehouse',
    type: 'WAREHOUSE',
  });
  warehouseId = String(warehouse._id);
  const item = await Item.create({
    sku: key,
    name: 'Sample item',
    type: 'TRADING_GOOD',
    baseUnit: 'PCS',
    unitConversions: [{ unit: 'BOX', baseQuantity: '2' }],
  });
  itemId = String(item._id);
  const { data: customer } = await createCustomer(
    { type: 'business', name: 'Training ' + key, requestId: randomUUID() },
    maker.id,
  );
  customerId = customer.id;
});

// Synthetic history only. No posting, reservation or fulfillment service is invoked.
async function stock(reserved = '0', batch?: string) {
  const sourceDoc = { type: 'fixture', id: randomUUID(), number: 'F1' };
  for (const [index, quantity, value, unitCost] of [
    [1, '3', 100, 33],
    [2, '2', 140, 70],
  ] as const) {
    const layer = await CostLayer.create({
      locationId: warehouseId,
      itemId,
      sourceDoc,
      receivedAt: new Date(2025, 0, index),
      originalQty: quantity,
      remainingQty: quantity,
      originalValue: value,
      remainingValue: value,
      unitCost,
      batch,
      ...(index === 1 ? { valuation: 'extended' } : {}),
    });
    await StockMovement.create({
      movementNo: randomUUID(),
      direction: 'IN',
      quantity,
      itemId,
      locationId: warehouseId,
      movementType: 'OPENING',
      unitCost,
      totalCost: value,
      sourceDoc,
      layerCreated: layer._id,
      idempotencyKey: randomUUID(),
      postedAt: layer.receivedAt,
      postedBy: maker.id,
    });
  }
  await StockBalance.create({ itemId, locationId: warehouseId, onHand: '5', reserved, value: 240 });
}
async function save(qty = ['1'], price = '1.00', as = maker, prior?: SaleSnapshot, unit = 'PCS') {
  const item = await Item.findById(itemId).orFail();
  const choice = (
    await request(app)
      .post('/api/v1/sales/pricing/resolve')
      .set('Authorization', as.token)
      .send({ itemId, unit, currency: 'KES', customerId })
      .expect(200)
  ).body.data;
  const path = '/api/v1/sales/drafts';
  const req = prior ? request(app).patch(path + '/' + prior.id) : request(app).post(path);
  const body = {
    requestId: randomUUID(),
    customerId,
    customerVersion: 1,
    currency: 'KES',
    ...(prior && {
      version: prior.version,
      ...(kesText(prior.lines[0]!.unitCents) !== price ? { priceReason: 'Updated terms' } : {}),
    }),
    lines: qty.map((quantity) => ({
      itemId,
      itemUpdatedAt: item.updatedAt.toISOString(),
      quantity,
      unit,
      unitPrice: price,
      review: {
        token: choice.token,
        ...(choice.originalCents !== null && kesText(choice.originalCents) !== price
          ? { overrideReason: 'Contract terms' }
          : {}),
      },
    })),
  };
  return (
    await req
      .set('Authorization', as.token)
      .send(body)
      .expect(prior ? 200 : 201)
  ).body.data as SaleSnapshot;
}
const simulate = (draft: SaleSnapshot, sites = [warehouseId]) =>
  mongoose.connection.transaction((session) => estimate(draft, warehouseId, sites, session), {
    readConcern: { level: 'snapshot' },
  });
it('conserves residual cents across repeated lines, spans layers and never consumes stock', async () => {
  await stock();
  const draft = await save(['1', '1', '2', '1']),
    boxes = await save(['2'], '1.00', maker, undefined, 'BOX');
  const before = await snapshotStockState();
  const result = await simulate(draft);
  expect(result.lines.map((l) => l.costCents)).toEqual([33, 34, 103, 70]);
  expect(result.lines[2]?.slices.map((s) => s.quantity)).toEqual(['1', '1']);
  expect(await simulate(draft)).toEqual(result);
  expect(await simulate(boxes)).toMatchObject({ lines: [{ costCents: 170 }] });
  expect(await snapshotStockState()).toEqual(before);
});
it('rejects wrong sites, excess demand and incomplete values', async () => {
  await stock();
  const draft = await save();
  await expect(simulate(draft, [String(new Types.ObjectId())])).rejects.toThrow();
  await expect(simulate(await save(['3', '3']))).rejects.toThrow();
  await CostLayer.updateOne({ itemId, valuation: 'extended' }, { $unset: { remainingValue: 1 } });
  await expect(simulate(draft)).rejects.toThrow();
});
it('does not guess which layers cover existing reservations', async () => {
  await stock('1');
  await expect(simulate(await save())).rejects.toThrow();
});
it.each(['trackSerial', 'trackBatch'])('requires complete %s eligibility', async (flag) => {
  await Item.updateOne({ _id: itemId }, { $set: { [flag]: true } });
  await stock();
  const draft = await save();
  await expect(simulate(draft)).rejects.toThrow();
  if (flag === 'trackBatch') await CostLayer.updateMany({ itemId }, { $set: { batch: 'LOT-1' } });
  else {
    const movement = await StockMovement.findOne({ itemId }).orFail();
    await SerialNumber.create(
      Array.from({ length: 5 }, () => ({
        itemId,
        locationId: warehouseId,
        serialNo: randomUUID(),
        status: 'IN_STOCK' as const,
        lastMovementId: movement._id,
      })),
    );
  }
  expect((await simulate(draft)).lines[0]?.costCents).toBe(33);
});
const reviewerRights = [
  ...base,
  'inventory.costs.read',
  rights.review,
  rights.evidence,
  rights.margin,
  rights.belowCost,
  rights.price,
];
const url = '/api/v1/sales/reviews';
async function trial(tax?: (draft: SaleSnapshot) => unknown) {
  const reviewer = await person(reviewerRights);
  const verified = new Map<string, { person: string; revision: number }>();
  const sites = new Map<string, string[]>();
  const enroll = (actor: Actor, identity: string = randomUUID()) => {
    verified.set(actor.id, { person: identity, revision: 1 });
    sites.set(actor.id, [warehouseId]);
  };
  enroll(maker);
  enroll(reviewer);
  const policy = { version: 1, floorBps: 0 };
  let time = Date.now();
  const server = createTestApp(undefined, (id) => sites.get(id), {
    db: mongoose.connection.db!,
    ...(tax && { tax }),
    identify: (id) => verified.get(id),
    policy: () => policy,
    now: () => new Date(time),
  });
  const read = (token: string, suffix = '') =>
    request(server)
      .get(url + suffix)
      .set('Authorization', token);
  const post = (actor: Actor, suffix: string, body: object) =>
    request(server)
      .post(url + suffix)
      .set('Authorization', actor.token)
      .send(body);
  const input = (draft: SaleSnapshot, site = warehouseId) => ({
    version: draft.version,
    draftId: draft.id,
    warehouseId: site,
  });
  const submit = (draft: SaleSnapshot, actor = maker, site = warehouseId) =>
    post(actor, '', input(draft, site));
  const report = (draft: SaleSnapshot) => post(maker, '/history', input(draft));
  const inspect = (id: string, a = reviewer) => read(a.token, '/' + id);
  const decide = (id: string, binding: string, a = reviewer, action = 'Approve') =>
    post(a, '/' + id + '/decision', { action, binding });
  const open = async (draft: SaleSnapshot) => {
    const { id } = (await submit(draft).expect(200)).body.data;
    const data = (await inspect(id).expect(200)).body.data;
    return { id, data, binding: data.binding as string };
  };
  return {
    server,
    reviewer,
    verified,
    sites,
    enroll,
    policy,
    read,
    submit,
    report,
    inspect,
    decide,
    open,
    post,
    advance: (ms: number) => {
      time += ms;
    },
  };
}
it('keeps a loss on one line visible to independent reviewers only and expires at exactly 15 minutes', async () => {
  const t = await trial();
  await stock();
  const draft = await save(['3', '1'], '0.50');
  const before = await snapshotStockState();
  const { id, binding, data } = await t.open(draft);
  expect(data.terms.total.profitCents).toBe(30);
  expect(data.terms.lines[1].profitCents).toBe(-20);
  expect(data.terms).toMatchObject({ marginReview: true, belowCost: true, priceReview: true });
  const limited = await person(reviewerRights.filter((g) => g !== rights.belowCost));
  t.enroll(limited);
  const terms = (await t.inspect(id, limited).expect(200)).body.data;
  expect(terms.canApprove).toBe(false);
  await t.decide(id, terms.binding, limited).expect(403);
  const decision = (await t.decide(id, binding).expect(200)).body.data;
  expect(decision).toMatchObject({ status: 'Approved', confirmation: 'blocked' });
  for (const response of [await t.report(draft).expect(200), await t.submit(draft).expect(200)]) {
    expect(JSON.stringify(response.body)).not.toMatch(
      /profit|cent|margin|markup|cost|floor|binding|policy|slice|threshold|reviewer/i,
    );
    expect(response.headers['cache-control']).toContain('no-store');
  }
  await t.inspect(id, maker).expect(403);
  t.advance(899999);
  expect((await t.report(draft)).body.data[0].status).toBe('Approved');
  t.advance(1);
  expect((await t.report(draft)).body.data[0].status).toBe('Expired');
  expect((await t.inspect(id)).body.data.decision).toBe('Approve');
  expect((await snapshotStockState()).slice(1)).toEqual(before.slice(1));
  const logs = await AuditLog.find({ entityType: 'sale_review', entityId: draft.id }).lean();
  expect(logs.map((l) => l.action).sort()).toEqual([
    'sale_review.approved',
    'sale_review.requested',
  ]);
  expect(JSON.stringify(logs)).not.toMatch(/margin|cent|profit|threshold|floor|cost|slice/i);
  for (const name of [
    'sales_orders',
    'stock_reservations',
    'payments',
    'invoices',
    'journal_entries',
    'customer_balances',
  ])
    expect(await mongoose.connection.db!.collection(name).countDocuments()).toBe(0);
  await t.post(t.reviewer, '/' + id + '/confirm', {}).expect(404);
});
it('refuses self, replacement identities, wildcards, forged scope and revoked sessions or evidence grants', async () => {
  await stock();
  const t = await trial(),
    draft = await save();
  const { id, binding } = await t.open(draft);
  const other = await person(reviewerRights);
  t.enroll(other, t.verified.get(maker.id)!.person);
  await t.inspect(id, other).expect(404);
  await t.decide(id, binding, other).expect(404);
  await Role.updateOne(
    { _id: maker.role },
    { $addToSet: { permissions: { $each: reviewerRights } } },
  );
  await t.inspect(id, maker).expect(404);
  const admin = await person(['*']);
  t.enroll(admin);
  await t.inspect(id, admin).expect(403);
  t.sites.set(t.reviewer.id, []);
  await t.inspect(id).set('X-Stock-Sites', 'all').expect(403);
  t.sites.set(t.reviewer.id, [warehouseId]);
  await Role.updateOne({ _id: t.reviewer.role }, { $pull: { permissions: rights.evidence } });
  await t.inspect(id).expect(403);
  await t.decide(id, binding).expect(403);
  await Session.updateMany({ userId: maker.id }, { $set: { revokedAt: new Date() } });
  await t.submit(draft).expect(401);
});
it('serializes duplicate submissions and competing decisions and rolls back if the audit write fails', async () => {
  await stock();
  const t = await trial(),
    draft = await save();
  const replies = await Promise.all([t.submit(draft).expect(200), t.submit(draft).expect(200)]);
  const id = replies[0]!.body.data.id;
  expect(replies[1]!.body.data.id).toBe(id);
  const binding = (await t.inspect(id)).body.data.binding;
  const spy = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('Hidden cost 345'));
  try {
    const failed = await t.decide(id, binding).expect(500);
    expect(JSON.stringify(failed.body)).not.toContain('345');
  } finally {
    spy.mockRestore();
  }
  expect((await t.inspect(id)).body.data.status).toBe('Pending');
  const calls = await Promise.all([
    t.decide(id, binding),
    t.decide(id, binding, t.reviewer, 'Decline'),
  ]);
  expect(calls.map((x) => x.status).sort()).toEqual([200, 409]);
  expect(await AuditLog.countDocuments({ entityType: 'sale_review', entityId: draft.id })).toBe(2);
});
it('limits distinct drafts across replacement accounts and warehouses, including a concurrent last slot', async () => {
  await stock();
  const t = await trial();
  const alt = await person(author);
  t.enroll(alt, t.verified.get(maker.id)!.person.toUpperCase());
  const a = await save(),
    b = await save(),
    c = await save(['1'], '1.00', alt),
    d = await save();
  await t.submit(a).expect(200);
  await t.submit(a).expect(200);
  await t.submit(b).expect(200);
  const calls = await Promise.all([t.submit(c, alt), t.submit(d)]);
  expect(calls.map((r) => r.status).sort()).toEqual([200, 429]);
  expect(
    await AuditLog.countDocuments({
      action: 'sale_review.limited',
      actorId: { $in: [maker.id, alt.id] },
    }),
  ).toBe(1);
  t.advance(900000);
  await t
    .submit(calls[0]!.status === 429 ? c : d, calls[0]!.status === 429 ? alt : maker)
    .expect(200);
});
it.each(['quantity', 'price', 'policy', 'customer', 'stock', 'reviewer', 'site'])(
  'invalidates a decision when %s evidence changes and preserves its history',
  async (change) => {
    await stock();
    const t = await trial(),
      draft = await save(['1'], '0.90');
    const { id, binding } = await t.open(draft);
    await t.decide(id, binding).expect(200);
    if (change === 'price') await save(['1'], '0.80', maker, draft);
    if (change === 'quantity') await save(['2'], '0.90', maker, draft);
    if (change === 'policy') t.policy.version++;
    if (change === 'customer')
      await customerCollection().updateOne(
        { _id: new Types.ObjectId(customerId) },
        { $set: { isActive: false } },
      );
    if (change === 'stock') await StockBalance.updateOne({ itemId }, { $inc: { version: 1 } });
    if (change === 'reviewer') t.verified.get(t.reviewer.id)!.revision++;
    if (change === 'site') t.sites.set(maker.id, []);
    const view = (await t.inspect(id).expect(200)).body.data;
    expect(view).toMatchObject({ status: 'Invalidated', decision: 'Approve', canApprove: false });
    expect(view.draft.version).toBe(1);
  },
);
it('counts blocked estimates once each and never lets a fourth distinct submission probe cost', async () => {
  const t = await trial(),
    a = await save(),
    b = await save(),
    c = await save(),
    d = await save();
  for (const draft of [a, a, b, c]) await t.submit(draft).expect(409);
  await stock();
  await t.submit(d).expect(429);
  expect(await AuditLog.countDocuments({ action: 'sale_review.blocked', actorId: maker.id })).toBe(
    3,
  );
  t.advance(900000);
  await t.submit(d).expect(200);
});
it('binds approval and cumulative limits to the same person when changing the selected warehouse', async () => {
  const first = warehouseId;
  await stock();
  const t = await trial(),
    draft = await save();
  const { id, binding } = await t.open(draft);
  await t.decide(id, binding).expect(200);
  warehouseId = String(
    (await Location.create({ code: randomUUID().slice(0, 8), name: 'Second', type: 'WAREHOUSE' }))
      ._id,
  );
  await stock();
  await t.submit(draft).expect(403);
  t.sites.set(maker.id, [first, warehouseId]);
  await t.submit(draft).expect(200);
  t.sites.set(maker.id, [first]);
  expect((await t.inspect(id)).body.data.status).toBe('Invalidated');
  await t.submit(await save(), maker, first).expect(200);
  await t.submit(await save(), maker, first).expect(429);
});
it('requires separate price authority for overrides and detects a new catalogue revision', async () => {
  const pricing = await person([...new Set([...author, ...Object.values(pricingRights)])]);
  const update = async (amount: string, previous?: { id: string; version: number }) =>
    (
      await request(app)
        .post('/api/v1/sales/pricing')
        .set('Authorization', pricing.token)
        .send({
          definition: {
            kind: 'price',
            scope: 'default',
            targetId: null,
            itemId,
            unit: 'PCS',
            currency: 'KES',
            start: '2025-01-01',
            end: null,
            amount,
            active: true,
          },
          requestId: randomUUID(),
          itemUpdatedAt: (await Item.findById(itemId).orFail()).updatedAt.toISOString(),
          previous,
        })
        .expect(200)
    ).body.data;
  const original = await update('1.00');
  const t = await trial();
  await stock();
  const simple = await t.open(await save());
  expect(simple.data.terms.priceReview).toBe(false);
  const { id, binding, data } = await t.open(await save(['1'], '0.90'));
  expect(data.draft.pricing[0].overrideReason).toBe('Contract terms');
  const limited = await person(reviewerRights.filter((g) => g !== rights.price));
  t.enroll(limited);
  const terms = (await t.inspect(id, limited).expect(200)).body.data;
  expect(terms.canApprove).toBe(false);
  await t.decide(id, terms.binding, limited).expect(403);
  await t.decide(id, binding).expect(200);
  await update('1.10', { id: original.id, version: original.version });
  expect((await t.inspect(id)).body.data.status).toBe('Invalidated');
});

// Confirmation preparation only. Enable the exact permission before submission
// so that the review binds to the seller's actual role revision.
async function readyTrial(permissions = [...author, rights.confirm]) {
  maker = await person(permissions);
  const t = await trial();
  await stock();
  const draft = await save(['2', '3']);
  const { id, binding } = await t.open(draft);
  const path = '/' + id + '/confirmation-check';
  const input = { draftId: draft.id, version: draft.version, warehouseId };
  const check = (actor = maker, overrides = {}) => t.post(actor, path, { ...input, ...overrides });
  return { ...t, draft, id, path, binding, input, check };
}

it('checks the exact independent approval without accepting tax, allocating a number or writing data', async () => {
  const t = await readyTrial();
  expect((await t.check().expect(200)).body.data.status).toBe('Pending');
  await t.decide(t.id, t.binding).expect(200);
  const db = mongoose.connection.db!;
  const state = async () => ({
    stockAndAudit: await snapshotStockState(),
    names: (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort(),
    rows: await Promise.all(
      [
        'sales_review_events',
        draftCollection().collectionName,
        pricingCollection().collectionName,
        'customers',
        'sales_orders',
        'stock_reservations',
        'invoices',
        'payments',
        'journal_entries',
        'customer_balances',
      ].map((name) => db.collection(name).find().sort({ _id: 1 }).toArray()),
    ),
  });
  const before = await state();
  for (const result of await Promise.all([t.check(), t.check()])) {
    expect(result.status).toBe(200);
    expect(result.headers['cache-control']).toContain('no-store');
    expect(result.body).toEqual({
      data: {
        ...t.input,
        reviewId: t.id,
        status: 'Approved',
        checkedAt: expect.any(String),
        tax: 'unassessed',
        confirmation: 'blocked',
      },
    });
  }
  for (const extra of [
    { tax: 0 },
    { approved: true },
    { number: 'SO-2026-00001' },
    { actorId: maker.id },
  ])
    await t.check(maker, extra).expect(400);
  await t.check(maker, { version: 2 }).expect(404);
  await t.check(maker, { draftId: String(new Types.ObjectId()) }).expect(404);
  await t.post(maker, '/' + t.id + '/confirm', t.input).expect(404);
  await request(app)
    .post(url + t.path)
    .set('Authorization', maker.token)
    .send(t.input)
    .expect(404);
  t.advance(900000);
  expect((await t.check().expect(200)).body.data.status).toBe('Expired');
  expect(await state()).toEqual(before);
});

it('rejects wildcard substitution, another account for the same person and stale session or scope', async () => {
  const t = await readyTrial([...author, '*']);
  await t.check().expect(403);
  const replacement = await person([...author, rights.confirm]);
  t.enroll(replacement, t.verified.get(maker.id)!.person);
  await t.check(replacement).expect(404);
  await Role.updateOne({ _id: maker.role }, { $addToSet: { permissions: rights.confirm } });
  t.sites.set(maker.id, [String(new Types.ObjectId())]);
  await t.check().set('X-Stock-Sites', 'all').expect(403);
  t.sites.set(maker.id, [warehouseId]);
  await Session.updateMany({ userId: maker.id }, { $set: { revokedAt: new Date() } });
  await t.check().expect(401);
});

it('keeps a decline terminal and enforces withdrawal of the exact confirmation grant', async () => {
  const t = await readyTrial();
  await t.decide(t.id, t.binding, t.reviewer, 'Decline').expect(200);
  expect((await t.check().expect(200)).body.data).toMatchObject({
    status: 'Declined',
    confirmation: 'blocked',
  });
  await Role.updateOne({ _id: maker.role }, { $pull: { permissions: rights.confirm } });
  await t.check().expect(403);
});

it.each([
  'reviewer scope',
  'same person',
  'item',
  'customer',
  'FIFO',
  'availability',
  'price source',
  'version',
  'margin policy',
])('does not rely on an earlier approval after a change in %s', async (change) => {
  const t = await readyTrial();
  await t.decide(t.id, t.binding).expect(200);
  if (change === 'reviewer scope') t.sites.delete(t.reviewer.id);
  if (change === 'same person')
    t.verified.get(t.reviewer.id)!.person = t.verified.get(maker.id)!.person;
  if (change === 'item') await Item.updateOne({ _id: itemId }, { $set: { isActive: false } });
  if (change === 'customer')
    await customerCollection().updateOne(
      { _id: new Types.ObjectId(customerId) },
      { $set: { isActive: false } },
    );
  if (change === 'FIFO')
    await CostLayer.updateOne({ itemId }, { $set: { receivedAt: new Date(2025, 4, 1) } });
  if (change === 'availability')
    await StockBalance.updateOne({ itemId }, { $set: { reserved: '1' } });
  if (change === 'version') await save(['1'], '1.00', maker, t.draft);
  if (change === 'margin policy') t.policy.version++;
  if (change === 'price source') {
    const manager = await person([...new Set([...author, ...Object.values(pricingRights)])]);
    await request(app)
      .post('/api/v1/sales/pricing')
      .set('Authorization', manager.token)
      .send({
        definition: {
          kind: 'price',
          scope: 'default',
          targetId: null,
          itemId,
          unit: 'PCS',
          currency: 'KES',
          start: '2025-01-01',
          end: null,
          amount: '1.00',
          active: true,
        },
        requestId: randomUUID(),
        itemUpdatedAt: t.draft.lines[0]!.itemUpdatedAt,
      })
      .expect(200);
  }
  const result = await t.check().expect(200);
  expect(result.body.data).toMatchObject({ status: 'Invalidated', confirmation: 'blocked' });
  expect(JSON.stringify(result.body)).not.toMatch(
    /cost|profit|cent|margin|binding|threshold|reviewer|layer|policy/i,
  );
});

function schedule(draft: SaleSnapshot, rateBps = 1600) {
  return {
    version: 1,
    currency: 'KES',
    pricing: 'exclusive',
    domestic: true,
    sellerVatVerified: true,
    buyerId: draft.customer.id,
    buyerEvidence: 'verified',
    rules: [
      {
        itemId,
        basis: 'Fictional domestic goods',
        start: '2020-01-01',
        end: null,
        treatment: { classification: 'standard', rateBps },
      },
    ],
  };
}
it('binds the reviewed tax schedule while keeping margin on net proceeds', async () => {
  let rate = 1600;
  const t = await trial((d) => schedule(d, rate));
  await stock();
  const draft = await save(['1']);
  const { id, binding, data } = await t.open(draft);
  expect(data.assessment).toMatchObject({ netCents: 100, taxCents: 16, grossCents: 116 });
  expect(data.terms.total).toMatchObject({ netCents: 100, profitCents: 67 });
  await t.decide(id, binding).expect(200);
  rate = 1500;
  const historical = (await t.inspect(id)).body.data;
  expect(historical.status).toBe('Invalidated');
  expect(historical.assessment).toEqual(data.assessment);
});
it('does not permit unassessed goods to enter the assessed review path', async () => {
  const t = await trial((d) => ({ ...schedule(d), rules: [] }));
  await stock();
  await t.submit(await save()).expect(409);
});
