import type { SaleSnapshot } from '@ims/shared';
import mongoose, { type mongo, type ClientSession } from 'mongoose';
import {
  commercialRights as rights,
  draftRights,
  pricingRights,
  pickingPermissions,
  z,
} from '@ims/shared';
import type { AuthContext } from '../../middleware/require-permission.js';
import { AppError } from '../../lib/errors.js';
import { digest } from '../customers/directory.js';
import { User } from '../users/model.js';
import { Role } from '../roles/model.js';
import { Session } from '../auth/model.js';
import { stockSites, type StockAssignment } from '../inventory/visibility.js';
import type { MockCheck } from './mock-fiscal.js';
import type { Lookup } from './invoice-issuance.js';

const proof = z.strictObject({
  person: z.uuidv4().transform((s) => s.toLowerCase()),
  revision: z.number().int().positive(),
});
const policy = z.strictObject({
  version: z.number().int().positive(),
  floorBps: z.number().int().min(0).max(10000),
});
export interface CommercialTrial {
  db: mongo.Db;
  // Optional fictional external evidence only. Never supplied by the caller.
  invoiceHistory?: (orderId: string) => unknown;
  // Named customers for discovery in the disposable trial. Never a request parameter.
  invoiceCustomers?: (account: string) => readonly string[] | undefined;
  // Separate, trusted single-supply attestation in the disposable host only.
  invoiceSupply?: (orderId: string) => unknown;
  documentParties?: (orderId: string) => unknown;
  mockResponse?: (check: MockCheck) => unknown;
  invoiceOutcome?: (query: Lookup) => unknown;
  creditErrors?: (invoice: string) => unknown;
  creditOutcome?: (query: Lookup) => unknown;
  paymentEvidence?: (evidence: string) => unknown;
  tills?: { assignment: (account: string) => unknown; evidence: (code: string) => unknown };
  // Only the authenticated single-writer fixture can supply a tax schedule.
  tax?: (draft: SaleSnapshot) => unknown;
  // Independent, verified account-to-person bindings. Revision changes on withdrawal/re-enrollment.
  identify: (account: string) => z.input<typeof proof> | undefined;
  policy: () => z.input<typeof policy>;
  // Only a trusted fictional fixture can attest to absence of dispatch or financial links.
  clearForCorrection?: (orderId: string, deliveryId: string) => boolean;
  now?: () => Date;
}
export interface ReviewContext {
  trial: CommercialTrial;
  assign: StockAssignment;
  auth: AuthContext;
}
export function allow(value: unknown): asserts value {
  if (!value) throw AppError.forbidden('Commercial review is unavailable for this account.');
}
export function invoiceAudience(ctx: ReviewContext, account: string) {
  const ids = ctx.trial.invoiceCustomers?.(account);
  allow(
    Array.isArray(ids) && ids.every((id) => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id)),
  );
  return ids;
}
export function isolated(trial: CommercialTrial | Pick<CommercialTrial, 'db'>) {
  const db = mongoose.connection.db,
    options = db?.client.options,
    host = options?.hosts[0];
  allow(
    process.env.NODE_ENV === 'test' &&
      db &&
      db === trial.db &&
      /^test_(?:[a-f0-9]{8}|sales_[a-f0-9-]{36})$/.test(db.databaseName) &&
      options?.credentials?.username &&
      options.hosts.length === 1 &&
      host?.host === '127.0.0.1' &&
      host.port &&
      ![27017, 27018].includes(host.port),
  );
}
export function currentPolicy(trial: CommercialTrial) {
  const result = policy.safeParse(trial.policy());
  allow(result.success);
  return result.data;
}
export function identity(ctx: ReviewContext, id: string) {
  const result = proof.safeParse(ctx.trial.identify(id));
  allow(result.success);
  return { ...result.data, sites: stockSites(ctx.assign(id)) };
}
const common = [
  draftRights.read,
  'customers.read',
  'inventory.items.read',
  'inventory.balances.read',
];
export async function authority(
  ctx: ReviewContext,
  id: string,
  duty: 'seller' | 'reviewer' | 'reader' | 'picker',
  session: ClientSession,
) {
  const binding = identity(ctx, id);
  const user = await User.findOne({ _id: id, isActive: true })
    .select('roleIds lockedUntil name')
    .session(session)
    .lean();
  allow(user && (!user.lockedUntil || user.lockedUntil <= new Date()));
  const roles = await Role.find({ _id: { $in: user.roleIds } })
    .sort({ _id: 1 })
    .session(session)
    .lean();
  allow(roles.length === user.roleIds.length);
  const permissions = roles.flatMap((r) => r.permissions);
  const needed = {
    picker: pickingPermissions,
    reader: [...common, rights.orders],
    seller: [...common, rights.request, pricingRights.resolve],
    reviewer: [...common, rights.review, rights.evidence, 'inventory.costs.read'],
  }[duty];
  if (duty === 'picker') allow(binding.sites !== 'all');
  allow(needed.every((p) => permissions.includes(p)));
  return {
    id,
    ...binding,
    permissions,
    stamp: digest([id, binding, roles.map((r) => [r._id, r.updatedAt, r.permissions])]),
    name: user.name,
  };
}
export type Authority = Awaited<ReturnType<typeof authority>>;
export async function principal(
  ctx: ReviewContext,
  duty: 'seller' | 'reviewer' | 'reader' | 'picker',
  session: ClientSession,
) {
  const { userId, sessionId } = ctx.auth;
  allow(
    sessionId &&
      (await Session.exists({
        _id: sessionId,
        userId,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      }).session(session)),
  );
  const subject = await authority(ctx, String(userId), duty, session);
  allow(subject.permissions.every((p) => ctx.auth.permissions.includes(p)));
  return subject;
}
