import { z } from 'zod';
import { objectIdSchema } from './inventory.js';
import { poPermissions as p } from './orders.js';
import { receiptPermissions } from './receiving.js';

export const accessControls = {
  request: 'purchasing.access.request',
  review: 'purchasing.access.review',
} as const;
export const purchasingDuties = {
  Buyer: [p.read, p.create, p.edit, p.submit],
  'Independent Reviewer': [p.read, p.approve, p.reject],
} as const;
export const isPurchasingGrant = (key: string) =>
  [
    ...Object.values<string>(p),
    ...Object.values<string>(accessControls),
    ...Object.values(receiptPermissions),
  ].includes(key);

const duty = z.enum(['Buyer', 'Independent Reviewer']);
export function purchasingDuty(permissions: readonly string[]) {
  return duty.options.find((name) => {
    const grants = purchasingDuties[name];
    return grants.length === permissions.length && grants.every((k) => permissions.includes(k));
  });
}

const id = objectIdSchema.transform((x) => x.toLowerCase());
const target = {
  userId: id,
  version: z.number().int().nonnegative(),
  policyVersion: z.number().int().positive().optional(),
};
export const accessChange = z.discriminatedUnion('action', [
  z.strictObject({ ...target, action: z.literal('request'), duty, warehouseId: id }),
  z.strictObject({ ...target, action: z.enum(['approve', 'decline', 'withdraw']) }),
]);
export type AccessChange = z.infer<typeof accessChange>;
export const accessBoard = z.object({
  policyVersion: z.number().int().positive().optional(),
  paused: z.boolean().optional(),
  control: z.enum(['request', 'review']),
  warehouses: z.array(z.object({ id, code: z.string(), name: z.string() })),
  people: z.array(
    z.object({
      ...target,
      name: z.string(),
      duty,
      state: z.enum(['unassigned', 'pending', 'active', 'declined', 'withdrawn']),
      warehouseId: id.nullable(),
      requestedBy: z.string().nullable(),
      renewal: z.boolean(),
    }),
  ),
});
export type AccessBoard = z.infer<typeof accessBoard>;
