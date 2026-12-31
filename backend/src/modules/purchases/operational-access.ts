import mongoose, { type ClientSession } from 'mongoose';
import type { AuthContext } from '../../middleware/require-permission.js';
import type { AuthUser } from '@ims/shared';
import { Session } from '../auth/model.js';
import { verifyOpening } from '../inventory/opening-sheet.js';
import { grantSchema, inspectReceiving, stores } from '../receiving/storage.js';
import { purchasingActor } from './authority.js';
import {
  ensure,
  governed,
  installed,
  receivingDuty,
  requireActive,
  type Policy,
  type OperationalTrust,
  expired,
} from './policy.js';
import { endPurchasingSessions } from './storage.js';

// Return only the intersection on sign-in and refresh too, so the broad
// built-in profile never advertises another duty to a scoped operator.
export function restrictUser(user: AuthUser, rights: readonly string[]) {
  return {
    ...user,
    permissions: user.permissions.filter((k) => rights.includes(k)),
    roles: user.roles.map((role) => ({
      ...role,
      permissions: role.permissions.filter((k) => rights.includes(k)),
    })),
  };
}
export async function operationalProfile(user: AuthUser, trust: OperationalTrust) {
  const p = await installed();
  const binding = p?.bindings.find((m) => m.account === user.id);
  if (!p || !binding || !('sites' in binding)) return user;
  const match = p.charter.operations?.find((m) => m.account === user.id);
  return restrictUser(
    user,
    match && p.charter.reference === trust.reference && p.state === 'active' && !expired(p)
      ? match.permissions
      : [],
  );
}

// Presentation only. Eligibility never supplies a site or a business permission.
export function eligibleOperator(trust: OperationalTrust) {
  return async (id: string) => {
    const policy = await installed();
    return !!(
      policy &&
      policy.charter.reference === trust.reference &&
      policy.state === 'active' &&
      !expired(policy) &&
      policy.charter.operations &&
      (policy.charter.operations.some((m) => m.account === id) ||
        policy.selection?.buyer === id ||
        policy.selection?.orderReviewer === id)
    );
  };
}

// This is a projection of the approved policy into the existing GRN authority.
// It has no HTTP writer. The policy snapshot and the projection commit together.
export async function syncAssignments(p: Policy, session: ClientSession, activate: boolean) {
  const entries = p.charter.operations;
  if (!entries) return;
  const { grants } = stores();
  if (activate && entries.some(receivingDuty))
    ensure((await inspectReceiving(mongoose.connection.db!)) === 'ready');
  for (const m of entries) {
    await endPurchasingSessions(m.account, session);
    if (!receivingDuty(m)) continue;
    const old = await grants.findOne({ _id: m.account }, { session });
    if (!activate) {
      // An unrelated or damaged row must never prevent emergency suspension.
      // Preserve anomalies for reconciliation. The policy itself gates every read and write.
      if (
        old?.active &&
        p.state === 'active' &&
        grantSchema.safeParse(old).success &&
        old.person === m.person &&
        old.roleId === m.role &&
        old.warehouseId === m.sites[0] &&
        p.startsAt === old.validFrom.toISOString()
      )
        await grants.updateOne(
          { _id: m.account, version: old.version, fence: old.fence },
          { $set: { active: false }, $inc: { version: 1, fence: 1 } },
          { session },
        );
      continue;
    }
    if (old)
      ensure(
        grantSchema.safeParse(old).success &&
          !old.active &&
          old.person === m.person &&
          old.roleId === m.role &&
          old.warehouseId === m.sites[0],
      );
    ensure(p.startsAt && p.selection && p.state === 'active');
    const grant = grantSchema.parse({
      _id: m.account,
      roleId: m.role,
      person: m.person,
      warehouseId: m.sites[0],
      permissions: m.permissions,
      verified: true,
      active: true,
      validFrom: new Date(p.startsAt),
      until: new Date(p.selection.expiresAt),
      version: (old?.version ?? 0) + 1,
      fence: (old?.fence ?? 0) + 1,
    });
    if (old)
      ensure(
        (
          await grants.replaceOne(
            { _id: m.account, version: old.version, fence: old.fence },
            grant,
            { session },
          )
        ).matchedCount === 1,
      );
    else await grants.insertOne(grant, { session });
  }
}

// No scope from a role alone. Re-read the same approval and serialize mutations
// against withdrawal, renewal, session rotation and protected directory edits.
export async function assignStock(auth: AuthContext) {
  const actor = String(auth.userId);
  const p = await installed();
  const entry = p?.charter.operations?.find((m) => m.account === actor);
  if (!entry) {
    if (p?.bindings.some((m) => 'sites' in m && m.account === actor)) auth.permissions = [];
    return;
  }
  ensure(p && auth.operations && p.charter.reference === auth.operations.reference);
  await requireActive(p);
  ensure(
    p.startsAt &&
      auth.sessionId &&
      (await Session.exists({
        _id: auth.sessionId,
        userId: actor,
        createdAt: { $gte: new Date(p.startsAt) },
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      })),
  );
  ensure(entry.permissions.every((k) => auth.permissions.includes(k)));
  auth.permissions = entry.permissions;
  if (receivingDuty(entry)) return;
  auth.stockSites = entry.sites;
  auth.stockGuard = async (session, makers = [], opening) => {
    await purchasingActor(auth, session);
    const current = await governed(auth, session);
    ensure(current && current.version === p.version);
    await requireActive(current, session);
    for (const account of makers) {
      const maker = current.bindings.find((m) => m.account === account);
      ensure(maker && maker.duty === 'clerk' && maker.person !== entry.person);
    }
    if (opening) {
      ensure(entry.permissions.includes('inventory.costs.read'));
      await verifyOpening(
        session,
        opening,
        entry.sites,
        current.charter.openingDigest,
        auth.operations?.openingSheet,
      );
    }
  };
}
