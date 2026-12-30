import mongoose, { type ClientSession, type Types } from 'mongoose';
import {
  isPurchasingGrant,
  KNOWN_PERMISSIONS,
  commercialRights,
  settlementRights,
  shiftRights,
  delegationSchema,
  z,
  type UpdateUserInput,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { hasPermission } from '../../middleware/require-permission.js';
import { writeAuditLog } from '../audit/service.js';
import { protectDirectory } from '../purchases/commissioning.js';
import { Role, type RoleDoc } from '../roles/model.js';
import { User, type UserDoc } from './model.js';

function requireAuthority(ok: unknown): asserts ok {
  if (!ok) throw AppError.forbidden('This change requires explicit delegation authority.');
}

const exact = new Set<string>(
  KNOWN_PERMISSIONS.filter((p) => !p.includes('*') && !isPurchasingGrant(p)),
);
const restricted = new Set<string>([
  ...Object.values(commercialRights),
  ...Object.values(settlementRights),
  ...Object.values(shiftRights),
  'inventory.costs.read',
  'inventory.valuation.read',
  'inventory.balances.export',
  'reports.close.read',
  'reports.close.stock',
  'reports.close.export',
]);
const ordinary = (p: string) => exact.has(p) && !restricted.has(p) && !/^(users|roles)\./.test(p);
const systemAdmin = (r: RoleDoc) =>
  r.isSystem && r.name === 'Admin' && r.permissions.length === 1 && r.permissions[0] === '*';
const approvalRole = (r: RoleDoc) => r.isSystem && r.name === 'Owner / Manager';
const businessRole = (r: RoleDoc) =>
  !approvalRole(r) && !systemAdmin(r) && r.permissions.length > 0 && r.permissions.every(ordinary);
const rights = (roles: RoleDoc[]) => new Set(roles.flatMap((r) => r.permissions));

const savedAllowance = delegationSchema.extend({ ownerId: z.string().regex(/^[a-f\d]{24}$/) });

function ownerBinding() {
  const value = process.env.INVENTORY_BUSINESS_OWNER_ID;
  return value && /^[a-f\d]{24}$/i.test(value) ? value.toLowerCase() : undefined;
}

async function rolesFor(user: UserDoc, session: ClientSession) {
  const roles = await Role.find({ _id: { $in: user.roleIds } }).session(session);
  requireAuthority(roles.length > 0 && roles.length === user.roleIds.length);
  return roles;
}

// A snapshot read alone cannot prevent a concurrent revocation. Directory writes
// touch the actor and relevant roles, forcing a fresh decision on a write conflict.
export async function fenceRoles(ids: Types.ObjectId[], session: ClientSession) {
  const keys = [...new Set(ids.map(String))];
  const result = await Role.updateMany(
    { _id: { $in: keys } },
    { $inc: { __v: 1 } },
    { session, timestamps: false },
  );
  requireAuthority(result.matchedCount === keys.length);
}
async function activeAccount(id: string, session: ClientSession) {
  const user = await User.findOneAndUpdate(
    { _id: id, isActive: true },
    { $inc: { __v: 1 } },
    { session, returnDocument: 'after', timestamps: false },
  ).lean(); // Read the stored shape before Mongoose can cast malformed values to arrays.
  requireAuthority(user);
  return user;
}

type Operation = 'users.create' | 'users.update' | 'roles.create' | 'roles.update';
export async function directoryActor(
  actorId: string,
  operation: Operation,
  session: ClientSession,
) {
  const user = await activeAccount(actorId, session);
  const id = String(user._id);
  await fenceRoles(user.roleIds, session);
  const roles = await rolesFor(user, session);
  const held = rights(roles);
  requireAuthority(hasPermission([...held], operation));
  const admin = roles.some(systemAdmin);
  const ownerId = ownerBinding();
  const owner = ownerId === id && admin && user.delegation === undefined;
  let allowance: Set<string> | undefined;
  if (user.delegation !== undefined) {
    const parsed = savedAllowance.safeParse(user.delegation);
    requireAuthority(
      parsed.success &&
        ownerId &&
        ownerId !== id &&
        parsed.data.ownerId === ownerId &&
        !admin &&
        !roles.some(approvalRole),
    );
    const grant = parsed.data;
    const issuer = await activeAccount(ownerId, session);
    await fenceRoles(issuer.roleIds, session);
    requireAuthority(
      issuer.delegation === undefined && (await rolesFor(issuer, session)).some(systemAdmin),
    );
    requireAuthority(
      grant.permissions?.length &&
        held.has(operation) &&
        [...held].every((k) => exact.has(k)) &&
        grant.permissions.every((p) => held.has(p) && exact.has(p)),
    );
    allowance = new Set(grant.permissions);
  }
  return { id, ownerId, owner, admin, held, allowance, roles };
}
type Actor = Awaited<ReturnType<typeof directoryActor>>;

function checkGrants(actor: Actor, permissions: string[]) {
  requireAuthority(permissions.length && permissions.every((p) => exact.has(p)));
  if (actor.owner) return;
  const allowance = actor.allowance;
  if (allowance) {
    requireAuthority(permissions.every((p) => allowance.has(p) && actor.held.has(p)));
    return;
  }
  // Holding an editing permission is not a transferable right to assign roles.
  requireAuthority(actor.admin && permissions.every(ordinary));
}

export function checkAssignment(actor: Actor, roles: RoleDoc[]) {
  requireAuthority(roles.length);
  for (const role of roles) {
    // Only the verified owner can assign a seeded administrator, stock
    // approver or a built-in business role containing namespace wildcards.
    if (actor.owner && role.isSystem) {
      requireAuthority(
        systemAdmin(role) ||
          (role.permissions.length &&
            role.permissions.every(
              (p) => p !== '*' && (KNOWN_PERMISSIONS as readonly string[]).includes(p),
            )),
      );
      continue;
    }
    requireAuthority(!approvalRole(role) && !systemAdmin(role));
    checkGrants(actor, role.permissions);
  }
}

function ordinaryTarget(actor: Actor, user: UserDoc, roles: RoleDoc[]) {
  requireAuthority(String(user._id) !== actor.ownerId && user.delegation === undefined);
  requireAuthority(
    roles.length === user.roleIds.length && roles.length && roles.every(businessRole),
  );
}

export function checkUserEdit(
  actor: Actor,
  target: UserDoc,
  current: RoleDoc[],
  next: RoleDoc[],
  input: UpdateUserInput,
) {
  const targetId = String(target._id);
  const single = Object.keys(input).length === 1;
  const self = actor.id === targetId;
  if (self) {
    // Preserve the existing own-password operation and voluntary surrender
    // by a non-owner system Admin. Never permit a self-grant.
    if (single && input.password !== undefined) return;
    requireAuthority(
      actor.admin &&
        targetId !== actor.ownerId &&
        single &&
        (input.isActive === false || (input.roleIds && next.every(businessRole))),
    );
    return;
  }
  requireAuthority(targetId !== actor.ownerId);
  if (target.delegation !== undefined) {
    // Withdraw the allowance first so that reassignment cannot revive it later.
    requireAuthority(actor.owner && !input.roleIds && input.isActive === undefined);
  }
  if (!actor.owner) {
    // Preserve the existing emergency withdrawal path for independently
    // enrolled purchasing accounts. Never allow mixed or directory grants here.
    if (
      single &&
      actor.admin &&
      input.isActive === false &&
      target.delegation === undefined &&
      current.length &&
      current.every((r) => r.permissions.length && r.permissions.every(isPurchasingGrant))
    )
      return;
    ordinaryTarget(actor, target, current);
    if (!actor.admin && (!input.roleIds || !single))
      requireAuthority(current.every((r) => r.permissions.every((p) => actor.held.has(p))));
  }
  if (input.roleIds) {
    checkAssignment(actor, next);
    // Delegated promotions cannot be combined with a credential or profile change.
    if (!actor.owner && !next.every(businessRole)) requireAuthority(single && target.isActive);
  }
}

export function checkRoleCreation(actor: Actor, permissions: string[]) {
  checkGrants(actor, permissions);
}

export async function checkRoleEdit(
  actor: Actor,
  role: RoleDoc,
  permissions: string[] | undefined,
  session: ClientSession,
) {
  if (role.isSystem) {
    requireAuthority(actor.owner || actor.admin);
    return; // System descriptions only. The calling service protects name and grants.
  }

  const withdrawing =
    role.permissions.length > 0 &&
    role.permissions.every(isPurchasingGrant) &&
    permissions?.length &&
    permissions.every(ordinary) &&
    actor.admin;
  if (permissions) checkGrants(actor, permissions);
  if (!actor.owner && !withdrawing) checkGrants(actor, role.permissions);
  const members = await User.find({ roleIds: role._id })
    .select('roleIds delegation')
    .session(session);
  if (!members.length) return;
  for (const member of members) {
    const id = String(member._id);
    requireAuthority(id !== actor.id && id !== actor.ownerId && member.delegation === undefined);
  }
  if (actor.owner) return;
  // An assigned role changes every member. Elevated grants must name the recipient.
  requireAuthority(withdrawing || businessRole(role));
  requireAuthority(!permissions || permissions.every(ordinary));
  const others = [...new Set(members.flatMap((m) => m.roleIds.map(String)))].filter(
    (id) => id !== String(role._id),
  );
  if (others.length) {
    const current = await Role.find({ _id: { $in: others } }).session(session);
    requireAuthority(current.length === others.length && current.every(businessRole));
    await fenceRoles(
      current.map((r) => r._id),
      session,
    );
  }
}

export async function setDelegation(id: string, input: unknown, actorId: string) {
  const { permissions } = delegationSchema.parse(input);
  return mongoose.connection.transaction(async (session) => {
    const actor = await directoryActor(actorId, 'users.update', session);
    requireAuthority(actor.owner && actor.id !== id.toLowerCase());
    const target = await User.findById(id).session(session);
    if (!target) throw AppError.notFound('User not found');
    await protectDirectory({ account: String(target._id), deactivate: false }, actorId, session);
    const before = [...(target.delegation?.permissions ?? [])];
    await fenceRoles(target.roleIds, session);
    if (permissions.length) {
      const roles = await rolesFor(target, session);
      const held = rights(roles);
      requireAuthority(
        target.isActive &&
          roles.every((r) => !approvalRole(r) && !systemAdmin(r)) &&
          [...held].every((p) => exact.has(p)) &&
          permissions.every((p) => exact.has(p) && held.has(p)) &&
          ['users.create', 'users.update', 'roles.create', 'roles.update'].some((p) => held.has(p)),
      );
      target.delegation = { ownerId: actorId, permissions: [...permissions].sort() };
    } else {
      requireAuthority(target.delegation !== undefined);
      target.set('delegation', undefined);
    }
    await target.save({ session });
    const after = target.delegation?.permissions ?? [];
    await writeAuditLog({
      actorId,
      action: permissions.length ? 'user.delegation.grant' : 'user.delegation.revoke',
      entityType: 'user',
      entityId: target._id,
      before: { permissions: before },
      after: { permissions: after },
      session,
    });
    return { permissions: after };
  });
}
