import { expect, it } from 'vitest';
import {
  closeQuery,
  closeRead,
  closeStock,
  closeExcel,
  closePrint,
  permissionSchema,
  reportRange,
} from '../src/index.js';
it('fixes a single Nairobi day and binds later pages and exports to a server result', () => {
  const input = { day: '2026-12-30', site: 'a'.repeat(24) };
  const range = reportRange(input.day, input.day);
  expect(range.$gte?.toISOString()).toBe('2026-12-29T21:00:00.000Z');
  expect(range.$lt?.toISOString()).toBe('2026-12-30T21:00:00.000Z');
  expect(closeQuery.parse(input)).toMatchObject({ format: 'screen', page: 1 });
  for (const unsafe of [
    { day: '2026-02-30' },
    { format: 'excel' },
    { format: 'print' },
    { cutoff: range.$lt?.toISOString() },
    { page: 2 },
    { customerIds: [] },
    { netCents: 1 },
    { task: 'all' },
  ])
    expect(closeQuery.safeParse({ ...input, ...unsafe }).success).toBe(false);
});
it('separates warehouse valuation and document copies from trading day reads', () => {
  for (const p of [...closeRead, ...closeStock, ...closePrint, ...closeExcel])
    expect(permissionSchema.parse(p)).toEqual(p);
  expect(closeRead).not.toContain('reports.close.export');
  expect(closeRead).not.toContain('reports.close.stock');
});
