import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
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

const app = createTestApp();
const base = '/api/v1/customers';
const db = () => mongoose.connection.db!;
const create = (auth: string, body: object) =>
  request(app).post(base).set('Authorization', auth).send(body);
const search = (auth: string, body: object = {}) =>
  request(app)
    .post(base + '/search')
    .set('Authorization', auth)
    .send(body);
const get = (auth: string, id: string) =>
  request(app)
    .get(base + '/' + id)
    .set('Authorization', auth);
const draft = (name = 'Example ' + randomUUID()) => ({
  name,
  type: 'business',
  requestId: randomUUID(),
});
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
let writer: string, reader: string, denied: string;
beforeAll(async () => {
  writer = (await actor(['customers.read', 'customers.create'])).token;
  reader = (await actor(['customers.read'])).token;
  await db().createCollection('customers', { validator: customerValidator });
  await customerCollection().createIndexes(customerIndexes);
  denied = (await actor(['customers.create'])).token;
});

describe('customer directory', () => {
  it('rejects anonymous, read-only and create-only operations outside their scope', async () => {
    await request(app)
      .post(base + '/search')
      .send({})
      .expect(401);
    await create(denied, draft()).expect(403);
    await create(reader, draft()).expect(403);
    await search(denied).expect(403);
  });
  it('warns on racing normalized names without leaking profiles or allocating an extra reference', async () => {
    const input = draft('Example Community');
    const results = await Promise.all([
      create(writer, input),
      create(writer, draft('  EXAMPLE  community  ')),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const match = results.find((r) => r.status === 409)!.body.error.details.matches;
    expect(match).toHaveLength(1);
    expect(Object.keys(match[0]).sort()).toEqual([
      'customerNo',
      'id',
      'isActive',
      'name',
      'type',
      'version',
    ]);
    expect(await customerCollection().countDocuments({ nameKey: 'example community' })).toBe(1);
    expect(
      await AuditLog.countDocuments({ action: 'customer.create', entityId: match[0].id }),
    ).toBe(1);
  });
  it('serializes concurrent creation and safely replays a lost response without double numbering', async () => {
    const prior = await Counter.findOne({ prefix: 'CUS' });
    const input = draft();
    const responses = await Promise.all([create(writer, input), create(writer, input)]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 201]);
    const saved = responses[0]!.body.data;
    expect(responses[1]!.body.data).toEqual(saved);
    expect(saved.customerNo).toMatch(/^CUS-\d{4}-\d{5,}$/);
    expect((await Counter.findOne({ prefix: 'CUS' }).orFail()).seq).toBe((prior?.seq ?? 0) + 1);
    await create(writer, { ...input, name: 'Different name' }).expect(409);
    expect(await AuditLog.countDocuments({ action: 'customer.create', entityId: saved.id })).toBe(
      1,
    );
    expect(await customerCollection().countDocuments({ requestId: input.requestId })).toBe(1);
  });
  it('requires read access for profile and selection, honors role changes and session revocation', async () => {
    const saved = (await create(writer, draft()).expect(201)).body.data;
    const other = await actor(['customers.read']);
    for (const suffix of ['', '/selection']) {
      await request(app)
        .get(base + '/' + saved.id + suffix)
        .expect(401);
      await get(denied, saved.id + suffix).expect(403);
      await get(reader, saved.id + suffix)
        .expect(200)
        .expect('Cache-Control', 'no-store');
    }
    await Role.updateOne({ _id: other.role }, { $set: { permissions: ['suppliers.read'] } });
    await get(other.token, saved.id).expect(403);
    await Session.updateMany({ userId: other.id }, { $set: { revokedAt: new Date() } });
    await search(other.token).expect(401);
    await get(reader, 'not-an-id').expect(400);
    await request(app)
      .delete(base + '/' + saved.id)
      .set('Authorization', writer)
      .expect(404);
    await get(reader, saved.id).expect(200);
  });
  it('rejects unexpected fields and does not echo input or allow operator injection', async () => {
    for (const invalid of [
      { name: { $gt: '' } },
      { type: 'other' },
      { customerNo: 'test' },
      { isActive: false },
      { 'private-marker': 'value' },
    ]) {
      const res = await create(writer, { ...draft('private-marker'), ...invalid }).expect(400);
      expect(res.text).not.toContain('private-marker');
    }
    await search(reader, { q: { $regex: '.*' } }).expect(400);
    expect((await search(reader, { q: '.*' })).body.data).toHaveLength(0);
  });
  it('returns bounded pages tied to filters and selects active profiles only', async () => {
    const first = (await create(writer, draft('Test page one')).expect(201)).body.data;
    const second = (await create(writer, draft('Test page two')).expect(201)).body.data;
    const query = { q: 'TEST PAGE', type: 'business', limit: 1 };
    const page = (await search(reader, query).expect(200)).body;
    expect(page.data.map((row: { id: string }) => row.id)).toEqual([second.id]);
    const cursor = page.meta.nextCursor;
    const next = (await search(reader, { ...query, cursor }).expect(200)).body;
    expect(next.meta.nextCursor).toBeNull();
    expect(next.data[0].id).toBe(first.id);
    await search(reader, { ...query, cursor, status: 'all' }).expect(400);
    expect((await search(reader, { q: first.customerNo.toLowerCase() })).body.data[0].id).toBe(
      first.id,
    );
    await customerCollection().updateOne(
      { customerNo: first.customerNo },
      { $set: { isActive: false } },
    );
    await get(reader, first.id + '/selection').expect(409);
    expect((await get(reader, first.id)).body.data.isActive).toBe(false);
    expect((await search(reader, { q: first.customerNo })).body.data).toEqual([]);
    expect(
      (await search(reader, { q: first.customerNo, status: 'inactive' })).body.data[0].id,
    ).toBe(first.id);
  });
  it('rolls back the customer and number on audit failure and returns a safe error', async () => {
    const input = draft();
    const counter = await Counter.find({ prefix: 'CUS' }).lean();
    const failure = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('private-marker'));
    try {
      const response = await create(writer, input).expect(500);
      expect(response.text).not.toContain('private-marker');
      expect(failure).toHaveBeenCalledOnce();
    } finally {
      failure.mockRestore();
    }
    expect(await customerCollection().countDocuments({ requestId: input.requestId })).toBe(0);
    expect(await Counter.find({ prefix: 'CUS' }).lean()).toEqual(counter);
    await create(writer, input).expect(201);
  });
  it('exposes no private metadata in audits and makes no stock, sales or accounting writes', async () => {
    const stock = await snapshotStockState();
    const namespaces = async () =>
      (await db().listCollections().toArray()).map((row) => row.name).sort();
    const initial = await namespaces();
    const input = draft();
    const result = (await create(writer, input).expect(201)).body.data;
    expect(Object.keys(result)).not.toContain('createdBy');
    const record = await AuditLog.findOne({ entityId: result.id, entityType: 'customer' }).orFail();
    expect(record.action).toBe('customer.create');
    expect(record.after).toEqual({ version: 1, isActive: true });
    expect(JSON.stringify(record)).not.toContain(input.name);
    expect(JSON.stringify(record)).not.toContain(input.requestId);
    const detail = serializeAuditDetail({
      ...record.toObject(),
      metadata: { name: 'hidden' },
      after: { ...record.after, name: 'hidden', email: 'hidden' },
    });
    expect(detail.action).toBe('customer.create');
    expect(detail.entityType).toBe('customer');
    expect(JSON.stringify(detail)).not.toContain('hidden');
    expect(await namespaces()).toEqual(initial);
    expect((await snapshotStockState()).slice(2)).toEqual(stock.slice(2));
  });
});

const patch = (auth: string, id: string, body: object) =>
  request(app)
    .patch(base + '/' + id)
    .set('Authorization', auth)
    .send(body);
const review = ({ id, version }: { id: string; version: number }) => ({ id, version });
const contact = { email: 'Shared@Example.test', phone: '+1 (555) 010-0100' };
it('reviews shared names and contacts explicitly and never includes contacts in matches, lists, selections or audit', async () => {
  const first = (await create(writer, { ...draft(), ...contact }).expect(201)).body.data;
  expect(first.email).toBe('shared@example.test');
  expect((await get(reader, first.id)).body.data.phone).toBe(contact.phone);
  for (const fields of [
    { name: first.name },
    { phone: '15550100100' },
    { email: 'shared@example.test' },
  ]) {
    const duplicate = await create(writer, { ...draft(), ...fields }).expect(409);
    expect(duplicate.body.error.details.matches.map(review)).toEqual([review(first)]);
    expect(duplicate.text).not.toMatch(/010-0100|shared@example|phone|email/i);
  }
  const second = { ...draft(), ...contact };
  await create(writer, { ...second, reviewed: [{ id: first.id, version: 2 }] }).expect(409);
  const submissions = await Promise.all(
    [1, 2].map(() => create(writer, { ...second, reviewed: [review(first)] })),
  );
  expect(submissions.map((r) => r.status).sort()).toEqual([200, 201]);
  expect(submissions[0]!.body.data.customerNo).not.toBe(first.customerNo);
  await create(writer, { ...second, phone: '' }).expect(409);
  for (const value of [
    (await search(reader, { q: first.customerNo })).body,
    (await get(reader, first.id + '/selection')).body,
    await AuditLog.find({ entityId: first.id }),
  ])
    expect(JSON.stringify(value)).not.toMatch(/shared@example|010-0100|phoneKey|"phone"|"email"/i);
});
it('enforces separate edit and retirement grants, stable references, historical lookup and audited reactivation', async () => {
  const editor = await actor(['customers.read', 'customers.update']);
  const status = await actor(['customers.read', 'customers.deactivate']);
  const original = (await create(writer, draft()).expect(201)).body.data;
  const { id, customerNo, type } = original;
  const body = { name: 'Revised Example', phone: '', email: '', version: 1 };
  const off = { version: 2, isActive: false };
  for (const token of [reader, writer, status.token, denied])
    await patch(token, id, body).expect(403);
  for (const token of [reader, writer, editor.token, denied])
    await patch(token, id + '/status', off).expect(403);
  for (const extra of [{ type: 'individual' }, { customerNo }, { isActive: false }])
    await patch(editor.token, id, { ...body, ...extra }).expect(400);
  await patch(status.token, id + '/status', { ...off, name: 'Forbidden' }).expect(400);
  await patch(editor.token, id, body).expect(200);
  await patch(editor.token, id, body).expect(409);
  await patch(status.token, id + '/status', off).expect(200);
  await patch(status.token, id + '/status', { ...off, isActive: true }).expect(409);
  await get(reader, id + '/selection').expect(409);
  expect((await get(reader, id)).body.data).toMatchObject({
    customerNo,
    type,
    version: 3,
    isActive: false,
  });
  await patch(status.token, id + '/status', { isActive: true, version: 3 }).expect(200);
  expect((await get(reader, id + '/selection')).body.data).toMatchObject({
    id,
    customerNo,
    type,
    isActive: true,
    version: 4,
  });
  await Role.updateOne({ _id: editor.role }, { $set: { permissions: ['customers.read'] } });
  await patch(editor.token, id, { ...body, version: 4 }).expect(403);
  const events = await AuditLog.find({ entityId: id }).sort({ _id: 1 });
  expect(events.map((row) => serializeAuditDetail(row.toObject()).action)).toEqual([
    'customer.create',
    'customer.update',
    'customer.deactivate',
    'customer.activate',
  ]);
  expect(JSON.stringify(events)).not.toContain(body.name);
  expect(events[2]!.before).toEqual({ version: 2, isActive: true });
  expect(events[2]!.after).toEqual({ version: 3, isActive: false });
});
it('requires current match versions for edits and refuses competing changes to a stale version', async () => {
  const { token } = await actor(['customers.read', 'customers.update']);
  const first = (await create(writer, draft()).expect(201)).body.data;
  const second = (await create(writer, draft()).expect(201)).body.data;
  const body = { name: first.name, phone: '', email: 'one@example.test', version: 1 };
  await patch(token, second.id, body).expect(409);
  await patch(token, first.id, body).expect(200);
  await patch(token, second.id, { ...body, reviewed: [review(first)] }).expect(409);
  const reviewed = [{ id: first.id, version: 2 }];
  const attempts = await Promise.all(
    ['new', 'other'].map((value) =>
      patch(token, second.id, { ...body, reviewed, email: value + '@example.test' }),
    ),
  );
  expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await AuditLog.countDocuments({ action: 'customer.update', entityId: second.id })).toBe(1);
});
it('rolls back profile and status updates on audit failure and hides private error data', async () => {
  const { token } = await actor(['customers.read', 'customers.update', 'customers.deactivate']);
  const row = (await create(writer, draft()).expect(201)).body.data;
  const failure = vi.spyOn(AuditLog, 'create').mockRejectedValue(new Error('sensitive'));
  try {
    expect(
      (
        await patch(token, row.id, {
          name: 'Other Example',
          version: 1,
          phone: '',
          email: '',
        }).expect(500)
      ).text,
    ).not.toContain('sensitive');
    await patch(token, row.id + '/status', { version: 1, isActive: false }).expect(500);
    expect(failure).toHaveBeenCalledTimes(2);
  } finally {
    failure.mockRestore();
  }
  expect((await get(reader, row.id)).body.data).toEqual(row);
});
