import { z } from 'zod';
import { checkedCents, extendPrice } from './sales-math.js';
import type { SaleSnapshot } from './sales.js';
import { pricingDay } from './pricing.js';

const version = z.number().int().positive();
const cents = z.number().int().nonnegative();
const assessed = z.discriminatedUnion('classification', [
  z.strictObject({
    classification: z.literal('standard'),
    rateBps: z.number().int().min(1).max(10000),
  }),
  z.strictObject({ classification: z.literal('zero-rated'), rateBps: z.literal(0) }),
  z.strictObject({ classification: z.literal('exempt'), rateBps: z.null() }),
]);
const treatment = z.discriminatedUnion('classification', [
  ...assessed.options,
  z.strictObject({ classification: z.literal('unassessed'), rateBps: z.null() }),
]);
const rule = z.strictObject({
  itemId: z.string().min(1),
  start: z.iso.date(),
  end: z.iso.date().nullable(),
  basis: z.string().trim().min(1).max(120),
  treatment,
});
const policy = z.strictObject({
  version,
  currency: z.literal('KES'),
  pricing: z.literal('exclusive'),
  domestic: z.literal(true),
  sellerVatVerified: z.literal(true),
  buyerId: z.string().min(1),
  buyerEvidence: z.enum(['verified', 'not-required']),
  rules: z.array(rule),
});
export type SaleTaxPolicy = z.input<typeof policy>;
export const saleTax = z.strictObject({
  currency: z.literal('KES'),
  pricing: z.literal('exclusive'),
  day: z.iso.date(),
  version,
  rounding: z.literal('line-half-up'),
  netCents: cents,
  taxCents: cents,
  grossCents: cents,
  lines: z
    .array(
      z.strictObject({ treatment: assessed, netCents: cents, taxCents: cents, grossCents: cents }),
    )
    .min(1),
});
export type SaleTax = z.infer<typeof saleTax>;

// The trusted provider supplies a dated item schedule, never the HTTP client.
// Keep the private classification rationale out of customer copies.
export function assessSaleTax(
  draft: Pick<SaleSnapshot, 'currency' | 'customer' | 'lines' | 'totalCents'>,
  source: unknown,
  at: Date,
) {
  const input = policy.parse(source);
  if (
    input.buyerId !== draft.customer.id ||
    draft.currency !== input.currency ||
    (draft.customer.type === 'business' && input.buyerEvidence !== 'verified')
  )
    throw Error('Missing party evidence');
  const day = pricingDay(at);
  let net = 0n,
    tax = 0n;
  const applied = draft.lines.map((line) => {
    const matches = input.rules.filter(
      (r) => r.itemId === line.itemId && r.start <= day && (!r.end || day <= r.end),
    );
    const rule = matches[0];
    if (matches.length !== 1 || !rule) throw Error('Missing or ambiguous tax classification');
    const treatment = assessed.parse(rule.treatment);
    const amount = extendPrice(line.quantity, line.unitCents);
    if (amount.remainder || checkedCents(amount.whole) !== line.totalCents)
      throw Error('Invalid extension');
    const charge = (amount.whole * BigInt(treatment.rateBps ?? 0) + 5000n) / 10000n;
    net += amount.whole;
    tax += charge;
    return {
      rule,
      line: {
        treatment,
        netCents: line.totalCents,
        taxCents: checkedCents(charge),
        grossCents: checkedCents(amount.whole + charge),
      },
    };
  });
  if (checkedCents(net) !== draft.totalCents) throw Error('Invalid document total');
  const totals = saleTax.parse({
    version: input.version,
    day,
    currency: input.currency,
    pricing: input.pricing,
    rounding: 'line-half-up',
    netCents: draft.totalCents,
    taxCents: checkedCents(tax),
    grossCents: checkedCents(net + tax),
    lines: applied.map((r) => r.line),
  });
  return { totals, evidence: { ...input, rules: applied.map((r) => r.rule) } };
}
