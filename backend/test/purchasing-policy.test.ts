import { randomUUID } from 'node:crypto';
import { downstreamState } from './order-effects.js';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeAll, beforeEach, it, expect, vi } from 'vitest';
import { accessControls, purchasingDuties, policyBoard } from '@ims/shared';
import { createApp, type AppOptions } from '../src/app.js';
import { silentLogger, unlimitedTestLoginLimiter } from './helpers.js';
import { rehearseOrderStorage } from './order-storage.js';
import { commission } from '../src/modules/purchases/commissioning.js';
import {
  installed,
  policyKey,
  policyStore,
  type Charter,
  type Member,
  type Verification,
} from '../src/modules/purchases/policy.js';
import { orderStorage, inspectOrders } from '../src/modules/purchases/storage.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { serializeAuditDetail } from '../src/modules/audit/serialize.js';
import { User } from '../src/modules/users/model.js';
import { Role } from '../src/modules/roles/model.js';
import { hashPassword } from '../src/modules/users/service.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import { Supplier } from '../src/modules/suppliers/model.js';
import { Item } from '../src/modules/inventory/items/model.js';

const options: AppOptions = {
  logger: silentLogger,
  environment: 'test',
  corsOrigins: [],
  trustedProxyCidrs: [],
  loginLimiter: unlimitedTestLoginLimiter,
  databaseReady: () => true,
  rateLimitReady: () => true,
  auth: { accessTokenSecret: randomUUID(), refreshTokenSecret: randomUUID(), secureCookies: false },
};
const ordinary = createApp(options);
const base = '/api/v1/purchase-orders';
const configuration = base + '/responsibilities';
const enrollment = base + '/enrollment';
const grants = {
  admin: ['*'],
  coordinator: [accessControls.request],
  accessReviewer: [accessControls.review],
  buyer: purchasingDuties.Buyer,
  orderReviewer: purchasingDuties['Independent Reviewer'],
};
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

async function identity(duty: Member['duty'], person: string = randomUUID()) {
  const role = await Role.create({
    name: duty === 'admin' ? 'Admin' : randomUUID(),
    permissions: [...grants[duty]],
    isSystem: duty === 'admin',
  });
  const credentials = { email: randomUUID() + '@example.test', password: randomUUID() };
  const user = await User.create({
    name: 'Sample ' + duty,
    email: credentials.email,
    passwordHash: await hashPassword(credentials.password),
    roleIds: [role._id],
  });
  const member = { account: String(user._id), person, role: String(role._id), duty };
  let cookie = '';
  const login = async () => {
    const r = await request(ordinary).post('/api/v1/auth/login').send(credentials).expect(200);
    cookie = r.headers['set-cookie']![0]!.split(';')[0]!;
    return 'Bearer ' + r.body.data.accessToken;
  };
  const rotate = async () => {
    const r = await request(ordinary)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie)
      .expect(200);
    return 'Bearer ' + r.body.data.accessToken;
  };
  return { member, login, rotate, id: member.account, bearer: await login() };
}
type Actor = Awaited<ReturnType<typeof identity>>;
beforeAll(async () => {
  await rehearseOrderStorage(mongoose.connection.db!);
});
beforeEach(async () => {
  // One database for this file, owned by the authenticated temporary replica.
  const db = mongoose.connection.db!;
  if (
    !/^test_[0-9a-f]{8}$/.test(db.databaseName) ||
    db.client.options.credentials?.username !== 'fixture_runner'
  )
    throw Error('Disposable database required');
  for (const collection of [
    'purchase_orders',
    'purchase_authorities',
    'purchase_order_revisions',
    'audit_logs',
    'users',
    'roles',
    'sessions',
  ])
    await db.collection(collection).deleteMany({});
});
async function fixture() {
  const admin = await identity('admin');
  const coordinator = await identity('coordinator', admin.member.person);
  const reviewer = await identity('accessReviewer');
  const buyer = await identity('buyer');
  const decider = await identity('orderReviewer');
  const actors = [admin, coordinator, reviewer, buyer, decider];
  const depot = await Location.create({
    name: 'Example store',
    code: randomUUID(),
    type: 'WAREHOUSE',
  });
  const site = String(depot._id);
  const data: Charter = {
    mode: 'compact',
    version: 0,
    reference: randomUUID(),
    verifiedAt: iso(-1000),
    until: iso(7200000),
    members: actors.map((a) => a.member),
    sites: [site],
    witness: randomUUID(),
    signatory: randomUUID(),
    ownershipChecked: true,
    separateCredentials: true,
    strongAuthentication: true,
  };
  const factor = vi.fn<Verification['secondFactor']>(async () => true);
  const verifier: Verification = {
    db: mongoose.connection.db!,
    attest: async () => data,
    secondFactor: factor,
  };
  const app = createApp({ ...options, purchasingReview: verifier });
  const get = (actor: Actor, path = configuration) =>
    request(app).get(path).set('Authorization', actor.bearer);
  const post = (actor: Actor, body: object, path = configuration) =>
    request(app).post(path).set('Authorization', actor.bearer).send(body);
  const patch = (actor: Actor, path: string, body: object) =>
    request(app)
      .patch('/api/v1/' + path)
      .set('Authorization', actor.bearer)
      .send(body);
  const refresh = async (actor: Actor) => {
    actor.bearer = await actor.login();
  };
  const prepare = async (
    kind: 'commission' | 'recover' | 'transition' = 'commission',
    version = 0,
  ) => {
    await commission(verifier, kind, version);
    for (const actor of actors) await refresh(actor);
  };
  const proposal = (version = 1) => ({
    action: 'propose',
    version,
    mode: data.mode,
    buyer: actors[3]!.id,
    orderReviewer: actors[4]!.id,
    warehouse: site,
    expiresAt: iso(3600000),
  });
  const activate = async (version = 1) => {
    await post(actors[1]!, proposal(version)).expect(200);
    await post(actors[2]!, { action: 'approve', version: version + 1 }).expect(200);
  };
  const grant = (user: Actor, version = 0, policyVersion = 3) => ({
    action: 'request',
    userId: user.id,
    warehouseId: site,
    version,
    policyVersion,
    duty: user.member.duty === 'buyer' ? 'Buyer' : 'Independent Reviewer',
  });
  const enroll = async (user: Actor, version = 0, policyVersion = 3) => {
    await post(actors[1]!, grant(user, version, policyVersion), enrollment).expect(200);
    await post(
      actors[2]!,
      { action: 'approve', userId: user.id, version: version + 1, policyVersion },
      enrollment,
    ).expect(200);
    await refresh(user);
  };
  const submit = async () => {
    await prepare();
    await activate();
    await enroll(buyer);
    await enroll(decider);
    const s = await Supplier.create({
      name: 'Sample',
      nameKey: randomUUID(),
      supportedCurrencies: ['KES'],
    });
    const item = await Item.create({
      sku: randomUUID(),
      name: 'Example',
      baseUnit: 'PCS',
      type: 'RAW_MATERIAL',
    });
    const draft = {
      supplierId: String(s._id),
      supplierUpdatedAt: s.updatedAt.toISOString(),
      warehouseId: site,
      warehouseUpdatedAt: depot.updatedAt.toISOString(),
      currency: 'KES',
      expectedDate: '2027-06-19',
      lines: [
        {
          itemId: String(item._id),
          itemUpdatedAt: item.updatedAt.toISOString(),
          unit: 'PCS',
          quantity: '2',
          unitPrice: '100',
          discount: '0',
          tax: '0',
        },
      ],
    };
    const created = (
      await post(buyer, { action: 'create', draft, requestId: randomUUID() }, base).expect(201)
    ).body.data.order;
    const path = base + '/' + created.id + '/actions';
    await post(buyer, { action: 'edit', version: 1, draft, requestId: randomUUID() }, path).expect(
      200,
    );
    await post(buyer, { action: 'submit', version: 2, requestId: randomUUID() }, path).expect(200);
    return {
      id: created.id as string,
      path,
      approve: (actor: Actor, version = 3) =>
        post(actor, { action: 'approve', version, requestId: randomUUID() }, path),
    };
  };
  return {
    admin,
    coordinator,
    reviewer,
    buyer,
    decider,
    actors,
    data,
    site,
    verifier,
    factor,
    get,
    post,
    patch,
    prepare,
    proposal,
    activate,
    grant,
    enroll,
    submit,
    refresh,
  };
}

it.each(['standard', 'compact'] as const)(
  'keeps the same order workflow and module permissions under %s',
  async (mode) => {
    const f = await fixture();
    f.data.mode = mode;
    if (mode === 'standard') f.coordinator.member.person = randomUUID();
    const before = await downstreamState();
    const o = await f.submit();
    expect(await downstreamState()).toEqual(before);
    for (const path of ['/inventory/items', '/suppliers', '/users', '/roles']) {
      await f.get(f.admin, '/api/v1' + path).expect(200);
      await f.get(f.buyer, '/api/v1' + path).expect(403);
    }
    await o.approve(f.admin).expect(403);
    await o.approve(f.buyer).expect(403);
    await o.approve(f.decider).expect(200);
    expect(await orderStorage().history.countDocuments({ 'order.id': o.id })).toBe(4);
    expect(await f.verifier.db.collection('stock_movements').countDocuments()).toBe(0);
    expect(await f.verifier.db.collection('cost_layers').countDocuments()).toBe(0);
    expect(await downstreamState()).toEqual(before);
    for (const actor of [f.admin, f.buyer, f.decider]) {
      await f.post(actor, {}, base + '/' + o.id + '/export').expect(403);
      await f.get(actor, base + '/' + o.id + '/history').expect(403);
    }
    const r = await f.get(f.reviewer).expect(200);
    const board = policyBoard.parse(r.body.data);
    expect(board.available && board.state).toBe('active');
  },
);

it('keeps ordinary Standard independent of the review adapter and rejects operational injection', async () => {
  const f = await fixture();
  expect(
    (
      await request(ordinary)
        .get(configuration)
        .set('Authorization', f.coordinator.bearer)
        .expect(200)
    ).body.data,
  ).toEqual({ available: false });
  await request(ordinary)
    .post(configuration)
    .send(f.proposal())
    .set('Authorization', f.coordinator.bearer)
    .expect(403);
  expect(() =>
    createApp({ ...options, environment: 'production', purchasingReview: f.verifier }),
  ).toThrow(/unavailable/);
  await f.get(f.coordinator).expect(403);
  expect(await installed()).toBeNull();
  f.data.mode = 'standard';
  await expect(commission(f.verifier, 'commission', 0)).rejects.toThrow();
  f.coordinator.member.person = randomUUID();
  await f.prepare();
  await f.activate();
  await f.enroll(f.buyer);
  await f.get(f.buyer, base).expect(200);
  await request(ordinary).get(base).set('Authorization', f.buyer.bearer).expect(403);
  await f.post(f.coordinator, { ...f.proposal(3), mode: 'compact' }).expect(403);
  await f.post(f.coordinator, { ...f.proposal(3), mode: 'single' }).expect(400);
  expect(await inspectOrders(f.verifier.db)).toBe('ready');
});

it('rejects missing proof, aliases, unknown identities, conflicts and stale or circular mandates', async () => {
  const f = await fixture();
  for (const change of [
    { ownershipChecked: false },
    { strongAuthentication: false },
    { separateCredentials: false },
    { verifiedAt: iso(-330000) },
    { witness: f.data.signatory },
    { signatory: f.decider.member.person },
    { until: iso(-500) },
    { sites: [f.buyer.id] },
  ]) {
    const v = { ...f.verifier, attest: async () => ({ ...f.data, ...change }) as Charter };
    await expect(commission(v, 'commission', 0)).rejects.toThrow();
  }
  for (const change of [
    { person: f.buyer.member.person.toUpperCase() },
    { account: f.reviewer.id },
    { role: f.reviewer.member.role },
    { person: '' },
    { duty: 'coordinator' },
  ]) {
    const v = {
      ...f.verifier,
      attest: async () => ({
        ...f.data,
        members: [...f.data.members.slice(0, 4), { ...f.decider.member, ...change } as Member],
      }),
    };
    await expect(commission(v, 'commission', 0)).rejects.toThrow();
  }
  await f.verifier.db.collection('purchase_authorities').insertOne({ unknown: true });
  await expect(commission(f.verifier, 'commission', 0)).rejects.toThrow();
  expect(await installed()).toBeNull();
});

it('blocks a wildcard, a second coordinator, self-review, out-of-scope sites and stale decisions', async () => {
  const f = await fixture();
  const stranger = await identity('coordinator');
  await f.prepare();
  for (const actor of [f.admin, f.buyer, f.decider, stranger]) {
    await f.get(actor).expect(403);
    await f.post(actor, f.proposal()).expect(403);
  }
  await f.post(f.reviewer, f.proposal()).expect(403);
  for (const proposal of [
    { warehouse: f.admin.id },
    { buyer: f.coordinator.id },
    { buyer: f.decider.id },
    { orderReviewer: f.reviewer.id },
    { expiresAt: iso(-1) },
    { expiresAt: iso(9500000) },
  ])
    await f.post(f.coordinator, { ...f.proposal(), ...proposal }).expect(403);
  await f.post(f.coordinator, { ...f.proposal(), witness: randomUUID() }).expect(400);
  await f.post(f.coordinator, f.proposal()).expect(200);
  await f.post(f.coordinator, { action: 'approve', version: 2 }).expect(403);
  await f.post(f.reviewer, { action: 'approve', version: 1 }).expect(409);
  await f.post(f.reviewer, { action: 'approve', version: 2 }).expect(200);
  await f.post(f.coordinator, f.grant(f.coordinator), enrollment).expect(403);
  await f.post(f.coordinator, f.grant(f.reviewer), enrollment).expect(403);
  await f
    .post(f.coordinator, { ...f.grant(f.buyer), warehouseId: f.admin.id }, enrollment)
    .expect(403);
  await f.post(f.coordinator, f.grant(f.buyer, 0, 1), enrollment).expect(409);
  await f.post(f.coordinator, f.grant(f.buyer), enrollment).expect(200);
  await f
    .post(
      f.coordinator,
      { action: 'approve', userId: f.buyer.id, version: 1, policyVersion: 3 },
      enrollment,
    )
    .expect(403);
  await f
    .post(f.reviewer, { action: 'approve', userId: f.buyer.id, version: 1 }, enrollment)
    .expect(409);
  expect((await f.get(f.reviewer, enrollment)).body.data).toMatchObject({
    paused: false,
    policyVersion: 3,
    warehouses: [{ id: f.site }],
  });
  await Role.updateOne({ _id: f.coordinator.member.role }, { $set: { permissions: ['*'] } });
  await f.get(f.coordinator).expect(403);
  await f
    .post(
      f.reviewer,
      { action: 'approve', userId: f.buyer.id, version: 1, policyVersion: 3 },
      enrollment,
    )
    .expect(403);
});

it('requires fresh session proof and an independent second factor and rolls back failed audit', async () => {
  const f = await fixture();
  await f.prepare();
  f.factor.mockResolvedValueOnce(false);
  const refreshed = { ...f.coordinator, bearer: await f.coordinator.rotate() };
  await f.post(refreshed, f.proposal()).expect(403);
  expect(f.factor).not.toHaveBeenCalled();
  await f.refresh(f.coordinator);
  await f.post(f.coordinator, f.proposal()).expect(403);
  expect(f.factor).toHaveBeenCalledWith(
    expect.objectContaining({
      version: 1,
      userId: f.coordinator.id,
      command: expect.objectContaining({ action: 'propose' }),
    }),
  );
  await AuditLog.updateMany(
    { actorId: f.coordinator.id, action: 'auth.login' },
    { $set: { at: new Date(Date.now() - 310000) } },
  );
  await f.post(f.coordinator, f.proposal()).expect(403);
  await f.refresh(f.coordinator);
  const fail = vi
    .spyOn(AuditLog, 'create')
    .mockRejectedValueOnce(new Error('fictional audit outage'));
  try {
    await f.post(f.coordinator, f.proposal()).expect(500);
  } finally {
    fail.mockRestore();
  }
  expect(await installed()).toMatchObject({ state: 'prepared', version: 1 });
  await f.post(f.coordinator, f.proposal()).expect(200);
  await f.post(f.reviewer, { action: 'decline', version: 2 }).expect(200);
  await f.post(f.reviewer, { action: 'approve', version: 3 }).expect(403);
  const log = await AuditLog.findOne({ action: 'purchase.policy.commission' }).orFail();
  const detail = serializeAuditDetail(log);
  expect(detail.metadata).toEqual({ version: 1 });
  expect(JSON.stringify([detail, (await f.get(f.reviewer)).body])).not.toContain(
    f.buyer.member.person,
  );
});

it('expires by time alone, invalidates both old sessions and grants on renewal and blocks inactive sites', async () => {
  const f = await fixture();
  await f.prepare();
  await f.post(f.coordinator, { ...f.proposal(), expiresAt: iso(60000) }).expect(200);
  await f.post(f.reviewer, { action: 'approve', version: 2 }).expect(200);
  await f.enroll(f.buyer);
  const future = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 70000);
  try {
    await f.get(f.buyer, base).expect(403);
    expect((await f.get(f.reviewer, enrollment)).body.data.paused).toBe(true);
    await f.post(f.coordinator, f.grant(f.decider), enrollment).expect(403);
    await f.activate(3);
  } finally {
    future.mockRestore();
  }
  await f.get(f.buyer, base).expect(401);
  await f.refresh(f.buyer);
  await f.get(f.buyer, base).expect(403);
  await f.enroll(f.buyer, 3, 5);
  await f.get(f.buyer, base).expect(200);
  await Location.updateOne({ _id: f.site }, { $set: { isActive: false } });
  await f.get(f.buyer, base).expect(403);
  expect(await AuditLog.exists({ action: 'purchase.access.renewed' })).toBeTruthy();
});

it('preserves maker identity across replacement and rejects reuse of old sign-ins or external witnesses', async () => {
  const f = await fixture();
  const o = await f.submit();
  await f.post(f.coordinator, { action: 'suspend', version: 3 }).expect(200);
  const nextBuyer = await identity('buyer');
  const replacement = await identity('orderReviewer', f.buyer.member.person);
  const nextReviewer = await identity('accessReviewer');
  const signatory = f.data.signatory;
  f.actors.splice(3, 2, nextBuyer, replacement);
  f.actors[2] = nextReviewer;
  f.data.members = f.actors.map((a) => a.member);
  f.data.version = 4;
  await expect(commission(f.verifier, 'recover', 4)).rejects.toThrow();
  f.data.reference = randomUUID();
  const owner = nextReviewer.member.person;
  for (const person of [f.buyer.member.person, f.coordinator.member.person, signatory]) {
    nextReviewer.member.person = person;
    f.data.signatory = randomUUID();
    await expect(commission(f.verifier, 'recover', 4)).rejects.toThrow();
  }
  nextReviewer.member.person = owner;
  await f.prepare('recover', 4);
  expect((await User.findById(f.reviewer.id))?.isActive).toBe(false);
  await f.get(f.reviewer).expect(401);
  await f.activate(5);
  await f.enroll(replacement, 0, 7);
  await o.approve(replacement).expect(403);
  await orderStorage().orders.updateOne({ _id: o.id }, { $set: { participants: [nextBuyer.id] } });
  await o.approve(replacement).expect(403);
  await f.post(nextReviewer, { action: 'withdraw', version: 7 }).expect(200);
  f.data.members[3] = f.buyer.member;
  f.data.members[4] = f.decider.member;
  f.data.version = 8;
  f.data.reference = randomUUID();
  await expect(commission(f.verifier, 'recover', 8)).rejects.toThrow();
  expect((await installed())?.bindings).toContainEqual(f.buyer.member);
});

it('denies ordinary identity edits and suspends on emergency deactivation', async () => {
  const f = await fixture();
  await f.prepare();
  await f.activate();
  await f.enroll(f.buyer);
  for (const actor of f.actors) {
    await f.patch(f.admin, 'users/' + actor.id, { password: randomUUID() }).expect(403);
    await f.patch(f.admin, 'users/' + actor.id, { roleIds: [f.admin.member.role] }).expect(403);
  }
  await f.patch(f.admin, 'users/' + f.coordinator.id, { isActive: false }).expect(200);
  expect(await installed()).toMatchObject({ state: 'suspended' });
  await f.get(f.coordinator).expect(401);
  await f.get(f.buyer, base).expect(401);
  await f.patch(f.admin, 'users/' + f.coordinator.id, { isActive: true }).expect(403);
  await f.post(f.reviewer, { action: 'approve', version: 4 }).expect(403);
});

it('serializes two configuration decisions, order approval and emergency withdrawal', async () => {
  const f = await fixture();
  const o = await f.submit();
  const [decision, withdrawal] = await Promise.all([
    o.approve(f.decider),
    f.post(f.reviewer, { action: 'withdraw', version: 3 }),
  ]);
  expect(withdrawal.status).toBe(200);
  expect([200, 401, 403]).toContain(decision.status);
  expect(await orderStorage().history.countDocuments({ 'order.id': o.id, action: 'approve' })).toBe(
    Number(decision.status === 200),
  );
  expect(await installed()).toMatchObject({ state: 'revoked', version: 4 });
  await f.get(f.decider, base).expect(401);
  await f.post(f.coordinator, f.proposal(4)).expect(403);
  await f.refresh(f.decider);
  await o.approve(f.decider).expect(403);
});

it('requires external transition, a fifth person, renewed decisions and consistent storage', async () => {
  const f = await fixture();
  await f.prepare();
  await f.post(f.coordinator, f.proposal()).expect(200);
  const results = await Promise.all(
    ['approve', 'decline'].map((action) => f.post(f.reviewer, { action, version: 2 })),
  );
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  await f.post(f.coordinator, { action: 'withdraw', version: 3 }).expect(200);
  f.data.version = 4;
  f.data.mode = 'standard';
  f.data.reference = randomUUID();
  await expect(commission(f.verifier, 'transition', 4)).rejects.toThrow();
  f.actors[1] = await identity('coordinator');
  f.data.members = f.actors.map((a) => a.member);
  await f.prepare('transition', 4);
  expect(await installed()).toMatchObject({ state: 'prepared', version: 5 });
  await f.post(f.reviewer, { action: 'approve', version: 5 }).expect(403);
  await policyStore().updateOne({ _id: policyKey }, { $set: { version: 99 } });
  await f.get(f.reviewer).expect(403);
  await policyStore().deleteOne({ _id: policyKey });
  await f.get(f.reviewer).expect(403);
});
