import { checkedCents, extendPrice, kesCents, kesText } from '@ims/shared';

export function openingCents(text: string, useKes: boolean) {
  const amount = text.trim();
  if (!amount) return null;
  try {
    if (useKes) return kesCents(amount);
    if (/^\d{1,16}$/.test(amount)) return checkedCents(BigInt(amount));
  } catch {
    return null;
  }
  return null;
}

export function openingValue(quantity: string, cents: number) {
  const unit = 'KES ' + kesText(cents) + ' (' + cents + ' cents) per unit';
  if (!quantity.trim()) return unit;
  try {
    const value = extendPrice(quantity.trim(), cents || 1);
    if (cents && value.remainder) return unit + ' · Fractional cent in total. Check the sheet.';
    return unit + ' · Total KES ' + kesText(cents ? checkedCents(value.whole) : 0);
  } catch {
    return unit + ' · Check quantity and value.';
  }
}
