import { exceedsStockPrecision, positiveUnitQuantitySchema } from '../src/index.js';

// Financial proposal only. These helpers cannot be imported by the application build.
export const limit = BigInt(Number.MAX_SAFE_INTEGER);
function checked(value: bigint) {
  if (value < 0n || value > limit) throw new RangeError('Unsupported cents');
  return value;
}

export function price(text: string, currency = 'KES') {
  if (currency !== 'KES' || !/^\d{1,14}(?:\.\d{1,2})?$/.test(text))
    throw new RangeError('Check quote');
  const [major, minor = ''] = text.split('.');
  return checked(BigInt(major!) * 100n + BigInt(minor.padEnd(2, '0')));
}

function decimal(text: string) {
  const clean = positiveUnitQuantitySchema.parse(text);
  if (exceedsStockPrecision(clean)) throw new RangeError('Precision');
  const [whole, part = ''] = clean.split('.');
  return { digits: BigInt(whole + part), scale: 10n ** BigInt(part.length) };
}

// Demonstration only. Never force an arbitrary extended cost into the stock engine.
export function exactRate(cents: bigint, quantity: string) {
  const { digits, scale } = decimal(quantity);
  const numerator = checked(cents) * scale;
  if (numerator % digits !== 0n) throw new RangeError('Unrepresentable slice');
  return Number(checked(numerator / digits));
}

// Half up for non-negative integer ratios. Credit the recorded slice for a reversal.
function target(n: bigint, d: bigint) {
  if (n < 0n || d <= 0n) throw new RangeError('Invalid allocation');
  return checked((2n * n + d) / (2n * d));
}

export function extended(packPrice: string, packs: string) {
  const { digits, scale } = decimal(packs);
  return target(price(packPrice) * digits, scale);
}

export function portions(total: bigint, base: string, receipts: string[]) {
  checked(total);
  const line = decimal(base);
  const parts = receipts.map(decimal);
  const scale = parts.reduce((acc, p) => (p.scale > acc ? p.scale : acc), line.scale);
  const expected = line.digits * (scale / line.scale);
  let accepted = 0n;
  let assigned = 0n;
  const amounts = parts.map((p) => {
    accepted += p.digits * (scale / p.scale);
    if (accepted > expected) throw new RangeError('Over receipt');
    const next = target(total * accepted, expected);
    const delta = next - assigned;
    assigned = next;
    return delta;
  });
  return { amounts, outstanding: total - assigned };
}
