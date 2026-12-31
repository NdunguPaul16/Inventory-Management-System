import mongoose from 'mongoose';
import { policyBoard, type PolicyCommand } from '@ims/shared';
import type { AuthContext } from '../../middleware/require-permission.js';
import { AuditLog } from '../audit/model.js';
import { controller } from './enrollment.js';
import { syncAssignments } from './operational-access.js';
import { currentVersion, endGrants, savePolicy } from './commissioning.js';
import {
  ensure,
  expired,
  holder,
  sitesFor,
  stepUp,
  validateDirectory,
  policyKey,
} from './policy.js';

export async function responsibilities(auth: AuthContext) {
  const actor = await controller(auth);
  const p = actor.policy;
  if (!p) return policyBoard.parse({ available: false });
  const users = await validateDirectory(p);
  const sites = await sitesFor(p);
  const events = await AuditLog.find({
    $or: [
      { entityType: 'purchase_policy', entityId: policyKey },
      {
        entityType: 'purchase_authority',
        entityId: { $in: p.charter.members.map((m) => m.account) },
      },
    ],
  })
    .select('action at metadata.version')
    .sort({ at: -1, _id: -1 })
    .limit(25)
    .lean();
  return policyBoard.parse({
    available: true,
    state: p.state,
    version: p.version,
    mode: p.charter.mode,
    until: p.charter.until,
    selection: p.selection,
    startsAt: p.startsAt,
    control: actor.control === 'request' ? 'coordinator' : 'accessReviewer',
    people: p.charter.members.map((m) => ({
      id: m.account,
      duty: m.duty,
      name: users.find((u) => String(u._id) === m.account)!.name,
    })),
    warehouses: sites.map((s) => ({ id: String(s._id), code: s.code, name: s.name })),
    operations: p.charter.operations?.map((m) => ({
      name: users.find((u) => String(u._id) === m.account)!.name,
      duty: m.duty,
      warehouses: m.sites.map((id) => sites.find((s) => String(s._id) === id)!.code),
      permissions: m.permissions,
    })),
    reviewerCopies: p.charter.reviewerCopies,
    history: events
      .filter(
        (e) =>
          /^purchase\.(policy|access)\.[a-z]+$/.test(e.action) &&
          typeof e.metadata?.version === 'number',
      )
      .map((e) => ({ event: e.action, at: e.at.toISOString(), version: e.metadata!.version })),
  });
}

export async function decidePolicy(auth: AuthContext, cmd: PolicyCommand) {
  return mongoose.connection.transaction(async (session) => {
    const actor = await controller(auth, session);
    const p = actor.policy;
    ensure(p && p.state !== 'revoked');
    currentVersion(p.version, cmd.version);
    const next = { ...p, version: p.version + 1 };
    if (cmd.action === 'suspend' || cmd.action === 'withdraw') {
      ensure(cmd.action === 'withdraw' || p.state !== 'suspended');
      next.state = cmd.action === 'withdraw' ? 'revoked' : 'suspended';
      await endGrants(p, session, actor.id);
    } else {
      await validateDirectory(p, session);
      await sitesFor(p, session);
      await stepUp(auth, p, cmd, session);
      if (cmd.action === 'propose') {
        ensure(
          actor.control === 'request' &&
            p.state !== 'pending' &&
            cmd.mode === p.charter.mode &&
            p.charter.sites.includes(cmd.warehouse) &&
            Date.parse(cmd.expiresAt) > Date.now() &&
            Date.parse(cmd.expiresAt) <= Date.parse(p.charter.until),
        );
        next.selection = {
          buyer: cmd.buyer,
          orderReviewer: cmd.orderReviewer,
          warehouse: cmd.warehouse,
          mode: cmd.mode,
          expiresAt: cmd.expiresAt,
        };
        next.state = 'pending';
        next.proposer = actor.id;
        next.startsAt = null;
        next.decider = null;
        // Close existing grants before renewal. No actor keeps access through an open proposal.
        await endGrants(p, session, actor.id);
      } else {
        ensure(
          actor.control === 'review' &&
            p.state === 'pending' &&
            p.selection &&
            p.proposer === holder(p, 'coordinator').account &&
            p.proposer !== actor.id,
        );
        if (cmd.action === 'approve') {
          ensure(!expired(p));
          next.state = 'active';
          next.decider = actor.id;
          next.startsAt = new Date().toISOString();
          await syncAssignments(next, session, true);
        } else next.state = 'suspended';
      }
    }
    return savePolicy(next, cmd.action, actor.id, session);
  });
}
