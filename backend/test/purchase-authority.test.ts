import { randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { pinoHttp } from 'pino-http';
import { beforeAll, describe, expect, it } from 'vitest';
import { LOCATION_TYPES, permissionSchema, z } from '@ims/shared';
import { authenticate } from '../src/middleware/authenticate.js';
import { createErrorHandler } from '../src/middleware/error-handler.js';
import { hasPermission, requireAuthenticated } from '../src/middleware/require-permission.js';
import { Role } from '../src/modules/roles/model.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import { DEFAULT_ROLES } from '../src/modules/roles/service.js';
import { roleRoutes } from '../src/modules/roles/routes.js';
import { User } from '../src/modules/users/model.js';
import { userRoutes } from '../src/modules/users/routes.js';
import { silentLogger, snapshotStockState } from './helpers.js';

// Test-only HTTP decision probe. No purchase API or business command is mounted.
const keys = {
  read: 'purchasing.orders.read',
  create: 'purchasing.drafts.create',
  edit: 'purchasing.drafts.edit',
  submit: 'purchasing.orders.submit',
  approve: 'purchasing.orders.approve',
  reject: 'purchasing.orders.reject',
  cancel: 'purchasing.orders.cancel',
  receive: 'purchasing.goods.receive',
  post: 'inventory.receipts.post',
  audit: 'purchasing.audit.read',
  report: 'purchasing.reports.read',
} as const;
type Action = keyof typeof keys;
const matrix = {
  officer: ['read', 'create', 'edit', 'submit'],
  approver: ['read', 'approve', 'reject', 'cancel'],
  storekeeper: ['read', 'receive'],
  accounts: ['read', 'report', 'audit'],
  administrator: [],
  owner: ['read', 'approve', 'reject', 'cancel', 'audit', 'report'],
  poster: ['read', 'post'],
} satisfies Record<string, Action[]>;

const signing = randomBytes(48).toString('hex');
const authorizations = new Map<string, readonly string[]>();
async function identity(permissions: string[], authorized: readonly string[] = permissions) {
  const role = await Role.create({ name: randomUUID(), permissions, isSystem: false });
  const user = await User.create({
    name: 'Sample',
    email: randomUUID() + '@example.test',
    passwordHash: randomUUID(),
    roleIds: [role._id],
  });
  const id = String(user._id);
  // Separate owner-reviewed assignment. Neither role editing nor a submitted claim can supply it.
  authorizations.set(id, [...authorized]);
  return {
    id,
    role: String(role._id),
    header: 'Bearer ' + jwt.sign({ type: 'access' }, signing, { subject: id, expiresIn: '15m' }),
  };
}
type Actor = Awaited<ReturnType<typeof identity>>;
const actors = new Map<string, Actor>();
const makers = new Set<string>();
const destinations = new Map<string, string>();
let warehouse: string;
const receiverIds = new Set<string>();
const app = express();
app.use(
  pinoHttp({ logger: silentLogger }),
  express.json(),
  authenticate({
    accessTokenSecret: signing,
    refreshTokenSecret: randomBytes(48).toString('hex'),
    secureCookies: false,
  }),
);
app.use('/roles', roleRoutes);
app.use('/users', userRoutes);
app.post('/decision/:action', requireAuthenticated, async (req, res) => {
  const action = req.params.action;
  if (typeof action !== 'string' || !Object.hasOwn(keys, action)) return res.sendStatus(403);
  const permission = keys[action as Action];
  const { userId, permissions } = res.locals.auth!;
  const id = String(userId);
  if (!permissions.includes(permission) || !authorizations.get(id)?.includes(permission))
    return res.sendStatus(403);
  if (action === 'receive' || action === 'post') {
    const { locationId } = z
      .strictObject({ locationId: z.string().regex(/^[a-f0-9]{24}$/) })
      .parse(req.body);
    if (destinations.get(id) !== locationId || (action === 'post' && receiverIds.has(id)))
      return res.sendStatus(403);
    const eligible = await Location.exists({ _id: locationId, isActive: true, type: 'WAREHOUSE' });
    if (!eligible) return res.sendStatus(403);
  } else z.strictObject({}).parse(req.body);
  if (['approve', 'reject', 'cancel'].includes(action)) {
    // Look across all current roles, even if an independent assignment was granted earlier.
    const incompatible = [
      keys.create,
      keys.edit,
      keys.submit,
      'users.create',
      'users.update',
      'roles.create',
      'roles.update',
    ];
    if (makers.has(id) || incompatible.some((key) => hasPermission(permissions, key)))
      return res.sendStatus(403);
  }
  return res.sendStatus(204);
});
app.use(createErrorHandler({ exposeInternalErrors: false }));
const probe = (
  actor: Actor,
  action: string,
  body: object = ['receive', 'post'].includes(action) ? { locationId: warehouse } : {},
) =>
  request(app)
    .post('/decision/' + action)
    .set('Authorization', actor.header)
    .send(body);
beforeAll(async () => {
  warehouse = String(
    (await Location.create({ code: 'LOC', name: 'Fictional warehouse', type: 'WAREHOUSE' }))._id,
  );
  for (const [role, actions] of Object.entries(matrix)) {
    const actor = await identity(actions.map((a) => keys[a]));
    actors.set(role, actor);
    if (role === 'storekeeper' || role === 'poster') destinations.set(actor.id, warehouse);
  }
});

describe('receiving destination decision', () => {
  it('requires site authority and an exact operation even for an active warehouse', async () => {
    const before = await snapshotStockState();
    const viewer = await identity(['inventory.locations.read', 'deliveries.create']);
    destinations.set(viewer.id, warehouse);
    await probe(viewer, 'receive').expect(403);
    await probe(await identity([keys.receive]), 'receive').expect(403);
    const receiver = actors.get('storekeeper')!;
    await probe(receiver, 'receive', { locationId: 'invalid' }).expect(400);
    await probe(receiver, 'receive', {
      locationId: warehouse,
      type: 'WAREHOUSE',
      isActive: true,
    }).expect(400);
    await probe(receiver, 'receive').expect(204);
    await probe(receiver, 'post').expect(403);
    const dual = await identity([keys.receive, keys.post]);
    destinations.set(dual.id, warehouse);
    receiverIds.add(dual.id);
    await probe(dual, 'post').expect(403);
    await probe(actors.get('poster')!, 'post').expect(204);
    expect(await snapshotStockState()).toEqual(before);
  });
  it('checks live fixture state, type, existence and site reassignment on both operations', async () => {
    const both = await identity([keys.receive, keys.post]);
    const check = async (locationId: string, status: number) => {
      for (const op of ['receive', 'post']) await probe(both, op, { locationId }).expect(status);
    };
    for (const type of LOCATION_TYPES) {
      const place = await Location.create({ code: type, name: 'Example', type });
      const id = String(place._id);
      destinations.set(both.id, id);
      await check(warehouse, 403);
      await check(id, type === 'WAREHOUSE' ? 204 : 403);
      if (type === 'WAREHOUSE') {
        await Location.updateOne({ _id: id }, { $set: { isActive: false } });
        await check(id, 403);
      }
    }
    const absent = '0'.repeat(24);
    destinations.set(both.id, absent);
    await check(absent, 403);
  });
});

describe('purchasing authority proposal over authenticated HTTP', () => {
  it('demonstrates the legacy match while denying implicit approval to wildcard holders', async () => {
    const grants = DEFAULT_ROLES.find((r) => r.name === 'Purchasing Officer')!.permissions;
    expect(hasPermission(grants, keys.approve)).toBe(true);
    for (const wildcard of [grants, ['*'], ['purchasing.orders.*'], ['purchasing.approve']]) {
      const actor = await identity(wildcard, [keys.approve]);
      await probe(actor, 'approve').expect(403);
    }
  });
  it('exercises every proposed role and action with no inventory effect', async () => {
    const before = await snapshotStockState();
    for (const [role, rights] of Object.entries(matrix)) {
      for (const [action, key] of Object.entries(keys)) {
        expect(permissionSchema.safeParse(key).success).toBe(true);
        await probe(actors.get(role)!, action).expect(
          (rights as string[]).includes(action) ? 204 : 403,
        );
      }
    }
    expect(await snapshotStockState()).toEqual(before);
  });
  it('denies anonymous, inactive and revoked actors and unknown operations', async () => {
    await request(app).post('/decision/approve').send({}).expect(401);
    const actor = await identity([keys.approve]);
    await probe(actor, 'approve').expect(204);
    await probe(actor, 'constructor').expect(403);
    await Role.updateOne({ _id: actor.role }, { $set: { permissions: [keys.read] } });
    await probe(actor, 'approve').expect(403);
    await User.updateOne({ _id: actor.id }, { $set: { isActive: false } });
    await probe(actor, 'approve').expect(401);
  });
  it('denies makers even after adding another role, without owner or administrator bypass', async () => {
    for (const source of ['creator', 'editor', 'submitter']) {
      const actor = await identity([keys.submit], [keys.approve, keys.reject, keys.cancel]);
      const extra = await Role.create({
        name: source,
        permissions: ['*', keys.approve, keys.reject, keys.cancel],
      });
      await User.updateOne({ _id: actor.id }, { $addToSet: { roleIds: extra._id } });
      makers.add(actor.id);
      for (const op of ['approve', 'reject', 'cancel']) await probe(actor, op).expect(403);
    }
    const owner = actors.get('owner')!;
    makers.add(owner.id);
    try {
      await probe(owner, 'approve').expect(403);
    } finally {
      makers.delete(owner.id);
    }
    await probe(actors.get('approver')!, 'approve').expect(204);
  });
  it('disallows self-assignment via existing role and user routes and unreviewed exact grants', async () => {
    const buyer = actors.get('officer')!;
    const checker = actors.get('approver')!;
    await request(app)
      .patch('/roles/' + buyer.role)
      .set('Authorization', buyer.header)
      .send({ permissions: [keys.approve] })
      .expect(403);
    await request(app)
      .patch('/users/' + buyer.id)
      .set('Authorization', buyer.header)
      .send({ roleIds: [checker.role] })
      .expect(403);
    await probe(buyer, 'approve').expect(403);
    await probe(await identity([keys.approve], []), 'approve').expect(403);
    await probe(checker, 'approve', {
      makerId: buyer.id,
      permissions: [keys.post],
      singleOwner: true,
    }).expect(400);
  });
  it('withdraws decision authority on taking a conflicting role even for an independently enrolled checker', async () => {
    const actor = await identity([keys.approve, keys.reject, keys.cancel]);
    await probe(actor, 'approve').expect(204);
    for (const grant of [
      '*',
      'roles.*',
      'users.update',
      'users.create',
      'roles.create',
      'roles.update',
      'purchasing.*',
      keys.create,
      keys.edit,
      keys.submit,
    ]) {
      const extra = await Role.create({ name: randomUUID(), permissions: [grant] });
      await User.updateOne({ _id: actor.id }, { $set: { roleIds: [actor.role, extra._id] } });
      for (const action of ['approve', 'reject', 'cancel']) await probe(actor, action).expect(403);
    }
  });
  it('keeps a simulated administrator self-grant ineffective against the protected decision probe', async () => {
    const actor = await identity(['*']);
    const checker = actors.get('approver')!;
    await request(app)
      .patch('/users/' + actor.id)
      .set('Authorization', actor.header)
      .send({ roleIds: [actor.role, checker.role] })
      .expect(403);
    await probe(actor, 'approve').expect(403);
    await request(app)
      .patch('/users/' + actor.id)
      .set('Authorization', actor.header)
      .send({ roleIds: [checker.role] })
      .expect(403);
    expect((await User.findById(actor.id).lean())!.roleIds.map(String)).toEqual([actor.role]);
    await probe(actor, 'approve').expect(403);
  });

  it('rechecks revoked grants, inactive users and withdrawn enrollment with the same access token', async () => {
    const before = await snapshotStockState();
    const checker = await identity([keys.approve]);
    await probe(checker, 'approve').expect(204);
    await Role.updateOne({ _id: checker.role }, { $set: { permissions: [keys.read] } });
    await probe(checker, 'approve').expect(403);
    await Role.updateOne({ _id: checker.role }, { $set: { permissions: [keys.approve] } });
    await User.updateOne({ _id: checker.id }, { $set: { isActive: false } });
    await probe(checker, 'approve').expect(401);
    authorizations.delete(checker.id);
    await User.updateOne({ _id: checker.id }, { $set: { isActive: true } });
    await probe(checker, 'approve').expect(403);
    expect(await snapshotStockState()).toEqual(before);
  });

  it('keeps a prior participant excluded after the buyer role is replaced', async () => {
    const actor = await identity([keys.submit]);
    makers.add(actor.id);
    const reviewer = actors.get('approver')!;
    await User.updateOne({ _id: actor.id }, { $set: { roleIds: [reviewer.role] } });
    authorizations.set(actor.id, [keys.approve, keys.reject, keys.cancel, keys.read]);
    await probe(actor, 'read').expect(204);
    for (const action of ['approve', 'reject', 'cancel']) await probe(actor, action).expect(403);
  });

  it('requires independent people for counting and posting even when a receiver changes jobs', async () => {
    const before = await snapshotStockState();
    const counter = await identity([keys.receive]);
    destinations.set(counter.id, warehouse);
    await probe(counter, 'receive').expect(204);
    receiverIds.add(counter.id);
    await User.updateOne({ _id: counter.id }, { $set: { roleIds: [actors.get('poster')!.role] } });
    authorizations.set(counter.id, [keys.post]);
    await probe(counter, 'post').expect(403);
    const independent = await identity([keys.post]);
    destinations.set(independent.id, warehouse);
    await probe(independent, 'post').expect(204);
    destinations.delete(independent.id);
    await probe(independent, 'post').expect(403);
    expect(await snapshotStockState()).toEqual(before);
  });
});
