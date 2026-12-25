import { Types } from 'mongoose';
import { Item } from '../src/modules/inventory/items/model.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import { postOpeningStock } from '../src/modules/inventory/engine/service.js';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestApp, expiredTestBearer } from './helpers.js';
import { Role } from '../src/modules/roles/model.js';
import { seedDefaultRoles } from '../src/modules/roles/service.js';
import { User } from '../src/modules/users/model.js';
import { hashPassword } from '../src/modules/users/service.js';
import { Session } from '../src/modules/auth/model.js';
import { AuditLog } from '../src/modules/audit/model.js';

const app = createTestApp();
const api = '/api/v1';
const auth = api + '/auth';
async function login(account: { email: string; password: string }) {
  const res = await request(app)
    .post(auth + '/login')
    .send(account)
    .expect(200);
  const cookie = (res.headers['set-cookie']?.[0] as string | undefined)?.split(';')[0];
  if (!cookie || !res.body.data.accessToken) throw Error('Missing session evidence');
  return { cookie, bearer: 'Bearer ' + res.body.data.accessToken };
}
const refresh = (cookie: string) =>
  request(app)
    .post(auth + '/refresh')
    .set('Cookie', cookie);
const me = (bearer: string) =>
  request(app)
    .get(auth + '/me')
    .set('Authorization', bearer);
async function person(grant: string | string[]) {
  const role =
    typeof grant === 'string'
      ? await Role.findOne({ name: grant, isSystem: true }).orFail()
      : await Role.create({ name: randomUUID(), permissions: grant });
  const account = { email: randomUUID() + '@example.test', password: randomUUID() };
  const user = await User.create({
    name: 'Fictional operator',
    email: account.email,
    passwordHash: await hashPassword(account.password),
    roleIds: [role._id],
  });
  return { id: String(user._id), role: String(role._id), account, ...(await login(account)) };
}
type Identity = Awaited<ReturnType<typeof person>>;
const patch = (actor: Identity, target: Identity, changes: object) =>
  request(app)
    .patch(api + '/users/' + target.id)
    .set('Authorization', actor.bearer)
    .send(changes);
let admin: Identity;
beforeAll(async () => {
  await Promise.all([Role.init(), User.init(), Session.init(), AuditLog.init()]);
  await seedDefaultRoles({ initialOnly: true });
  admin = await person('Admin');
});

describe('S01 directory authorization', () => {
  it('[C] S01.1/6/8 administrator assigns an ordinary role, edits the user and records both changes', async () => {
    const role = await Role.findOne({ name: 'Storekeeper' }).orFail();
    const user = await request(app)
      .post(api + '/users')
      .set('Authorization', admin.bearer)
      .send({
        name: 'Fixture operator',
        email: randomUUID() + '@example.test',
        password: randomUUID(),
        roleIds: [String(role._id)],
      })
      .expect(201);
    const id = user.body.data.id;
    await request(app)
      .patch(api + '/users/' + id)
      .set('Authorization', admin.bearer)
      .send({ isActive: false })
      .expect(200);
    expect((await User.findById(id).orFail()).isActive).toBe(false);
    const events = await AuditLog.find({ entityId: id, actorId: admin.id }).sort({ _id: 1 }).lean();
    expect(events.map((e) => e.action)).toEqual(['user.create', 'user.update']);
    expect(JSON.stringify(events)).not.toMatch(/"(?:password|passwordHash|tokenHash)"\s*:/i);
  });
  it('[B] S01.2/5 a delegated creator cannot provision a system administrator', async () => {
    const operator = await person(['users.create']);
    const email = randomUUID() + '@example.test';
    const result = await request(app)
      .post(api + '/users')
      .set('Authorization', operator.bearer)
      .send({ name: 'Fictional delegate', email, password: randomUUID(), roleIds: [admin.role] });
    expect({
      status: result.status,
      accounts: await User.countDocuments({ email }),
      writes: await AuditLog.countDocuments({ actorId: operator.id, action: 'user.create' }),
    }).toEqual({ status: 403, accounts: 0, writes: 0 });
  });
  it.each(['self', 'peer'])(
    '[B] S01.3/4 restricts delegated assignment above own authority to %s',
    async (who) => {
      const operator = await person(['users.update']);
      const target = who === 'self' ? operator : await person('Storekeeper');
      const higher = await Role.findOne({ name: 'Owner / Manager' }).orFail();
      const result = await patch(operator, target, { roleIds: [String(higher._id)] });
      const saved = await User.findById(target.id).orFail();
      expect({
        status: result.status,
        unchanged: saved.roleIds.map(String).join() === target.role,
        writes: await AuditLog.countDocuments({ actorId: operator.id, action: 'user.update' }),
      }).toEqual({ status: 403, unchanged: true, writes: 0 });
    },
  );
  it('[B] S01.2 restricts wildcard delegation through an existing custom role', async () => {
    const operator = await person(['roles.update']);
    const target = await person(['inventory.balances.read']);
    const res = await request(app)
      .patch(api + '/roles/' + target.role)
      .set('Authorization', operator.bearer)
      .send({ permissions: ['*'] });
    const role = await Role.findById(target.role).orFail();
    expect({
      status: res.status,
      permissions: role.permissions,
      writes: await AuditLog.countDocuments({ actorId: operator.id, action: 'role.update' }),
    }).toEqual({ status: 403, permissions: ['inventory.balances.read'], writes: 0 });
  });
  it('[B] S01.7/8 ordinary readers and generic purchasing grants are denied without success events', async () => {
    const reader = await person('Viewer / Auditor');
    await patch(reader, admin, { isActive: false }).expect(403);
    const role = await person(['roles.create']);
    await request(app)
      .post(api + '/roles')
      .set('Authorization', role.bearer)
      .send({ name: randomUUID(), permissions: ['purchasing.orders.approve'] })
      .expect(403);
    expect(
      await AuditLog.countDocuments({
        actorId: { $in: [reader.id, role.id] },
        action: { $in: ['user.update', 'role.create'] },
      }),
    ).toBe(0);
    expect((await User.findById(admin.id).orFail()).isActive).toBe(true);
  });
});

const logout = (cookie: string) =>
  request(app)
    .post(auth + '/logout')
    .set('Cookie', cookie);
function rotated(response: request.Response) {
  const cookie = (response.headers['set-cookie']?.[0] as string | undefined)?.split(';')[0];
  if (!cookie || !response.body.data.accessToken) throw Error('Missing replacement session');
  return { cookie, bearer: 'Bearer ' + response.body.data.accessToken };
}

describe('S02 session boundaries', () => {
  it('logout with a verified predecessor cookie ends only its current successor and audits once', async () => {
    const actor = await person('Storekeeper');
    const initial = await Session.findOne({ userId: actor.id }).orFail();
    expect(initial.familyId).toBeUndefined();
    const other = await login(actor.account);
    const first = rotated(await refresh(actor.cookie).expect(200));
    const latest = rotated(await refresh(first.cookie).expect(200));
    await me(latest.bearer).expect(200);
    await logout(actor.cookie).expect(204);
    await me(latest.bearer).expect(401);
    await refresh(latest.cookie).expect(401);
    await refresh(first.cookie).expect(401);
    await logout(first.cookie).expect(204);
    await logout(latest.cookie).expect(204);
    const family = await Session.find({ userId: actor.id, familyId: initial._id }).sort({ _id: 1 });
    expect(family).toHaveLength(2);
    expect(family.every((row) => row.revokedAt)).toBe(true);
    const events = await AuditLog.find({ actorId: actor.id, action: 'auth.logout' });
    expect(events.map((row) => String(row.entityId))).toEqual([String(family[1]!._id)]);
    await me(other.bearer).expect(200);
    await refresh(other.cookie).expect(200);
  });

  it('simultaneous logout and refresh leave no valid session from that login', async () => {
    const actor = await person('Storekeeper');
    const [rotation] = await Promise.all([refresh(actor.cookie), logout(actor.cookie).expect(204)]);
    expect([200, 401]).toContain(rotation.status);
    await me(actor.bearer).expect(401);
    await refresh(actor.cookie).expect(401);
    if (rotation.status === 200) {
      const next = rotated(rotation);
      await me(next.bearer).expect(401);
      await refresh(next.cookie).expect(401);
    }
    expect(await Session.countDocuments({ userId: actor.id, revokedAt: null })).toBe(0);
    expect(await AuditLog.countDocuments({ actorId: actor.id, action: 'auth.logout' })).toBe(1);
    await me((await login(actor.account)).bearer).expect(200);
  });

  it('requires a matching predecessor hash and rolls back successor logout if audit fails', async () => {
    const actor = await person('Storekeeper');
    const first = await Session.findOne({ userId: actor.id }).select('+tokenHash').orFail();
    const next = rotated(await refresh(actor.cookie).expect(200));
    await Session.updateOne({ _id: first._id }, { tokenHash: '0'.repeat(64) });
    await logout(actor.cookie).expect(204);
    await me(next.bearer).expect(200);
    await Session.updateOne({ _id: first._id }, { tokenHash: first.tokenHash });
    const failure = vi
      .spyOn(AuditLog, 'create')
      .mockRejectedValueOnce(new Error('audit unavailable'));
    try {
      await logout(actor.cookie).expect(500);
      expect(failure).toHaveBeenCalledOnce();
    } finally {
      failure.mockRestore();
    }
    await me(next.bearer).expect(200);
    expect(await AuditLog.countDocuments({ actorId: actor.id, action: 'auth.logout' })).toBe(0);
    await logout(actor.cookie).expect(204);
    await me(next.bearer).expect(401);
  });
  it('rejects a foreign, expired or missing stored session without disclosing its state', async () => {
    const actor = await person('Storekeeper');
    const row = await Session.findOne({ userId: actor.id }).orFail();
    await Session.updateOne({ _id: row._id }, { userId: admin.id });
    const foreign = await me(actor.bearer).expect(401);
    await refresh(actor.cookie).expect(401);
    await Session.updateOne({ _id: row._id }, { userId: actor.id, expiresAt: new Date(0) });
    const expired = await me(actor.bearer).expect(401);
    await refresh(actor.cookie).expect(401);
    await Session.deleteOne({ _id: row._id });
    const missing = await me(actor.bearer).expect(401);
    for (const response of [foreign, expired, missing]) {
      expect(response.body.error.message).toBe('Access token is invalid or expired');
      expect(JSON.stringify(response.body)).not.toContain(actor.id);
    }
  });

  it('only one concurrent rotation succeeds and only its new session can read', async () => {
    const actor = await person('Storekeeper');
    const results = await Promise.all([refresh(actor.cookie), refresh(actor.cookie)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    await me(actor.bearer).expect(401);
    await refresh(actor.cookie).expect(401);
    await me('Bearer ' + results.find((r) => r.status === 200)!.body.data.accessToken).expect(200);
    expect(await Session.countDocuments({ userId: actor.id, revokedAt: null })).toBe(1);
    expect(await AuditLog.countDocuments({ actorId: actor.id, action: 'auth.refresh' })).toBe(1);
  });

  it.each(['reset', 'deactivate'])(
    'cannot retain a racing refresh after administrative %s',
    async (event) => {
      const actor = await person('Storekeeper');
      const password = event === 'reset' ? randomUUID() : actor.account.password;
      const [rotation] = await Promise.all([
        refresh(actor.cookie),
        patch(admin, actor, event === 'reset' ? { password } : { isActive: false }).expect(200),
      ]);
      expect([200, 401]).toContain(rotation.status);
      expect(await Session.countDocuments({ userId: actor.id, revokedAt: null })).toBe(0);
      if (event === 'deactivate') await patch(admin, actor, { isActive: true }).expect(200);
      await me(actor.bearer).expect(401);
      await refresh(actor.cookie).expect(401);
      if (rotation.status === 200) {
        await me('Bearer ' + rotation.body.data.accessToken).expect(401);
        const replacement = (rotation.headers['set-cookie']?.[0] as string | undefined)?.split(
          ';',
        )[0];
        if (!replacement) throw new Error('Missing replacement cookie');
        await refresh(replacement).expect(401);
      }
      await me((await login({ ...actor.account, password })).bearer).expect(200);
    },
  );

  it('rolls back the account edit and all revocations when its audit fails', async () => {
    const actor = await person('Storekeeper');
    const other = await login(actor.account);
    const failure = vi
      .spyOn(AuditLog, 'create')
      .mockRejectedValueOnce(new Error('audit unavailable'));
    try {
      await patch(admin, actor, { isActive: false }).expect(500);
      expect(failure).toHaveBeenCalledOnce();
    } finally {
      failure.mockRestore();
    }
    expect(await Session.countDocuments({ userId: actor.id, revokedAt: null })).toBe(2);
    expect(await AuditLog.countDocuments({ action: 'user.update', entityId: actor.id })).toBe(0);
    await me(actor.bearer).expect(200);
    await refresh(other.cookie).expect(200);
  });

  it('[C] logout revokes one refresh session while a second device stays usable', async () => {
    const actor = await person('Storekeeper');
    const other = await login(actor.account);
    expect((await me(actor.bearer).expect(200)).body.data.id).toBe(actor.id);
    await request(app)
      .post(auth + '/logout')
      .set('Cookie', actor.cookie)
      .expect(204);
    await refresh(actor.cookie).expect(401);
    await refresh(actor.cookie).expect(401);
    await refresh('ims_refresh=' + randomUUID()).expect(401);
    await me(other.bearer).expect(200);
    await refresh(other.cookie).expect(200);
    expect(await AuditLog.countDocuments({ actorId: actor.id, action: 'auth.logout' })).toBe(1);
  });
  it('[B] a logged-out bearer cannot continue ordinary authenticated reads', async () => {
    const actor = await person('Storekeeper');
    await request(app)
      .post(auth + '/logout')
      .set('Cookie', actor.cookie)
      .expect(204);
    expect(await Session.countDocuments({ userId: actor.id, revokedAt: null })).toBe(0);
    expect((await me(actor.bearer)).status).toBe(401);
  });
  it('[B] rotation invalidates the old bearer as well as the old refresh cookie', async () => {
    const actor = await person('Storekeeper');
    const next = await refresh(actor.cookie).expect(200);
    await refresh(actor.cookie).expect(401);
    await me('Bearer ' + next.body.data.accessToken).expect(200);
    expect((await me(actor.bearer)).status).toBe(401);
  });
  it('[C] access expires independently while a still-live session can refresh', async () => {
    const actor = await person('Storekeeper');
    await me(actor.bearer).expect(200);
    await me(expiredTestBearer(actor.bearer)).expect(401);
    expect(await Session.countDocuments({ userId: actor.id, revokedAt: null })).toBe(1);
    await refresh(actor.cookie).expect(200);
  });
  it.each(['reset', 'disable and re-enable'])(
    '[B] prior sessions cannot resume after administrative %s',
    async (event) => {
      const actor = await person('Storekeeper');
      const other = await login(actor.account);
      if (event === 'reset') {
        const password = randomUUID();
        await patch(admin, actor, { password }).expect(200);
        await request(app)
          .post(auth + '/login')
          .send(actor.account)
          .expect(401);
        await me((await login({ ...actor.account, password })).bearer).expect(200);
      } else {
        await patch(admin, actor, { isActive: false }).expect(200);
        await me(actor.bearer).expect(401);
        await patch(admin, actor, { isActive: true }).expect(200);
      }
      const responses = [];
      for (const previous of [actor, other])
        responses.push([
          (await me(previous.bearer)).status,
          (await refresh(previous.cookie)).status,
        ]);
      expect(responses).toEqual([
        [401, 401],
        [401, 401],
      ]);
    },
  );
});
it('[C] S02 retains sessions after an authorized own-password edit', async () => {
  const operator = await person(['users.update']);
  await patch(operator, operator, { password: randomUUID() }).expect(200);
  const event = await AuditLog.findOne({ action: 'user.update', entityId: operator.id }).lean();
  expect(event?.metadata).toMatchObject({ passwordChanged: true });
  // The owner retained this behavior separately from administrative resets.
  expect([(await me(operator.bearer)).status, (await refresh(operator.cookie)).status]).toEqual([
    200, 200,
  ]);
});

describe('S03 financial visibility', () => {
  const inv = api + '/inventory';
  const get = (actor: Identity, path: string) =>
    request(app)
      .get(inv + path)
      .set('Authorization', actor.bearer);
  let store: Identity, supervisor: Identity, manager: Identity, finance: Identity;
  let itemId: string, locationId: string;
  const valuation = () => '/valuation?asAt=' + encodeURIComponent(new Date().toISOString());
  beforeAll(async () => {
    store = await person('Storekeeper');
    supervisor = await person('Workshop Supervisor');
    manager = await person('Owner / Manager');
    finance = await person('Accountant');
    const item = await Item.create({
      name: 'Fictional display stock',
      sku: randomUUID(),
      type: 'TRADING_GOOD',
      baseUnit: 'PCS',
    });
    const site = await Location.create({
      code: randomUUID(),
      name: 'Test store',
      type: 'WAREHOUSE',
    });
    itemId = String(item._id);
    locationId = String(site._id);
    await postOpeningStock({
      postedBy: admin.id,
      itemId,
      locationId,
      quantity: '2',
      unitCost: 5210,
      sourceDoc: { type: 'TEST', id: randomUUID(), number: randomUUID() },
      idempotencyKey: randomUUID(),
    });
  });
  it('keeps on-hand quantity available without disclosing valuation to a balance reader', async () => {
    const observer = await person(['inventory.balances.read']);
    await get(observer, valuation()).expect(403);
    const rows = (await get(observer, '/balances').expect(200)).body.data;
    expect(rows).toMatchObject([{ onHand: { $numberDecimal: '2' } }]);
    expect(rows[0]).not.toHaveProperty('value');
  });
  it('separates valuation and copies and rechecks both grants against the same token', async () => {
    const path = '/balances/export?limit=1&locationId=' + locationId;
    for (const actor of [
      admin,
      store,
      finance,
      await person(['sales.pricing.resolve']),
      await person(['inventory.balances.export']),
    ])
      await get(actor, path).expect(403);
    const actor = await person(['inventory.balances.read', 'inventory.valuation.read']);
    await get(actor, path).expect(403);
    await Role.updateOne(
      { _id: actor.role },
      { $addToSet: { permissions: 'inventory.balances.export' } },
    );
    expect((await get(actor, path).expect(200)).body.data[0].value).toBe(10420);
    await Role.updateOne(
      { _id: actor.role },
      { $pull: { permissions: 'inventory.valuation.read' } },
    );
    for (const url of [path, '/balances?q=fictional', '/balances?locationId=' + locationId]) {
      const row = (await get(actor, url).expect(200)).body.data[0];
      expect(row.onHand.$numberDecimal).toBe('2');
      expect(row).not.toHaveProperty('value');
    }
    await get(actor, valuation()).expect(403);
    await Role.updateOne(
      { _id: actor.role },
      { $pull: { permissions: 'inventory.balances.export' } },
    );
    await get(actor, path).expect(403);
    await Session.updateMany({ userId: actor.id }, { $set: { revokedAt: new Date() } });
    await get(actor, '/balances').expect(401);
  });
  it('separates quantity visibility, historical valuation and detailed FIFO costs', async () => {
    for (const actor of [store, supervisor, manager]) {
      const rows = (await get(actor, '/balances').expect(200)).body.data;
      expect(rows).toMatchObject([{ onHand: { $numberDecimal: '2' } }]);
      expect(rows[0]).not.toHaveProperty('value');
      await get(actor, valuation()).expect(403);
    }
    const layers = '/items/' + itemId + '/layers?locationId=' + locationId;
    await get(supervisor, layers).expect(403);
    const valuationOnly = await person([
      'inventory.layers.read',
      'inventory.movements.read',
      'inventory.valuation.read',
    ]);
    for (const actor of [store, manager, admin, valuationOnly]) {
      const layer = await get(actor, layers).expect(200);
      expect(layer.body.data[0].remainingQty.$numberDecimal).toBe('2');
      expect(layer.text).not.toMatch(/"\w*(?:[Cc]ost|Value)\w*":/);
      const movement = await get(actor, '/items/' + itemId + '/movements').expect(200);
      expect(movement.body.data[0].quantity.$numberDecimal).toBe('2');
      expect(movement.text).not.toMatch(/"\w*[Cc]ost\w*":/);
    }
    const detailed = await person([
      'inventory.layers.read',
      'inventory.movements.read',
      'inventory.costs.read',
    ]);
    expect((await get(detailed, layers).expect(200)).body.data).toMatchObject([
      { unitCost: 5210, remainingValue: 10420 },
    ]);
    expect(
      (await get(detailed, '/items/' + itemId + '/movements').expect(200)).body.data,
    ).toMatchObject([{ totalCost: 10420 }]);
  });
  it('requires explicit valuation even for system administration and keeps posted cents exact', async () => {
    await get(admin, valuation()).expect(403);
    expect((await get(admin, '/balances').expect(200)).body.data[0]).not.toHaveProperty('value');
    const authorized = await person(['inventory.balances.read', 'inventory.valuation.read']);
    const balances = await get(authorized, '/balances').expect(200);
    expect(balances.headers['cache-control']).toContain('no-store');
    expect(balances.body.data).toMatchObject([{ value: 10420, onHand: { $numberDecimal: '2' } }]);
    for (const actor of [finance, authorized]) {
      expect((await get(actor, valuation()).expect(200)).body.data).toMatchObject([
        { itemId, locationId, value: 10420, quantity: '2' },
      ]);
    }
  });
  it('protects amounts in counts and requests without restricting authorized entry', async () => {
    const body = { itemId, locationId };
    const created = await request(app)
      .post(inv + '/adjustments')
      .set('Authorization', admin.bearer)
      .send({
        ...body,
        direction: 'IN',
        reason: 'Fixture correction',
        quantity: '1',
        unitCost: 12345,
        sourceDoc: { type: 'TEST', id: randomUUID(), number: randomUUID() },
      })
      .expect(201);
    const frozen = await request(app)
      .post(inv + '/counts')
      .set('Authorization', admin.bearer)
      .send(body)
      .expect(201);
    const count = '/counts/' + frozen.body.data.id;
    await request(app)
      .patch(inv + count + '/entry')
      .set('Authorization', admin.bearer)
      .send({ countedQuantity: '3', inboundUnitCost: 12345, reason: 'Found a fictional piece' })
      .expect(200);
    const action = '/requests/' + created.body.data.id;
    const detailed = await person([
      'inventory.counts.read',
      'inventory.requests.read',
      'inventory.costs.read',
    ]);
    expect(created.body.data.payload).not.toHaveProperty('unitCost');
    expect(frozen.body.data).not.toHaveProperty('bookValue');
    for (const path of [action, count, '/requests', '/counts']) {
      const rows = await get(store, path).expect(200);
      expect(rows.text).not.toMatch(/unitCost|bookValue|inboundUnitCost/);
    }
    expect((await get(detailed, action).expect(200)).body.data.payload.unitCost).toBe(12345);
    expect((await get(detailed, count).expect(200)).body.data).toMatchObject({
      bookValue: 10420,
      inboundUnitCost: 12345,
    });
    for (const path of [action, count]) await get(supervisor, path).expect(403);
  });
  it('[B] stock and administrative roles alone cannot read or export purchase documents', async () => {
    for (const group of ['/purchase-orders', '/goods-received-notes']) {
      const url = api + group + '/' + new Types.ObjectId();
      for (const actor of [store, supervisor, admin]) {
        await request(app).get(url).set('Authorization', actor.bearer).expect(403);
        await request(app)
          .post(url + '/export')
          .set('Authorization', actor.bearer)
          .send({})
          .expect(403);
      }
    }
  });
});
