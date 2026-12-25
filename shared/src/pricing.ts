import { z } from 'zod';
import { unitCodeSchema } from './unit-values.js';
import { kesCents } from './orders.js';

export const pricingRights = {
  read: 'sales.pricing.read',
  manage: 'sales.pricing.manage',
  history: 'sales.pricing.history',
  resolve: 'sales.pricing.resolve',
  override: 'sales.pricing.override',
} as const;
const id = z.string().regex(/^[a-f0-9]{24}$/);
const version = z.number().int().positive();
const date = z.iso.date();
const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const amount = z
  .string()
  .trim()
  .regex(/^\d{1,14}(?:\.\d{1,2})?$/)
  .refine((value) => {
    try {
      return kesCents(value) > 0;
    } catch {
      return false;
    }
  }, 'Use a positive KES price with up to two decimal places.');
const scope = z.enum(['default', 'list', 'customer']);
const entry = z
  .strictObject({
    kind: z.literal('price'),
    scope,
    targetId: id.nullable(),
    itemId: id,
    unit: unitCodeSchema,
    currency: z.literal('KES'),
    amount,
    start: date,
    end: date.nullable(),
    active: z.boolean(),
  })
  .refine(
    (p) => (p.scope === 'default') === (p.targetId === null),
    'Select the target for this price.',
  )
  .refine((p) => !p.end || p.end >= p.start, 'The end date cannot precede the start date.');
const list = z.strictObject({
  kind: z.literal('list'),
  name,
  channel: z.enum(['Retail', 'Wholesale']),
  active: z.boolean(),
});
const assignment = z.strictObject({
  kind: z.literal('assignment'),
  listId: id,
  customerId: id,
  active: z.boolean(),
});
export const pricingDefinition = z.discriminatedUnion('kind', [entry, list, assignment]);
export type PricingDefinition = z.infer<typeof pricingDefinition>;
export type PriceDefinition = z.infer<typeof entry>;
export const priceCommand = z.strictObject({
  requestId: z.uuidv4().transform((s) => s.toLowerCase()),
  previous: z.strictObject({ id, version }).optional(),
  definition: pricingDefinition,
  itemUpdatedAt: z.iso.datetime().optional(),
});
export type PriceCommand = z.infer<typeof priceCommand>;
export const priceRecord = z.strictObject({
  id,
  version,
  definition: pricingDefinition,
  updatedAt: z.iso.datetime(),
  label: z.string(),
  target: z.string(),
  factor: z.string().nullable(),
  baseUnit: z.string().nullable(),
});
export type PriceRecord = z.infer<typeof priceRecord>;
const empty = z.strictObject({});
export const priceResult = z.strictObject({ data: priceRecord, meta: empty });
export const priceQuery = z.strictObject({
  q: z.string().trim().max(100).default(''),
  kind: z.enum(['list', 'assignment', 'price']).optional(),
  active: z.boolean().optional(),
  page: z.number().int().min(1).max(100000).default(1),
});
export const pricePage = z.strictObject({
  data: z.array(priceRecord),
  meta: z.strictObject({ more: z.boolean() }),
});
export const priceLookup = z.strictObject({
  customerId: id,
  itemId: id,
  unit: unitCodeSchema,
  currency: z.literal('KES'),
});
export type PriceLookup = z.infer<typeof priceLookup>;
const issue = z.enum(['expired', 'future', 'retired', 'unit changed', 'missing', 'conflict']);
export const decision = z.strictObject({
  date,
  source: z.enum(['default', 'customer', 'list', 'missing', 'conflict']),
  currency: z.literal('KES'),
  originalCents: z.number().int().positive().nullable(),
  definitionId: id.nullable(),
  version: version.nullable(),
  start: date.nullable(),
  end: date.nullable(),
  listName: name.nullable(),
  warnings: z.array(issue),
  token: z.string().regex(/^[a-f0-9]{64}$/),
});
export type PriceDecision = z.infer<typeof decision>;
export const decisionResult = z.strictObject({ data: decision, meta: empty });
export const pricingEvidence = decision.extend({
  appliedCents: z.number().int().positive(),
  overrideReason: z.string().nullable(),
  approval: z.enum(['not_assessed', 'required']),
});
export type PricingEvidence = z.infer<typeof pricingEvidence>;
export const priceReview = z.strictObject({
  token: decision.shape.token,
  overrideReason: z
    .string()
    .trim()
    .max(240)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u)
    .refine((s) => /[\p{L}\p{N}]/u.test(s))
    .optional(),
});
export const reviewResult = z.strictObject({
  data: z.strictObject({
    version,
    confirmation: z.literal('blocked'),
    pricing: z.enum(['reviewed', 'review required', 'approval required']),
    issues: z.array(z.string()),
  }),
  meta: empty,
});

export function pricingDay(at: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  return ['year', 'month', 'day'].map((key) => parts.find((p) => p.type === key)!.value).join('-');
}
export function overlap(a: PriceDefinition, b: PriceDefinition) {
  return (
    a.active &&
    b.active &&
    a.itemId === b.itemId &&
    a.unit === b.unit &&
    a.currency === b.currency &&
    a.scope === b.scope &&
    a.targetId === b.targetId &&
    (!a.end || b.start <= a.end) &&
    (!b.end || a.start <= b.end)
  );
}
