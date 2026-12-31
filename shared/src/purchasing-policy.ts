import { z } from 'zod';
import { objectIdSchema } from './inventory.js';

export const purchasingMode = z.enum(['standard', 'compact']);
export const policyState = z.enum(['prepared', 'pending', 'active', 'suspended', 'revoked']);
export const responsibility = z.enum([
  'admin',
  'coordinator',
  'accessReviewer',
  'buyer',
  'orderReviewer',
]);
const id = objectIdSchema.transform((value) => value.toLowerCase());
const revision = z.number().int().positive();
export const policySelection = z.strictObject({
  mode: purchasingMode,
  buyer: id,
  orderReviewer: id,
  warehouse: id,
  expiresAt: z.iso.datetime(),
});
export const policyCommand = z.discriminatedUnion('action', [
  policySelection.extend({ action: z.literal('propose'), version: revision }),
  z.strictObject({
    action: z.enum(['approve', 'decline', 'suspend', 'withdraw']),
    version: revision,
  }),
]);
export type PolicyCommand = z.infer<typeof policyCommand>;
export const operationalDuty = z.enum([
  'catalogue',
  'clerk',
  'stockReviewer',
  'observer',
  'receiver',
  'inspector',
]);
export const operationalLabels = {
  catalogue: 'Product and supplier registration',
  clerk: 'Stock clerk',
  stockReviewer: 'Stock approver',
  observer: 'Stock verifier',
  receiver: 'Receiving clerk',
  inspector: 'Receiving approver',
} as const;
export const policyBoard = z.discriminatedUnion('available', [
  z.strictObject({ available: z.literal(false) }),
  z.strictObject({
    available: z.literal(true),
    version: revision,
    mode: purchasingMode,
    state: policyState,
    control: z.enum(['coordinator', 'accessReviewer']),
    until: z.iso.datetime(),
    selection: policySelection.nullable(),
    startsAt: z.iso.datetime().nullable(),
    people: z.array(z.strictObject({ id, name: z.string(), duty: responsibility })),
    operations: z
      .array(
        z.strictObject({
          name: z.string(),
          duty: operationalDuty,
          warehouses: z.array(z.string()),
          permissions: z.array(z.string()),
        }),
      )
      .optional(),
    reviewerCopies: z.array(z.string()).optional(),
    warehouses: z.array(z.strictObject({ id, code: z.string(), name: z.string() })),
    history: z.array(
      z.strictObject({ event: z.string(), at: z.iso.datetime(), version: revision }),
    ),
  }),
]);
export type PolicyBoard = z.infer<typeof policyBoard>;
