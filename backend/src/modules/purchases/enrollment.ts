import mongoose, { type ClientSession } from 'mongoose';
import {
  accessBoard,
  accessControls,
  purchasingDuties,
  purchasingDuty,
  poPermissions,
  type AccessChange,
  type AccessBoard,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import type { AuthContext } from '../../middleware/require-permission.js';
import { Location } from '../inventory/locations/model.js';
import { Role } from '../roles/model.js';
import { User } from '../users/model.js';
import { getUserWithRoles } from '../users/service.js';
import { purchasingActor } from './authority.js';
import {
  inspectOrders,
  orderStorage,
  recordAccess,
  endPurchasingSessions,
  type Enrollment,
} from './storage.js';

const changed = () =>
  AppError.conflict('Access has changed. Refresh and review the current request.');
const warehouse = { type: 'WAREHOUSE', isActive: true } as const;
async function dedicatedRole(id: string, session?: ClientSession) {
  const current = await getUserWithRoles(id, session);
  const role = current?.roles[0];
  if (!current?.user.isActive || current.user.roleIds.length !== 1 || !role || role.isSystem)
    throw AppError.forbidden();
  return role;
}
async function controller(auth: AuthContext, session?: ClientSession) {
  const id = await purchasingActor(auth, session);
  const role = await dedicatedRole(id, session);
  const control = (['request', 'review'] as const).find(
    (c) => role.permissions.length === 1 && role.permissions[0] === accessControls[c],
  );
  if (!control) throw AppError.forbidden();
  if ((await inspectOrders(mongoose.connection.db!)) !== 'ready')
    throw AppError.conflict('Purchasing storage is unavailable.');
  return { id, control, roleId: String(role._id) };
}

// Only return operators with an exact, dedicated profile. No email, credentials,
// general user directory, order contents or editable permission list.
export async function listAccess(auth: AuthContext): Promise<AccessBoard> {
  const { control } = await controller(auth);
  const roles = await Role.find({ isSystem: false, permissions: poPermissions.read }).lean();
  const eligible = new Map(roles.map((r) => [String(r._id), purchasingDuty(r.permissions)]));
  const users = await User.find({
    isActive: true,
    roleIds: { $size: 1, $in: roles.map((r) => r._id) },
  })
    .select('name roleIds')
    .sort({ name: 1 })
    .lean();
  const rows = await orderStorage()
    .authority.find({ _id: { $in: users.map((u) => String(u._id)) } })
    .toArray();
  const assignments = new Map(rows.map((r) => [r._id, r]));
  const requesters = await User.find({ _id: { $in: rows.map((r) => r.requestedBy) } })
    .select('name')
    .lean();
  const names = new Map(requesters.map((u) => [String(u._id), u.name]));
  const sites = await Location.find(warehouse).sort({ code: 1 }).lean();
  return accessBoard.parse({
    control,
    warehouses: sites.map((s) => ({ id: String(s._id), code: s.code, name: s.name })),
    people: users.flatMap((u) => {
      const duty = eligible.get(String(u.roleIds[0]));
      if (!duty) return [];
      const userId = String(u._id);
      const row = assignments.get(userId);
      return [
        {
          userId,
          name: u.name,
          duty,
          state: row?.state ?? 'unassigned',
          version: row?.version ?? 0,
          warehouseId: row?.warehouseIds[0] ?? null,
          requestedBy: row ? (names.get(row.requestedBy) ?? null) : null,
          renewal: row?.previouslyApproved ?? false,
        },
      ];
    }),
  });
}
async function candidate(userId: string, warehouseId: string, session: ClientSession) {
  const role = await dedicatedRole(userId, session);
  const duty = purchasingDuty(role.permissions);
  if (!duty) throw AppError.forbidden();
  if (!(await Location.exists({ ...warehouse, _id: warehouseId }).session(session)))
    throw AppError.badRequest('Choose an active warehouse.');
  return { duty, roleId: String(role._id) };
}

export async function changeAccess(auth: AuthContext, cmd: AccessChange) {
  try {
    return await mongoose.connection.transaction(async (session) => {
      const actor = await controller(auth, session);
      const { userId, version, action } = cmd;
      if (
        actor.id === userId ||
        (action === 'request' && actor.control !== 'request') ||
        (['approve', 'decline'].includes(action) && actor.control !== 'review')
      )
        throw AppError.forbidden();
      const { authority } = orderStorage();
      const old = await authority.findOne({ _id: userId }, { session });
      if ((old?.version ?? 0) !== version) throw changed();
      let next: Enrollment;
      let event: 'requested' | 'enrolled' | 'renewed' | 'declined' | 'withdrawn';
      if (cmd.action === 'request') {
        if (old && !['withdrawn', 'declined'].includes(old.state)) throw changed();
        const target = await candidate(userId, cmd.warehouseId, session);
        if (target.duty !== cmd.duty) throw changed();
        next = {
          _id: userId,
          roleId: target.roleId,
          permissions: [...purchasingDuties[target.duty]],
          warehouseIds: [cmd.warehouseId],
          requestedBy: actor.id,
          requesterRoleId: actor.roleId,
          approvedBy: null,
          previouslyApproved: old?.previouslyApproved ?? false,
          active: false,
          state: 'pending',
          version: version + 1,
          fence: (old?.fence ?? 0) + 1,
        };
        event = 'requested';
      } else {
        if (!old || (old.state !== 'pending' && !(action === 'withdraw' && old.state === 'active')))
          throw changed();
        if (action !== 'withdraw' && actor.id === old.requestedBy) throw AppError.forbidden();
        next = {
          ...old,
          state: action === 'decline' ? 'declined' : 'withdrawn',
          active: false,
          version: version + 1,
          fence: old.fence + 1,
        };
        event = action === 'decline' ? 'declined' : 'withdrawn';
        if (action === 'approve') {
          if (
            old.requestedBy === userId ||
            old.approvedBy !== null ||
            old.active ||
            old.warehouseIds.length !== 1
          )
            throw changed();
          const requester = await dedicatedRole(old.requestedBy, session);
          if (
            String(requester._id) !== old.requesterRoleId ||
            requester.permissions.length !== 1 ||
            requester.permissions[0] !== accessControls.request
          )
            throw AppError.forbidden();
          const target = await candidate(userId, old.warehouseIds[0]!, session);
          if (target.roleId !== old.roleId || target.duty !== purchasingDuty(old.permissions))
            throw changed();
          next = {
            ...next,
            state: 'active',
            active: true,
            approvedBy: actor.id,
            previouslyApproved: true,
          };
          event = old.previouslyApproved ? 'renewed' : 'enrolled';
          await recordAccess(next, actor.id, 'reviewed', session);
        }
        if (action === 'withdraw' || action === 'approve')
          await endPurchasingSessions(userId, session);
      }
      if (old) {
        const result = await authority.replaceOne(
          { _id: userId, version, fence: old.fence },
          next,
          { session },
        );
        if (!result.matchedCount) throw changed();
      } else await authority.insertOne(next, { session });
      await recordAccess(next, actor.id, event, session);
      return { state: next.state, version: next.version };
    });
  } catch (error) {
    if (error instanceof mongoose.mongo.MongoServerError && error.code === 11000) throw changed();
    throw error;
  }
}
