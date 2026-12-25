import * as argon2 from 'argon2';
import {
  bootstrapAdminSchema,
  type BootstrapAdminInput,
  type CreateUserInput,
  type UpdateUserInput,
} from '@ims/shared';
import mongoose, { Types, type ClientSession } from 'mongoose';
import { isPurchasingGrant } from '@ims/shared';
import { revokeEnrollment } from '../purchases/storage.js';
import { revokeUserSessions } from '../auth/model.js';
import { protectDirectory } from '../purchases/commissioning.js';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { Role, type RoleDoc } from '../roles/model.js';
import { BootstrapLock } from './bootstrap-lock-model.js';
import { User, type UserDoc } from './model.js';
import { checkAssignment, checkUserEdit, directoryActor, fenceRoles } from './delegation.js';

export const PASSWORD_HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, PASSWORD_HASH_OPTIONS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  return argon2.verify(hash, password);
}

export function publicRole(role: RoleDoc) {
  return {
    id: String(role._id),
    name: role.name,
    description: role.description ?? null,
    permissions: [...role.permissions].sort(),
    isSystem: role.isSystem,
  };
}

export function permissionsForRoles(roles: RoleDoc[]): string[] {
  return [...new Set(roles.flatMap((role) => role.permissions))].sort();
}

export function publicUser(user: UserDoc, roles: RoleDoc[]) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    roleIds: user.roleIds.map(String),
    roles: roles.map(publicRole),
    permissions: permissionsForRoles(roles),
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

async function requireRoles(roleIds: string[], session?: ClientSession) {
  if (roleIds.some((roleId) => !Types.ObjectId.isValid(roleId))) {
    throw AppError.badRequest('One or more role ids are invalid');
  }
  const roles = await Role.find({ _id: { $in: roleIds } }).session(session ?? null);
  if (roles.length !== new Set(roleIds).size)
    throw AppError.badRequest('One or more roles do not exist');
  return roles;
}

export async function getUserWithRoles(id: string, session?: ClientSession) {
  if (!Types.ObjectId.isValid(id)) return undefined;
  const user = await User.findById(id).session(session ?? null);
  if (!user) return undefined;
  const roles = await Role.find({ _id: { $in: user.roleIds } }).session(session ?? null);
  return { user, roles };
}

export async function listUsers() {
  const users = await User.find().sort({ name: 1 });
  const roleIds = users.flatMap((user) => user.roleIds);
  const roles = await Role.find({ _id: { $in: roleIds } });
  const rolesById = new Map(roles.map((role) => [String(role._id), role]));
  return users.map((user) =>
    publicUser(
      user,
      user.roleIds.flatMap((roleId) => {
        const role = rolesById.get(String(roleId));
        return role ? [role] : [];
      }),
    ),
  );
}

export async function createUser(input: CreateUserInput, actorId: string) {
  const passwordHash = await hashPassword(input.password);
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(async () => {
      const actor = await directoryActor(actorId, 'users.create', session);
      const roles = await requireRoles(input.roleIds, session);
      await fenceRoles(
        roles.map((r) => r._id),
        session,
      );
      checkAssignment(actor, roles);
      if (roles.some((r) => r.permissions.some(isPurchasingGrant)))
        throw AppError.forbidden('Purchasing assignments require independent review.');
      const [user] = await User.create(
        [
          {
            name: input.name,
            email: input.email,
            passwordHash,
            roleIds: roles.map((role) => role._id),
          },
        ],
        { session },
      );
      if (!user) throw new Error('User was not created');
      const created = publicUser(user, roles);
      await writeAuditLog({
        actorId,
        action: 'user.create',
        entityType: 'user',
        entityId: user._id,
        after: created,
        session,
      });
      return created;
    });
    if (!result) throw new Error('User transaction completed without a result');
    return result;
  } finally {
    await session.endSession();
  }
}

export async function updateUser(id: string, input: UpdateUserInput, actorId: string) {
  const passwordHash =
    input.password !== undefined ? await hashPassword(input.password) : undefined;
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(async () => {
      const actor = await directoryActor(actorId, 'users.update', session);
      const current = await getUserWithRoles(id, session);
      if (!current) throw AppError.notFound('User not found');
      const before = publicUser(current.user, current.roles);
      await protectDirectory(
        {
          account: String(current.user._id),
          deactivate: input.isActive === false && Object.keys(input).length === 1,
        },
        actorId,
        session,
      );
      const roles = input.roleIds ? await requireRoles(input.roleIds, session) : current.roles;
      checkUserEdit(actor, current.user, current.roles, roles, input);
      const actorRoles = new Set(actor.roles.map((r) => String(r._id)));
      await fenceRoles(
        [...current.user.roleIds, ...roles.map((r) => r._id)].filter(
          (key) => !actorRoles.has(String(key)),
        ),
        session,
      );
      const protectedAccount = current.roles.some((r) => r.permissions.some(isPurchasingGrant));
      if (
        (input.roleIds && roles.some((r) => r.permissions.some(isPurchasingGrant))) ||
        (protectedAccount &&
          (input.password !== undefined || input.name !== undefined || input.isActive === true))
      )
        throw AppError.forbidden('Purchasing assignments require independent review.');
      if (
        input.roleIds !== undefined ||
        input.isActive !== undefined ||
        input.password !== undefined
      ) {
        await revokeEnrollment({ _id: String(current.user._id) }, actorId, session);
        const administrativeReset =
          passwordHash !== undefined && actorId !== String(current.user._id);
        const activationChanged =
          input.isActive !== undefined && input.isActive !== current.user.isActive;
        if (protectedAccount || administrativeReset || activationChanged)
          await revokeUserSessions(String(current.user._id), session);
      }
      const admin = current.roles.find((role) => role.isSystem && role.name === 'Admin');
      if (
        current.user.isActive &&
        admin &&
        (input.isActive === false || !roles.some((role) => role._id.equals(admin._id)))
      ) {
        // The common Admin role version was already fenced in this transaction.
        // Concurrent removals must recheck the replacement against the winning write.
        const replacement = await User.exists({
          _id: { $ne: current.user._id },
          isActive: true,
          roleIds: admin._id,
        }).session(session);
        if (!replacement)
          throw AppError.conflict(
            'Keep at least one active administrator. Assign another Admin first.',
          );
      }
      if (input.name !== undefined) current.user.name = input.name;
      if (input.isActive !== undefined) current.user.isActive = input.isActive;
      if (input.roleIds !== undefined) current.user.roleIds = roles.map((role) => role._id);
      if (passwordHash !== undefined) current.user.passwordHash = passwordHash;
      await current.user.save({ session });
      const updated = publicUser(current.user, roles);
      await writeAuditLog({
        actorId,
        action: 'user.update',
        entityType: 'user',
        entityId: current.user._id,
        before,
        after: updated,
        metadata: { passwordChanged: passwordHash !== undefined },
        session,
      });
      return updated;
    });
    if (!result) throw new Error('User transaction completed without a result');
    return result;
  } finally {
    await session.endSession();
  }
}

/** Creates the initial administrator only when the users collection is empty. */
export async function bootstrapAdministrator(
  input: BootstrapAdminInput,
  { preparedSchema = false } = {},
): Promise<boolean> {
  const credentials = bootstrapAdminSchema.parse(input);
  const passwordHash = await hashPassword(credentials.password);
  if (!preparedSchema) {
    try {
      await BootstrapLock.createCollection();
    } catch (error) {
      if (!isMongoErrorCode(error, 48)) throw error;
    }
  }

  const session = await mongoose.startSession();
  try {
    try {
      return (
        (await session.withTransaction(async () => {
          const lockId = 'initial-administrator';
          if (await BootstrapLock.exists({ _id: lockId }).session(session)) return false;
          const existing = await User.exists({}).session(session);
          if (existing) return false;
          const administrator = await Role.findOne({ name: 'Admin' }).session(session);
          if (!administrator) throw new Error('Default Admin role has not been seeded');
          if (
            !administrator.isSystem ||
            administrator.permissions.length !== 1 ||
            administrator.permissions[0] !== '*'
          )
            throw new Error('Unexpected system Admin permissions');
          await BootstrapLock.create([{ _id: lockId, createdAt: new Date() }], { session });
          const [user] = await User.create(
            [
              {
                name: credentials.name,
                email: credentials.email,
                passwordHash,
                roleIds: [administrator._id],
              },
            ],
            { session },
          );
          if (!user) throw new Error('Bootstrap administrator was not created');
          await writeAuditLog({
            action: 'user.bootstrap',
            entityType: 'user',
            entityId: user._id,
            after: publicUser(user, [administrator]),
            metadata: { source: 'cli' },
            session,
          });
          return true;
        })) ?? false
      );
    } catch (error) {
      if (!isMongoErrorCode(error, 11_000)) throw error;
      const lock = await BootstrapLock.exists({ _id: 'initial-administrator' });
      const user = await User.exists({});
      if (lock || user) return false;
      throw error;
    }
  } finally {
    await session.endSession();
  }
}

function isMongoErrorCode(error: unknown, code: number): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}
