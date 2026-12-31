import {
  simulationGroups,
  simulationTotal,
  type SimulationRevision,
} from './invoice-simulation.js';
import type { OrderDocument } from './sales-orders.js';
import { checkedCents, extendPrice } from './sales-math.js';

function roundedTax(net: number, rate: number | null) {
  return checkedCents((BigInt(net) * BigInt(rate ?? 0) + 5000n) / 10000n);
}

// Compare the original line convention and a rate-group diagnostic. Neither
// result is an instruction to change a cent in the historical allocation.
export function checkPreparationTax(
  order: Pick<OrderDocument, 'assessment' | 'lines'>,
  revision: Pick<SimulationRevision, 'lines' | 'totals'>,
) {
  const schedule = order.assessment;
  const groups = simulationGroups(schedule, revision.lines);
  const total = simulationTotal(groups);
  if (
    order.lines.length !== revision.lines.length ||
    total.grossCents !== revision.totals.grossCents ||
    total.netCents !== revision.totals.netCents ||
    total.taxCents !== revision.totals.taxCents
  )
    throw Error('Unreconciled draft.');
  const lines = revision.lines.map((share, i) => {
    const original = order.lines[i]!;
    const unit =
      share.quantity === '0'
        ? { whole: 0n, remainder: 0n }
        : extendPrice(share.quantity, original.unitCents);
    const exactNet = unit.remainder === 0n && unit.whole === BigInt(share.netCents);
    return {
      exactNet,
      expectedTax: roundedTax(share.netCents, schedule.lines[i]!.treatment.rateBps),
      allocatedTax: share.taxCents,
    };
  });
  const documentTax = checkedCents(lines.reduce((sum, v) => sum + BigInt(v.expectedTax), 0n));
  const groupedTax = checkedCents(
    groups.reduce((sum, g) => sum + BigInt(roundedTax(g.netCents, g.treatment.rateBps)), 0n),
  );
  return {
    lines,
    documentTax,
    groupedTax,
    matches:
      lines.every((v) => v.exactNet && v.expectedTax === v.allocatedTax) &&
      groups.every((g) => roundedTax(g.netCents, g.treatment.rateBps) === g.taxCents),
  };
}
