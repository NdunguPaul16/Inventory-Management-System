import mongoose, { type ClientSession } from 'mongoose';
import { poPermissions, poAction, type POAction } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { hasPermission } from '../../middleware/require-permission.js';
import { getUserWithRoles } from '../users/service.js';
import { orderStorage, inspectOrders } from './storage.js';

const keys = new Set<string>(Object.values(poPermissions));
export function refuseNewOrderGrants(proposed: string[], prior: string[] = []) {
  if (proposed.some((k) => keys.has(k) && !prior.includes(k)))
    throw AppError.forbidden('Purchasing grants require independent enrollment.');
}
export type OrderScope = { actorId: string; actions: POAction[]; sites: string[] };
const valid = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{24}$/.test(x);
export async function orderScope(actorId: string, session?: ClientSession): Promise<OrderScope> {
  const empty: OrderScope = { actorId, actions: [], sites: [] };
  const current = await getUserWithRoles(actorId, session);
  if (!current?.user.isActive) throw AppError.unauthenticated();
  if (current.roles.length !== current.user.roleIds.length) return empty;
  const all = current.roles.flatMap((r) => r.permissions);
  if (
    !all.includes(poPermissions.read) ||
    ['users.create', 'users.update', 'roles.create', 'roles.update'].some((k) =>
      hasPermission(all, k),
    )
  )
    return empty;
  if ((await inspectOrders(mongoose.connection.db!)) !== 'ready') return empty;
  const { authority } = orderStorage();
  const approved = await authority.findOne({ _id: actorId, active: true }, { session });
  if (
    !approved ||
    approved.active !== true ||
    !valid(approved.roleId) ||
    !Number.isSafeInteger(approved.fence) ||
    approved.fence < 0 ||
    !valid(approved.approvedBy) ||
    approved.approvedBy === actorId ||
    !Array.isArray(approved.permissions) ||
    !approved.permissions.every((k) => keys.has(k)) ||
    !Array.isArray(approved.warehouseIds) ||
    !approved.warehouseIds.length ||
    !approved.warehouseIds.every(valid)
  )
    return empty;
  const role = current.roles.find((r) => String(r._id) === approved.roleId);
  if (!role) return empty;
  const buyer = [poPermissions.create, poPermissions.edit, poPermissions.submit].some((k) =>
    hasPermission(all, k),
  );
  const actions = poAction.options.filter(
    (a) =>
      role.permissions.includes(poPermissions[a]) &&
      approved.permissions.includes(poPermissions[a]) &&
      !(buyer && ['approve', 'reject', 'cancel'].includes(a)),
  );
  if (!actions.includes('read')) return empty;
  if (session) {
    const locked = await authority.updateOne(
      { _id: actorId, active: true, fence: approved.fence },
      { $inc: { fence: 1 } },
      { session },
    );
    if (locked.modifiedCount !== 1) throw AppError.forbidden();
  }
  return { actorId, actions, sites: approved.warehouseIds };
}
export function requireAction(scope: OrderScope, action: POAction) {
  if (!scope.actions.includes(action)) throw AppError.forbidden();
}
