import { z } from 'zod';
import { previewConversion } from './conversion-preview.js';
import { objectIdSchema } from './inventory.js';
import {
  resolvePurchaseUnit,
  purchasePreferenceIssue,
  type PurchaseSettings,
  type PurchaseUnitSource,
} from './purchase-units.js';
import { supplierCreateSchema } from './suppliers.js';

/** The caller may show fractional examples. A preview never authorizes a split or a posting. */
export function previewPurchaseQuantity(
  item: PurchaseUnitSource,
  amount: string,
  preference?: string | null,
) {
  const choice = resolvePurchaseUnit(item, preference);
  if (!choice.ok) return choice;
  const product = previewConversion(amount, choice.factor, item.trackSerial);
  if (!product.ok) return product;
  return {
    ...choice,
    enteredQuantity: amount.trim(),
    baseQuantity: product.quantity,
    fractionalAlternate: choice.unit !== choice.baseUnit && /\.\d*[1-9]/.test(amount),
  } as const;
}

/** A sample only. The stock posting engine never consumes this result. */
export function previewConfiguredPurchase(
  item: PurchaseUnitSource & PurchaseSettings,
  amount: string,
) {
  if (purchasePreferenceIssue(item, item.preferredPurchaseUnit))
    return { ok: false, reason: 'preference' } as const;
  const sample = previewPurchaseQuantity(item, amount, item.preferredPurchaseUnit);
  if (sample.ok && sample.fractionalAlternate && item.allowFractionalPacks !== true)
    return { ok: false, reason: 'sealed' } as const;
  return sample;
}

// A document design rehearsal only. Price text is evidence, never a valuation instruction.
const quoteSchema = z.strictObject({
  unitPrice: z
    .string()
    .trim()
    .max(80)
    .regex(/^\d+(?:\.\d+)?$/),
  currency: supplierCreateSchema.shape.supportedCurrencies.element,
});
type Source = PurchaseUnitSource & { id: string; sku: string; updatedAt: string };

export function previewPurchaseEvidence(
  item: Source,
  amount: string,
  preference: string | null,
  quote: z.input<typeof quoteSchema>,
) {
  const priced = quoteSchema.safeParse(quote);
  if (!priced.success) return { ok: false, reason: 'quote' } as const;
  if (
    !objectIdSchema.safeParse(item.id).success ||
    !item.sku.trim() ||
    !z.iso.datetime().safeParse(item.updatedAt).success
  )
    return { ok: false, reason: 'source' } as const;
  const result = previewPurchaseQuantity(item, amount, preference);
  if (!result.ok) return result;
  const { unit, enteredQuantity, baseUnit, factor, baseQuantity, fractionalAlternate } = result;
  // All fields are primitives. Never retain a reference to an editable row or price.
  const evidence = Object.freeze({
    itemId: item.id,
    sku: item.sku,
    sourceVersion: item.updatedAt,
    trackSerial: item.trackSerial,
    unit,
    enteredQuantity,
    baseUnit,
    factor,
    baseQuantity,
    ...priced.data,
  });
  return { ok: true, fractionalAlternate, evidence } as const;
}
type Evidence = Extract<ReturnType<typeof previewPurchaseEvidence>, { ok: true }>['evidence'];

/** Compare drafts only. A historical display reads its own evidence and never calls this. */
export function requiresConversionRevision(saved: Evidence, current: Source) {
  if (
    saved.itemId !== current.id ||
    saved.sku !== current.sku ||
    saved.sourceVersion !== current.updatedAt ||
    saved.trackSerial !== current.trackSerial
  )
    return true;
  const choice = resolvePurchaseUnit(current, saved.unit);
  return !choice.ok || choice.baseUnit !== saved.baseUnit || choice.factor !== saved.factor;
}
