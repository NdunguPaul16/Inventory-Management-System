import type { ClientSession } from 'mongoose';
import { acceptedSource, type AcceptedSource, type SettlementScope } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { digest } from '../customers/directory.js';
import { evidence, reconcile } from '../sales/credit-evidence.js';
import { creditLedger } from '../sales/credit-notes.js';
import { issueLedger } from '../sales/invoice-document.js';
import { accepted } from '../sales/invoice-issuance.js';
import {
  auditedAllocations,
  reconcileAllocations,
  simulationReader,
} from '../sales/invoice-simulation.js';
import { requireOrders } from '../sales/order-store.js';
import { allow, type ReviewContext } from '../sales/review-access.js';
import { eventStore } from '../sales/review-trial.js';
import type { access } from './access.js';
import { access as identify } from './access.js';
import { transaction } from '../sales/review-trial.js';
import { settlementEvidence } from '@ims/shared';

export function verify(ok: unknown): asserts ok {
  if (!ok)
    throw AppError.conflict('Refresh the customer statement and check the original evidence.');
}
export type Scope = SettlementScope;
export type Actor = Awaited<ReturnType<typeof access>>;
export type Source = AcceptedSource & { proof: string };

// Require a complete, authorized account. Skipping a hidden invoice would understate the debt.
export async function commercial(ctx: ReviewContext, s: ClientSession, who: Actor, q: Scope) {
  const warehouse = who.options.sites.find((w) => w.id === q.site);
  const customer = who.options.customers.find((c) => c.id === q.customerId);
  allow(warehouse && customer);
  const orders = await requireOrders(ctx.trial.db);
  const rows = orders
    .find({ 'document.customer.id': q.customerId, 'document.warehouseId': q.site }, { session: s })
    .sort({ _id: 1 });
  const documents: Source[] = [];
  const add = (doc: Source) => {
    verify(
      !documents.some((d) => d.number === doc.number) &&
        Number.isSafeInteger(doc.cents) &&
        doc.cents >= 0,
    );
    const { proof, ...publicFields } = doc;
    documents.push({ ...acceptedSource.parse(publicFields), proof });
  };
  for await (const order of rows) {
    const raw = await auditedAllocations(ctx, order._id, s);
    const { invoices } = await issueLedger(
      ctx,
      s,
      order._id,
      reconcileAllocations(order, raw).active,
    );
    const references: string[] = [];
    for (const [reference, invoice] of invoices) {
      if (!accepted(invoice)) continue;
      const state = await simulationReader(ctx, orders, { reference })(s);
      allow(state.actor.stamp === who.actor.stamp && state.order._id === order._id);
      const ev = evidence(ctx, state);
      const { history } = await creditLedger(ctx, s, reference, invoice.number);
      const notes = history.filter((n) => n.status === 'Accepted');
      const { hold } = reconcile(ev, notes);
      const at = invoice.history.at(-1)!.at;
      const sale = order.document.number;
      verify(
        ev.doc.customerNo === customer.customerNo &&
          ev.doc.order === sale &&
          ev.doc.currency === 'KES' &&
          history.every((n) => n.at >= at),
      );
      add({
        number: invoice.number,
        order: sale,
        at,
        cents: ev.doc.grossCents,
        invoice: null,
        proof: digest([ev.doc, invoice.history]),
      });
      for (const n of notes) {
        verify(!hold && n.number && n.invoice === invoice.number);
        add({
          number: n.number,
          order: sale,
          at: n.at,
          cents: n.totals.grossCents,
          invoice: invoice.number,
          proof: digest(n),
        });
      }
      references.push(reference);
    }
    verify(
      !(await ctx.trial.db
        .collection(eventStore)
        .findOne(
          { kind: 'invoice-credit', orderId: order._id, source: { $nin: references } },
          { session: s },
        )),
    );
  }
  return { customer, warehouse, documents };
}

export async function readCommercial(ctx: ReviewContext, q: Scope) {
  async function load(s: ClientSession) {
    const who = await identify(ctx, s);
    const result = await commercial(ctx, s, who, q);
    return {
      snapshot: digest([who.stamp, result]),
      body: settlementEvidence.parse({
        ...result,
        documents: result.documents.map(({ number, order, at, cents, invoice }) => ({
          number,
          order,
          at,
          cents,
          invoice,
        })),
      }),
    };
  }
  return transaction(ctx, false, async (s) => {
    const first = await load(s);
    await transaction(ctx, false, async (fresh) =>
      verify(first.snapshot === (await load(fresh)).snapshot),
    );
    return first.body;
  });
}
