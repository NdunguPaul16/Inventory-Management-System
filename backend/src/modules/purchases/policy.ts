import mongoose, { type ClientSession, type mongo } from 'mongoose';
import { isDeepStrictEqual } from 'node:util';
import type { Proof } from './operating-proof.js';
import {
  z,
  accessControls,
  purchasingDuties,
  purchasingMode,
  policyState,
  policySelection,
  responsibility,
  operationalDuty,
  poPermissions,
  receiptPermissions as grn,
  type AccessChange,
  type PolicyCommand,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import type { AuthContext } from '../../middleware/require-permission.js';
import { AuditLog } from '../audit/model.js';
import { Role } from '../roles/model.js';
import { DEFAULT_ROLES } from '../roles/service.js';
import { User } from '../users/model.js';
import { Location } from '../inventory/locations/model.js';
import { orderStorage, inspectOrders, type Enrollment } from './storage.js';

export const policyKey = 'control:responsibilities:1';
const account = z.string().regex(/^[a-f0-9]{24}$/);
// Compare the same UUID consistently even if an issuer changes letter case.
const person = z.uuidv4().transform((value) => value.toLowerCase());
const binding = z.strictObject({ account, role: account, person, duty: responsibility });
const assignment = binding.extend({
  costRole: account.optional(),
  duty: operationalDuty,
  sites: z.array(account).min(1).max(30),
  permissions: z.array(z.string()).min(1).max(30),
});
export type Assignment = z.infer<typeof assignment>;
export const charter = z.strictObject({
  // Pin the privately verified sheet without copying costs into access or audit records.
  openingDigest: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  operations: z.array(assignment).min(1).max(60).optional(),
  reviewerCopies: z
    .array(z.enum([poPermissions.audit, poPermissions.export]))
    .min(1)
    .max(2)
    .optional(),
  mode: purchasingMode,
  until: z.iso.datetime(),
  sites: z.array(account).min(1).max(30),
  members: z.array(binding).min(5).max(30),
  // Opaque references from the independent proofing process. Never accept these from an HTTP body.
  reference: person,
  witness: person,
  signatory: person,
  ownershipChecked: z.literal(true),
  separateCredentials: z.literal(true),
  strongAuthentication: z.literal(true),
  verifiedAt: z.iso.datetime(),
  version: z.number().int().nonnegative(),
});
export type Charter = z.infer<typeof charter>;
export type Member = Charter['members'][number];
const policySchema = z.strictObject({
  _id: z.literal(policyKey),
  version: z.number().int().positive(),
  fence: z.number().int().nonnegative(),
  charter,
  bindings: z.array(z.union([binding, assignment])).max(500),
  state: policyState,
  selection: policySelection.nullable(),
  proposer: account.nullable(),
  decider: account.nullable(),
  startsAt: z.iso.datetime().nullable(),
});
export type Policy = z.infer<typeof policySchema>;
export const policyStore = () =>
  mongoose.connection.db!.collection<Policy>(orderStorage().authority.collectionName);
export const denied = () =>
  AppError.forbidden('Purchasing requires current independent authorization.');
export function ensure(value: unknown): asserts value {
  if (!value) throw denied();
}

// No public commissioning endpoint. The running server pins the independently
// verified mandate, not a database name, client header or test switch.
export interface OperationalTrust {
  reference: string;
  openingSheet?: unknown;
  forDecision?: (proof?: Proof) => Verification['secondFactor'];
  secondFactor: Verification['secondFactor'];
}
// The server must supply both independent evidence and a fresh action-bound factor.
export interface Verification {
  db: mongo.Db;
  attest: (kind: 'commission' | 'recover' | 'transition', version: number) => Promise<Charter>;
  secondFactor: (challenge: {
    userId: string;
    sessionId: string;
    version: number;
    command: PolicyCommand | AccessChange;
  }) => Promise<boolean>;
}
export function isolatedReview(review: Verification | undefined): asserts review is Verification {
  const db = mongoose.connection.db;
  const options = db?.client.options;
  const host = options?.hosts[0];
  ensure(
    review &&
      process.env.NODE_ENV === 'test' &&
      db &&
      db === review.db &&
      /^test_[a-f0-9]{8}$/.test(db.databaseName) &&
      options?.credentials?.username &&
      options.hosts.length === 1 &&
      host?.host === '127.0.0.1' &&
      host.port &&
      ![27017, 27018].includes(host.port),
  );
}
const permissions = {
  admin: ['*'],
  coordinator: [accessControls.request],
  accessReviewer: [accessControls.review],
  buyer: purchasingDuties.Buyer,
  orderReviewer: purchasingDuties['Independent Reviewer'],
} as const;
export function holder(p: Policy, duty: Member['duty']) {
  const entry = p.charter.members.find((m) => m.duty === duty);
  ensure(entry);
  return entry;
}
export function directory(c: Charter) {
  return [...c.members, ...(c.operations ?? [])];
}
const stockRead = [
  'balances.read',
  'balances.export',
  'costs.read',
  'valuation.read',
  'layers.read',
  'movements.read',
  'locations.read',
  'items.read',
  'reconciliation.read',
  'requests.read',
  'counts.read',
];
const stock = (...keys: string[]) => [...stockRead, ...keys].map((k) => 'inventory.' + k);
const allowed = {
  catalogue: [
    'inventory.items.read',
    'inventory.items.create',
    'inventory.locations.read',
    'suppliers.read',
    'suppliers.create',
  ],
  clerk: stock(
    'opening.request',
    'adjustments.request',
    'counts.freeze',
    'counts.enter',
    'transfers.post',
  ),
  stockReviewer: stock(
    'opening.approve',
    'opening.post',
    'adjustments.approve',
    'adjustments.post',
    'counts.approve',
    'counts.post',
  ),
  observer: stock(),
  receiver: [grn.read, grn.prepare, grn.submit, grn['costs.read']],
  inspector: [
    grn.read,
    grn.review,
    grn.post,
    grn['costs.read'],
    grn.export,
    grn.audit,
    grn.reconcile,
  ],
};
export const receivingDuty = (a: Assignment) => a.duty === 'receiver' || a.duty === 'inspector';
function validateOperations(p: Policy) {
  const { operations, reviewerCopies, sites } = p.charter;
  if (p.charter.openingDigest) ensure(operations);
  if (reviewerCopies) ensure(operations && new Set(reviewerCopies).size === reviewerCopies.length);
  const full = directory(p.charter);
  ensure(new Set(full.map((m) => m.account)).size === full.length);
  const duties = new Map<string, string>();
  const operating = operations || p.bindings.some((entry) => 'sites' in entry);
  for (const m of p.bindings) {
    const side =
      m.duty === 'admin' || m.duty === 'coordinator'
        ? 'administration'
        : m.duty === 'accessReviewer'
          ? 'control'
          : m.duty === 'observer'
            ? 'observer'
            : ['buyer', 'clerk', 'receiver', 'catalogue'].includes(m.duty)
              ? 'prepare'
              : 'approve';
    if (operating) ensure(!duties.has(m.person) || duties.get(m.person) === side);
    duties.set(m.person, side);
  }
  for (const m of operations ?? []) {
    const rights = m.permissions;
    if (m.costRole)
      ensure(
        m.duty === 'stockReviewer' &&
          m.costRole !== m.role &&
          rights.includes('inventory.costs.read'),
      );
    ensure(
      new Set(rights).size === rights.length &&
        rights.every((k) => allowed[m.duty].includes(k)) &&
        new Set(m.sites).size === m.sites.length &&
        m.sites.every((site) => sites.includes(site)) &&
        p.bindings.some((b) => isDeepStrictEqual(b, m)),
    );
    if (receivingDuty(m))
      ensure(
        m.sites.length === 1 &&
          rights.includes(grn.read) &&
          (!rights.includes(grn.post) || rights.includes(grn.review)) &&
          (!(rights.includes(grn.post) || rights.includes(grn.reconcile)) ||
            rights.includes(grn['costs.read'])),
      );
  }
}
export function checkStructure(input: Policy): Policy {
  const result = policySchema.safeParse(input);
  ensure(result.success);
  const p = result.data;
  validateOperations(p);
  const { members, mode, witness, signatory, sites } = p.charter;
  for (const duty of responsibility.options) {
    const count = members.filter((m) => m.duty === duty).length;
    ensure(duty === 'buyer' || duty === 'orderReviewer' ? count >= 1 : count === 1);
  }
  ensure(
    new Set(sites).size === sites.length &&
      witness !== signatory &&
      !p.bindings.some((m) => m.person === witness || m.person === signatory),
  );
  ensure(new Set(p.bindings.map((m) => m.account)).size === p.bindings.length);
  // New credentials cannot turn a former operator into their own controller,
  // or swap the request and review responsibilities between two people.
  const domains = new Map<string, string>();
  for (const m of p.bindings) {
    const domain =
      'sites' in m || m.duty === 'buyer' || m.duty === 'orderReviewer'
        ? 'operator'
        : m.duty === 'accessReviewer'
          ? 'review'
          : 'administration';
    ensure(!domains.has(m.person) || domains.get(m.person) === domain);
    domains.set(m.person, domain);
  }
  ensure(members.every((m) => p.bindings.some((entry) => isDeepStrictEqual(m, entry))));
  const compact = mode === 'compact';
  ensure((holder(p, 'admin').person === holder(p, 'coordinator').person) === compact);
  ensure(
    new Set(members.map((m) => m.account)).size === members.length &&
      new Set(members.map((m) => m.person)).size === members.length - Number(compact),
  );
  if (p.selection) {
    const s = p.selection;
    ensure(
      s.mode === mode &&
        sites.includes(s.warehouse) &&
        p.proposer === holder(p, 'coordinator').account &&
        members.some((m) => m.account === s.buyer && m.duty === 'buyer') &&
        members.some((m) => m.account === s.orderReviewer && m.duty === 'orderReviewer') &&
        Date.parse(s.expiresAt) <= Date.parse(p.charter.until),
    );
  }
  if (p.state === 'active')
    ensure(
      p.selection &&
        p.startsAt &&
        p.decider === holder(p, 'accessReviewer').account &&
        Date.parse(p.startsAt) < Date.parse(p.selection.expiresAt),
    );
  if (p.state === 'pending') ensure(p.selection && !p.startsAt && !p.decider);
  return p;
}
// Audit copy is an independent activation witness. A missing, damaged or rolled-back
// document must never turn a commissioned installation into unmanaged Standard.
export function snapshot(p: Policy) {
  return { ...p, fence: 0 };
}
export async function installed(session?: ClientSession) {
  const doc = await policyStore().findOne({ _id: policyKey }, { session });
  const anchor = await AuditLog.findOne({ entityType: 'purchase_policy', entityId: policyKey })
    .sort({ 'metadata.version': -1 })
    .session(session ?? null)
    .lean();
  if (!doc && !anchor) return null;
  ensure(doc && anchor);
  const policy = checkStructure(doc);
  ensure(
    anchor.metadata?.version === policy.version &&
      isDeepStrictEqual(anchor.metadata?.snapshot, snapshot(policy)),
  );
  return policy;
}
export const roleKeys = (m: Member | Assignment) =>
  'costRole' in m && m.costRole ? [m.role, m.costRole] : [m.role];
export async function validateDirectory(
  p: Policy,
  session?: ClientSession,
  subset = directory(p.charter),
) {
  const ids = subset.map((m) => m.account);
  const roles = [...new Set(subset.flatMap(roleKeys))];
  const users = await User.find({ _id: { $in: ids }, isActive: true })
    .select('roleIds name')
    .session(session ?? null)
    .lean();
  const records = await Role.find({ _id: { $in: roles } })
    .session(session ?? null)
    .lean();
  for (const m of subset) {
    const user = users.find((u) => String(u._id) === m.account);
    const role = records.find((r) => String(r._id) === m.role);
    if (m.duty === 'stockReviewer') {
      // The built-in approver is deliberately broader than this assignment.
      // Pin its original definition, and only intersect rights. An optional
      // dedicated role carries the separately reviewed, exact cost grant.
      const base = DEFAULT_ROLES.find((r) => r.name === 'Owner / Manager');
      const cost = records.find((r) => String(r._id) === m.costRole);
      const required = roleKeys(m);
      ensure(
        base &&
          user &&
          user.roleIds.length === required.length &&
          required.every((k) => user.roleIds.map(String).includes(k)) &&
          role?.isSystem &&
          role.name === base.name &&
          isDeepStrictEqual([...role.permissions].sort(), [...base.permissions].sort()) &&
          (!m.costRole ||
            (cost &&
              !cost.isSystem &&
              isDeepStrictEqual(cost.permissions, ['inventory.costs.read']))) &&
          m.permissions.every((k) => role.permissions.includes(k) || cost?.permissions.includes(k)),
      );
      continue;
    }
    const expected: readonly string[] =
      'permissions' in m
        ? m.permissions
        : m.duty === 'orderReviewer'
          ? [...permissions.orderReviewer, ...(p.charter.reviewerCopies ?? [])]
          : permissions[m.duty];
    ensure(
      user &&
        user.roleIds.length === 1 &&
        String(user.roleIds[0]) === m.role &&
        role &&
        role.isSystem === (m.duty === 'admin') &&
        (m.duty !== 'admin' || role.name === 'Admin') &&
        expected.length === role.permissions.length &&
        expected.every((k) => role.permissions.includes(k)),
    );
  }
  return users;
}
export async function sitesFor(p: Policy, session?: ClientSession) {
  const sites = await Location.find({
    _id: { $in: p.charter.sites },
    isActive: true,
    type: 'WAREHOUSE',
  })
    .session(session ?? null)
    .lean();
  ensure(sites.length === p.charter.sites.length);
  return sites;
}
export async function governed(auth: AuthContext, session?: ClientSession) {
  const policy = await installed(session);
  if (auth.operations)
    ensure(policy?.charter.operations && policy.charter.reference === auth.operations.reference);
  else {
    if (!policy && !auth.review) return null;
    isolatedReview(auth.review);
  }
  ensure(policy && (await inspectOrders(mongoose.connection.db!)) === 'ready');
  if (session) {
    const lock = await policyStore().updateOne(
      { _id: policyKey, version: policy.version, fence: policy.fence },
      { $inc: { fence: 1 } },
      { session },
    );
    ensure(lock.modifiedCount === 1);
    policy.fence++;
  }
  return policy;
}
export function expired(p: Policy) {
  return (
    Date.parse(p.charter.until) <= Date.now() ||
    (!!p.selection && Date.parse(p.selection.expiresAt) <= Date.now())
  );
}
export async function requireActive(p: Policy, session?: ClientSession) {
  ensure(p.state === 'active' && p.selection && !expired(p));
  await validateDirectory(p, session);
  await sitesFor(p, session);
  return p.selection;
}
export function checkGrant(p: Policy, row: Enrollment, active = true) {
  const selection = p.selection;
  ensure(
    selection &&
      row.policyVersion === p.version &&
      row.requestedBy === p.proposer &&
      row.requesterRoleId === holder(p, 'coordinator').role &&
      (!active || row.approvedBy === p.decider) &&
      (row._id === selection.buyer || row._id === selection.orderReviewer) &&
      row.warehouseIds.length === 1 &&
      row.warehouseIds[0] === selection.warehouse &&
      p.charter.members.some((m) => m.account === row._id && m.role === row.roleId),
  );
}
export async function stepUp(
  auth: AuthContext,
  p: Policy,
  command: PolicyCommand | AccessChange,
  session: ClientSession,
) {
  const review = auth.operations ?? auth.review;
  if (!auth.operations) isolatedReview(auth.review);
  ensure(review);
  const userId = String(auth.userId);
  ensure(auth.sessionId);
  const login = await AuditLog.exists({
    actorId: userId,
    action: 'auth.login',
    'metadata.sessionId': auth.sessionId,
    at: { $gte: new Date(Date.now() - 300000) },
  }).session(session);
  ensure(
    login &&
      (await review.secondFactor({
        userId,
        sessionId: auth.sessionId,
        version: p.version,
        command,
      })) === true,
  );
}
