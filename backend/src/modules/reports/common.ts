import { reportRange, type ReportQuery, type ReportRow, type ReportTotals } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { SaleQuantity as Q } from '../sales/warehouses.js';

export const cap = 5000;
export function dated(field: string, q: ReportQuery) {
  const range = reportRange(q.from, q.to);
  return q.from || q.to
    ? {
        [field]: {
          ...(range.$gte && { $gte: range.$gte.toISOString() }),
          ...(range.$lt && { $lt: range.$lt.toISOString() }),
        },
      }
    : {};
}
export function group<T>(rows: T[], key: (row: T) => string) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row),
      list = map.get(k) ?? [];
    list.push(row);
    map.set(k, list);
  }
  return map;
}
export function check(value: unknown): asserts value {
  if (!value)
    throw AppError.conflict(
      'The source records need reconciliation. Check the selected warehouse.',
    );
}
export function bounded<T>(items: T[]) {
  if (items.length > cap)
    throw AppError.badRequest('Report too large. Narrow the dates or item filter.');
  return items;
}
export function inRange(at: string, q: ReportQuery) {
  const range = reportRange(q.from, q.to),
    time = Date.parse(at);
  return (
    Number.isFinite(time) &&
    (!range.$gte || time >= +range.$gte) &&
    (!range.$lt || time < +range.$lt)
  );
}
export const decimal = (v: { toString(): string }) => new Q(v.toString());
export function matches(value: string, pattern: string) {
  return value.toLowerCase().includes(pattern.toLowerCase());
}
export function filterRows(rows: ReportRow[], q: ReportQuery) {
  return rows
    .filter(
      (x) =>
        (!x.at || inRange(x.at, q)) &&
        matches(x.party ?? '', q.party) &&
        matches(x.sku + ' ' + x.name, q.item) &&
        (!q.status || q.status === x.status) &&
        (!q.outstanding || new Q(x.amounts.outstanding ?? 0).gt(0)) &&
        matches(
          [x.ref, x.sku, x.name, x.status, x.party, x.tracking, x.detail].join(' '),
          q.search,
        ),
    )
    .sort(
      (a, b) =>
        (b.at ?? '').localeCompare(a.at ?? '') ||
        a.ref.localeCompare(b.ref) ||
        a.sku.localeCompare(b.sku),
    );
}
export function totals(rows: ReportRow[]): ReportTotals {
  const buckets = new Map<string, ReportRow['amounts']>();
  const money: NonNullable<ReportRow['money']> = {};
  for (const row of rows) {
    if (Object.keys(row.amounts).length) {
      const bucket = buckets.get(row.unit) ?? {};
      for (const [key, v] of Object.entries(row.amounts)) {
        const k = key as keyof typeof bucket;
        bucket[k] = new Q(bucket[k] ?? 0).plus(v).toFixed();
      }
      buckets.set(row.unit, bucket);
    }
    for (const [key, v] of Object.entries(row.money ?? {})) {
      const k = key as keyof typeof money;
      const sum = BigInt(money[k] ?? 0) + BigInt(v);
      check(Number.isSafeInteger(Number(sum)));
      money[k] = Number(sum);
    }
  }
  return {
    count: rows.length,
    units: Array.from(buckets, ([unit, amounts]) => ({ unit, amounts })).sort((a, b) =>
      a.unit.localeCompare(b.unit),
    ),
    ...(Object.keys(money).length ? { money } : {}),
  };
}
