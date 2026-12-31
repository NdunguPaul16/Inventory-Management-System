import { z } from 'zod';
import { commercialRights } from './permission-catalogue.js';
import { saleCustomer, saleLineSnapshot } from './sales.js';
import { orderDocument, orderQuery } from './sales-orders.js';
import { salesWarehouse } from './sales-review.js';
import { nonnegativeQuantity } from './unit-values.js';

export const pickingPermissions = [
  commercialRights.picking,
  'customers.read',
  'inventory.items.read',
  'inventory.balances.read',
] as const;

export const salesDeliveryProgress = z.enum([
  'Awaiting delivery',
  'Partially delivered',
  'Fully delivered',
]);
export const pickingQuery = orderQuery.omit({ q: true }).extend({
  customer: z.string().trim().max(120).default(''),
  order: z.string().trim().max(30).default(''),
  delivery: z
    .string()
    .trim()
    .max(40)
    .regex(/^[a-z0-9-]*$/i)
    .optional(),
  progress: z.enum(['Outstanding', 'All', ...salesDeliveryProgress.options]).default('Outstanding'),
});
export type PickingQuery = z.infer<typeof pickingQuery>;
const summary = orderDocument
  .pick({ id: true, number: true, confirmedAt: true, warehouse: true })
  .extend({
    customer: saleCustomer.pick({ name: true, customerNo: true }),
    progress: salesDeliveryProgress,
    evidence: z.enum(['unavailable', 'posted']),
  });
export const pickingPage = z.strictObject({
  data: z.array(summary),
  sites: z.array(salesWarehouse),
  next: summary.shape.id.nullable(),
});
export const pickLine = saleLineSnapshot
  .pick({
    name: true,
    sku: true,
    quantity: true,
    unit: true,
    factor: true,
    baseUnit: true,
    baseQuantity: true,
    trackBatch: true,
    trackSerial: true,
  })
  .extend({
    delivered: nonnegativeQuantity.nullable(),
    outstanding: nonnegativeQuantity,
    onHand: nonnegativeQuantity,
    reserved: nonnegativeQuantity,
    available: nonnegativeQuantity,
    covered: nonnegativeQuantity,
    shortage: nonnegativeQuantity,
  });
export const pickingPreview = z.strictObject({
  data: summary.extend({
    draftNumber: orderDocument.shape.draftNumber,
    version: orderDocument.shape.version,
    lines: z.array(pickLine).min(1).max(100),
  }),
});
export type PickingPreview = z.infer<typeof pickingPreview>['data'];
