// Test-only Compact experiment. Never imported by the API or by a maintenance command.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import mongoose, { type ClientSession } from 'mongoose';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
  accessChange,
  accessControls,
  purchasingDuties,
  poCommand,
  type AccessChange,
} from '@ims/shared';
import { AppError } from '../src/lib/errors.js';
import { authenticateCredentials, authContextForAccessToken } from '../src/modules/auth/service.js';
import { writeAuditLog } from '../src/modules/audit/service.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import { Item } from '../src/modules/inventory/items/model.js';
import { Supplier } from '../src/modules/suppliers/model.js';
import { orderScope, purchasingActor } from '../src/modules/purchases/authority.js';
import { changeAccess } from '../src/modules/purchases/enrollment.js';
import { executeOrder } from '../src/modules/purchases/service.js';
import { endPurchasingSessions, orderStorage } from '../src/modules/purchases/storage.js';
import { Role } from '../src/modules/roles/model.js';
import { fixtureAdminRole } from './system-admin-fixture.js';
import { User } from '../src/modules/users/model.js';
import { getUserWithRoles, hashPassword, updateUser } from '../src/modules/users/service.js';
import { rehearseOrderStorage } from './order-storage.js';

const config = {
  accessTokenSecret: randomUUID(),
  refreshTokenSecret: randomUUID(),
  secureCookies: false,
};
const grants = {
  admin: ['*'],
  request: [accessControls.request],
  review: [accessControls.review],
  buyer: purchasingDuties.Buyer,
  decide: purchasingDuties['Independent Reviewer'],
} as const;
type Seat = keyof typeof grants;
const seats = Object.keys(grants) as Seat[];
type Binding = { account: string; role: string; person: string };
type Roster = Record<Seat, Binding>;
type Policy = {
  _id: string;
  mode: 'compact';
  version: number;
  fence: number;
  site: string;
  roster: Roster;
  owners: Record<string, string>;
  expires: Date;
  delegatedBy: string | null;
};
const policies = () =>
  mongoose.connection.db!.collection<Policy>(orderStorage().authority.collectionName);
const requireSafe = (ok: unknown) => {
  if (!ok) throw AppError.forbidden('Independent authorization required.');
};
const denied = { status: 403 };

// Decorate the real transaction only for this file's scoped prototype commands.
// The original MongoDB transaction, session, retries and every original check still run.
// This avoids a runtime policy switch or an authorization mock.
const extra = new AsyncLocalStorage<(session: ClientSession) => Promise<void>>();
beforeAll(async () => {
  await rehearseOrderStorage(mongoose.connection.db!); // enforces the authenticated disposable test target
  const tx = mongoose.connection.transaction.bind(mongoose.connection);
  vi.spyOn(mongoose.connection, 'transaction').mockImplementation((operation, options) =>
    tx(async (session) => {
      await extra.getStore()?.(session);
      return operation(session);
    }, options),
  );
});
afterAll(() => {
  vi.restoreAllMocks();
});

async function account(seat: Seat) {
  const role =
    seat === 'admin'
      ? await fixtureAdminRole()
      : await Role.create({
          name: randomUUID(),
          permissions: [...grants[seat]],
          isSystem: false,
        });
  const credentials = { email: randomUUID() + '@example.test', password: randomUUID() };
  const user = await User.create({
    name: 'Example ' + seat,
    email: credentials.email,
    passwordHash: await hashPassword(credentials.password),
    roleIds: [role._id],
  });
  const login = async () =>
    authContextForAccessToken(
      (await authenticateCredentials(credentials, config)).accessToken,
      config,
    );
  return { id: String(user._id), role: String(role._id), login, auth: await login() };
}
type Account = Awaited<ReturnType<typeof account>>;
async function verifySeat(p: Policy, seat: Seat, session: ClientSession) {
  const binding = p.roster[seat];
  const current = await getUserWithRoles(binding.account, session);
  const role = current?.roles[0];
  const allowed: readonly string[] = grants[seat];
  requireSafe(
    current?.user.isActive &&
      current.user.roleIds.length === 1 &&
      current.roles.length === 1 &&
      role &&
      String(role._id) === binding.role &&
      role.isSystem === (seat === 'admin') &&
      role.permissions.length === allowed.length &&
      allowed.every((k) => role.permissions.includes(k)),
  );
}
function validateRoster(p: Policy) {
  const members = Object.values(p.roster);
  requireSafe(
    new Set(members.map((m) => m.account)).size === 5 &&
      members.every((m) => m.person && p.owners[m.account] === m.person) &&
      p.roster.admin.person === p.roster.request.person &&
      new Set(members.map((m) => m.person)).size === 4,
  );
}
async function policy(id: string, session: ClientSession, withdraw = false) {
  const p = await policies().findOneAndUpdate(
    { _id: id, mode: 'compact', version: 1 },
    { $inc: { fence: 1 } },
    { returnDocument: 'after', session },
  );
  if (!p) throw AppError.forbidden();
  validateRoster(p);
  if (!withdraw) {
    requireSafe(p.expires.getTime() > Date.now());
    for (const seat of seats) await verifySeat(p, seat, session);
    // Force a write conflict if a different controller loses access or a site
    // closes concurrently. Only fictional version counters are touched here.
    const version = { $inc: { __v: 1 } };
    const options = { session, timestamps: false };
    const members = Object.values(p.roster);
    requireSafe(
      (
        await User.updateMany(
          { _id: { $in: members.map((m) => m.account) }, isActive: true },
          version,
          options,
        )
      ).modifiedCount === seats.length,
    );
    requireSafe(
      (await Role.updateMany({ _id: { $in: members.map((m) => m.role) } }, version, options))
        .modifiedCount === seats.length,
    );
    requireSafe(
      (
        await Location.updateOne(
          { _id: p.site, type: 'WAREHOUSE', isActive: true },
          version,
          options,
        )
      ).modifiedCount === 1,
    );
  }
  return p;
}
async function fixture(overlap?: 'buyer' | 'decide' | 'review') {
  const users = {} as Record<Seat, Account>;
  const roster = {} as Roster;
  const owners: Record<string, string> = {};
  for (const seat of seats) {
    const user = await account(seat);
    users[seat] = user;
    const person = seat === 'request' ? roster.admin.person : randomUUID();
    roster[seat] = { account: user.id, role: user.role, person };
    owners[user.id] = person;
  }
  if (overlap) {
    const person = overlap === 'decide' ? roster.buyer.person : roster.request.person;
    owners[users[overlap].id] = person;
    roster[overlap].person = person;
  }
  const warehouse = await Location.create({
    code: randomUUID(),
    name: 'Sample depot',
    type: 'WAREHOUSE',
  });
  const site = String(warehouse._id),
    id = 'fixture:' + randomUUID();
  // Stand-in for an independently verified offline charter, never supplied by an actor.
  await policies().insertOne({
    _id: id,
    mode: 'compact',
    version: 1,
    fence: 0,
    roster,
    owners,
    site,
    expires: new Date(Date.now() + 3600000),
    delegatedBy: null,
  });
  const delegate = async (actor: Account, target: Account) =>
    mongoose.connection.transaction(async (session) => {
      const p = await policy(id, session);
      const who = await purchasingActor(actor.auth, session);
      requireSafe(
        who === p.roster.review.account &&
          target.id === p.roster.request.account &&
          p.owners[who] !== p.owners[target.id] &&
          !p.delegatedBy,
      );
      await policies().updateOne({ _id: id }, { $set: { delegatedBy: who } }, { session });
      await endPurchasingSessions(target.id, session);
      await writeAuditLog({
        action: 'test.coordinator.authorized',
        actorId: who,
        entityType: 'purchase_authority',
        entityId: target.id,
        metadata: { version: p.version, site: p.site },
        session,
      });
    });
  const authorize = async () => {
    await delegate(users.review, users.request);
    users.request.auth = await users.request.login();
  };
  const access = async (actor: Account, cmd: AccessChange) => {
    const command = accessChange.parse(cmd);
    return extra.run(
      async (session) => {
        const removing = command.action === 'withdraw';
        const p = await policy(id, session, removing);
        const who = String(actor.auth.userId);
        const seat = who === p.roster.request.account ? 'request' : 'review';
        requireSafe(who === p.roster[seat].account);
        if (removing) await verifySeat(p, seat, session);
        requireSafe(p.delegatedBy === p.roster.review.account);
        const buyer = p.roster.buyer.account === command.userId;
        requireSafe(
          (buyer || command.userId === p.roster.decide.account) &&
            p.owners[who] !== p.owners[command.userId],
        );
        if (command.action === 'request') {
          requireSafe(
            seat === 'request' &&
              command.warehouseId === p.site &&
              command.duty === (buyer ? 'Buyer' : 'Independent Reviewer'),
          );
        } else if (!removing) {
          const pending = await orderStorage().authority.findOne(
            { _id: command.userId },
            { session },
          );
          requireSafe(
            seat === 'review' &&
              pending?.requestedBy === p.roster.request.account &&
              pending.warehouseIds[0] === p.site &&
              p.owners[pending.requestedBy] !== p.owners[who],
          );
        }
      },
      () => changeAccess(actor.auth, command),
    );
  };
  const propose = (target: Account, warehouseId = site, version = 0): AccessChange => ({
    action: 'request',
    userId: target.id,
    version,
    warehouseId,
    duty: target.id === users.buyer.id ? 'Buyer' : 'Independent Reviewer',
  });
  const decide = (
    target: Account,
    version = 1,
    action: 'approve' | 'withdraw' = 'approve',
  ): AccessChange => ({ action, userId: target.id, version });
  const enroll = async (target: Account, version = 0) => {
    await access(users.request, propose(target, site, version));
    await access(users.review, decide(target, version + 1));
    target.auth = await target.login();
  };
  const read = (actor: Account) =>
    mongoose.connection.transaction(async (session) => {
      const p = await policy(id, session);
      const scope = await orderScope(actor.auth, session);
      requireSafe(
        p.delegatedBy === p.roster.review.account &&
          [p.roster.buyer.account, p.roster.decide.account].includes(scope.actorId) &&
          scope.actions.includes('read') &&
          scope.sites.length === 1 &&
          scope.sites[0] === p.site,
      );
      return scope;
    });
  const order = async (actor: Account, input: object, orderId?: string) => {
    const cmd = poCommand.parse({ ...input, requestId: randomUUID() });
    return extra.run(
      async (session) => {
        const p = await policy(id, session);
        requireSafe(p.delegatedBy === p.roster.review.account);
        const who = String(actor.auth.userId);
        const decision = cmd.action === 'approve' || cmd.action === 'reject';
        requireSafe(who === p.roster[decision ? 'decide' : 'buyer'].account);
        const grant = await orderStorage().authority.findOne({ _id: who }, { session });
        requireSafe(
          grant?.warehouseIds[0] === p.site &&
            grant.requestedBy === p.roster.request.account &&
            grant.approvedBy === p.roster.review.account,
        );
        if ('draft' in cmd) requireSafe(cmd.draft.warehouseId === p.site);
        if (decision) {
          const row = await orderStorage().orders.findOne({ _id: orderId }, { session });
          requireSafe(
            row &&
              row.order.warehouse.id === p.site &&
              row.participants.length > 0 &&
              row.participants.every((m) => p.owners[m] && p.owners[m] !== p.owners[who]),
          );
        }
      },
      () => executeOrder(actor.auth, orderId, cmd),
    );
  };
  const submit = async () => {
    await authorize();
    await enroll(users.buyer);
    await enroll(users.decide);
    const s = await Supplier.create({
      name: 'Fictional',
      nameKey: randomUUID(),
      supportedCurrencies: ['KES'],
    });
    const i = await Item.create({
      name: 'Example',
      sku: randomUUID(),
      baseUnit: 'PCS',
      type: 'RAW_MATERIAL',
    });
    const draft = {
      supplierId: String(s._id),
      supplierUpdatedAt: s.updatedAt.toISOString(),
      warehouseId: site,
      warehouseUpdatedAt: warehouse.updatedAt.toISOString(),
      expectedDate: '2027-05-09',
      currency: 'KES',
      lines: [
        {
          itemId: String(i._id),
          itemUpdatedAt: i.updatedAt.toISOString(),
          unit: 'PCS',
          quantity: '2',
          unitPrice: '80',
          tax: '0',
          discount: '0',
        },
      ],
    };
    const created = (await order(users.buyer, { action: 'create', draft })).order;
    const edited = (
      await order(users.buyer, { action: 'edit', draft, version: created.version }, created.id)
    ).order;
    return (await order(users.buyer, { action: 'submit', version: edited.version }, created.id))
      .order;
  };
  return {
    ...users,
    site,
    id,
    roster,
    authorize,
    delegate,
    access,
    propose,
    decideAccess: decide,
    enroll,
    order,
    submit,
    read,
  };
}
it('requires an independently delegated coordinator and denies the linked administrator and editors', async () => {
  const f = await fixture();
  await expect(f.access(f.request, f.propose(f.buyer))).rejects.toMatchObject(denied);
  for (const who of [f.request, f.admin, f.buyer, f.decide])
    await expect(f.delegate(who, f.request)).rejects.toMatchObject(denied);
  await expect(f.delegate(f.review, f.review)).rejects.toMatchObject(denied);
  await expect(f.delegate(f.review, f.admin)).rejects.toMatchObject(denied);
  const prior = { ...f.request };
  await f.authorize();
  await expect(f.access(prior, f.propose(f.buyer))).rejects.toMatchObject({ status: 401 });
  await expect(f.access(f.admin, f.propose(f.buyer))).rejects.toMatchObject(denied);
  await expect(
    updateUser(f.admin.id, { roleIds: [f.request.role] }, f.admin.id),
  ).rejects.toMatchObject(denied);
  expect((await orderScope(f.admin.auth)).actions).toEqual([]);
  expect(
    await AuditLog.countDocuments({
      entityId: f.request.id,
      action: 'test.coordinator.authorized',
    }),
  ).toBe(1);
});
it('blocks self, reciprocal and circular controller grants and operator substitutions', async () => {
  const f = await fixture();
  await f.authorize();
  for (const target of [f.request, f.review, f.admin]) {
    await expect(f.access(f.request, f.propose(target))).rejects.toMatchObject(denied);
    await expect(f.access(f.review, f.decideAccess(target))).rejects.toMatchObject(denied);
  }
  await expect(f.access(f.buyer, f.propose(f.decide))).rejects.toMatchObject(denied);
  await expect(f.access(f.decide, f.propose(f.buyer))).rejects.toMatchObject(denied);
  await f.access(f.request, f.propose(f.buyer));
  for (const who of [f.request, f.buyer, f.decide, f.admin])
    await expect(f.access(who, f.decideAccess(f.buyer))).rejects.toMatchObject(denied);
  expect(await orderStorage().authority.findOne({ _id: f.buyer.id })).toMatchObject({
    state: 'pending',
    active: false,
  });
});
it.each(['review', 'buyer', 'decide'] as const)(
  'denies two distinct logins with an incompatible shared person for %s',
  async (seat) => {
    const f = await fixture(seat);
    await expect(f.authorize()).rejects.toMatchObject(denied);
  },
);
it('blocks role conflicts, wildcard substitutions and unverified identities', async () => {
  const f = await fixture();
  await f.authorize();
  await User.updateOne({ _id: f.buyer.id }, { $push: { roleIds: f.admin.role } });
  await expect(f.access(f.request, f.propose(f.buyer))).rejects.toMatchObject(denied);
  await User.updateOne({ _id: f.buyer.id }, { $pull: { roleIds: f.admin.role } });
  await Role.updateOne({ _id: f.request.role }, { $push: { permissions: 'purchasing.*' } });
  await expect(f.access(f.request, f.propose(f.buyer))).rejects.toMatchObject(denied);
  await Role.updateOne({ _id: f.request.role }, { $pull: { permissions: 'purchasing.*' } });
  await policies().updateOne({ _id: f.id }, { $unset: { ['owners.' + f.review.id]: '' } });
  await expect(f.access(f.request, f.propose(f.buyer))).rejects.toMatchObject(denied);
});
it('binds a request to an approved active site and rejects configuration changes or stale policy', async () => {
  const f = await fixture();
  await f.authorize();
  const other = await Location.create({
    code: randomUUID(),
    type: 'WAREHOUSE',
    name: 'Second depot',
  });
  await expect(f.access(f.request, f.propose(f.buyer, String(other._id)))).rejects.toMatchObject(
    denied,
  );
  for (const injection of [
    { mode: 'standard' },
    { action: 'configure' },
    { approver: f.admin.id },
    { permissions: ['*'] },
  ]) {
    await expect(
      f.access(f.request, { ...f.propose(f.buyer), ...injection } as AccessChange),
    ).rejects.toMatchObject({ name: 'ZodError' });
  }
  expect(await policies().findOne({ _id: f.id })).toMatchObject({
    mode: 'compact',
    version: 1,
    site: f.site,
  });
  await f.access(f.request, f.propose(f.buyer));
  await Location.updateOne({ _id: f.site }, { $set: { isActive: false } });
  await expect(f.access(f.review, f.decideAccess(f.buyer))).rejects.toMatchObject(denied);
  await Location.updateOne({ _id: f.site }, { $set: { isActive: true } });
  await policies().updateOne({ _id: f.id }, { $inc: { version: 1 } });
  await expect(f.access(f.review, f.decideAccess(f.buyer))).rejects.toMatchObject(denied);
});
it('uses real enrollment, exact order revisions and an independent decision without posting', async () => {
  const f = await fixture();
  const o = await f.submit();
  expect(o.status).toBe('Submitted');
  expect(o.totalCents).toBe(16000);
  await expect(
    f.order(f.buyer, { action: 'approve', version: o.version }, o.id),
  ).rejects.toMatchObject(denied);
  await expect(
    f.order(f.admin, { action: 'approve', version: o.version }, o.id),
  ).rejects.toMatchObject(denied);
  await expect(
    f.order(f.decide, { action: 'approve', version: o.version - 1 }, o.id),
  ).rejects.toMatchObject({ status: 409 });
  const result = await f.order(f.decide, { action: 'approve', version: o.version }, o.id);
  expect(result.order.approved?.by).toBe(f.decide.id);
  await f.access(f.request, f.decideAccess(f.decide, 2, 'withdraw'));
  expect((await orderStorage().orders.findOne({ _id: o.id }))?.order.status).toBe('Approved');
  expect(await AuditLog.countDocuments({ entityId: o.id, action: 'purchase.approve' })).toBe(1);
  expect(
    await AuditLog.countDocuments({ entityId: f.buyer.id, action: 'purchase.access.enrolled' }),
  ).toBe(1);
  for (const collection of ['stock_movements', 'stock_balances', 'cost_layers'])
    expect(await mongoose.connection.db!.collection(collection).countDocuments()).toBe(0);
});
it('blocks approval by a maker under a replacement account and unknown historical ownership', async () => {
  const f = await fixture();
  const o = await f.submit();
  const former = String(new mongoose.Types.ObjectId());
  // Simulate an earlier editor whose login has since been retired.
  await orderStorage().orders.updateOne({ _id: o.id }, { $push: { participants: former } });
  const approve = () => f.order(f.decide, { action: 'approve', version: o.version }, o.id);
  await expect(approve()).rejects.toMatchObject(denied);
  await policies().updateOne(
    { _id: f.id },
    { $set: { ['owners.' + former]: f.roster.decide.person } },
  );
  await expect(approve()).rejects.toMatchObject(denied);
  expect(await AuditLog.countDocuments({ entityId: o.id, action: 'purchase.approve' })).toBe(0);
});
it('requires a new session after renewal and denies a deactivated operator', async () => {
  const f = await fixture();
  await f.authorize();
  await f.enroll(f.buyer);
  const old = f.buyer.auth;
  await f.access(f.review, f.decideAccess(f.buyer, 2, 'withdraw'));
  await expect(orderScope(old)).rejects.toMatchObject({ status: 401 });
  await f.enroll(f.buyer, 3);
  await expect(orderScope(old)).rejects.toMatchObject({ status: 401 });
  expect((await orderScope(f.buyer.auth)).sites).toEqual([f.site]);
  expect(
    await AuditLog.countDocuments({ entityId: f.buyer.id, action: 'purchase.access.renewed' }),
  ).toBe(1);
  await updateUser(f.buyer.id, { isActive: false }, f.admin.id);
  await expect(orderScope(f.buyer.auth)).rejects.toMatchObject({ status: 401 });
  expect(await orderStorage().authority.findOne({ _id: f.buyer.id })).toMatchObject({
    active: false,
  });
});
it('allows withdrawal but no decision when the access reviewer is unavailable or the mandate expires', async () => {
  const f = await fixture();
  const o = await f.submit();
  const approve = () => f.order(f.decide, { action: 'approve', version: o.version }, o.id);
  await updateUser(f.review.id, { isActive: false }, f.admin.id);
  await expect(approve()).rejects.toMatchObject(denied);
  await f.access(f.request, f.decideAccess(f.decide, 2, 'withdraw'));
  const g = await fixture();
  await g.authorize();
  await policies().updateOne({ _id: g.id }, { $set: { expires: new Date(0) } });
  await expect(g.access(g.request, g.propose(g.buyer))).rejects.toMatchObject(denied);
});
it('serializes withdrawal against approval with no later decision or partial audit', async () => {
  const f = await fixture();
  const o = await f.submit();
  const approve = () => f.order(f.decide, { action: 'approve', version: o.version }, o.id);
  const [withdrawal, decision] = await Promise.allSettled([
    f.access(f.request, f.decideAccess(f.decide, 2, 'withdraw')),
    approve(),
  ]);
  expect(withdrawal.status).toBe('fulfilled');
  if (decision.status === 'rejected') expect([401, 403]).toContain(decision.reason.status);
  const approved = decision.status === 'fulfilled';
  expect((await orderStorage().orders.findOne({ _id: o.id }))!.order.status).toBe(
    approved ? 'Approved' : 'Submitted',
  );
  expect(await AuditLog.countDocuments({ entityId: o.id, action: 'purchase.approve' })).toBe(
    approved ? 1 : 0,
  );
  expect(
    await AuditLog.countDocuments({ entityId: f.decide.id, action: 'purchase.access.withdrawn' }),
  ).toBe(1);
  await expect(approve()).rejects.toMatchObject({ status: 401 });
});
it('blocks new reads and decisions after a controller suspension, including concurrent change', async () => {
  const f = await fixture();
  const o = await f.submit();
  expect((await f.read(f.decide)).sites).toEqual([f.site]);
  const approve = () => f.order(f.decide, { action: 'approve', version: o.version }, o.id);
  const [suspension, decision] = await Promise.allSettled([
    updateUser(f.review.id, { isActive: false }, f.admin.id),
    approve(),
  ]);
  expect(suspension.status).toBe('fulfilled');
  if (decision.status === 'rejected') expect(decision.reason.status).toBe(403);
  await expect(f.read(f.buyer)).rejects.toMatchObject(denied);
  await expect(approve()).rejects.toMatchObject(denied);
  expect(await AuditLog.countDocuments({ entityId: o.id, action: 'purchase.approve' })).toBe(
    decision.status === 'fulfilled' ? 1 : 0,
  );
});
it('refuses a suspended mandate and preserves the submitted order when withdrawal commits first', async () => {
  const f = await fixture();
  const o = await f.submit();
  await f.access(f.review, f.decideAccess(f.decide, 2, 'withdraw'));
  await expect(
    f.order(f.decide, { action: 'approve', version: o.version }, o.id),
  ).rejects.toMatchObject({ status: 401 });
  expect((await orderStorage().orders.findOne({ _id: o.id }))?.order.status).toBe('Submitted');
  await policies().updateOne({ _id: f.id }, { $unset: { delegatedBy: '' } });
  await expect(f.read(f.buyer)).rejects.toMatchObject(denied);
});
it('retains ordinary Standard enrollment with independent holders and no compact charter', async () => {
  const requester = await account('request'),
    reviewer = await account('review'),
    buyer = await account('buyer');
  const site = await Location.create({ name: 'Standard', code: randomUUID(), type: 'WAREHOUSE' });
  await changeAccess(requester.auth, {
    action: 'request',
    userId: buyer.id,
    version: 0,
    duty: 'Buyer',
    warehouseId: String(site._id),
  });
  await expect(
    changeAccess(requester.auth, { action: 'approve', userId: buyer.id, version: 1 }),
  ).rejects.toMatchObject(denied);
  await changeAccess(reviewer.auth, { action: 'approve', userId: buyer.id, version: 1 });
  expect((await orderScope(await buyer.login())).actions).toEqual([
    'read',
    'create',
    'edit',
    'submit',
  ]);
});
