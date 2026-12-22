import type { CreateRoleInput, UpdateRoleInput } from '@ims/shared';
import mongoose, { Types } from 'mongoose';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { Role, type RoleDoc } from './model.js';
import { refuseNewOrderGrants } from '../purchases/authority.js';
import { protectDirectory } from '../purchases/commissioning.js';
import { revokeEnrollment, endPurchasingSessions } from '../purchases/storage.js';
import { isPurchasingGrant } from '@ims/shared';
import { User } from '../users/model.js';
import { checkRoleCreation, checkRoleEdit, directoryActor } from '../users/delegation.js';

export const DEFAULT_ROLES: Array<
  Pick<RoleDoc, 'name' | 'description' | 'permissions' | 'isSystem'>
> = [
  { name: 'Admin', description: 'Full system access', permissions: ['*'], isSystem: true },
  {
    name: 'Owner / Manager',
    description: 'Read access and approval authority',
    permissions: [
      'dashboard.read',
      'reports.read',
      'inventory.items.read',
      'inventory.locations.read',
      'inventory.balances.read',
      'inventory.layers.read',
      'inventory.movements.read',
      'inventory.reconciliation.read',
      'inventory.requests.read',
      'inventory.opening.approve',
      'inventory.opening.post',
      'inventory.adjustments.request',
      'inventory.adjustments.approve',
      'inventory.adjustments.post',
      'inventory.movements.reverse.request',
      'inventory.movements.reverse.approve',
      'inventory.movements.reverse.post',
      'inventory.transfers.post',
      'inventory.counts.read',
      'inventory.counts.freeze',
      'inventory.counts.enter',
      'inventory.counts.approve',
      'inventory.counts.post',
      'purchasing.approve',
      'sales.approve',
      'settings.read',
      'audit.read',
    ],
    isSystem: true,
  },
  {
    name: 'Purchasing Officer',
    description: 'Purchasing and import workflows',
    permissions: [
      'suppliers.read',
      'suppliers.create',
      'suppliers.update',
      'suppliers.activity.read',
      'purchasing.*',
      'inventory.balances.read',
    ],
    isSystem: true,
  },
  {
    name: 'Storekeeper',
    description: 'Stock receiving, transfers and counts',
    permissions: [
      'inventory.items.read',
      'inventory.locations.read',
      'inventory.balances.read',
      'inventory.layers.read',
      'inventory.movements.read',
      'inventory.requests.read',
      'inventory.adjustments.request',
      'inventory.transfers.post',
      'inventory.counts.read',
      'inventory.counts.freeze',
      'inventory.counts.enter',
      'deliveries.create',
      'deliveries.read',
    ],
    isSystem: true,
  },
  {
    name: 'Workshop Supervisor',
    description: 'Workshop and production workflows',
    permissions: ['boms.*', 'production.*', 'inventory.balances.read'],
    isSystem: true,
  },
  {
    name: 'Sales Officer',
    description: 'Sales and customer workflows',
    permissions: [
      'customers.read',
      'customers.create',
      'sales.read',
      'sales.quotes.create',
      'sales.orders.create',
      'sales.invoices.create',
      'receipts.create',
      'inventory.balances.read',
    ],
    isSystem: true,
  },
  {
    name: 'Accountant',
    description: 'Finance and financial reports',
    permissions: ['finance.*', 'reports.*', 'inventory.valuation.read'],
    isSystem: true,
  },
  {
    name: 'Viewer / Auditor',
    description: 'Read-only and audit access',
    permissions: ['dashboard.read', 'reports.read', 'inventory.balances.read', 'audit.read'],
    isSystem: true,
  },
];

function publicRole(role: RoleDoc) {
  return {
    id: String(role._id),
    name: role.name,
    description: role.description ?? null,
    permissions: [...role.permissions].sort(),
    isSystem: role.isSystem,
  };
}

export async function seedDefaultRoles(options: { initialOnly?: boolean } = {}): Promise<void> {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      if (options.initialOnly && (await Role.exists({}).session(session))) {
        throw new Error('Initial role setup requires an empty role collection');
      }
      for (const definition of DEFAULT_ROLES) {
        const role = await Role.findOne({ name: definition.name }).session(session);
        if (!role) {
          const [created] = await Role.create([definition], { session });
          if (!created) throw new Error('Default role was not created');
          await writeAuditLog({
            action: 'role.seed',
            entityType: 'role',
            entityId: created._id,
            after: publicRole(created),
            metadata: { source: 'startup' },
            session,
          });
          continue;
        }
        if (
          role.isSystem !== true ||
          [...role.permissions].sort().join('\0') !== [...definition.permissions].sort().join('\0')
        ) {
          const before = publicRole(role);
          role.permissions = [...definition.permissions];
          role.isSystem = true;
          await role.save({ session });
          await writeAuditLog({
            action: 'role.seed.sync',
            entityType: 'role',
            entityId: role._id,
            before,
            after: publicRole(role),
            metadata: { source: 'startup' },
            session,
          });
        }
      }
    });
  } finally {
    await session.endSession();
  }
}

export async function listRoles() {
  const roles = await Role.find().sort({ name: 1 });
  return roles.map((role) => publicRole(role));
}

export async function createRole(input: CreateRoleInput, actorId: string) {
  refuseNewOrderGrants(input.permissions);
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(async () => {
      const actor = await directoryActor(actorId, 'roles.create', session);
      checkRoleCreation(actor, input.permissions);
      const [role] = await Role.create(
        [
          {
            name: input.name,
            description: input.description,
            permissions: [...new Set(input.permissions)].sort(),
          },
        ],
        { session },
      );
      if (!role) throw new Error('Role was not created');
      const created = publicRole(role);
      await writeAuditLog({
        actorId,
        action: 'role.create',
        entityType: 'role',
        entityId: role._id,
        after: created,
        session,
      });
      return created;
    });
    if (!result) throw new Error('Role transaction completed without a result');
    return result;
  } finally {
    await session.endSession();
  }
}

export async function updateRole(id: string, input: UpdateRoleInput, actorId: string) {
  if (!Types.ObjectId.isValid(id)) throw AppError.notFound('Role not found');
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(async () => {
      const actor = await directoryActor(actorId, 'roles.update', session);
      const role = await Role.findById(id).session(session);
      if (!role) throw AppError.notFound('Role not found');
      if (
        role.isSystem &&
        (input.permissions !== undefined || (input.name && input.name !== role.name))
      ) {
        throw AppError.badRequest('System role names and permissions cannot be changed');
      }
      await checkRoleEdit(actor, role, input.permissions, session);
      const before = publicRole(role);
      await protectDirectory({ role: String(role._id) }, actorId, session);
      if (input.name !== undefined) role.name = input.name;
      if (input.description !== undefined) role.description = input.description ?? undefined;
      if (input.permissions !== undefined) {
        refuseNewOrderGrants(input.permissions, role.permissions);
        await revokeEnrollment({ roleId: id.toLowerCase() }, actorId, session);
        if (role.permissions.some(isPurchasingGrant)) {
          const members = await User.find({ roleIds: role._id }).select('_id').session(session);
          for (const member of members) await endPurchasingSessions(String(member._id), session);
        }
      }
      if (input.permissions !== undefined)
        role.permissions = [...new Set(input.permissions)].sort();
      await role.save({ session });
      const updated = publicRole(role);
      await writeAuditLog({
        actorId,
        action: 'role.update',
        entityType: 'role',
        entityId: role._id,
        before,
        after: updated,
        session,
      });
      return updated;
    });
    if (!result) throw new Error('Role transaction completed without a result');
    return result;
  } finally {
    await session.endSession();
  }
}
