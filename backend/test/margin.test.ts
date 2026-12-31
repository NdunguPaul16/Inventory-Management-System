import { expect, it } from 'vitest';
import { gross } from '../src/modules/sales/margin.js';

it('compares exact gross margin on proceeds and displays distinct markup on cost', () => {
  expect(gross(10000, 8000, 2000)).toEqual({
    netCents: 10000,
    costCents: 8000,
    profitCents: 2000,
    margin: '20.00%',
    markup: '25.00%',
    belowFloor: false,
    belowCost: false,
  });
  expect(gross(100, 100, 0)).toMatchObject({
    margin: '0.00%',
    belowFloor: false,
    belowCost: false,
  });
  expect(gross(100, 125, 0)).toMatchObject({
    margin: '-25.00%',
    markup: '-20.00%',
    belowFloor: true,
    belowCost: true,
  });
  expect(gross(100, 0, 0)).toMatchObject({ margin: '100.00%', markup: null });
});
it('enforces the exact boundary even when percentages display identically', () => {
  expect(gross(1000000, 800001, 2000)).toMatchObject({ margin: '20.00%', belowFloor: true });
  expect(gross(20000, 19999, 1)).toMatchObject({ margin: '0.01%', belowFloor: true });
  expect(gross(20000, 20001, 0).margin).toBe('-0.01%');
  expect(gross(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1, 1).belowFloor).toBe(true);
  for (const args of [
    [1, 0, -1],
    [0, 1, 0],
    [1, -1, 0],
    [1, 0, 0.5],
    [1.1, 0, 0],
    [1, 0, 10001],
    [1, Number.MAX_SAFE_INTEGER + 1, 0],
  ] as const)
    expect(() => gross(args[0], args[1], args[2])).toThrow();
});
