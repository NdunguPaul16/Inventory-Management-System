import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { AuditLog } from '../src/modules/audit/model.js';
import { serializeAuditDetail } from '../src/modules/audit/serialize.js';
import { Role } from '../src/modules/roles/model.js';
import { seedDefaultRoles } from '../src/modules/roles/service.js';
import { User } from '../src/modules/users/model.js';
import { hashPassword } from '../src/modules/users/service.js';
import { createTestApp } from './helpers.js';

const app = createTestApp();
const users = '/api/v1/users',
  roles = '/api/v1/roles';
const ownerKey = 'INVENTORY_BUSINESS_OWNER_ID';
const managerRights = [
  'users.create',
  'users.update',
  'roles.create',
  'roles.update',
  'users.read',
  'roles.read',
  'dashboard.read',
];
const profile = () => ({
  name: 'Fictional staff',
  email: randomUUID() + '@example.test',
  password: randomUUID(),
});
const custom = async (permissions: string[]) =>
  String((await Role.create({ name: randomUUID(), permissions }))._id);
const system = async (name: string) =>
  String((await Role.findOne({ isSystem: true, name }).orFail())._id);
async function person(...roleIds: string[]) {
  const { name, email, password } = profile();
  const user = await User.create({
    name,
    email,
    passwordHash: await hashPassword(password),
    roleIds,
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password }).expect(200);
  return { id: String(user._id), token: 'Bearer ' + res.body.data.accessToken };
}
type Person = Awaited<ReturnType<typeof person>>;
const create = (a: Person, ...roleIds: string[]) =>
  request(app)
    .post(users)
    .set('Authorization', a.token)
    .send({ ...profile(), roleIds });
const patch = (a: Person, id: string, body: object) =>
  request(app)
    .patch(users + '/' + id)
    .set('Authorization', a.token)
    .send(body);
const role = (a: Person, permissions: string[]) =>
  request(app).post(roles).set('Authorization', a.token).send({ name: randomUUID(), permissions });
const edit = (a: Person, id: string, permissions: string[]) =>
  request(app)
    .patch(roles + '/' + id)
    .set('Authorization', a.token)
    .send({ permissions });
const allowance = (a: Person, id: string, permissions: string[]) =>
  request(app)
    .put(users + '/' + id + '/delegation')
    .set('Authorization', a.token)
    .send({ permissions });
let owner: Person,
  admin: Person,
  manager: Person,
  adminRole: string,
  staff: string,
  reader: string,
  writer: string,
  managerRole: string;
beforeAll(async () => {
  await seedDefaultRoles();
  adminRole = await system('Admin');
  staff = await system('Storekeeper');
  owner = await person(adminRole);
  admin = await person(adminRole);
  vi.stubEnv(ownerKey, owner.id);
  managerRole = (await role(owner, managerRights).expect(201)).body.data.id;
  manager = await person(managerRole);
  reader = await custom(['users.read']);
  writer = await custom(['users.update']);
  await allowance(owner, manager.id, ['users.read', 'users.update']).expect(200);
});
afterAll(() => {
  vi.unstubAllEnvs();
});

it('[B] owner appoints an administrator and a manager, reviews changes and withdraws the exact allowance', async () => {
  const target = (await create(owner, adminRole).expect(201)).body.data;
  expect(target.permissions).toEqual(['*']);
  const delegate = await person(staff);
  await patch(owner, delegate.id, { roleIds: [managerRole] }).expect(200);
  await create(delegate, reader).expect(403);
  await allowance(owner, delegate.id, ['users.read']).expect(200);
  await create(delegate, reader).expect(201);
  await allowance(owner, delegate.id, ['users.update']).expect(200);
  await create(delegate, reader).expect(403);
  await create(delegate, writer).expect(201);
  await allowance(owner, delegate.id, []).expect(200);
  await create(delegate, writer).expect(403);
  expect((await User.findById(delegate.id).lean())?.delegation).toBeUndefined();
  const changes = await AuditLog.find({
    actorId: owner.id,
    entityId: delegate.id,
    action: /^user\.delegation/,
  })
    .sort({ _id: 1 })
    .lean();
  expect(changes.map(serializeAuditDetail)).toMatchObject([
    {
      action: 'user.delegation.grant',
      before: { permissions: [] },
      after: { permissions: ['users.read'] },
    },
    {
      action: 'user.delegation.grant',
      before: { permissions: ['users.read'] },
      after: { permissions: ['users.update'] },
    },
    {
      action: 'user.delegation.revoke',
      before: { permissions: ['users.update'] },
      after: { permissions: [] },
    },
  ]);
  const directory = await request(app).get(users).set('Authorization', admin.token).expect(200);
  expect(directory.body.data.every((u: object) => !('delegation' in u))).toBe(true);
});
it('[B] manager may grant exact held duties across multiple roles but recipients cannot delegate again', async () => {
  const target = await person(staff);
  await patch(manager, target.id, { roleIds: [reader, writer] }).expect(200);
  await patch(target, (await person(staff)).id, { roleIds: [reader] }).expect(403);
  await allowance(target, manager.id, []).expect(403);
  expect(
    await AuditLog.countDocuments({
      actorId: manager.id,
      entityId: target.id,
      action: 'user.update',
    }),
  ).toBe(1);
  const created = await role(manager, ['users.read']).expect(201);
  const id = created.body.data.id;
  await edit(manager, id, ['users.update']).expect(200);
  await create(manager, id).expect(201);
  await edit(manager, id, ['users.read']).expect(403);
});
it('[B] manager cannot exceed the ceiling even with an additional personal permission', async () => {
  const above = await custom(['roles.read']);
  const mixed = await custom(['users.read', 'roles.read']);
  const target = await person(staff);
  await create(manager, reader, above).expect(403);
  await create(manager, mixed).expect(403);
  await create(manager, adminRole).expect(403);
  await patch(manager, target.id, { roleIds: [reader, mixed] }).expect(403);
  await patch(manager, target.id, { roleIds: [writer], password: randomUUID() }).expect(403);
  await edit(manager, reader, ['roles.read']).expect(403);
  await role(manager, ['roles.read']).expect(403);
  expect((await User.findById(target.id).orFail()).roleIds.map(String)).toEqual([staff]);
  expect(await AuditLog.countDocuments({ actorId: manager.id, entityId: target.id })).toBe(0);
});
it('[B] only the owner can control allowances and no ordinary channel can inject one', async () => {
  const target = await person(managerRole);
  await allowance(manager, manager.id, ['roles.update']).expect(403);
  await allowance(manager, target.id, ['users.read']).expect(403);
  await allowance(admin, manager.id, []).expect(403);
  await allowance(owner, owner.id, ['users.update']).expect(403);
  await allowance(owner, admin.id, ['users.read']).expect(403);
  await allowance(owner, target.id, ['inventory.valuation.read']).expect(403);
  await allowance(owner, target.id, ['users.read', 'users.read']).expect(400);
  await patch(admin, target.id, {
    delegation: { ownerId: admin.id, permissions: ['users.read'] },
  }).expect(400);
  expect((await User.findById(target.id).orFail()).delegation).toBeUndefined();
});
it.each(['*', 'roles.*', 'users.*', 'users.future', 'purchasing.orders.approve'])(
  '[B] rejects %s in both role and allowance writes',
  async (key) => {
    for (const actor of [owner, admin, manager]) await role(actor, [key]).expect(403);
    await allowance(owner, manager.id, [key]).expect(403);
    await create(admin, await custom([key])).expect(403);
  },
);
it.each(['Accountant', 'Owner / Manager', 'Storekeeper', 'Workshop Supervisor'])(
  '[B] %s has no implicit delegation, alone or combined with an ordinary editor',
  async (name) => {
    const business = await system(name);
    const actor = await person(business);
    await create(actor, reader).expect(403);
    await User.updateOne(
      { _id: actor.id },
      { $push: { roleIds: await custom(['users.create', 'users.update', 'roles.update']) } },
    );
    await create(actor, reader).expect(403);
    await patch(actor, actor.id, { roleIds: [adminRole] }).expect(403);
    await edit(actor, reader, ['users.update']).expect(403);
  },
);
it('[B] direct attempts to change protected people and their roles leave no success evidence', async () => {
  const shared = await custom(['dashboard.read']);
  const privileged = await person(shared, writer);
  for (const target of [owner, manager, privileged, await person(adminRole)]) {
    const original = await User.findById(target.id).select('+passwordHash').lean();
    for (const actor of [manager, admin]) {
      if (actor.id === target.id) continue;
      for (const body of [
        { name: 'New identity' },
        { password: randomUUID() },
        { isActive: false },
        { roleIds: [staff] },
      ])
        await patch(actor, target.id, body).expect(403);
      expect(
        await AuditLog.countDocuments({
          actorId: actor.id,
          entityId: target.id,
          action: 'user.update',
        }),
      ).toBe(0);
    }
    expect(await User.findById(target.id).select('+passwordHash').lean()).toEqual(original);
  }
  await edit(admin, shared, ['inventory.items.read']).expect(403);
  await edit(manager, managerRole, ['users.read']).expect(403);
  await patch(manager, manager.id, { roleIds: [adminRole] }).expect(403);
  await patch(owner, owner.id, { isActive: false }).expect(403);
  await patch(owner, owner.id, { roleIds: [staff] }).expect(403);
});
it('[C] ordinary Admin still manages ordinary roles and profiles without promoting people', async () => {
  const id = (await role(admin, ['inventory.balances.read']).expect(201)).body.data.id;
  const target = (await create(admin, id).expect(201)).body.data.id;
  await edit(admin, id, ['inventory.balances.read', 'inventory.items.read']).expect(200);
  await patch(admin, target, { name: 'Updated fixture', roleIds: [staff], isActive: false }).expect(
    200,
  );
  await patch(admin, target, { isActive: true }).expect(200);
  await patch(admin, target, { roleIds: [reader] }).expect(403);
  await patch(admin, target, { roleIds: [await system('Owner / Manager')] }).expect(403);
  await edit(admin, id, ['users.read']).expect(403);
  await create(admin, adminRole).expect(403);
  await role(admin, ['users.update']).expect(403);
});
it('[B] a role label or wildcard alone cannot confer owner or manager authority', async () => {
  const fake = await Role.create({ name: 'Admin Manager', permissions: ['*'] });
  const actor = await person(String(fake._id));
  await create(actor, adminRole).expect(403);
  await allowance(actor, manager.id, []).expect(403);
  await patch(actor, owner.id, { password: randomUUID() }).expect(403);
  const purchasing = await custom(['purchasing.orders.approve']);
  const reviewer = await person(purchasing);
  await patch(actor, reviewer.id, { isActive: false }).expect(403);
  await edit(actor, purchasing, ['dashboard.read']).expect(403);
  await role(actor, ['inventory.items.read']).expect(403);
});
it('[B] invalid owner binding, stale personal rights and malformed allowances fail closed', async () => {
  try {
    for (const value of [undefined, 'invalid', String(new Types.ObjectId())]) {
      vi.stubEnv(ownerKey, value);
      await create(owner, adminRole).expect(403);
      await create(manager, reader).expect(403);
    }
  } finally {
    vi.stubEnv(ownerKey, owner.id);
  }
  const own = await custom(managerRights);
  const delegate = await person(own);
  await allowance(owner, delegate.id, ['users.read']).expect(200);
  await Role.updateOne({ _id: own }, { $pull: { permissions: 'users.read' } });
  await create(delegate, reader).expect(403);
  await User.updateOne({ _id: delegate.id }, { $set: { 'delegation.permissions': ['*'] } });
  await create(delegate, reader).expect(403);
});
it('[B] malformed stored allowance cannot be silently cast into a valid list', async () => {
  const delegate = await person(managerRole);
  await User.collection.updateOne(
    { _id: new Types.ObjectId(delegate.id) },
    { $set: { 'delegation.ownerId': owner.id, 'delegation.permissions': 'users.read' } },
  );
  await create(delegate, reader).expect(403);
});
it('[B] an audit failure rolls back the allowance, including indirect future grants', async () => {
  const delegate = await person(managerRole);
  const previous = await AuditLog.find({ entityId: delegate.id }).lean();
  expect(previous.map((e) => e.action)).toEqual(['auth.login']);
  const fail = vi
    .spyOn(AuditLog, 'create')
    .mockRejectedValueOnce(new Error('Fictional audit interruption'));
  try {
    await allowance(owner, delegate.id, ['users.read']).expect(500);
  } finally {
    fail.mockRestore();
  }
  await create(delegate, reader).expect(403);
  expect((await User.findById(delegate.id).orFail()).delegation).toBeUndefined();
  expect(await AuditLog.find({ entityId: delegate.id }).lean()).toEqual(previous);
});
it('[B] manager permissions can span several roles but an allowance cannot follow its issuer or survive revocation', async () => {
  const actor = await person(
    await custom(['users.create', 'roles.create']),
    await custom(['dashboard.read', 'users.read']),
  );
  await allowance(owner, actor.id, ['users.read', 'dashboard.read']).expect(200);
  await create(actor, reader).expect(201);
  const business = await custom(['dashboard.read']);
  await create(actor, business).expect(201);
  await User.updateOne({ _id: owner.id }, { $set: { isActive: false } });
  try {
    await create(actor, reader).expect(403);
  } finally {
    await User.updateOne({ _id: owner.id }, { $set: { isActive: true } });
  }
  await allowance(owner, actor.id, []).expect(200);
  await create(actor, business).expect(403);
  await role(actor, ['users.read']).expect(403);
});

it('[B] no grant can be applied by editing a shared role of a protected person', async () => {
  const common = await custom(['dashboard.read']);
  const delegated = await person(managerRole, common);
  await allowance(owner, delegated.id, ['users.read', 'dashboard.read']).expect(200);
  await edit(admin, common, ['inventory.balances.read']).expect(403);
  await edit(delegated, common, ['users.read']).expect(403);
  await patch(admin, delegated.id, { isActive: false }).expect(403);
  await patch(owner, delegated.id, { roleIds: [staff] }).expect(403);
  await allowance(owner, delegated.id, []).expect(200);
  await patch(owner, delegated.id, { roleIds: [staff] }).expect(200);
  expect((await Role.findById(common).orFail()).permissions).toEqual(['dashboard.read']);
});

it('[B] a valid manager cannot pass on a grant they only hold through a wildcard', async () => {
  const who = await person(await custom(['users.create', 'roles.*']));
  await allowance(owner, who.id, ['roles.read']).expect(403);
  await allowance(owner, who.id, ['users.create']).expect(403);
  await create(who, reader).expect(403);
});

it('[B] withdrawal and a competing grant serialize and the same login cannot grant afterward', async () => {
  const delegate = await person(managerRole);
  await allowance(owner, delegate.id, ['users.read']).expect(200);
  const [change, withdrawal] = await Promise.all([
    create(delegate, reader),
    allowance(owner, delegate.id, []),
  ]);
  expect(withdrawal.status).toBe(200);
  expect([201, 403]).toContain(change.status);
  await create(delegate, reader).expect(403);
  const events = await AuditLog.find({
    $or: [
      { actorId: delegate.id, action: 'user.create' },
      { entityId: delegate.id, action: 'user.delegation.revoke' },
    ],
  })
    .sort({ _id: 1 })
    .lean();
  expect(events.map((e) => e.action)).toEqual(
    change.status === 201 ? ['user.create', 'user.delegation.revoke'] : ['user.delegation.revoke'],
  );
});
it('protects valuation and copying from ordinary role changes and implicit system grants', async () => {
  const ordinary = await custom(['inventory.balances.read']);
  for (const grant of [
    'inventory.valuation.read',
    'inventory.costs.read',
    'inventory.balances.export',
    'reports.close.read',
    'reports.close.stock',
    'reports.close.export',
    'receipts.post',
    'receipts.allocate',
    'receipts.reverse',
  ]) {
    const sensitive = await custom([grant]);
    await role(admin, [grant]).expect(403);
    await edit(admin, ordinary, ['inventory.balances.read', grant]).expect(403);
    await create(admin, ordinary, sensitive).expect(403);
    await create(manager, sensitive).expect(403);
    const target = (await create(owner, ordinary, sensitive).expect(201)).body.data;
    await patch(admin, target.id, { password: randomUUID() }).expect(403);
  }
});
