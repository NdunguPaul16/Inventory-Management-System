import mongoose, { type ClientSession } from 'mongoose';
import {
  accessBoard,
  accessControls,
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
import { governed, holder, requireActive, expired, checkGrant, stepUp, ensure } from './policy.js';
import { currentVersion } from './commissioning.js';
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
export async function controller(auth: AuthContext, session?: ClientSession) {
  const id = await purchasingActor(auth, session);
  const role = await dedicatedRole(id, session);
  const control = (['request', 'review'] as const).find(
    (c) => role.permissions.length === 1 && role.permissions[0] === accessControls[c],
  );
  if (!control) throw AppError.forbidden();
  if ((await inspectOrders(mongoose.connection.db!)) !== 'ready')
    throw AppError.conflict('Purchasing storage is unavailable.');
  const policy = await governed(auth, session);
  if (policy) {
    const assigned = holder(policy, control === 'request' ? 'coordinator' : 'accessReviewer');
    ensure(assigned.account === id && assigned.role === String(role._id));
  }
  return { id, control, roleId: String(role._id), policy };
}

// Only return operators with an exact, dedicated profile. No email, credentials,
// general user directory, order contents or editable permission list.
export async function listAccess(auth: AuthContext): Promise<AccessBoard> {
  const { control, policy } = await controller(auth);
  const paused = !!policy && (policy.state !== 'active' || expired(policy));
  if (policy && !paused) await requireActive(policy);
  const selected = policy?.selection;
  const roles = await Role.find({ isSystem: false, permissions: poPermissions.read }).lean();
  const eligible = new Map(
    roles.map((r) => [String(r._id), reviewedDuty(r.permissions, policy?.charter.reviewerCopies)]),
  );
  const users = await User.find({
    ...(policy ? { _id: { $in: selected ? [selected.buyer, selected.orderReviewer] : [] } } : {}),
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
  const sites = await Location.find({
    ...warehouse,
    ...(policy ? { _id: { $in: selected ? [selected.warehouse] : [] } } : {}),
  })
    .sort({ code: 1 })
    .lean();
  return accessBoard.parse({
    ...(policy ? { policyVersion: policy.version, paused } : {}),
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
function reviewedDuty(keys: readonly string[], copies: readonly string[] = []) {
  const plain = purchasingDuty(keys);
  if (plain) return plain;
  if (
    copies.length &&
    copies.every((k) => keys.includes(k)) &&
    purchasingDuty(keys.filter((k) => !copies.includes(k))) === 'Independent Reviewer'
  )
    return 'Independent Reviewer' as const;
}
async function candidate(
  userId: string,
  warehouseId: string,
  session: ClientSession,
  copies?: readonly string[],
) {
  const role = await dedicatedRole(userId, session);
  const duty = reviewedDuty(role.permissions, copies);
  if (!duty) throw AppError.forbidden();
  if (!(await Location.exists({ ...warehouse, _id: warehouseId }).session(session)))
    throw AppError.badRequest('Choose an active warehouse.');
  return { duty, roleId: String(role._id), permissions: [...role.permissions] };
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
      const p = actor.policy;
      if (p) {
        currentVersion(p.version, cmd.policyVersion ?? 0);
        if (action !== 'withdraw') {
          const selected = await requireActive(p, session);
          ensure([selected.buyer, selected.orderReviewer].includes(userId));
          if (cmd.action === 'request')
            ensure(
              cmd.warehouseId === selected.warehouse &&
                (cmd.duty === 'Buyer' ? selected.buyer : selected.orderReviewer) === userId,
            );
          else {
            ensure(old);
            checkGrant(p, old, false);
          }
          await stepUp(auth, p, cmd, session);
        } else ensure(old && old.policyVersion === p.version);
      } else ensure(cmd.policyVersion === undefined && old?.policyVersion === undefined);
      if ((old?.version ?? 0) !== version) throw changed();
      let next: Enrollment;
      let event: 'requested' | 'enrolled' | 'renewed' | 'declined' | 'withdrawn';
      if (cmd.action === 'request') {
        if (old && !['withdrawn', 'declined'].includes(old.state)) throw changed();
        const target = await candidate(userId, cmd.warehouseId, session, p?.charter.reviewerCopies);
        if (target.duty !== cmd.duty) throw changed();
        next = {
          _id: userId,
          ...(p ? { policyVersion: p.version } : {}),
          roleId: target.roleId,
          permissions: target.permissions,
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
          const target = await candidate(
            userId,
            old.warehouseIds[0]!,
            session,
            p?.charter.reviewerCopies,
          );
          if (
            target.roleId !== old.roleId ||
            target.duty !== reviewedDuty(old.permissions, p?.charter.reviewerCopies) ||
            target.permissions.length !== old.permissions.length ||
            target.permissions.some((k) => !old.permissions.includes(k))
          )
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
