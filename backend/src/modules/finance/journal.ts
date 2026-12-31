import type { ClientSession } from 'mongoose';
import { isDeepStrictEqual as same } from 'node:util';
import {
  receiptPlan,
  receiptResult,
  allocationLine,
  type AllocationLine,
  type ReceiptResult,
  type ReceiptPlan,
} from '@ims/shared';
import { AuditLog } from '../audit/model.js';
import { digest } from '../customers/directory.js';
import type { Witness } from '../sales/invoice-simulation.js';
import type { ReviewContext } from '../sales/review-access.js';
import { period, eventStore } from '../sales/review-trial.js';
import { verify, type Scope } from './commercial.js';

export const entityType = 'customer_receipt';
export const kind = 'settlement-entry';
export const allocationKind = 'settlement-allocation';
export type Entry = ReceiptResult &
  Scope & {
    _id: string;
    kind: typeof kind;
    shift?: string;
    sequence: number;
    currency: 'KES';
    previous: string;
    actor: Witness;
    operator: string;
    plan: ReceiptPlan;
    fingerprint: string;
    proof: string;
  };
export const entries = (ctx: ReviewContext) => ctx.trial.db.collection<Entry>(eventStore);
export const allocations = (ctx: ReviewContext) =>
  ctx.trial.db.collection<
    AllocationLine & { _id: string; kind: typeof allocationKind; account: string }
  >(eventStore);
export const independent = (a: Witness, b: Witness) => a.id !== b.id && a.person !== b.person;
export const owns = (a: Witness, b: Witness) => a.id === b.id && a.person === b.person;
export const accountKey = (q: Scope) => digest([q.site, q.customerId]);
export type Pending = { maker: Entry; approval?: Entry };
export function linksFor(e: Entry, prior: AllocationLine[]) {
  const p = e.plan;
  if (e.action !== 'post') return [];
  const pieces =
    p.kind === 'reverse'
      ? prior
          .filter((x) => x.source === p.source && !x.undo)
          .map((x) => ({ invoice: x.invoice, cents: x.cents, undo: x.id }))
      : p.splits.map((x) => ({ ...x, undo: null }));
  const source = p.kind === 'receipt' ? e.number : p.source;
  return pieces.map((part, i) =>
    allocationLine.parse({ ...part, id: e.ref + '-' + i, source, at: e.at, ref: e.ref }),
  );
}
export function result(e: Entry) {
  const { action, ref, at, number, requestId } = e;
  return receiptResult.parse({ action, ref, at, number, requestId });
}
export async function journal(ctx: ReviewContext, s: ClientSession, q: Scope) {
  const account = accountKey(q);
  const history = await entries(ctx)
    .find({ ...q, kind }, { session: s })
    .sort({ sequence: 1 })
    .toArray();
  const audit = await AuditLog.find({
    entityType,
    entityId: account,
    action: {
      $in: ['prepare', 'approve', 'post', 'withdraw', 'reject'].map((a) => kind + '.' + a),
    },
  })
    .session(s)
    .lean();
  verify(audit.length === history.length);
  const open = new Map<string, Pending>();
  const seen = new Set<string>();
  const links: AllocationLine[] = [];
  for (const [i, e] of history.entries()) {
    const prev = history[i - 1];
    verify(
      e._id === 'settlement:' + e.requestId &&
        e.sequence === i + 1 &&
        e.currency === 'KES' &&
        e.previous === digest(prev ?? null) &&
        (!prev || prev.at <= e.at) &&
        same(receiptPlan.parse(e.plan), e.plan) &&
        result(e) &&
        audit.some(
          (a) =>
            String(a.actorId) === e.actor.id &&
            a.action === kind + '.' + e.action &&
            a.after?.sequence === e.sequence &&
            a.after.proof === digest(e),
        ),
    );
    const pending = open.get(e.ref);
    verify(Boolean(e.number) === (e.action === 'post' && e.plan.kind === 'receipt'));
    if (e.action === 'prepare') {
      verify(!seen.has(e.ref));
      seen.add(e.ref);
      open.set(e.ref, { maker: e });
      continue;
    }
    verify(pending && same(pending.maker.plan, e.plan) && pending.maker.proof === e.proof);
    if (e.action === 'withdraw') verify(owns(e.actor, pending.maker.actor));
    else verify(independent(e.actor, pending.maker.actor));
    if (e.action === 'approve') {
      verify(!pending.approval);
      pending.approval = e;
      continue;
    }
    if (e.action === 'post') {
      verify(e.shift === pending.maker.shift);
      verify(
        pending.approval &&
          owns(e.actor, pending.approval.actor) &&
          Date.parse(e.at) < Date.parse(pending.approval.at) + period,
      );
      links.push(...linksFor(e, links));
    }
    open.delete(e.ref);
  }
  const stored = await allocations(ctx)
    .find({ kind: allocationKind, account }, { session: s })
    .toArray();
  verify(
    stored.length === links.length &&
      links.every((link) =>
        stored.some((v) =>
          same(v, { _id: 'allocation:' + link.id, kind: allocationKind, account, ...link }),
        ),
      ),
  );
  return { history, open, links };
}
export async function numberReceipt(ctx: ReviewContext, session: ClientSession) {
  const n = (
    await ctx.trial.db
      .collection<{ _id: string; receipts?: number }>(eventStore)
      .findOneAndUpdate(
        { _id: 'trial' },
        { $inc: { receipts: 1 } },
        { session, returnDocument: 'after' },
      )
  )?.receipts;
  verify(n && Number.isSafeInteger(n) && n > 0 && n <= 99999999);
  const number = 'SIM-RC-' + String(n).padStart(8, '0');
  verify(
    (await entries(ctx).countDocuments(
      { kind, action: 'post', 'plan.kind': 'receipt' },
      { session },
    )) ===
      n - 1 && !(await entries(ctx).findOne({ kind, number }, { session })),
  );
  return number;
}
