import { Types, type ClientSession } from 'mongoose';
import { commercialRights, type CommercialAction, type CommercialSubmission } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { requireOpenDraft } from './order-store.js';
import { readDraft } from './directory.js';
import { warehouseOptions, requireWarehouse } from './warehouses.js';
import { allow, identity, principal, type Authority, type ReviewContext } from './review-access.js';
import {
  canApprove,
  clock,
  decisionFor,
  evaluate,
  outcome,
  period,
  reviewerBinding,
  stores,
  summary,
  transaction,
  type Submission,
} from './review-trial.js';

const changed = () =>
  AppError.conflict('Review unavailable. Check the current draft, warehouse and selling terms.');
async function record(
  who: Authority,
  action: string,
  draftId: string,
  version: number,
  session: ClientSession,
) {
  await writeAuditLog({
    actorId: who.id,
    entityType: 'sale_review',
    entityId: draftId,
    action: 'sale_review.' + action,
    after: { version },
    session,
  });
}

export async function submit(ctx: ReviewContext, input: CommercialSubmission) {
  const result = await transaction(ctx, true, async (session) => {
    const seller = await principal(ctx, 'seller', session);
    if (ctx.trial.tax) await requireOpenDraft(ctx.trial.db, input.draftId, session);
    const { requests, fence, attempts } = stores(ctx);
    const draft = await readDraft({ creator: seller.id }, input.draftId, undefined, session);
    if (draft.version !== input.version) throw changed();
    const warehouseId = input.warehouseId;
    await requireWarehouse(seller.sites, warehouseId, session);
    const existing = await requests.findOne(
      {
        kind: 'request',
        creator: seller.id,
        'draft.id': draft.id,
        'draft.version': draft.version,
        warehouseId,
      },
      { session },
    );
    if (existing) {
      allow(existing.person === seller.person);
      return outcome(ctx, existing, session);
    }
    const now = clock(ctx),
      items = [...new Set(draft.lines.map((l) => l.itemId))];
    // Count each distinct, authorized submission, including rejected estimates.
    const recent = await attempts
      .find(
        {
          kind: 'attempt',
          person: seller.person,
          customerId: draft.customer.id,
          items: { $in: items },
          submitted: { $gt: new Date(now.getTime() - period) },
        },
        { session, projection: { items: 1, draftId: 1, version: 1, warehouseId: 1 } },
      )
      .toArray();
    if (
      recent.some(
        (r) =>
          r.draftId === draft.id && r.version === draft.version && r.warehouseId === warehouseId,
      )
    )
      return 'blocked';
    if (items.some((id) => recent.filter((r) => r.items.includes(id)).length >= 3)) {
      await record(seller, 'limited', draft.id, draft.version, session);
      return null;
    }
    await attempts.insertOne(
      {
        _id: new Types.ObjectId().toHexString(),
        kind: 'attempt',
        person: seller.person,
        customerId: draft.customer.id,
        items,
        draftId: draft.id,
        version: draft.version,
        warehouseId,
        submitted: now,
      },
      { session },
    );
    let basis: Submission['basis'];
    try {
      basis = await evaluate(ctx, seller, draft, warehouseId, session);
    } catch (e) {
      if (!(e instanceof AppError) || ![400, 403, 404, 409, 422].includes(e.status)) throw e;
      await record(seller, 'blocked', draft.id, draft.version, session);
      return 'blocked';
    }
    const lock = await fence.findOne({ _id: 'trial' }, { session });
    allow(lock && Number.isSafeInteger(lock.sequence));
    const row: Submission = {
      _id: new Types.ObjectId().toHexString(),
      sequence: lock.sequence,
      kind: 'request',
      creator: seller.id,
      person: seller.person,
      submitted: now,
      draft,
      warehouseId,
      basis,
      items,
    };
    await requests.insertOne(row, { session });
    await record(seller, 'requested', draft.id, draft.version, session);
    allow(identity(ctx, seller.id).person === row.person);
    return {
      ...summary(row),
      ...(row.basis.tax && { assessment: row.basis.tax.totals }),
      status: 'Pending',
      decidedAt: null,
      expiresAt: null,
      confirmation: 'blocked',
    };
  });
  if (result === 'blocked') throw changed();
  if (!result)
    throw new AppError(
      429,
      'RATE_LIMITED',
      'Review limit reached. Wait 15 minutes before trying again.',
    );
  return result;
}

export async function ownHistory(ctx: ReviewContext, input: CommercialSubmission) {
  return transaction(ctx, false, async (session) => {
    const seller = await principal(ctx, 'seller', session);
    const draft = await readDraft({ creator: seller.id }, input.draftId, undefined, session);
    if (draft.version !== input.version) throw changed();
    await requireWarehouse(seller.sites, input.warehouseId, session);
    const rows = await stores(ctx)
      .requests.find(
        {
          kind: 'request',
          creator: seller.id,
          person: seller.person,
          'draft.id': draft.id,
          warehouseId: input.warehouseId,
        },
        { session },
      )
      .sort({ sequence: -1 })
      .toArray();
    const result = [];
    for (const row of rows) result.push(await outcome(ctx, row, session));
    return result;
  });
}

// Same creator and verified person as the submitted revision. This snapshot is
// advisory: no write fence, SO counter, side effects or proof for a future command.
export function checkConfirmation(
  ctx: ReviewContext,
  reviewId: string,
  input: CommercialSubmission,
) {
  return transaction(ctx, false, async (session) => {
    const seller = await principal(ctx, 'seller', session);
    allow(seller.permissions.includes(commercialRights.confirm));
    await requireWarehouse(seller.sites, input.warehouseId, session);
    const row = await stores(ctx).requests.findOne(
      {
        _id: reviewId,
        kind: 'request',
        creator: seller.id,
        person: seller.person,
        'draft.id': input.draftId,
        'draft.version': input.version,
        warehouseId: input.warehouseId,
      },
      { session },
    );
    if (!row || row.basis.tax) throw AppError.notFound();
    const view = await outcome(ctx, row, session);
    const checkedAt = clock(ctx);
    // Approval can expire while revalidating pricing and the stock ledger.
    let status = view.status;
    if (status === 'Approved') {
      if (!view.decidedAt || !view.expiresAt || Date.parse(view.decidedAt) > checkedAt.getTime())
        throw changed();
      if (Date.parse(view.expiresAt) <= checkedAt.getTime()) status = 'Expired';
    }
    return {
      reviewId,
      draftId: input.draftId,
      warehouseId: input.warehouseId,
      version: input.version,
      status,
      checkedAt: checkedAt.toISOString(),
      tax: 'unassessed',
      confirmation: 'blocked',
    };
  });
}

export async function directory(ctx: ReviewContext, warehouseId?: string, before?: string) {
  return transaction(ctx, false, async (session) => {
    const who = await principal(ctx, 'reviewer', session);
    const sites = await warehouseOptions(who.sites, session);
    if (warehouseId) allow(sites.some((w) => w.id === warehouseId));
    const rows = await stores(ctx)
      .requests.find(
        {
          kind: 'request',
          creator: { $ne: who.id },
          person: { $ne: who.person },
          warehouseId: { $in: warehouseId ? [warehouseId] : sites.map((w) => w.id) },
          ...(before && { _id: { $lt: before } }),
        },
        { session },
      )
      .sort({ _id: -1 })
      .limit(21)
      .toArray();
    const data = [];
    for (const row of rows.slice(0, 20))
      data.push({ ...summary(row), decided: !!(await decisionFor(ctx, row, session)) });
    return { sites, data, next: rows.length > 20 ? data.at(-1)!.id : null };
  });
}

async function independent(ctx: ReviewContext, id: string, session: ClientSession) {
  const reviewer = await principal(ctx, 'reviewer', session);
  const row = await stores(ctx).requests.findOne({ kind: 'request', _id: id }, { session });
  if (!row || reviewer.id === row.creator || reviewer.person === row.person)
    throw AppError.notFound();
  await requireWarehouse(reviewer.sites, row.warehouseId, session);
  return { row, reviewer };
}

export async function inspect(ctx: ReviewContext, id: string) {
  return transaction(ctx, false, async (session) => {
    const { row, reviewer } = await independent(ctx, id, session);
    const view = await outcome(ctx, row, session);
    const decision = await decisionFor(ctx, row, session);
    const withdrawal = await stores(ctx).withdrawals.findOne(
      { _id: 'withdrawal:' + id },
      { session },
    );
    return {
      ...(withdrawal && {
        withdrawal: { reason: withdrawal.reason, at: withdrawal.at.toISOString() },
      }),
      canWithdraw:
        !!ctx.trial.tax &&
        view.status === 'Approved' &&
        reviewer.permissions.includes(commercialRights.withdraw) &&
        decision?.reviewer === reviewer.id,
      ...view,
      draft: row.draft,
      terms: row.basis.terms,
      policyVersion: row.basis.policy.version,
      binding: reviewerBinding(row, reviewer),
      canApprove: view.status === 'Pending' && canApprove(reviewer, row.basis.terms),
      decision: decision?.action ?? null,
      reviewer: decision?.name ?? null,
    };
  });
}
export async function decideReview(ctx: ReviewContext, id: string, command: CommercialAction) {
  return transaction(ctx, true, async (session) => {
    const { row, reviewer } = await independent(ctx, id, session);
    const binding = reviewerBinding(row, reviewer);
    if (binding !== command.binding) throw changed();
    const prior = await decisionFor(ctx, row, session);
    if (prior) {
      if (prior.binding !== binding || prior.action !== command.action) throw changed();
      return outcome(ctx, row, session);
    }
    if ((await outcome(ctx, row, session)).status !== 'Pending') throw changed();
    if (command.action === 'Approve') allow(canApprove(reviewer, row.basis.terms));
    await stores(ctx).decisions.insertOne(
      {
        _id: 'decision:' + id,
        kind: 'decision',
        action: command.action,
        decided: clock(ctx),
        reviewer: reviewer.id,
        person: reviewer.person,
        name: reviewer.name,
        stamp: reviewer.stamp,
        binding,
      },
      { session },
    );
    await record(
      reviewer,
      command.action === 'Approve' ? 'approved' : 'declined',
      row.draft.id,
      row.draft.version,
      session,
    );
    const view = await outcome(ctx, row, session);
    if (command.action === 'Approve' && view.status !== 'Approved') throw changed();
    return view;
  });
}

export function withdrawApproval(
  ctx: ReviewContext,
  id: string,
  command: { binding: string; reason: string },
) {
  return transaction(ctx, true, async (session) => {
    const { row, reviewer } = await independent(ctx, id, session);
    const decision = await decisionFor(ctx, row, session);
    allow(
      ctx.trial.tax &&
        reviewer.permissions.includes(commercialRights.withdraw) &&
        decision?.reviewer === reviewer.id &&
        decision.person === reviewer.person,
    );
    if (
      decision.binding !== command.binding ||
      (await outcome(ctx, row, session)).status !== 'Approved'
    )
      throw changed();
    await stores(ctx).withdrawals.insertOne(
      {
        _id: 'withdrawal:' + id,
        kind: 'withdrawal',
        actor: reviewer.id,
        at: clock(ctx),
        reason: command.reason,
      },
      { session },
    );
    await record(reviewer, 'withdrawn', row.draft.id, row.draft.version, session);
    return outcome(ctx, row, session);
  });
}
