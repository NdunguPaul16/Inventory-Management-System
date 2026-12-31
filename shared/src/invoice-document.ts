import { z } from 'zod';
import { saleTax } from './sale-tax.js';
import { plannedBase } from './delivery.js';
import { extendPrice } from './sales-math.js';
import { positiveUnitQuantitySchema } from './unit-values.js';

export const documentWarning = 'NOT ISSUED — SIMULATION ONLY';
export const documentAction = z.string().regex(/^PREP-[A-F0-9]{24}$/);
const label = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u)
  .refine((v) => v === v.trim());
const party = z.strictObject({
  name: label,
  address: label,
  marker: z.string().regex(/^MOCK-[A-Z]{2,12}-\d{3,8}$/),
});
export const trialParties = z
  .strictObject({
    orderId: z.string().regex(/^[a-f0-9]{24}$/),
    warehouseId: z.string().regex(/^[a-f0-9]{24}$/),
    customerId: z.string().regex(/^[a-f0-9]{24}$/),
    version: z.number().int().positive(),
    seller: party,
    buyer: party,
  })
  .refine((v) => v.seller.marker !== v.buyer.marker);
const cents = z.number().int().nonnegative();
const amounts = { netCents: cents, taxCents: cents, grossCents: cents };
const timestamp = z.iso.datetime();
const version = z.number().int().positive();
const line = z.strictObject({
  line: version,
  sku: label,
  description: label,
  quantity: positiveUnitQuantitySchema,
  unit: label,
  base: positiveUnitQuantitySchema,
  baseUnit: label,
  factor: positiveUnitQuantitySchema,
  unitCents: version,
  treatment: saleTax.shape.lines.element.shape.treatment,
  ...amounts,
});
export const commercialDocument = z
  .strictObject({
    warning: z.literal(documentWarning),
    reference: z.string().regex(/^MOCK-DOC-\d{8}$/),
    source: z.string().regex(/^SIM-[A-F0-9]{24}$/),
    revision: version,
    preparation: documentAction,
    generatedAt: timestamp,
    suppliedAt: timestamp,
    reviewedAt: timestamp,
    approvedUntil: timestamp,
    order: z.string().regex(/^SO-\d{4}-\d{5,}$/),
    warehouse: label,
    deliveries: z
      .array(z.string().regex(/^DN-\d{4}-\d{5,}$/))
      .min(1)
      .max(100),
    seller: party,
    buyer: party,
    customerNo: z.string().regex(/^CUS-\d{4}-\d{5,}$/),
    currency: z.literal('KES'),
    pricing: z.literal('exclusive'),
    discountCents: z.literal(0),
    taxVersion: version,
    commercialVersion: version,
    partyVersion: version,
    independentReview: z.literal(true),
    lines: z.array(line).min(1).max(100),
    ...amounts,
  })
  .superRefine((d, ctx) => {
    const stop = () =>
      ctx.addIssue({ code: 'custom', message: 'Check fictional document evidence.' });
    if (
      d.seller.marker === d.buyer.marker ||
      new Set(d.deliveries).size !== d.deliveries.length ||
      Date.parse(d.suppliedAt) > Date.parse(d.reviewedAt) ||
      Date.parse(d.reviewedAt) > Date.parse(d.generatedAt) ||
      Date.parse(d.generatedAt) >= Date.parse(d.approvedUntil)
    )
      stop();
    let net = 0n,
      tax = 0n,
      previous = 0;
    const groups = new Map<string, { net: bigint; tax: bigint; rate: bigint }>();
    for (const l of d.lines) {
      try {
        const price = extendPrice(l.quantity, l.unitCents);
        const rate = BigInt(l.treatment.rateBps ?? 0);
        if (
          l.line <= previous ||
          plannedBase(l.quantity, {
            unit: l.unit,
            baseUnit: l.baseUnit,
            factor: l.factor,
            trackSerial: false,
          }) !== l.base ||
          (l.unit === l.baseUnit && l.factor !== '1') ||
          price.remainder ||
          price.whole !== BigInt(l.netCents) ||
          (price.whole * rate + 5000n) / 10000n !== BigInt(l.taxCents) ||
          l.netCents + l.taxCents !== l.grossCents
        )
          stop();
        previous = l.line;
        const key = l.treatment.classification + '/' + rate;
        const group = groups.get(key) ?? { net: 0n, tax: 0n, rate };
        group.net += price.whole;
        group.tax += BigInt(l.taxCents);
        groups.set(key, group);
        net += price.whole;
        tax += BigInt(l.taxCents);
      } catch {
        stop();
      }
    }
    for (const group of groups.values())
      if ((group.net * group.rate + 5000n) / 10000n !== group.tax) stop();
    if (
      net !== BigInt(d.netCents) ||
      tax !== BigInt(d.taxCents) ||
      net + tax !== BigInt(d.grossCents)
    )
      stop();
  });
export type CommercialDocument = z.infer<typeof commercialDocument>;
export const mockState = z.enum([
  'pending',
  'matched',
  'rejected',
  'uncertain',
  'conflict',
  'retryable',
  'cancelled',
]);
export const trialWarning = 'FICTIONAL INVOICE · SIMULATION ONLY · NO FISCAL VALUE';
export const trialNumber = z.string().regex(/^SIM-INV-(?!00000000)\d{8}$/);
export const trialOutcome = z.enum(['pending', 'uncertain', 'accepted', 'rejected', 'conflict']);
export const trialResult = z
  .strictObject({
    state: trialOutcome,
    at: timestamp,
    receipt: z
      .string()
      .regex(/^SIM-ACK-[A-Z0-9]{1,32}$/)
      .nullable(),
  })
  .refine((r) => (r.state === 'accepted') === !!r.receipt);
export type TrialResult = z.infer<typeof trialResult>;
export const trialInvoice = z
  .strictObject({
    warning: z.literal(trialWarning),
    number: trialNumber,
    history: z.array(trialResult).min(1),
    returnReview: z.boolean(),
  })
  .refine(({ history }) =>
    history.every((r, i) =>
      i === 0
        ? r.state === 'pending'
        : r.state !== 'pending' &&
          ['pending', 'uncertain'].includes(history[i - 1]!.state) &&
          Date.parse(r.at) >= Date.parse(history[i - 1]!.at),
    ),
  );
export type TrialInvoice = z.infer<typeof trialInvoice>;
export const documentStatus = z.strictObject({
  issuance: z
    .strictObject({
      invoice: trialInvoice.nullable(),
      canStart: z.boolean(),
      canLookup: z.boolean(),
      canPrint: z.boolean(),
      canExport: z.boolean(),
      priorHold: z.boolean(),
    })
    .optional(),
  available: z.boolean(),
  canCheck: z.boolean(),
  canPrint: z.boolean(),
  canExport: z.boolean().optional(),
  hold: z.enum(['parties', 'changed', 'approval', 'prior']).nullable(),
  record: commercialDocument.nullable(),
  payload: z
    .string()
    .regex(/^MOCK-[0-9a-f]{64}$/)
    .nullable(),
  history: z.array(
    z.strictObject({
      state: mockState,
      at: timestamp,
      receipt: z
        .string()
        .regex(/^MOCK-ACK-[A-Z0-9]{1,32}$/)
        .nullable(),
    }),
  ),
});
export type DocumentStatus = z.infer<typeof documentStatus>;
