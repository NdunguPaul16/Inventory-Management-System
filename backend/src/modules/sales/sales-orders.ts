import { Types, type ClientSession } from 'mongoose';
import {
  commercialRights as rights,
  orderDocument,
  orderPreview,
  orderPage,
  type orderQuery,
  pricingDay,
  type OrderCommand,
  type z,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { nextDocumentNumber } from '../counters/service.js';
import { digest, nameKey } from '../customers/directory.js';
import { requireWarehouse, warehouseOptions } from './warehouses.js';
import { allow, principal, invoiceAudience, type ReviewContext } from './review-access.js';
import { transaction, clock, decisionFor, outcome, stores, period } from './review-trial.js';
import { requireOrders, requireOpenDraft } from './order-store.js';

type Selection = Omit<OrderCommand, 'binding' | 'requestId'>;
const conflict = () => AppError.conflict('Refresh the approval and confirm the latest terms.');
async function seller(ctx: ReviewContext, input: Selection, session: ClientSession) {
  const actor = await principal(ctx, 'seller', session);
  allow(
    ctx.trial.tax &&
      actor.permissions.includes(rights.confirm) &&
      actor.permissions.includes(rights.orders),
  );
  await requireWarehouse(actor.sites, input.warehouseId, session);
  return { creator: actor.id, person: actor.person };
}
async function prepare(ctx: ReviewContext, input: Selection, session: ClientSession) {
  const scope = await seller(ctx, input, session);
  const review = await stores(ctx).requests.findOne(
    {
      ...scope,
      kind: 'request',
      _id: input.reviewId,
      warehouseId: input.warehouseId,
      'draft.id': input.draftId,
      'draft.version': input.version,
    },
    { session },
  );
  if (!review) throw AppError.notFound();
  const decision = await decisionFor(ctx, review, session);
  const { draft, basis } = review;
  if (!decision || !basis.tax || (await outcome(ctx, review, session)).status !== 'Approved')
    throw conflict();
  const now = clock(ctx);
  const expiry = new Date(+decision.decided + period);
  if (now < decision.decided || now >= expiry || pricingDay(now) !== basis.tax.totals.day)
    throw conflict();
  const data = orderPreview.shape.data.parse({
    reviewId: review._id,
    draftId: draft.id,
    draftNumber: draft.number,
    version: draft.version,
    warehouseId: review.warehouseId,
    warehouse: basis.warehouse,
    approvedAt: decision.decided.toISOString(),
    expiresAt: expiry.toISOString(),
    assessment: basis.tax.totals,
    customer: draft.customer,
    lines: draft.lines.map(
      ({ sku, name, quantity, unit, factor, baseQuantity, baseUnit, unitCents, totalCents }) => ({
        sku,
        name,
        quantity,
        unit,
        factor,
        baseQuantity,
        baseUnit,
        unitCents,
        totalCents,
      }),
    ),
    binding: digest([review._id, basis.binding, decision.binding, decision.decided]),
  });
  return { review, decision, data, now };
}

export async function preview(ctx: ReviewContext, input: Selection) {
  await requireOrders(ctx.trial.db);
  return transaction(ctx, false, async (session) => (await prepare(ctx, input, session)).data);
}
export async function confirm(ctx: ReviewContext, input: OrderCommand) {
  const orders = await requireOrders(ctx.trial.db);
  return transaction(ctx, true, async (session) => {
    const scope = await seller(ctx, input, session);
    const fingerprint = digest(input);
    const prior = await orders.findOne(
      { creator: scope.creator, requestId: input.requestId },
      { session },
    );
    if (prior) {
      if (prior.fingerprint !== fingerprint || prior.person !== scope.person) throw conflict();
      return { created: false, data: orderDocument.parse(prior.document) };
    }
    await requireOpenDraft(ctx.trial.db, input.draftId, session);
    const { review, decision, data, now } = await prepare(ctx, input, session);
    const { binding, expiresAt, ...terms } = data;
    if (input.binding !== binding) throw conflict();
    const number = await nextDocumentNumber('SO', { session, date: now });
    if (!/^SO-\d{4}-\d{5}$/.test(number) || number.endsWith('-00000')) throw conflict();
    const id = String(new Types.ObjectId());
    const document = orderDocument.parse({
      ...terms,
      id,
      number,
      confirmedAt: now.toISOString(),
      status: 'Confirmed',
    });
    await orders.insertOne(
      {
        _id: id,
        ...scope,
        draftId: input.draftId,
        number,
        requestId: input.requestId,
        fingerprint,
        document,
        review,
        decision,
      },
      { session },
    );
    await writeAuditLog({
      actorId: scope.creator,
      entityType: 'sale_order',
      entityId: id,
      action: 'sale_order.confirm',
      after: { version: input.version },
      session,
    });
    // Read from outside our uncommitted snapshot under the trial writer gate.
    const fresh = await transaction(
      ctx,
      false,
      async (check) => (await prepare(ctx, input, check)).data,
    );
    const end = clock(ctx);
    if (
      fresh.binding !== binding ||
      end < now ||
      end >= new Date(expiresAt) ||
      pricingDay(end) !== data.assessment.day
    )
      throw conflict();
    return { created: true, data: document };
  });
}

export async function history(ctx: ReviewContext, input: z.infer<typeof orderQuery>) {
  const orders = await requireOrders(ctx.trial.db);
  return transaction(ctx, false, async (session) => {
    const actor = await principal(ctx, 'reader', session);
    const sites = await warehouseOptions(actor.sites, session);
    const { q, cursor, warehouseId, limit } = input;
    if (warehouseId) allow(sites.some((s) => s.id === warehouseId));
    const prefix = new RegExp('^' + nameKey(q).replace(/[.*+?^{}$()|[\]\\]/g, '\\$&'), 'i');
    const search = [
      'number',
      'document.draftNumber',
      'document.customer.name',
      'document.customer.customerNo',
    ].map((key) => ({ [key]: prefix }));
    const rows = await orders
      .find(
        {
          creator: actor.id,
          person: actor.person,
          'document.warehouseId': { $in: warehouseId ? [warehouseId] : sites.map((s) => s.id) },
          ...(ctx.trial.invoiceCustomers && {
            'document.customer.id': { $in: invoiceAudience(ctx, actor.id) },
          }),
          ...(q && { $or: search }),
          ...(cursor && { _id: { $lt: cursor } }),
        },
        { session, projection: { document: 1 } },
      )
      .sort({ _id: -1 })
      .limit(limit + 1)
      .toArray();
    const data = rows
      .slice(0, limit)
      .map(({ document: { id, number, customer, warehouse, confirmedAt, draftNumber } }) => ({
        id,
        number,
        customer,
        warehouse,
        confirmedAt,
        draftNumber,
      }));
    return orderPage.parse({ data, sites, next: rows.length > limit ? data.at(-1)!.id : null });
  });
}
export async function readOrder(ctx: ReviewContext, id: string, format?: 'print' | 'excel') {
  const orders = await requireOrders(ctx.trial.db);
  return transaction(ctx, !!format, async (session) => {
    const actor = await principal(ctx, 'reader', session);
    if (format)
      allow(actor.permissions.includes(format === 'print' ? rights.print : rights.export));
    const row = await orders.findOne(
      { _id: id, creator: actor.id, person: actor.person },
      { session, projection: { document: 1 } },
    );
    if (!row) throw AppError.notFound();
    const data = orderDocument.parse(row.document);
    if (ctx.trial.invoiceCustomers && !invoiceAudience(ctx, actor.id).includes(data.customer.id))
      throw AppError.notFound();
    await requireWarehouse(actor.sites, data.warehouseId, session);
    if (format)
      await writeAuditLog({
        actorId: actor.id,
        entityType: 'sale_order',
        entityId: id,
        action: format === 'print' ? 'sale_order.print' : 'sale_order.export',
        after: { version: data.version },
        session,
      });
    return data;
  });
}
