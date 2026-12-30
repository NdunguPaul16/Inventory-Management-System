import { randomBytes } from 'node:crypto';
import type { ClientSession } from 'mongoose';
import {
  customerStatement,
  receiptResult,
  settlementRights as g,
  settlementExcel,
  settlementPrint,
  paymentEvidence,
  type SettlementCommand,
  type ReceiptPlan,
  type CustomerStatement,
} from '@ims/shared';
import { digest } from '../customers/directory.js';
import { writeAuditLog } from '../audit/service.js';
import { allow, invoiceAudience, type ReviewContext } from '../sales/review-access.js';
import { clock, period, transaction } from '../sales/review-trial.js';
import { witnessCurrent } from '../sales/invoice-simulation.js';
import { access } from './access.js';
import { receiptShift } from './shift-history.js';
import { commercial, verify, type Scope } from './commercial.js';
import {
  accountKey,
  allocations,
  allocationKind,
  entries,
  entityType,
  independent,
  journal,
  kind,
  linksFor,
  numberReceipt,
  owns,
  result,
  type Entry,
} from './journal.js';
import { project, validatePlan } from './statement.js';

function checkVoucher(ctx: ReviewContext, scope: Scope, p: ReceiptPlan, today: string) {
  if (p.kind !== 'receipt') return true;
  const { method, reference, evidence, paymentDay, amountCents } = p;
  const match = paymentEvidence.safeParse(ctx.trial.paymentEvidence?.(evidence));
  return (
    paymentDay <= today &&
    match.success &&
    digest(match.data) ===
      digest(
        paymentEvidence.parse({
          ...scope,
          currency: 'KES',
          method,
          reference,
          evidence,
          paymentDay,
          amountCents,
        }),
      )
  );
}
async function load(ctx: ReviewContext, s: ClientSession, q: Scope, asOf?: string) {
  const who = await access(ctx, s);
  const { witness, has } = who;
  const day = asOf ?? who.options.today;
  verify(day <= who.options.today);
  const { documents, customer, warehouse } = await commercial(ctx, s, who, q);
  const { history, open, links } = await journal(ctx, s, q);
  const now = clock(ctx);
  verify([...documents, ...history].every((e) => Date.parse(e.at) <= +now));
  const data = project(documents, history, links, day);
  const proof = digest([
    customer,
    warehouse,
    documents,
    history.filter((e) => e.action === 'post').map((e) => e._id),
  ]);
  const binding = digest([proof, who.stamp, day, !!asOf, history.at(-1) ?? null]);
  const queue: CustomerStatement['queue'] = [];
  const current = async (e: Entry) =>
    invoiceAudience(ctx, e.actor.id).includes(q.customerId) &&
    (await witnessCurrent(ctx, s, e.actor, q.site));
  if (!asOf)
    for (const { maker, approval } of open.values()) {
      const { ref, plan } = maker;
      const actions: CustomerStatement['queue'][number]['actions'] = [];
      const expires = approval ? Date.parse(approval.at) + period : null;
      const stale =
        !customer.isActive ||
        maker.proof !== proof ||
        !checkVoucher(ctx, q, plan, day) ||
        !(await current(maker)) ||
        !!(approval && (+now >= expires! || !(await current(approval))));
      if (owns(maker.actor, witness) && canPrepare(plan, has)) actions.push('withdraw');
      if (independent(maker.actor, witness)) {
        if (has(g.review)) {
          actions.push('reject');
          if (!approval && !stale) actions.push('approve');
        }
        if (approval && !stale && owns(approval.actor, witness) && has(g.post) && has(g.review))
          actions.push('post');
      }
      queue.push({
        ref,
        plan,
        approvedUntil: expires ? new Date(expires).toISOString() : null,
        actions,
        stale,
      });
    }
  const statement = customerStatement.parse({
    ...data,
    customer,
    warehouse,
    day,
    historical: !!asOf,
    currency: 'KES',
    queue,
    binding,
    print: settlementPrint.every(has),
    excel: settlementExcel.every(has),
  });
  return { statement, history, links, who, proof, now };
}
function canPrepare(p: ReceiptPlan, has: (grant: string) => boolean) {
  if (p.kind === 'reverse') return has(g.reverse);
  if (p.kind === 'allocate') return has(g.allocate);
  return has(g.prepare) && (!p.splits.length || has(g.allocate));
}

async function unclaimed(ctx: ReviewContext, s: ClientSession, p: ReceiptPlan, ref: string) {
  if (p.kind !== 'receipt') return;
  // The trial fence serializes all sites, including concurrent first use of a voucher.
  const table = entries(ctx);
  const collisions = await table
    .find(
      {
        kind,
        ref: { $ne: ref },
        'plan.kind': 'receipt',
        action: { $in: ['prepare', 'post'] },
        $or: [
          { 'plan.method': p.method, 'plan.reference': p.reference },
          { 'plan.evidence': p.evidence },
          ...(p.corrects ? [{ 'plan.corrects': p.corrects }] : []),
        ],
      },
      { session: s },
    )
    .toArray();
  for (const other of collisions) {
    verify(
      other.action !== 'post' &&
        (await table.findOne(
          { kind, ref: other.ref, action: { $in: ['withdraw', 'reject'] } },
          { session: s },
        )),
    );
  }
}

export async function settlement(ctx: ReviewContext, cmd: SettlementCommand) {
  const { site, customerId, action } = cmd;
  const q = { site, customerId };
  const asOf = 'asOf' in cmd ? cmd.asOf : undefined;
  const changing = 'binding' in cmd && 'requestId' in cmd;
  return transaction(ctx, changing, async (s) => {
    const view = await load(ctx, s, q, asOf);
    const { statement, who, history, proof, links, now } = view;
    const link = async (session: ClientSession) => {
      const maker =
        'ref' in cmd ? history.find((e) => e.ref === cmd.ref && e.action === 'prepare') : undefined;
      if (
        (action === 'prepare' && cmd.plan.kind === 'receipt') ||
        (action === 'post' && maker?.plan.kind === 'receipt')
      )
        return receiptShift(ctx, session, site, maker?.actor ?? who.witness, maker);
    };
    const checkFresh = async (write = false, shift?: string) => {
      await transaction(ctx, false, async (fresh) => {
        const next = await load(ctx, fresh, q, asOf);
        allow(next.who.stamp === who.stamp);
        verify(next.statement.binding === statement.binding);
        if (write && 'ref' in cmd)
          verify(
            next.statement.queue.some((x) => x.ref === cmd.ref && x.actions.includes(cmd.action)),
          );
        if (write && 'plan' in cmd) verify(checkVoucher(ctx, q, cmd.plan, next.statement.day));
        if (write) verify((await link(fresh)) === shift);
      });
    };
    if (action === 'account' || action === 'print' || action === 'excel') {
      if (action !== 'account') {
        allow(statement[action]);
        verify(
          cmd.binding === statement.binding &&
            (!cmd.number ||
              statement.rows.some((r) => r.number === cmd.number && r.type === 'Receipt')),
        );
        await writeAuditLog({
          actorId: who.actor.id,
          entityType,
          entityId: accountKey(q),
          action: kind + '.' + action,
          metadata: { binding: statement.binding, day: statement.day, number: cmd.number ?? null },
          session: s,
        });
      }
      await checkFresh();
      return { status: 200, body: statement };
    }
    verify('requestId' in cmd);
    const id = 'settlement:' + cmd.requestId;
    const previous = history.find((e) => e._id === id);
    if (action === 'recover' || previous) {
      allow(who.has(g.recover) && previous && owns(previous.actor, who.witness));
      if (action !== 'recover') verify(previous.fingerprint === digest(cmd));
      await checkFresh();
      return { status: 200, body: result(previous) };
    }
    verify(
      cmd.binding === statement.binding &&
        !(await entries(ctx).findOne({ _id: id }, { session: s })),
    );
    const pending =
      action === 'prepare' ? undefined : statement.queue.find((x) => x.ref === cmd.ref);
    const ref =
      action === 'prepare' ? 'SIM-RD-' + randomBytes(12).toString('hex').toUpperCase() : cmd.ref;
    if (action === 'prepare') allow(canPrepare(cmd.plan, who.has));
    else allow(pending?.actions.includes(action));
    const plan = action === 'prepare' ? cmd.plan : pending!.plan;
    if (action !== 'reject' && action !== 'withdraw') {
      verify(statement.customer.isActive && checkVoucher(ctx, q, plan, statement.day));
      validatePlan(statement.rows, plan);
      await unclaimed(ctx, s, plan, ref);
    }
    const number =
      action === 'post' && plan.kind === 'receipt' ? await numberReceipt(ctx, s) : null;
    const shift = await link(s);
    const event: Entry = {
      _id: id,
      ...(shift && { shift }),
      kind,
      ...q,
      sequence: history.length + 1,
      previous: digest(history.at(-1) ?? null),
      actor: who.witness,
      operator: who.actor.name,
      action,
      plan,
      ref,
      number,
      currency: 'KES',
      at: now.toISOString(),
      requestId: cmd.requestId,
      proof: pending ? history.find((e) => e.ref === ref)!.proof : proof,
      fingerprint: digest(cmd),
    };
    const account = accountKey(q);
    await entries(ctx).insertOne(event, { session: s });
    for (const link of linksFor(event, links))
      await allocations(ctx).insertOne(
        { _id: 'allocation:' + link.id, kind: allocationKind, account, ...link },
        { session: s },
      );
    await writeAuditLog({
      actorId: who.actor.id,
      entityType,
      entityId: account,
      action: kind + '.' + action,
      after: { sequence: event.sequence, proof: digest(event) },
      session: s,
    });
    // Re-read the committed predecessor and current authorization independently of this write snapshot.
    if (action === 'post') await load(ctx, s, q);
    await checkFresh(true, shift);
    return { status: 201, body: receiptResult.parse(result(event)) };
  });
}
