import {
  kesCents,
  pricingDay,
  type PriceDecision,
  type PriceLookup,
  type PriceRecord,
} from '@ims/shared';
import { digest } from '../customers/directory.js';

// No cost, quantity, warehouse, margin or tax data enters price resolution.
// A future authorized quotation must be independently verified before this chain.
export function decide(
  book: PriceRecord[],
  query: PriceLookup,
  unit: { baseUnit: string; factor: string },
  date = pricingDay(new Date()),
): PriceDecision {
  const warnings = new Set<PriceDecision['warnings'][number]>();
  const memberships = book.filter(
    (r) =>
      r.definition.kind === 'assignment' &&
      r.definition.customerId === query.customerId &&
      r.definition.active,
  );
  const membership = memberships[0]?.definition;
  const group =
    membership?.kind === 'assignment' ? book.find((r) => r.id === membership.listId) : undefined;
  const list = group?.definition.kind === 'list' ? group.definition : undefined;
  function outcome(source: PriceDecision['source'], choice?: PriceRecord): PriceDecision {
    const row = choice?.definition.kind === 'price' ? choice.definition : undefined;
    const result = {
      date,
      source,
      currency: query.currency,
      originalCents: row ? kesCents(row.amount) : null,
      definitionId: choice?.id ?? null,
      version: choice?.version ?? null,
      start: row?.start ?? null,
      end: row?.end ?? null,
      listName: source === 'list' && list ? list.name : null,
      warnings: [...warnings].sort(),
    };
    const binding =
      source === 'list' ? [group?.version, memberships[0]?.id, memberships[0]?.version] : null;
    return {
      ...result,
      token: digest([
        query.customerId,
        query.itemId,
        query.unit,
        unit.baseUnit,
        unit.factor,
        result,
        binding,
      ]),
    };
  }
  function conflict() {
    warnings.add('conflict');
    return outcome('conflict');
  }
  for (const tier of ['customer', 'list', 'default'] as const) {
    if (tier === 'list') {
      if (memberships.length > 1 || (membership && !list)) return conflict();
      if (!list) continue;
      if (!list.active) {
        warnings.add('retired');
        continue;
      }
    }
    const target = tier === 'customer' ? query.customerId : tier === 'list' ? group?.id : null;
    const candidates: PriceRecord[] = [];
    const skipped = new Set<PriceDecision['warnings'][number]>();
    for (const entry of book) {
      const def = entry.definition;
      if (
        def.kind !== 'price' ||
        def.scope !== tier ||
        def.itemId !== query.itemId ||
        def.targetId !== target ||
        def.currency !== query.currency ||
        def.unit !== query.unit
      )
        continue;
      if (!def.active) {
        skipped.add('retired');
        continue;
      }
      if (def.end && def.end < date) {
        skipped.add('expired');
        continue;
      }
      if (def.start > date) {
        skipped.add('future');
        continue;
      }
      if (entry.factor !== unit.factor || entry.baseUnit !== unit.baseUnit) {
        warnings.add('unit changed');
        return conflict();
      }
      candidates.push(entry);
    }
    if (candidates.length > 1) return conflict();
    if (candidates[0]) return outcome(tier, candidates[0]);
    for (const skip of skipped) warnings.add(skip);
  }
  warnings.add('missing');
  return outcome('missing');
}
