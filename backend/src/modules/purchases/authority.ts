import mongoose, { type ClientSession } from 'mongoose';
import { poPermissions, poAction, type POAction, isPurchasingGrant } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import type { AuthContext } from '../../middleware/require-permission.js';
import { Session } from '../auth/model.js';
import { Location } from '../inventory/locations/model.js';
import { getUserWithRoles } from '../users/service.js';
import { orderStorage, inspectOrders } from './storage.js';
import { governed, checkGrant, requireActive } from './policy.js';

const keys = new Set<string>(Object.values(poPermissions));
export function refuseNewOrderGrants(proposed: string[], prior: string[] = []) {
  if (
    proposed.some(isPurchasingGrant) &&
    (proposed.length !== prior.length ||
      !prior.every((k) => proposed.includes(k)) ||
      !proposed.every((k) => prior.includes(k)))
  )
    throw AppError.forbidden('Purchasing grants require independent enrollment.');
}
export type OrderScope = {
  actorId: string;
  actions: POAction[];
  sites: string[];
  owners?: Map<string, string>;
};
export function maker(scope: OrderScope, participants: string[]) {
  const { owners, actorId } = scope;
  if (!owners) return participants.includes(actorId);
  const person = owners.get(actorId);
  return (
    !person ||
    !participants.length ||
    participants.some((id) => !owners.has(id) || owners.get(id) === person)
  );
}
const valid = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{24}$/.test(x);
// Bind purchasing to the signed-in session. For mutations a real write serializes
// the check with logout, token rotation and administrative revocation.
export async function purchasingActor(auth: AuthContext, session?: ClientSession) {
  const actorId = String(auth.userId);
  if (!valid(auth.sessionId)) throw AppError.unauthenticated('Sign in again for purchasing.');
  const filter = {
    _id: auth.sessionId,
    userId: actorId,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  };
  const live = session
    ? (await Session.updateOne(filter, { $inc: { __v: 1 } }, { session, timestamps: false }))
        .modifiedCount === 1
    : await Session.exists(filter);
  if (!live) throw AppError.unauthenticated('Sign in again for purchasing.');
  return actorId;
}
export async function orderScope(auth: AuthContext, session?: ClientSession): Promise<OrderScope> {
  const actorId = await purchasingActor(auth, session);
  const empty: OrderScope = { actorId, actions: [], sites: [] };
  const current = await getUserWithRoles(actorId, session);
  if (!current?.user.isActive) throw AppError.unauthenticated();
  if (current.roles.length !== 1 || current.user.roleIds.length !== 1 || current.roles[0]?.isSystem)
    return empty;
  const all = current.roles.flatMap((r) => r.permissions);
  if (!all.includes(poPermissions.read) || !all.every((k) => keys.has(k))) return empty;
  if ((await inspectOrders(mongoose.connection.db!)) !== 'ready') return empty;
  const { authority } = orderStorage();
  const approved = await authority.findOne({ _id: actorId, active: true }, { session });
  if (
    !approved ||
    approved.active !== true ||
    approved.state !== 'active' ||
    !Number.isSafeInteger(approved.version) ||
    approved.version < 2 ||
    !valid(approved.requestedBy) ||
    !valid(approved.requesterRoleId) ||
    approved.requestedBy === actorId ||
    approved.requestedBy === approved.approvedBy ||
    !valid(approved.roleId) ||
    !Number.isSafeInteger(approved.fence) ||
    approved.fence < 0 ||
    !valid(approved.approvedBy) ||
    approved.approvedBy === actorId ||
    !Array.isArray(approved.permissions) ||
    approved.permissions.length !== all.length ||
    !approved.permissions.every((k) => keys.has(k) && all.includes(k)) ||
    !all.every((k) => approved.permissions.includes(k)) ||
    !Array.isArray(approved.warehouseIds) ||
    approved.warehouseIds.length !== 1 ||
    !approved.warehouseIds.every(valid)
  )
    return empty;
  const role = current.roles.find((r) => String(r._id) === approved.roleId);
  if (!role) return empty;
  const policy = await governed(auth, session);
  if (policy) {
    await requireActive(policy, session);
    checkGrant(policy, approved);
  } else if (approved.policyVersion !== undefined) return empty;
  const actions = poAction.options.filter((a) => all.includes(poPermissions[a]));
  if (
    actions.some((a) => ['create', 'edit', 'submit'].includes(a)) &&
    actions.some((a) => ['approve', 'reject', 'cancel'].includes(a))
  )
    return empty;
  if (
    !(await Location.exists({
      _id: approved.warehouseIds[0],
      isActive: true,
      type: 'WAREHOUSE',
    }).session(session ?? null))
  )
    return empty;
  if (!actions.includes('read')) return empty;
  if (session) {
    const locked = await authority.updateOne(
      { _id: actorId, active: true, fence: approved.fence },
      { $inc: { fence: 1 } },
      { session },
    );
    if (locked.modifiedCount !== 1) throw AppError.forbidden();
  }
  return {
    actorId,
    actions,
    sites: approved.warehouseIds,
    owners: policy ? new Map(policy.bindings.map((m) => [m.account, m.person])) : undefined,
  };
}
export function requireAction(scope: OrderScope, action: POAction) {
  if (!scope.actions.includes(action)) throw AppError.forbidden();
}
