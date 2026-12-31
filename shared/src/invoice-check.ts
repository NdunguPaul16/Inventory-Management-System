import { z } from 'zod';
import { commercialRights } from './permission-catalogue.js';
import { pickingPermissions, salesDeliveryProgress } from './picking.js';
import { orderDocument } from './sales-orders.js';
import { nonnegativeQuantity } from './unit-values.js';

// A read through existing grants only. No grant to create or number a document.
export const invoiceCheckAccess = [
  ...pickingPermissions,
  'sales.drafts.read',
  commercialRights.orders,
  commercialRights.issued,
  commercialRights.reversalRead,
  commercialRights.returnRead,
] as const;

export const invoiceReasons = {
  timing: 'Confirm the legal supply date and tax treatment with the responsible reviewer.',
  missing:
    'Check earlier payments and invoice records. A complete external history is unavailable.',
  payment: 'Payment recorded. Check whether tax was due before delivery.',
  previous:
    'An earlier invoice or claim may cover this order. Match the original before proceeding.',
  uncertain: 'Fiscal acceptance is unknown. Reconcile the original reference before any retry.',
  duplicate: 'Repeated claim reference. Stop and reconcile the source records.',
  unissued: 'No net stock issue. Check for an earlier tax event.',
  partial: 'Only part of the order has been issued. Review the contract and any prior allocations.',
  custody: 'Some issued goods have no verified handover. Check delivery evidence.',
  correction: 'A delivery correction is still open. Reconcile it before allocating quantities.',
  returns: 'Return history needs a separate settlement review. No automatic credit applies.',
} as const;

export const invoiceCheckResponse = z.strictObject({
  data: z.strictObject({
    canIssue: z.literal(false),
    order: orderDocument.shape.number,
    checkedAt: z.iso.datetime(),
    reasons: z.array(z.enum(Object.keys(invoiceReasons) as (keyof typeof invoiceReasons)[])).min(1),
    progress: salesDeliveryProgress,
    lines: z
      .array(
        z.strictObject({
          issued: nonnegativeQuantity,
          corrected: nonnegativeQuantity,
          handedOver: nonnegativeQuantity,
          outstanding: nonnegativeQuantity,
        }),
      )
      .min(1),
    deliveries: z.array(
      z.strictObject({
        number: z.string().regex(/^DN-\d{4}-\d{5,}$/),
        postedAt: z.iso.datetime(),
        handedOverAt: z.iso.datetime().nullable(),
      }),
    ),
    external: z
      .strictObject({
        firstPaymentAt: z.iso.datetime().nullable(),
        firstInvoiceAt: z.iso.datetime().nullable(),
        claims: z.number().int().nonnegative(),
      })
      .nullable(),
  }),
});
export type InvoiceCheck = z.infer<typeof invoiceCheckResponse>['data'];
