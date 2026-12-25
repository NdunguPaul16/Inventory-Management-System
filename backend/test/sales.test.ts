import { Location } from '../src/modules/inventory/locations/model.js';
import { StockBalance } from '../src/modules/inventory/engine/models.js';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeAll, expect, it, vi } from 'vitest';
import { createTestApp, fixtureAccessToken, snapshotStockState } from './helpers.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { serializeAuditDetail } from '../src/modules/audit/serialize.js';
import { Session } from '../src/modules/auth/model.js';
import { Counter } from '../src/modules/counters/model.js';
import { User } from '../src/modules/users/model.js';
import { Role } from '../src/modules/roles/model.js';
import {
  customerCollection,
  customerIndexes,
  customerValidator,
} from '../src/modules/customers/model.js';

import { draftRights } from '@ims/shared';
import { draftCollection, draftIndexes, draftValidator } from '../src/modules/sales/model.js';
import { Item } from '../src/modules/inventory/items/model.js';
const app = createTestApp();
const path = '/api/v1/sales/drafts';
const full = ['customers.read', 'inventory.items.read', ...Object.values(draftRights)];
async function actor(permissions: string[]) {
  const role = await Role.create({ name: randomUUID(), permissions });
  const user = await User.create({
    name: 'Fixture',
    email: randomUUID() + '@example.test',
    passwordHash: 'unused',
    roleIds: [role._id],
  });
  return {
    token: 'Bearer ' + (await fixtureAccessToken(user._id, 900)),
    id: String(user._id),
    role: role._id,
  };
}

let writer: string, customerId: string, itemId: string, itemUpdatedAt: string;
const post = (token: string, suffix: string, body: object = {}) =>
  request(app)
    .post(path + suffix)
    .set('Authorization', token)
    .send(body);
const patch = (token: string, id: string, body: object) =>
  request(app)
    .patch(path + '/' + id)
    .set('Authorization', token)
    .send(body);
const get = (token: string, id: string) =>
  request(app)
    .get(path + '/' + id)
    .set('Authorization', token);
const draft = () => ({
  requestId: randomUUID(),
  customerId,
  customerVersion: 1,
  currency: 'KES',
  lines: [{ itemId, itemUpdatedAt, unit: 'BOX', quantity: '2', unitPrice: '53.15' }],
});
const copy = { version: 1, format: 'excel' };
beforeAll(async () => {
  const db = mongoose.connection.db!;
  await db.createCollection('customers', { validator: customerValidator });
  await customerCollection().createIndexes(customerIndexes);
  await db.createCollection(draftCollection().collectionName, { validator: draftValidator });
  await draftCollection().createIndexes(draftIndexes);
  writer = (await actor([...full, 'customers.create'])).token;
  customerId = (
    await request(app)
      .post('/api/v1/customers')
      .set('Authorization', writer)
      .send({
        requestId: randomUUID(),
        type: 'business',
        name: 'Example Market',
        email: 'private@example.test',
      })
      .expect(201)
  ).body.data.id;
  const item = await Item.create({
    sku: 'TEST-101',
    name: 'Example item',
    baseUnit: 'PCS',
    type: 'TRADING_GOOD',
    unitConversions: [{ unit: 'BOX', baseQuantity: '10' }],
  });
  itemId = String(item._id);
  itemUpdatedAt = item.updatedAt.toISOString();
});
it('rejects anonymous, general sales, wildcard, missing read and cross-creator access', async () => {
  await request(app)
    .post(path + '/search')
    .send({})
    .expect(401);
  const row = (await post(writer, '', draft()).expect(201)).body.data;
  for (const grants of [
    ['*'],
    ['sales.read', 'sales.orders.create'],
    ...full.slice(0, 3).map((p) => full.filter((r) => r !== p)),
  ]) {
    const { token } = await actor(grants);
    await post(token, '/search').expect(403);
    await post(token, '/items').expect(403);
    await post(token, '', draft()).expect(403);
    await get(token, row.id).expect(403);
    await post(token, '/' + row.id + '/copy', copy).expect(403);
  }
  const other = await actor(full);
  expect((await post(other.token, '/search')).body.data).toEqual([]);
  for (const suffix of ['', '/versions/1']) await get(other.token, row.id + suffix).expect(404);
  await patch(other.token, row.id, { ...draft(), version: 1 }).expect(404);
  await post(other.token, '/' + row.id + '/copy', copy).expect(404);
});
it('requires independent write, price and copy grants and a live session', async () => {
  const owner = await actor(full);
  const saved = (await post(owner.token, '', draft()).expect(201)).body.data;
  for (const right of [draftRights.create, draftRights.price, draftRights.edit, draftRights.copy]) {
    await Role.updateOne(
      { _id: owner.role },
      { $set: { permissions: full.filter((p) => p !== right) } },
    );
    await get(owner.token, saved.id).expect(200);
    if (right === draftRights.price || right === draftRights.create)
      await post(owner.token, '', draft()).expect(403);
    if (right === draftRights.price || right === draftRights.edit)
      await patch(owner.token, saved.id, { ...draft(), version: 1 }).expect(403);
    if (right === draftRights.copy)
      await post(owner.token, '/' + saved.id + '/copy', copy).expect(403);
  }
  await Session.updateMany({ userId: owner.id }, { $set: { revokedAt: new Date() } });
  await get(owner.token, saved.id).expect(401);
  await post(owner.token, '', draft()).expect(401);
});
it('returns minimal item options, saves exact immutable snapshots and rejects any client totals', async () => {
  await Item.create({ sku: 'SVC', name: 'Example service', type: 'SERVICE', baseUnit: 'PCS' });
  const result = await post(writer, '/items', { q: 'Example' }).expect(200);
  expect(result.body.data.map((i: { id: string }) => i.id)).toEqual([itemId]);
  expect(result.text).not.toMatch(/cost|margin|supplier|balance|reorder/i);
  const res = await post(writer, '', draft())
    .expect(201)
    .expect('Cache-Control', 'private, no-store');
  expect(res.text).not.toMatch(
    /private@example|cost|margin|requestId|"actor"|"creator"|stockBalance/i,
  );
  expect(Object.keys(res.body.data).sort()).toEqual([
    'createdAt',
    'currency',
    'customer',
    'id',
    'lines',
    'number',
    'priceReason',
    'priceSource',
    'status',
    'totalCents',
    'updatedAt',
    'version',
  ]);
  expect(res.body.data).toMatchObject({
    version: 1,
    status: 'Draft',
    totalCents: 10630,
    currency: 'KES',
    customer: { id: customerId },
    lines: [{ sku: 'TEST-101', factor: '10', unitCents: 5315, baseQuantity: '20' }],
  });
  expect(res.body.data.number).toMatch(/^SD-\d{4}-\d{5,}$/);
  for (const extra of [
    { currency: 'USD' },
    { totalCents: 1 },
    { status: 'Confirmed' },
    { discount: 3 },
    { tax: 0 },
    { creator: 'private' },
  ])
    await post(writer, '', { ...draft(), ...extra }).expect(400);
  for (const extra of [
    { factor: '0' },
    { quantity: '0' },
    { quantity: '0.5' },
    { unitPrice: '1.000' },
    { unitPrice: '0' },
    { unit: 'BAG' },
    { unit: 'PCS', unitPrice: '0.01', quantity: '0.125' },
  ])
    await post(writer, '', { ...draft(), lines: [{ ...draft().lines[0], ...extra }] }).expect(400);
});
it('replays matching submissions exactly once and rejects conflicting retries', async () => {
  const input = draft();
  const before = await Counter.findOne({ prefix: 'SD' });
  const results = await Promise.all([post(writer, '', input), post(writer, '', input)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
  const row = results[0]!.body.data;
  expect(results[1]!.body.data).toEqual(row);
  expect((await Counter.findOne({ prefix: 'SD' }).orFail()).seq).toBe((before?.seq ?? 0) + 1);
  await post(writer, '', { ...input, customerVersion: 2 }).expect(409);
  expect(await AuditLog.countDocuments({ entityId: row.id })).toBe(1);
});
it('requires price reasons, serializes concurrent revisions, preserves the earlier price and reviews print and export', async () => {
  const saved = (await post(writer, '', draft()).expect(201)).body.data;
  const entry = { ...draft(), version: 1, lines: [{ ...draft().lines[0], unitPrice: '55' }] };
  await patch(writer, saved.id, entry).expect(400);
  const update = { ...entry, priceReason: 'Fictional correction' };
  const competing = { ...update, requestId: randomUUID() };
  const results = await Promise.all([
    patch(writer, saved.id, update),
    patch(writer, saved.id, competing),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const retry = results[0]!.status === 200 ? update : competing;
  await patch(writer, saved.id, retry).expect(200);
  const second = (await get(writer, saved.id)).body.data;
  expect(second).toMatchObject({
    version: 2,
    number: saved.number,
    totalCents: 11000,
    priceReason: update.priceReason,
  });
  expect((await get(writer, saved.id + '/versions/1')).body.data).toEqual(saved);
  await patch(writer, saved.id, { ...draft(), version: 1 }).expect(409);
  await post(writer, '/' + saved.id + '/copy', copy).expect(409);
  for (const format of ['print', 'excel'])
    expect(
      (await post(writer, '/' + saved.id + '/copy', { format, version: 2 }).expect(200)).body.data,
    ).toEqual(second);
  const events = await AuditLog.find({ entityId: saved.id }).sort({ _id: 1 });
  expect(events.map((r) => serializeAuditDetail(r.toObject()).action)).toEqual([
    'sale_draft.create',
    'sale_draft.edit',
    'sale_draft.print',
    'sale_draft.export',
  ]);
  expect(JSON.stringify(events)).not.toMatch(
    /Fictional|11000|private@example|priceReason|unitCents/,
  );
});
it('fails closed on customer and catalogue changes during save, editing and copying, without rewriting history', async () => {
  const saved = (await post(writer, '', draft()).expect(201)).body.data;
  const reject = async () => {
    await post(writer, '', draft()).expect(409);
    await post(writer, '/' + saved.id + '/copy', copy).expect(409);
    await patch(writer, saved.id, { ...draft(), version: 1 }).expect(409);
    expect((await get(writer, saved.id)).body.data).toEqual(saved);
  };
  const _id = new mongoose.Types.ObjectId(customerId);
  try {
    await customerCollection().updateOne({ _id }, { $set: { isActive: false } });
    await reject();
    await customerCollection().updateOne({ _id }, { $set: { isActive: true, version: 2 } });
    await reject();
    await customerCollection().updateOne({ _id }, { $set: { version: 1 } });
    await Item.updateOne({ _id: itemId }, { $set: { isActive: false } });
    await reject();
    await Item.updateOne(
      { _id: itemId },
      { $set: { isActive: true, 'unitConversions.0.baseQuantity': '12' } },
    );
    await reject();
  } finally {
    await customerCollection().updateOne({ _id }, { $set: { isActive: true, version: 1 } });
    await Item.updateOne(
      { _id: itemId },
      { $set: { isActive: true, 'unitConversions.0.baseQuantity': '10' } },
    );
    itemUpdatedAt = (await Item.findById(itemId).orFail()).updatedAt.toISOString();
  }
});
it('rolls back on audit failure and creates no stock, financial or fulfillment records', async () => {
  const db = mongoose.connection.db!;
  const before = await snapshotStockState();
  const counters = await Counter.find({ prefix: 'SD' }).lean();
  const namespaces = async () =>
    (await db.listCollections().toArray()).map((row) => row.name).sort();
  const initial = await namespaces();
  const input = draft();
  const fail = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('private failure'));
  try {
    expect((await post(writer, '', input).expect(500)).text).not.toContain('private failure');
  } finally {
    fail.mockRestore();
  }
  expect(await draftCollection().countDocuments({ requestId: input.requestId })).toBe(0);
  expect(await Counter.find({ prefix: 'SD' }).lean()).toEqual(counters);
  await post(writer, '', input).expect(201);
  expect((await snapshotStockState()).slice(2)).toEqual(before.slice(2));
  expect(await namespaces()).toEqual(initial);
  for (const name of [
    'sales_orders',
    'reservations',
    'stock_reservations',
    'journal_entries',
    'payments',
    'invoices',
    'customer_balances',
  ])
    expect(await db.collection(name).countDocuments()).toBe(0);
});

it('keeps availability on the current owned draft and assigned active warehouses, independent of costs', async () => {
  const rights = [...full, 'inventory.balances.read'];
  const person = await actor(rights);
  const row = (
    await post(person.token, '', {
      ...draft(),
      lines: [...draft().lines, ...draft().lines],
    }).expect(201)
  ).body.data;
  const [a, b, closed, workshop] = await Promise.all(
    ['A', 'B', 'C', 'D'].map((code) =>
      Location.create({
        name: code,
        code: 'SITE-' + code,
        isActive: code !== 'C',
        type: code === 'D' ? 'WORKSHOP' : 'WAREHOUSE',
      }),
    ),
  );
  const first = String(a!._id),
    second = String(b!._id);
  await StockBalance.create({
    itemId,
    locationId: first,
    onHand: '41',
    reserved: '2',
    value: 8567,
  });
  let scope: 'all' | string[] | undefined;
  const trusted = createTestApp(undefined, () => scope);
  const url = path + '/' + row.id;
  const options = (token = person.token) =>
    request(trusted)
      .get(url + '/warehouses')
      .set('Authorization', token);
  const check = (warehouseId: string, version = 1) =>
    request(trusted)
      .post(url + '/availability')
      .set('Authorization', person.token)
      .send({ warehouseId, version });
  const initial = await snapshotStockState();
  await options().set('X-Stock-Sites', 'all').expect(403);
  scope = [first, '*'];
  await options().expect(403);
  scope = [first, String(closed!._id), String(workshop!._id)];
  expect((await options().expect(200)).body.data).toEqual([
    { id: first, code: 'SITE-A', name: 'A' },
  ]);
  await check(second).expect(403);
  await check(String(closed!._id)).expect(403);
  await check(String(workshop!._id)).expect(403);
  const result = (await check(first).expect(200)).body.data;
  expect(result.rows).toEqual([
    { itemId, sku: 'TEST-101', required: '40', available: '39', baseUnit: 'PCS', enough: false },
  ]);
  await check(first, 2).expect(409);
  scope = [second, first];
  expect((await options()).body.data.map((w: { id: string }) => w.id)).toEqual([first, second]);
  scope = 'all';
  expect((await options()).body.data).toHaveLength(2);
  expect((await check(second)).body.data.rows[0].available).toBe('0');
  scope = [second];
  await check(first).expect(403);
  await options((await actor(rights)).token).expect(404);
  await options((await actor([...full, '*'])).token).expect(403);
  await Role.updateOne({ _id: person.role }, { $pull: { permissions: 'inventory.balances.read' } });
  await check(second).expect(403);
  expect(await snapshotStockState()).toEqual(initial);
});
