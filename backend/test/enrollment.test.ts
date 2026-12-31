import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeAll, expect, it, vi } from 'vitest';
import {
  accessBoard,
  accessControls as controls,
  purchasingDuties as duties,
  poPermissions as p,
} from '@ims/shared';
import { createApp } from '../src/app.js';
import { silentLogger, unlimitedTestLoginLimiter } from './helpers.js';
import { rehearseOrderStorage } from './order-storage.js';
import { orderStorage } from '../src/modules/purchases/storage.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { serializeAuditDetail } from '../src/modules/audit/serialize.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import { User } from '../src/modules/users/model.js';
import { Role } from '../src/modules/roles/model.js';
import { fixtureAdminRole } from './system-admin-fixture.js';
import { hashPassword } from '../src/modules/users/service.js';

const app = createApp({
  logger: silentLogger,
  environment: 'test',
  corsOrigins: [],
  trustedProxyCidrs: [],
  loginLimiter: unlimitedTestLoginLimiter,
  databaseReady: () => true,
  rateLimitReady: () => true,
  auth: { accessTokenSecret: randomUUID(), refreshTokenSecret: randomUUID(), secureCookies: false },
});
const api = '/api/v1';
const orders = api + '/purchase-orders';
const board = orders + '/enrollment';
async function person(grants: readonly string[] | 'systemAdmin') {
  const role =
    grants === 'systemAdmin'
      ? await fixtureAdminRole()
      : await Role.create({ name: randomUUID(), permissions: [...grants] });
  const credentials = { email: randomUUID() + '@example.test', password: randomUUID() };
  const user = await User.create({
    name: 'Fixture ' + randomUUID().slice(0, 8),
    email: credentials.email,
    passwordHash: await hashPassword(credentials.password),
    roleIds: [role._id],
  });
  const login = async () => {
    const result = await request(app)
      .post(api + '/auth/login')
      .send(credentials)
      .expect(200);
    return {
      bearer: 'Bearer ' + result.body.data.accessToken,
      cookie: result.headers['set-cookie']![0]!.split(';')[0]!,
    };
  };
  return { id: String(user._id), role: String(role._id), login, ...(await login()) };
}
type Person = Awaited<ReturnType<typeof person>>;
type Actor = Pick<Person, 'bearer'>;
const get = (a: Actor, path = board) => request(app).get(path).set('Authorization', a.bearer);
const change = (a: Actor, data: object) =>
  request(app).post(board).set('Authorization', a.bearer).send(data);
const patch = (path: string, data: object) =>
  request(app)
    .patch(api + path)
    .set('Authorization', admin.bearer)
    .send(data);
const proposal = (u: Person, version = 0, warehouseId = main, duty = 'Buyer') => ({
  action: 'request',
  userId: u.id,
  duty,
  warehouseId,
  version,
});
const decide = (u: Person, version = 1, action = 'approve') => ({ action, userId: u.id, version });
const row = (u: Person) => orderStorage().authority.findOne({ _id: u.id });
const site = async (type: 'WAREHOUSE' | 'WORKSHOP' = 'WAREHOUSE', isActive = true) =>
  String((await Location.create({ name: 'Example', code: randomUUID(), type, isActive }))._id);
let proposer: Person, checker: Person, admin: Person, main: string;
beforeAll(async () => {
  await rehearseOrderStorage(mongoose.connection.db!);
  main = await site();
  proposer = await person([controls.request]);
  checker = await person([controls.review]);
  admin = await person('systemAdmin');
});
it('limits the directory, rejects control conflicts, self-enrollment and privilege injection', async () => {
  const buyer = await person(duties.Buyer);
  const wrong = await site('WORKSHOP'),
    inactive = await site('WAREHOUSE', false);
  const boardResponse = accessBoard.parse((await get(proposer).expect(200)).body.data);
  expect(boardResponse.people.map((u) => u.userId)).toEqual([buyer.id]);
  expect(JSON.stringify((await get(checker)).body)).not.toMatch(/email|password|token|@example/);
  expect(boardResponse.warehouses.map((w) => w.id)).toEqual([main]);
  await request(app).get(board).expect(401);
  for (const actor of [
    buyer,
    admin,
    await person(['purchasing.*']),
    await person([controls.request, controls.review]),
    await person([controls.request, 'users.update']),
    await person(['*', controls.review]),
  ]) {
    await get(actor).expect(403);
    await change(actor, proposal(buyer)).expect(403);
    await change(actor, decide(buyer)).expect(403);
  }
  await change(proposer, proposal(proposer)).expect(403);
  await change(checker, proposal(buyer)).expect(403);
  await change(proposer, proposal(checker)).expect(403);
  await change(proposer, proposal(buyer, 0, wrong)).expect(400);
  await change(proposer, proposal(buyer, 0, inactive)).expect(400);
  await change(proposer, { ...proposal(buyer), permissions: [p.export] }).expect(400);
  for (const grant of [p.cancel, p.audit, p.export, p.approve, 'roles.update', 'purchasing.*']) {
    const mixed = await person([...duties.Buyer, grant]);
    await change(proposer, proposal(mixed)).expect(403);
  }
  await patch('/users/' + admin.id, { roleIds: [checker.role] }).expect(403);
  await patch('/users/' + checker.id, { password: randomUUID() }).expect(403);
  await patch('/roles/' + buyer.role, { permissions: [controls.request] }).expect(403);
  await request(app)
    .post(api + '/roles')
    .set('Authorization', admin.bearer)
    .send({ name: 'Escalate', permissions: [controls.review] })
    .expect(403);
  expect(await row(buyer)).toBeNull();
});
it('requires independent review, new sessions and a new decision for each renewal', async () => {
  const buyer = await person(duties.Buyer);
  await change(proposer, proposal(buyer)).expect(200);
  await change(proposer, decide(buyer)).expect(403);
  await change(buyer, decide(buyer)).expect(403);
  await change(checker, { ...decide(buyer), warehouseId: main }).expect(400);
  await get(buyer, orders).expect(403);
  await change(checker, decide(buyer)).expect(200);
  await get(buyer, orders).expect(401);
  await request(app)
    .post(api + '/auth/refresh')
    .set('Cookie', buyer.cookie)
    .expect(401);
  const fresh = await buyer.login();
  expect((await get(fresh, orders + '/access').expect(200)).body.data).toEqual([
    'read',
    'create',
    'edit',
    'submit',
  ]);
  expect(
    (await get(fresh, orders + '/choices?kind=warehouse&q=').expect(200)).body.data.map(
      (w: { id: string }) => w.id,
    ),
  ).toEqual([main]);
  await change(proposer, decide(buyer, 2, 'withdraw')).expect(200);
  await get(fresh, orders).expect(401);
  await change(proposer, proposal(buyer, 3)).expect(200);
  await change(checker, decide(buyer)).expect(409);
  await change(checker, decide(buyer, 4)).expect(200);
  await get(fresh, orders).expect(401);
  await get(await buyer.login(), orders).expect(200);
  const logs = await AuditLog.find({ entityType: 'purchase_authority', entityId: buyer.id }).sort({
    _id: 1,
  });
  expect(logs.map((l) => l.action)).toEqual(
    ['requested', 'reviewed', 'enrolled', 'withdrawn', 'requested', 'reviewed', 'renewed'].map(
      (x) => 'purchase.access.' + x,
    ),
  );
  expect(String(logs[0]!.actorId)).toBe(proposer.id);
  expect(String(logs[1]!.actorId)).toBe(checker.id);
  const detail = serializeAuditDetail(logs.at(-1)!);
  expect(detail).toMatchObject({ action: 'purchase.access.renewed', metadata: { version: 5 } });
  expect(JSON.stringify(detail)).not.toContain(main);
});
it('limits reviewers, supports decline and disallows logged-out or rotated sessions', async () => {
  const reviewer = await person(duties['Independent Reviewer']);
  await change(proposer, proposal(reviewer)).expect(409);
  await change(proposer, proposal(reviewer, 0, main, 'Independent Reviewer')).expect(200);
  await change(checker, decide(reviewer, 1, 'decline')).expect(200);
  await change(checker, decide(reviewer, 2)).expect(409);
  await change(proposer, proposal(reviewer, 2, main, 'Independent Reviewer')).expect(200);
  await change(checker, decide(reviewer, 3)).expect(200);
  const fresh = await reviewer.login();
  expect((await get(fresh, orders + '/access')).body.data).toEqual(['read', 'approve', 'reject']);
  await get(fresh, board).expect(403);
  const rotated = await request(app)
    .post(api + '/auth/refresh')
    .set('Cookie', fresh.cookie)
    .expect(200);
  await get(fresh, orders).expect(401);
  const current = { bearer: 'Bearer ' + rotated.body.data.accessToken };
  await get(current, orders).expect(200);
  await request(app)
    .post(api + '/auth/logout')
    .set('Cookie', rotated.headers['set-cookie']![0]!.split(';')[0]!)
    .expect(204);
  await get(current, orders).expect(401);
});
it('serializes competing decisions and rolls back a failed audit with the grant', async () => {
  const buyer = await person(duties.Buyer);
  const requests = await Promise.all([
    change(proposer, proposal(buyer)),
    change(proposer, proposal(buyer)),
  ]);
  expect(requests.map((r) => r.status).sort()).toEqual([200, 409]);
  const failure = vi
    .spyOn(AuditLog, 'create')
    .mockRejectedValueOnce(new Error('simulated failure'));
  try {
    await change(checker, decide(buyer)).expect(500);
  } finally {
    failure.mockRestore();
  }
  expect(await row(buyer)).toMatchObject({ state: 'pending', active: false, version: 1 });
  await get(buyer, orders).expect(403);
  const second = await person([controls.review]);
  const results = await Promise.all([
    change(checker, decide(buyer)),
    change(second, decide(buyer)),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(
    await AuditLog.countDocuments({ entityId: buyer.id, action: 'purchase.access.enrolled' }),
  ).toBe(1);
});
it('withdraws access on account, role and warehouse changes, including a competing approval', async () => {
  for (const kind of ['user', 'role', 'warehouse']) {
    const buyer = await person(duties.Buyer),
      warehouse = await site();
    await change(proposer, proposal(buyer, 0, warehouse)).expect(200);
    await change(checker, decide(buyer)).expect(200);
    const actor = await buyer.login();
    await get(actor, orders).expect(200);
    if (kind === 'user') await patch('/users/' + buyer.id, { isActive: false }).expect(200);
    else if (kind === 'role')
      await patch('/roles/' + buyer.role, { permissions: ['dashboard.read'] }).expect(200);
    else await patch('/inventory/locations/' + warehouse, { isActive: false }).expect(200);
    await get(actor, orders).expect(401);
    expect(await row(buyer)).toMatchObject({ active: false, state: 'withdrawn' });
    expect(
      await AuditLog.countDocuments({ entityId: buyer.id, action: 'purchase.access.withdrawn' }),
    ).toBe(1);
  }
  const buyer = await person(duties.Buyer);
  await change(proposer, proposal(buyer)).expect(200);
  const [decision] = await Promise.all([
    change(checker, decide(buyer)),
    patch('/users/' + buyer.id, { isActive: false }).expect(200),
  ]);
  expect([200, 403, 409]).toContain(decision.status);
  expect(await row(buyer)).toMatchObject({ active: false, state: 'withdrawn' });
  await get(buyer, orders).expect(401);
  expect(await orderStorage().orders.countDocuments()).toBe(0);
  expect(await orderStorage().history.countDocuments()).toBe(0);
});
it('invalidates pending requests and the requester session on loss of control authority', async () => {
  const former = await person([controls.request]);
  const buyer = await person(duties.Buyer);
  await change(former, proposal(buyer)).expect(200);
  await patch('/roles/' + former.role, { permissions: ['dashboard.read'] }).expect(200);
  await get(former).expect(401);
  await change(checker, decide(buyer)).expect(409);
  expect(await row(buyer)).toMatchObject({ active: false, state: 'withdrawn' });
});
