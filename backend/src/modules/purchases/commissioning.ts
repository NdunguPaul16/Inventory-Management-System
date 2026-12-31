import mongoose, { type ClientSession } from 'mongoose';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../../lib/errors.js';
import { AuditLog } from '../audit/model.js';
import { writeAuditLog } from '../audit/service.js';
import { User } from '../users/model.js';
import { Role } from '../roles/model.js';
import { Location } from '../inventory/locations/model.js';
import { endPurchasingSessions, inspectOrders, orderStorage, revokeEnrollment } from './storage.js';
import {
  charter,
  directory,
  roleKeys,
  checkStructure,
  ensure,
  installed,
  isolatedReview,
  policyKey,
  policyStore,
  sitesFor,
  snapshot,
  validateDirectory,
  type Policy,
  type Verification,
} from './policy.js';
import { readMandate } from './operating-proof.js';
import { syncAssignments } from './operational-access.js';

export function currentVersion(observed: number, expected: number) {
  if (observed !== expected)
    throw AppError.conflict('Responsibilities changed. Refresh and check the current version.');
}
type Event =
  | 'commission'
  | 'transition'
  | 'recover'
  | 'propose'
  | 'approve'
  | 'decline'
  | 'suspend'
  | 'withdraw';
export async function savePolicy(
  next: Policy,
  event: Event,
  actorId: string | undefined,
  session: ClientSession,
) {
  const p = checkStructure(next);
  if (p.version === 1) await policyStore().insertOne(p, { session });
  else {
    const saved = await policyStore().replaceOne({ _id: policyKey, version: p.version - 1 }, p, {
      session,
    });
    ensure(saved.matchedCount === 1);
  }
  await writeAuditLog({
    actorId,
    action: 'purchase.policy.' + event,
    entityType: 'purchase_policy',
    entityId: policyKey,
    metadata: { version: p.version, snapshot: snapshot(p) },
    session,
  });
  return { state: p.state, version: p.version };
}
export async function endGrants(p: Policy, session: ClientSession, actorId: string) {
  await syncAssignments(p, session, false);
  for (const m of p.charter.members) {
    if (m.duty === 'buyer' || m.duty === 'orderReviewer') {
      await revokeEnrollment({ _id: m.account }, actorId, session);
      await endPurchasingSessions(m.account, session);
    }
  }
}

// An offline operation only. Evidence is resolved by the trusted verifier, never a client.
export async function commission(
  review: Verification,
  kind: 'commission' | 'recover' | 'transition',
  version: number,
) {
  isolatedReview(review);
  const input = charter.parse(await review.attest(kind, version));
  return prepare(input, kind, version);
}

// Offline only. Pin the exact privately confirmed package again immediately before use.
export async function prepareSigned(reference: string) {
  const db = mongoose.connection.db;
  const handoff = await readMandate();
  ensure(db && handoff && handoff.input.reference === reference);
  await handoff.target(db);
  return prepare(handoff.input, handoff.kind, handoff.input.version);
}
async function prepare(
  input: Policy['charter'],
  kind: 'commission' | 'recover' | 'transition',
  version: number,
) {
  currentVersion(input.version, version);
  const now = Date.now();
  ensure(
    Date.parse(input.verifiedAt) <= now &&
      now - Date.parse(input.verifiedAt) <= 300000 &&
      Date.parse(input.until) > now,
  );
  ensure((await inspectOrders(mongoose.connection.db!)) === 'ready');
  return mongoose.connection.transaction(async (session) => {
    ensure(
      Date.now() - Date.parse(input.verifiedAt) <= 300000 && Date.parse(input.until) > Date.now(),
    );
    const old = await installed(session);
    currentVersion(old?.version ?? 0, version);
    ensure(
      old
        ? kind !== 'commission' &&
            ['revoked', 'suspended'].includes(old.state) &&
            (kind === 'transition') === (input.mode !== old.charter.mode)
        : kind === 'commission',
    );
    ensure(
      !(await AuditLog.exists({
        entityType: 'purchase_policy',
        entityId: policyKey,
        $or: [
          { 'metadata.snapshot.charter.reference': input.reference },
          { 'metadata.snapshot.charter.signatory': { $in: directory(input).map((m) => m.person) } },
          { 'metadata.snapshot.charter.witness': { $in: directory(input).map((m) => m.person) } },
        ],
      }).session(session)),
    );
    // Unknown records, pending Standard requests and active Standard grants need
    // a separate reconciliation. Never silently convert or erase them.
    const store = orderStorage();
    const existing = await store.authority.find({ _id: { $ne: policyKey } }, { session }).toArray();
    ensure(
      existing.every(
        (r) =>
          /^[a-f0-9]{24}$/.test(r._id) &&
          Number.isSafeInteger(r.version) &&
          r.version > 0 &&
          Number.isSafeInteger(r.fence) &&
          r.fence >= 0 &&
          Array.isArray(r.warehouseIds) &&
          r.warehouseIds.length === 1 &&
          r.active === false &&
          ['declined', 'withdrawn'].includes(r.state),
      ),
    );
    const bindings = [...(old?.bindings ?? [])];
    for (const entry of directory(input)) {
      const known = bindings.find((m) => m.account === entry.account);
      if (known) {
        ensure(
          isDeepStrictEqual(entry, known) &&
            old &&
            directory(old.charter).some((m) => m.account === entry.account),
        );
      } else bindings.push(entry);
    }
    const next = checkStructure({
      _id: policyKey,
      version: version + 1,
      fence: old?.fence ?? 0,
      charter: input,
      bindings,
      state: 'prepared',
      selection: null,
      proposer: null,
      decider: null,
      startsAt: null,
    });
    // Every previous maker must have a retained, independently verified owner.
    const participants = await store.orders.distinct('participants', {}, { session });
    ensure(participants.every((id) => bindings.some((m) => m.account === id)));
    const makers = await store.history.distinct(
      'actorId',
      { action: { $in: ['create', 'edit', 'submit'] } },
      { session },
    );
    ensure(makers.every((id) => bindings.some((m) => m.account === id)));
    await validateDirectory(next, session);
    await sitesFor(next, session);
    const members = directory(input);
    const accounts = members.map((m) => m.account);
    // Serialize initial verification with other edits to the pre-provisioned identities.
    const locked = await User.updateMany(
      { _id: { $in: accounts }, isActive: true },
      { $inc: { __v: 1 } },
      { session, timestamps: false },
    );
    ensure(locked.modifiedCount === accounts.length);
    const roles = [...new Set(members.flatMap(roleKeys))];
    const lockedRoles = await Role.updateMany(
      { _id: { $in: roles } },
      { $inc: { __v: 1 } },
      { session, timestamps: false },
    );
    ensure(lockedRoles.modifiedCount === roles.length);
    const locations = await Location.updateMany(
      { _id: { $in: input.sites }, isActive: true, type: 'WAREHOUSE' },
      { $inc: { __v: 1 } },
      { session, timestamps: false },
    );
    ensure(locations.modifiedCount === input.sites.length);
    for (const prior of old ? directory(old.charter) : []) {
      if (!accounts.includes(prior.account)) {
        await endPurchasingSessions(prior.account, session);
        await User.updateOne({ _id: prior.account }, { $set: { isActive: false } }, { session });
      }
    }
    for (const id of accounts) await endPurchasingSessions(id, session);
    return savePolicy(next, kind, undefined, session);
  });
}

// All generic editors share these checks. Emergency deactivation remains possible.
export async function protectDirectory(
  change: { account: string; deactivate: boolean } | { role: string } | { site: string },
  actorId: string,
  session: ClientSession,
) {
  const p = await installed(session);
  if (!p) return;
  if ('role' in change) {
    ensure(!p.bindings.some((m) => roleKeys(m).includes(change.role)));
    return;
  }
  if ('account' in change) {
    if (!p.bindings.some((m) => m.account === change.account)) return;
    ensure(change.deactivate);
    if (!directory(p.charter).some((m) => m.account === change.account)) return;
  } else if (!p.charter.sites.includes(change.site)) return;
  if (p.state === 'revoked' || p.state === 'suspended') return;
  await endGrants(p, session, actorId);
  await savePolicy(
    { ...p, state: 'suspended', version: p.version + 1 },
    'suspend',
    actorId,
    session,
  );
}
