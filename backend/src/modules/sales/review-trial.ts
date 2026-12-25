import mongoose, { type ClientSession } from 'mongoose';
import { isDeepStrictEqual } from 'node:util';
import {
  commercialRights as grant,
  assessSaleTax,
  kesText,
  type CommercialAction,
  type SaleSnapshot,
} from '@ims/shared';
import { orderTable } from './order-store.js';
import { AppError } from '../../lib/errors.js';
import { digest } from '../customers/directory.js';
import { requireCustomerStorage } from '../customers/model.js';
import { requirePricing } from '../pricing/model.js';
import { evidenceFor } from '../pricing/review.js';
import { requireDraftStorage } from './model.js';
import { readDraft } from './directory.js';
import { estimate } from './estimate.js';
import { commercialTerms } from './margin.js';
import {
  allow,
  authority,
  currentPolicy,
  isolated,
  type ReviewContext,
  type Authority,
} from './review-access.js';

export const period = 15 * 60 * 1000;
export const clock = (ctx: ReviewContext) => ctx.trial.now?.() ?? new Date();
export const eventStore = 'sales_review_events';
type Attempt = {
  _id: string;
  kind: 'attempt';
  person: string;
  customerId: string;
  items: string[];
  draftId: string;
  version: number;
  warehouseId: string;
  submitted: Date;
};
export function stores(ctx: ReviewContext) {
  const db = ctx.trial.db;
  return {
    withdrawals: db.collection<{
      _id: string;
      kind: 'withdrawal';
      actor: string;
      reason: string;
      at: Date;
    }>(eventStore),
    attempts: db.collection<Attempt>(eventStore),
    requests: db.collection<Submission>(eventStore),
    decisions: db.collection<Decision>(eventStore),
    fence: db.collection<{ _id: string; sequence: number }>(eventStore),
  };
}

// A single pre-provisioned test fence serializes overlapping item quotas, retries and
// terminal decisions. Never initialize storage from HTTP or write ledger documents.
export async function transaction<T>(
  ctx: ReviewContext,
  write: boolean,
  fn: (session: ClientSession) => Promise<T>,
) {
  isolated(ctx.trial);
  await requireDraftStorage();
  await requireCustomerStorage();
  await requirePricing();
  return mongoose.connection.transaction(
    async (session) => {
      isolated(ctx.trial);
      const { fence } = stores(ctx);
      const lock = { _id: 'trial' };
      if (write)
        allow(
          (await fence.updateOne(lock, { $inc: { sequence: 1 } }, { session })).modifiedCount === 1,
        );
      else allow(await fence.findOne(lock, { session }));
      return fn(session);
    },
    { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
  );
}
export function canApprove(who: Authority, terms: ReturnType<typeof commercialTerms>) {
  return (
    (!terms.priceReview || who.permissions.includes(grant.price)) &&
    (!terms.marginReview || who.permissions.includes(grant.margin)) &&
    (!terms.belowCost || who.permissions.includes(grant.belowCost))
  );
}

export async function evaluate(
  ctx: ReviewContext,
  seller: Authority,
  draft: SaleSnapshot,
  warehouseId: string,
  session: ClientSession,
) {
  const policy = currentPolicy(ctx.trial);
  // Recompute against today's Nairobi catalogue, including list assignment/version,
  // exact factor, manual fallback, original price and override reason.
  const pricing = await evidenceFor(
    draft.lines,
    {
      customerId: draft.customer.id,
      customerVersion: draft.customer.version,
      currency: 'KES',
      requestId: draft.id,
      lines: draft.lines.map((l, i) => {
        const prior = draft.pricing?.[i];
        return {
          itemId: l.itemId,
          itemUpdatedAt: l.itemUpdatedAt,
          unit: l.unit,
          quantity: l.quantity,
          unitPrice: kesText(l.unitCents),
          ...(prior && {
            review: {
              token: prior.token,
              ...(prior.overrideReason && { overrideReason: prior.overrideReason }),
            },
          }),
        };
      }),
    },
    seller.permissions,
    session,
  );
  if (!isDeepStrictEqual(draft.pricing, pricing))
    throw AppError.conflict('Review current pricing.');
  const fifo = await estimate(draft, warehouseId, seller.sites, session);
  const terms = commercialTerms(draft, fifo, policy.floorBps);
  let tax;
  if (ctx.trial.tax) {
    try {
      tax = assessSaleTax(draft, ctx.trial.tax(structuredClone(draft)), clock(ctx));
    } catch {
      throw AppError.conflict('Check tax evidence.');
    }
  }
  return {
    ...(tax && { tax }),
    policy,
    terms,
    warehouse: fifo.warehouse,
    stock: fifo.evidence,
    binding: digest([seller.stamp, warehouseId, policy, draft, fifo, ...(tax ? [tax] : [])]),
  };
}
export type Submission = {
  _id: string;
  kind: 'request';
  sequence: number;
  creator: string;
  person: string;
  submitted: Date;
  draft: SaleSnapshot;
  warehouseId: string;
  basis: Awaited<ReturnType<typeof evaluate>>;
  items: string[];
};
export type Decision = {
  _id: string;
  kind: 'decision';
  action: CommercialAction['action'];
  decided: Date;
  reviewer: string;
  name: string;
  person: string;
  stamp: string;
  binding: string;
};
export function summary(r: Submission) {
  return {
    id: r._id,
    number: r.draft.number,
    version: r.draft.version,
    draftId: r.draft.id,
    warehouseId: r.warehouseId,
    warehouse: r.basis.warehouse,
    submittedAt: r.submitted.toISOString(),
  };
}
export const decisionFor = (ctx: ReviewContext, r: Submission, session: ClientSession) =>
  stores(ctx).decisions.findOne({ _id: 'decision:' + r._id, kind: 'decision' }, { session });
export const reviewerBinding = (r: Submission, reviewer: Authority) =>
  digest([r._id, r.basis.binding, reviewer.stamp]);

// A stored approval is historical evidence. Only a fresh check may display it as current.
export async function outcome(ctx: ReviewContext, r: Submission, session: ClientSession) {
  const decision = await decisionFor(ctx, r, session);
  const expires =
    decision?.action === 'Approve' ? new Date(decision.decided.getTime() + period) : null;
  const view = {
    ...summary(r),
    ...(r.basis.tax && { assessment: r.basis.tax.totals }),
    confirmation: 'blocked' as const,
    decidedAt: decision?.decided.toISOString() ?? null,
    expiresAt: expires?.toISOString() ?? null,
  };
  if (
    ctx.trial.tax &&
    (await orderTable(ctx.trial.db).findOne(
      { 'document.reviewId': r._id },
      { session, projection: { _id: 1 } },
    ))
  )
    return { ...view, status: 'Confirmed' as const };
  if (await stores(ctx).withdrawals.findOne({ _id: 'withdrawal:' + r._id }, { session }))
    return { ...view, status: 'Withdrawn' as const };
  if (decision?.action === 'Decline') return { ...view, status: 'Declined' as const };
  if (expires && clock(ctx) >= expires) return { ...view, status: 'Expired' as const };
  const later = await stores(ctx).requests.findOne(
    { kind: 'request', 'draft.id': r.draft.id, sequence: { $gt: r.sequence } },
    { session, projection: { _id: 1 } },
  );
  if (later) return { ...view, status: 'Invalidated' as const };
  let current: boolean;
  try {
    const seller = await authority(ctx, r.creator, 'seller', session);
    const draft = await readDraft({ creator: r.creator }, r.draft.id, undefined, session);
    current =
      seller.person === r.person &&
      draft.version === r.draft.version &&
      (await evaluate(ctx, seller, draft, r.warehouseId, session)).binding === r.basis.binding;
    if (current && decision) {
      const reviewer = await authority(ctx, decision.reviewer, 'reviewer', session);
      current =
        decision.reviewer !== r.creator &&
        (reviewer.sites === 'all' || reviewer.sites.includes(r.warehouseId)) &&
        decision.stamp === reviewer.stamp &&
        decision.person === reviewer.person &&
        reviewer.person !== r.person &&
        canApprove(reviewer, r.basis.terms) &&
        decision.binding === reviewerBinding(r, reviewer);
    }
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    current = false;
  }
  return {
    ...view,
    status: !current
      ? ('Invalidated' as const)
      : decision
        ? ('Approved' as const)
        : ('Pending' as const),
  };
}
