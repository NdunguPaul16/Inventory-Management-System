import { positiveUnitQuantitySchema, exceedsStockPrecision } from './unit-values.js';

// Keep the remainder visible to the caller. Only a document policy can decide
// whether a fraction of a minor currency unit is admissible.
export function extendPrice(quantity: string, unitCents: number) {
  const amount = positiveUnitQuantitySchema.safeParse(quantity);
  if (!amount.success || exceedsStockPrecision(amount.data))
    throw new Error('Use a positive quantity with up to 34 significant digits.');
  if (!Number.isSafeInteger(unitCents) || unitCents <= 0)
    throw new Error('Use a positive unit price in whole cents.');
  const [whole, fraction = ''] = amount.data.split('.');
  const denominator = 10n ** BigInt(fraction.length);
  const product = BigInt(whole! + fraction) * BigInt(unitCents);
  return { whole: product / denominator, remainder: product % denominator, denominator };
}
export function checkedCents(amount: bigint) {
  if (amount < 0n || amount > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error('Amount exceeds the exact monetary limit.');
  return Number(amount);
}
export function sumLineCents(lines: readonly { totalCents: number }[]) {
  let amount = 0n;
  for (const line of lines) {
    if (!Number.isSafeInteger(line.totalCents) || line.totalCents < 0)
      throw new Error('Invalid recorded amount.');
    amount += BigInt(line.totalCents);
  }
  return checkedCents(amount);
}
