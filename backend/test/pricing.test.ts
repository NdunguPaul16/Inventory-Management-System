import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createTestApp, fixtureAccessToken, snapshotStockState } from './helpers.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { serializeAuditDetail } from '../src/modules/audit/serialize.js';
import { Session } from '../src/modules/auth/model.js';
import {
  pricingCollection,
  pricingIndexes,
  pricingValidator,
} from '../src/modules/pricing/model.js';
import { decide } from '../src/modules/pricing/resolve.js';
import { User } from '../src/modules/users/model.js';
import { Role } from '../src/modules/roles/model.js';
import {
  customerCollection,
  customerIndexes,
  customerValidator,
} from '../src/modules/customers/model.js';

import {
  draftRights,
  pricingRights,
  pricingDay,
  type PriceRecord,
  type PriceDecision,
} from '@ims/shared';
import { draftCollection, draftIndexes, pricedDraftValidator } from '../src/modules/sales/model.js';
import { Item } from '../src/modules/inventory/items/model.js';
const app = createTestApp();
const path = '/api/v1/sales/drafts';
const full = [
  'customers.read',
  'inventory.items.read',
  ...Object.values(draftRights),
  ...Object.values(pricingRights),
];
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
  await db.createCollection(draftCollection().collectionName, { validator: pricedDraftValidator });
  await draftCollection().createIndexes(draftIndexes);
  await db.createCollection(pricingCollection().collectionName, { validator: pricingValidator });
  await pricingCollection().createIndexes(pricingIndexes);
  writer = (await actor([...full, 'customers.create'])).token;
});
beforeEach(async () => {
  const key = randomUUID().slice(0, 10);
  customerId = (
    await request(app)
      .post('/api/v1/customers')
      .set('Authorization', writer)
      .send({
        requestId: randomUUID(),
        type: 'business',
        name: 'Example Market ' + key,
        email: 'private@' + key + '.example.test',
      })
      .expect(201)
  ).body.data.id;
  const item = await Item.create({
    sku: 'TEST-' + key,
    name: 'Example item',
    baseUnit: 'PCS',
    type: 'TRADING_GOOD',
    unitConversions: [{ unit: 'BOX', baseQuantity: '10' }],
  });
  itemId = String(item._id);
  itemUpdatedAt = item.updatedAt.toISOString();
});

const api = '/api/v1/sales/pricing';
const pricing = (url: string, data: object = {}, token = writer) =>
  request(app)
    .post(api + url)
    .set('Authorization', token)
    .send(data);
const lookup = (unit = 'BOX') => ({ customerId, itemId, unit, currency: 'KES' as const });
const resolve = async (unit = 'BOX'): Promise<PriceDecision> =>
  (await pricing('/resolve', lookup(unit)).expect(200)).body.data;
const entry = (extra: object = {}) => ({
  kind: 'price',
  scope: 'default',
  targetId: null,
  itemId,
  unit: 'BOX',
  currency: 'KES',
  start: '2025-01-01',
  end: null,
  amount: '53.15',
  active: true,
  ...extra,
});
const change = (definition: object, row?: PriceRecord) => ({
  requestId: randomUUID(),
  definition,
  itemUpdatedAt,
  ...(row && { previous: { id: row.id, version: row.version } }),
});
const save = async (definition: object, row?: PriceRecord): Promise<PriceRecord> =>
  (await pricing('', change(definition, row)).expect(200)).body.data;
const reviewed = (p: PriceDecision, unitPrice = '53.15', overrideReason?: string) => ({
  ...draft(),
  lines: [{ ...draft().lines[0], unitPrice, review: { token: p.token, overrideReason } }],
});
const retire = (row: PriceRecord) => save({ ...row.definition, active: false }, row);

it('checks each explicit grant, catalogue access, withdrawal and session independently', async () => {
  await request(app)
    .post(api + '/search')
    .send({})
    .expect(401);
  for (const grant of [
    '*',
    'inventory.items.read',
    'customers.read',
    ...Object.values(pricingRights),
  ]) {
    const { token } = await actor(grant === '*' ? ['*'] : full.filter((p) => p !== grant));
    const common = ['*', 'inventory.items.read', 'customers.read'].includes(grant);
    if (common || grant === pricingRights.read) await pricing('/search', {}, token).expect(403);
    if (common || grant === pricingRights.history)
      await pricing('/' + itemId + '/history', {}, token).expect(403);
    if (common || grant === pricingRights.manage)
      await pricing('', change(entry()), token).expect(403);
    if (common || grant === pricingRights.resolve) {
      await pricing('/resolve', lookup(), token).expect(403);
      await post(token, '', draft()).expect(403);
    }
  }
  const user = await actor(full);
  await pricing('/search', {}, user.token).expect(200);
  await Role.updateOne(
    { _id: user.role },
    { $set: { permissions: full.filter((p) => p !== pricingRights.read) } },
  );
  await pricing('/search', {}, user.token).expect(403);
  await Session.updateMany({ userId: user.id }, { $set: { revokedAt: new Date() } });
  await pricing('/resolve', lookup(), user.token).expect(401);
});

it('rolls back the entire revision when audit fails and sanitizes the failure', async () => {
  const payload = change(entry({ unit: 'PCS' }));
  const fail = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('private failure'));
  try {
    expect((await pricing('', payload).expect(500)).text).not.toContain('private failure');
  } finally {
    fail.mockRestore();
  }
  expect(await pricingCollection().countDocuments({ requestId: payload.requestId })).toBe(0);
});
it('serializes overlapping dates, conflicting edits and identical submissions', async () => {
  const first = change(entry({ unit: 'PCS', end: '2025-02-01' }));
  const second = change(entry({ unit: 'PCS', start: '2025-02-01' }));
  const other = await actor(full);
  const both = await Promise.all([pricing('', first), pricing('', second, other.token)]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  const row = both.find((r) => r.status === 200)!.body.data as PriceRecord;
  const update = () => change({ ...row.definition, amount: '22' }, row);
  expect(
    (await Promise.all([pricing('', update()), pricing('', update(), other.token)]))
      .map((r) => r.status)
      .sort(),
  ).toEqual([200, 409]);
  const list = change({ kind: 'list', active: true, name: 'Example retail', channel: 'Retail' });
  const pair = await Promise.all([pricing('', list).expect(200), pricing('', list).expect(200)]);
  expect(pair[0]!.body).toEqual(pair[1]!.body);
  expect(await AuditLog.countDocuments({ entityId: pair[0]!.body.data.id })).toBe(1);
  await pricing('', { ...list, definition: entry() }).expect(409);
  await pricing('', change({ ...list.definition, name: ' EXAMPLE RETAIL ' })).expect(409);
});
it('resolves the exact eligible tier, discloses fallback and blocks ambiguous or changed units', async () => {
  const base = await save(entry({ amount: '20' }));
  const group = await save({ kind: 'list', name: 'Trade', channel: 'Wholesale', active: true });
  const member = await save({ kind: 'assignment', listId: group.id, customerId, active: true });
  await pricing('', change(member.definition)).expect(409);
  const list = await save(entry({ scope: 'list', targetId: group.id, amount: '32' }));
  expect(await resolve()).toMatchObject({ source: 'list', listName: 'Trade', originalCents: 3200 });
  const direct = await save(entry({ scope: 'customer', targetId: customerId, amount: '40' }));
  expect(await resolve()).toMatchObject({ source: 'customer', originalCents: 4000 });
  const expired = await save({ ...direct.definition, end: '2025-02-01' }, direct);
  expect(await resolve()).toMatchObject({ source: 'list', warnings: ['expired'] });
  const inactive = await retire(group);
  expect(await resolve()).toMatchObject({ source: 'default', warnings: ['expired', 'retired'] });
  await save({ ...inactive.definition, active: true }, inactive);
  await retire(member);
  expect((await resolve()).source).toBe('default');
  await retire(expired);
  await retire(list);
  await retire(base);
  await pricing('/resolve', lookup('BAG')).expect(409);
  const facts = { baseUnit: 'PCS', factor: '10' };
  expect(decide([base, base], lookup(), facts).source).toBe('conflict');
  expect(decide([base], lookup(), { ...facts, factor: '9' }).source).toBe('conflict');
  expect(decide([base], lookup('PCS'), facts).source).toBe('missing');
  expect(decide([base], lookup(), facts, '2024-12-31').warnings).toContain('future');
});
it('keeps old manual drafts, requires fresh evidence and independent overrides, never posts or discloses costs', async () => {
  const db = mongoose.connection.db!;
  const before = await snapshotStockState();
  const namespaces = async () =>
    (await db.listCollections().toArray()).map((row) => row.name).sort();
  const initial = await namespaces();
  const none = await resolve();
  expect(none.source).toBe('missing');
  const manual = (await post(writer, '', reviewed(none)).expect(201)).body.data;
  const check = async (id: string) => (await get(writer, id + '/readiness').expect(200)).body.data;
  expect((await check(manual.id)).issues).toContain('Line 1 · Missing valid selling price.');
  const current = await save(entry());
  await post(writer, '', reviewed(none)).expect(409);
  await post(writer, '', draft()).expect(409);
  const p = await resolve();
  expect(p).toMatchObject({ source: 'default', date: pricingDay(new Date()), originalCents: 5315 });
  const other = await actor(full.filter((g) => g !== pricingRights.override));
  const override = reviewed(p, '49', 'Fictional agreement');
  await post(other.token, '', override).expect(403);
  await post(writer, '', reviewed(p, '49')).expect(400);
  await post(writer, '', { ...override, discount: '0.001' }).expect(400);
  const saved = (await post(writer, '', override).expect(201)).body.data;
  expect(saved).toMatchObject({
    priceSource: 'Override',
    totalCents: 9800,
    pricing: [
      { ...p, appliedCents: 4900, overrideReason: 'Fictional agreement', approval: 'required' },
    ],
  });
  await get(other.token, saved.id + '/readiness').expect(404);
  expect(await check(saved.id)).toMatchObject({
    confirmation: 'blocked',
    pricing: 'approval required',
  });
  const clean = (await post(writer, '', reviewed(p)).expect(201)).body.data;
  expect(await check(clean.id)).toMatchObject({ confirmation: 'blocked', pricing: 'reviewed' });
  await save(entry({ amount: '55' }), current);
  expect((await check(clean.id)).issues).toContain(
    'Line 1 · Price changed. Review before revising.',
  );
  expect((await get(writer, clean.id)).body.data).toEqual(clean);
  expect((await post(writer, '/' + saved.id + '/copy', copy).expect(200)).body.data).toEqual(saved);
  const next = { ...reviewed(await resolve(), '55'), version: 1 };
  await patch(writer, clean.id, next).expect(400);
  const edit = (await patch(writer, clean.id, { ...next, priceReason: 'New terms' }).expect(200))
    .body.data;
  expect(edit).toMatchObject({ version: 2, number: clean.number, totalCents: 11000 });
  expect((await get(writer, clean.id + '/versions/1')).body.data).toEqual(clean);
  const history = await pricing('/' + current.id + '/history').expect(200);
  expect(history.body.data).toMatchObject([{ version: 2 }, { version: 1 }]);
  const events = await AuditLog.find({ entityId: { $in: [saved.id, current.id] } });
  expect(events.map((e) => serializeAuditDetail(e.toObject()).action)).toEqual(
    expect.arrayContaining(['pricing.create', 'pricing.revise', 'pricing.override']),
  );
  expect(JSON.stringify(events)).not.toMatch(/Fictional|unitCents|amount|overrideReason/);
  const exposed = [p, saved, history.body, (await pricing('/search')).body, await check(clean.id)];
  expect(JSON.stringify(exposed)).not.toMatch(
    /cost|fifo|valuation|private@|requestDigest|profit|marginCents/i,
  );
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
  await customerCollection().updateOne(
    { _id: new mongoose.Types.ObjectId(customerId) },
    { $set: { isActive: false } },
  );
  await Item.updateOne({ _id: itemId }, { $set: { isActive: false } });
  expect((await check(saved.id)).issues).toEqual(
    expect.arrayContaining([
      'Customer is unavailable or inactive.',
      'Line 1 · Item is unavailable or inactive.',
    ]),
  );
  await pricing('/resolve', lookup()).expect(409);
});
it('rechecks override authority on read-only assessment and binds list changes to fresh reviews', async () => {
  const manager = await actor(full);
  const group = await save({
    kind: 'list',
    active: true,
    name: 'Current trade',
    channel: 'Wholesale',
  });
  await save({ kind: 'assignment', active: true, listId: group.id, customerId });
  const price = await save(entry({ scope: 'list', targetId: group.id }));
  const old = await resolve();
  await save({ ...group.definition, name: 'Revised trade' }, group);
  await post(manager.token, '', reviewed(old)).expect(409);
  const current = await resolve();
  expect(current.listName).toBe('Revised trade');
  const input = reviewed(current, '55', 'Fictional special request');
  const saved = (await post(manager.token, '', input).expect(201)).body.data;
  await Role.updateOne(
    { _id: manager.role },
    { $set: { permissions: full.filter((r) => r !== pricingRights.override) } },
  );
  const check = (await get(manager.token, saved.id + '/readiness').expect(200)).body.data;
  expect(check.issues).toContain('Line 1 · Override authority unavailable.');
  expect(check.confirmation).toBe('blocked');
  await post(manager.token, '', { ...input, requestId: randomUUID() }).expect(403);
  await Item.updateOne({ _id: itemId }, { $set: { 'unitConversions.0.baseQuantity': '12' } });
  itemUpdatedAt = (await Item.findById(itemId).orFail()).updatedAt.toISOString();
  await pricing('', change(price.definition, price)).expect(409);
  expect((await resolve()).source).toBe('conflict');
  await retire(price);
});
it('rejects unauthorized quotes and discounts and invalidates stale item selections', async () => {
  await pricing('', change(entry({ quoteId: itemId }))).expect(400);
  await pricing('', change(entry({ discount: '0.01' }))).expect(400);
  await pricing('', change(entry({ amount: '1.999' }))).expect(400);
  await pricing('', { ...change(entry()), itemUpdatedAt: '2001-01-01T00:00:00.000Z' }).expect(409);
  await pricing('/resolve', { ...lookup(), currency: 'EUR' }).expect(400);
  await pricing('/resolve', { ...lookup(), unit: 'KG' }).expect(409);
  expect((await resolve()).source).toBe('missing');
});
