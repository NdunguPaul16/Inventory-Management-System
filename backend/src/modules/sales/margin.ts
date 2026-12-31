import { sumLineCents, type SaleSnapshot } from '@ims/shared';
import type { estimate } from './estimate.js';

// The floor is in basis points, where 100 = 1 percentage point. Use ratios of
// exact cents for decisions. Only the final display strings are rounded.
function percentage(profit: bigint, base: bigint) {
  if (!base) return null;
  const absolute = profit < 0n ? -profit : profit;
  const hundredths = (2n * absolute * 10000n + base) / (2n * base);
  return (
    (profit < 0n && hundredths ? '-' : '') +
    hundredths / 100n +
    '.' +
    String(hundredths % 100n).padStart(2, '0') +
    '%'
  );
}
export function gross(netCents: number, costCents: number, floorBps: number) {
  if (
    !Number.isSafeInteger(netCents) ||
    netCents <= 0 ||
    !Number.isSafeInteger(costCents) ||
    costCents < 0 ||
    !Number.isInteger(floorBps) ||
    floorBps < 0 ||
    floorBps > 10000
  )
    throw new RangeError('Invalid commercial basis.');
  const net = BigInt(netCents),
    cost = BigInt(costCents),
    profit = net - cost;
  return {
    netCents,
    costCents,
    profitCents: Number(profit),
    margin: percentage(profit, net)!,
    markup: percentage(profit, cost),
    belowFloor: profit * 10000n < net * BigInt(floorBps),
    belowCost: profit < 0n,
  };
}

export function commercialTerms(
  draft: SaleSnapshot,
  fifo: Awaited<ReturnType<typeof estimate>>,
  floorBps: number,
) {
  if (
    !draft.pricing ||
    draft.pricing.length !== draft.lines.length ||
    draft.lines.length !== fifo.lines.length ||
    draft.totalCents !== sumLineCents(draft.lines)
  )
    throw new RangeError('Incomplete commercial evidence.');
  const lines = draft.lines.map((l, i) => {
    const estimated = fifo.lines[i]!,
      price = draft.pricing![i]!;
    return {
      ...gross(l.totalCents, estimated.costCents, floorBps),
      slices: estimated.slices,
      priceReview:
        price.source === 'missing' ||
        price.approval === 'required' ||
        price.overrideReason !== null,
    };
  });
  const total = gross(
    draft.totalCents,
    sumLineCents(lines.map((l) => ({ totalCents: l.costCents }))),
    floorBps,
  );
  const all = [...lines, total];
  return {
    floorBps,
    lines,
    total,
    priceReview: lines.some((l) => l.priceReview),
    marginReview: all.some((l) => l.belowFloor),
    belowCost: all.some((l) => l.belowCost),
  };
}
