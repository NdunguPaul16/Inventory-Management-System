import { randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { pinoHttp } from 'pino-http';
import { beforeAll, describe, expect, it } from 'vitest';
import { permissionSchema, z } from '@ims/shared';
import { authenticate } from '../src/middleware/authenticate.js';
import { createErrorHandler } from '../src/middleware/error-handler.js';
import { hasPermission, requireAuthenticated } from '../src/middleware/require-permission.js';
import { Role } from '../src/modules/roles/model.js';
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
  z.strictObject({}).parse(req.body);
  if (['approve', 'reject', 'cancel'].includes(action) && makers.has(id))
    return res.sendStatus(403);
  return res.sendStatus(204);
});
app.use(createErrorHandler({ exposeInternalErrors: false }));
const probe = (actor: Actor, action: string, body: object = {}) =>
  request(app)
    .post('/decision/' + action)
    .set('Authorization', actor.header)
    .send(body);
beforeAll(async () => {
  for (const [role, actions] of Object.entries(matrix)) {
    actors.set(role, await identity(actions.map((a) => keys[a])));
  }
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
});
