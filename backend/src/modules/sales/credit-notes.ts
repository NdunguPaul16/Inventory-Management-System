import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import type { ClientSession } from 'mongoose';
import {
  creditRecord,
  creditDesk,
  creditWarning,
  creditRights,
  commercialRights as g,
  type CreditRecord,
  type CreditCommand,
  type CreditDesk,
} from '@ims/shared';
import { AuditLog } from '../audit/model.js';
import { writeAuditLog } from '../audit/service.js';
import { digest } from '../customers/directory.js';
import { allow, type ReviewContext } from './review-access.js';
import { requireOrders } from './order-store.js';
import { clock, period, eventStore, transaction } from './review-trial.js';
import { simulationReader, witnessCurrent, type Witness } from './invoice-simulation.js';
import { SaleQuantity as Q } from './warehouses.js';
import { check, evidence, allocation, reconcile, nextCredit, outcome } from './credit-evidence.js';

const kind = 'invoice-credit';
type Action = keyof typeof creditRights;
type Event = {
  _id: string;
  kind: typeof kind;
  source: string;
  orderId: string;
  sequence: number;
  action: Action;
  actor: Witness;
  maker: Witness;
  reviewer: Witness | null;
  at: string;
  record: CreditRecord;
  proof: string;
  fingerprint: string;
  previous: string;
};
const copies = (a: Action) => a === 'print' || a === 'excel';
const independent = (a: Witness, b: Witness) => a.id !== b.id && a.person !== b.person;
const owner = (a: Witness, b: Witness) => a.id === b.id && a.person === b.person;
const store = (ctx: ReviewContext) => ctx.trial.db.collection<Event>(eventStore);

async function ledger(ctx: ReviewContext, s: ClientSession, source: string, invoice: string) {
  const events = await store(ctx)
    .find({ kind, source }, { session: s })
    .sort({ sequence: 1 })
    .toArray();
  const audits = await AuditLog.find({ entityType: 'invoice_credit', entityId: source })
    .session(s)
    .lean();
  check(audits.length === events.length);
  const history: CreditRecord[] = [];
  let current: Event | null = null;
  for (const [i, e] of events.entries()) {
    const prev = events[i - 1];
    const record = creditRecord.safeParse(e.record).data;
    check(
      record &&
        record.invoice === invoice &&
        e.sequence === i + 1 &&
        e.previous === digest(prev ?? null) &&
        (!prev || Date.parse(prev.at) <= Date.parse(e.at)) &&
        audits.some(
          (a) =>
            String(a.actorId) === e.actor.id &&
            a.action === kind + '.' + e.action &&
            a.after?.sequence === e.sequence &&
            a.after.proof === digest(e),
        ),
    );
    if (copies(e.action)) {
      check(record.status === 'Accepted' && history.some((r) => same(r, record)));
      continue;
    }
    check(record.at === e.at);
    if (e.action === 'create')
      check(
        !current &&
          record.version === 1 &&
          record.status === 'Draft' &&
          !history.some((r) => r.reference === record.reference),
      );
    else
      check(
        current &&
          current.record.reference === record.reference &&
          current.record.source === record.source &&
          current.record.version + 1 === record.version,
      );
    if (['create', 'edit', 'withdraw', 'submit'].includes(e.action)) check(owner(e.actor, e.maker));
    if (['approve', 'reject', 'issue'].includes(e.action)) check(independent(e.actor, e.maker));
    if (e.action === 'issue')
      check(
        e.reviewer && owner(e.actor, e.reviewer) && record.status === 'Pending' && record.number,
      );
    if (e.action === 'lookup')
      check(
        current?.record.number === record.number &&
          ['Pending', 'Uncertain'].includes(current!.record.status),
      );
    history.push(record);
    current = ['Accepted', 'Rejected', 'Withdrawn'].includes(record.status) ? null : e;
  }
  return { events, history, current };
}
export { ledger as creditLedger };
export async function creditMatches(
  ctx: ReviewContext,
  s: ClientSession,
  source: string,
  invoice: string,
  query: string,
) {
  const { history } = await ledger(ctx, s, source, invoice);
  return history.some((n) =>
    [n.number, n.reference, n.source].some((ref) => ref?.includes(query.toUpperCase())),
  );
}

export async function credits(ctx: ReviewContext, source: string, cmd: CreditCommand) {
  const read = simulationReader(ctx, await requireOrders(ctx.trial.db), { reference: source });
  async function load(s: ClientSession) {
    const state = await read(s);
    const actor = state.actor,
      has = (p: string) => actor.permissions.includes(p);
    allow(has(g.creditHistory) && has(g.issueHistory) && has(g.finalReview) && has(g.document));
    if (cmd.action !== 'history') allow(has(creditRights[cmd.action]));
    const ev = evidence(ctx, state);
    const { events, history, current } = await ledger(ctx, s, source, ev.invoice);
    const accepted = history.filter((n) => n.status === 'Accepted');
    const balance = reconcile(ev, accepted);
    const who: Witness = {
      id: actor.id,
      person: actor.person,
      stamp: actor.stamp,
      sessionId: String(ctx.auth.sessionId),
    };
    const now = clock(ctx);
    const tail = events.at(-1);
    check(
      (!tail || Date.parse(tail.at) <= +now) &&
        Date.parse(state.documentState!.status.issuance!.invoice!.history.at(-1)!.at) <= +now,
    );
    const eligible = async (w: Witness) => {
      const customers = ctx.trial.invoiceCustomers?.(w.id);
      return (
        Array.isArray(customers) &&
        customers.includes(state.order.document.customer.id) &&
        (await witnessCurrent(ctx, s, w, ev.site))
      );
    };
    const actions: CreditDesk['actions'] = [];
    const offer = (a: Action) => {
      if (has(creditRights[a])) actions.push(a);
    };
    let hold = balance.hold;
    const n = current?.record;
    if (n && current) {
      if (n.status === 'Pending' || n.status === 'Uncertain') offer('lookup');
      else if (n.number)
        hold = 'This numbered submission is frozen. Resolve the outcome separately.';
      else {
        const mine = owner(who, current.maker);
        if (mine) offer('withdraw');
        if (
          !mine &&
          independent(who, current.maker) &&
          ['Submitted', 'Approved'].includes(n.status)
        )
          offer('reject');
        if (current.proof !== ev.proof || !(await eligible(current.maker)))
          hold = 'Source or preparer access changed. Withdraw or reject and review again.';
        if (
          n.status === 'Approved' &&
          (!current.reviewer ||
            !(await eligible(current.reviewer)) ||
            Date.parse(n.expiresAt!) <= +now)
        )
          hold = 'Approval expired or access changed. Withdraw or reject before starting again.';
        if (!hold) {
          if (mine && n.status === 'Draft') {
            offer('edit');
            offer('submit');
          }
          if (independent(who, current.maker)) {
            if (n.status === 'Submitted') offer('approve');
            if (n.status === 'Approved' && current.reviewer && owner(who, current.reviewer))
              offer('issue');
          }
        }
      }
    } else if (!hold && balance.sources.some((t) => t.available.some((v) => new Q(v).gt(0))))
      offer('create');
    if (accepted.length) {
      if (has(g.print) && has(g.documentPrint)) offer('print');
      if (has(g.export) && has(g.documentExport)) offer('excel');
    }
    const binding = digest([state.body.data.binding, ev.proof, who, tail ?? null, actions, hold]);
    const data = creditDesk.parse({
      ...balance,
      warning: creditWarning,
      invoice: ev.invoice,
      binding,
      whole: ev.whole,
      actions,
      hold,
      history,
      current: n ?? null,
    });
    return { data, who, ev, events, current, now };
  }
  return transaction(ctx, cmd.action !== 'history', async (session) => {
    const { data, who, ev, events, current, now } = await load(session);
    const verify = async () =>
      transaction(ctx, false, async (s) => {
        const fresh = await load(s);
        allow(fresh.who.stamp === who.stamp);
        check(fresh.data.binding === data.binding);
      });
    if (cmd.action === 'history') {
      await verify();
      return { status: 200, body: { data } };
    }
    const action = cmd.action,
      table = store(ctx);
    const _id = 'credit:' + digest([who.id, cmd.requestId]),
      fingerprint = digest([source, cmd]);
    const prior = await table.findOne({ _id }, { session });
    if (prior) {
      allow(prior.actor.person === who.person && events.some((e) => e._id === _id));
      check(prior.fingerprint === fingerprint);
      if (copies(action)) allow(data.actions.includes(action));
      await verify();
      return { status: 200, body: { data } };
    }
    check(cmd.binding === data.binding);
    allow(data.actions.includes(action));
    const at = now.toISOString(),
      n = current?.record;
    let record: CreditRecord,
      maker = current?.maker ?? who,
      reviewer = current?.reviewer ?? null;
    if (cmd.action === 'print' || cmd.action === 'excel') {
      const old = data.history.find(
        (r) =>
          r.status === 'Accepted' &&
          r.number === cmd.number &&
          r.reference === cmd.reference &&
          r.version === cmd.version,
      );
      check(old);
      record = old;
    } else {
      if (cmd.action !== 'create')
        check(n && cmd.reference === n.reference && cmd.version === n.version);
      if (cmd.action === 'create' || cmd.action === 'edit') {
        const id = cmd.action === 'create' ? cmd.source : n!.source;
        const src = data.sources.find((t) => t.source === id);
        check(
          src &&
            cmd.quantities.length === src.available.length &&
            cmd.quantities.every((q, i) => new Q(q).lte(src.available[i]!)),
        );
        maker = who;
        record = creditRecord.parse({
          ...allocation(
            ev,
            data.prior.map((p) => p.base),
            cmd.quantities,
          ),
          invoice: ev.invoice,
          source: id,
          warning: creditWarning,
          reference: n?.reference ?? 'CD-' + randomBytes(12).toString('hex').toUpperCase(),
          version: (n?.version ?? 0) + 1,
          at,
          status: 'Draft',
          reason: cmd.reason,
          number: null,
          receipt: null,
          expiresAt: null,
          decision: null,
        });
      } else {
        check(n);
        const next = { ...n, at, version: n.version + 1 };
        if (cmd.action === 'lookup') {
          check(n.number === cmd.number);
          const original = data.history.find(
            (r) => r.number === n.number && r.status === 'Pending',
          );
          check(original);
          record = creditRecord.parse({
            ...next,
            ...(await outcome(ctx, session, ev.doc, original)),
          });
        } else if (cmd.action === 'issue') {
          record = creditRecord.parse({
            ...next,
            status: 'Pending',
            number: await nextCredit(ctx, session),
          });
        } else {
          if (cmd.action === 'approve') reviewer = who;
          record = creditRecord.parse({
            ...next,
            decision: 'reason' in cmd ? cmd.reason : null,
            expiresAt: cmd.action === 'approve' ? new Date(+now + period).toISOString() : null,
            status: (
              {
                approve: 'Approved',
                submit: 'Submitted',
                reject: 'Rejected',
                withdraw: 'Withdrawn',
              } as const
            )[cmd.action],
          });
        }
      }
    }
    const event: Event = {
      _id,
      kind,
      action,
      orderId: ev.order.id,
      source,
      at,
      record,
      actor: who,
      maker,
      reviewer,
      sequence: events.length + 1,
      previous: digest(events.at(-1) ?? null),
      proof: ev.proof,
      fingerprint,
    };
    await table.insertOne(event, { session });
    await writeAuditLog({
      actorId: who.id,
      entityType: 'invoice_credit',
      entityId: source,
      action: kind + '.' + action,
      after: { sequence: event.sequence, proof: digest(event) },
      session,
    });
    const after = await load(session);
    await verify();
    return { status: 201, body: { data: after.data } };
  });
}
