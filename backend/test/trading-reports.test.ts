import { randomUUID } from 'node:crypto';
import { beforeAll, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createTestApp, fixtureAccessToken, snapshotStockState } from './helpers.js';
import { Role } from '../src/modules/roles/model.js';
import { User } from '../src/modules/users/model.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import { Item } from '../src/modules/inventory/items/model.js';
import { StockMovement, StockBalance, CostLayer } from '../src/modules/inventory/engine/models.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { tradingReport } from '@ims/shared';

const view = [
  'reports.read',
  'inventory.items.read',
  'inventory.balances.read',
  'inventory.movements.read',
];
const all = [
  ...view,
  'inventory.balances.export',
  'inventory.valuation.read',
  'inventory.costs.read',
  'inventory.layers.read',
  'inventory.reconciliation.read',
];
async function reader(permissions: string[]) {
  const role = await Role.create({ name: randomUUID(), permissions });
  const user = await User.create({
    name: 'Report reader',
    email: randomUUID() + '@example.test',
    passwordHash: randomUUID(),
    roleIds: [role._id],
  });
  return {
    token: 'Bearer ' + (await fixtureAccessToken(user._id, 900)),
    role: role._id,
    id: user._id,
  };
}
let site: string, away: string, operator: Awaited<ReturnType<typeof reader>>;
const app = createTestApp(undefined, () => [site]);
function run(kind: string, extra: object = {}, who = operator) {
  return request(app)
    .post('/api/v1/reports/run')
    .set('Authorization', who.token)
    .send({ kind, site, ...extra });
}
async function read(kind: string, extra: object = {}) {
  const r = await run(kind, extra);
  expect(r.status, JSON.stringify(r.body.error)).toBe(200);
  expect(r.headers['cache-control']).toContain('no-store');
  return tradingReport.parse(r.body);
}
beforeAll(async () => {
  operator = await reader(all);
  [site, away] = (
    await Location.insertMany(
      ['East', 'West'].map((code) => ({ code, name: code, type: 'WAREHOUSE' })),
    )
  ).map((x) => String(x._id)) as [string, string];
  const items = await Item.insertMany(
    Array.from({ length: 601 }, (_, i) => ({
      sku: 'SKU' + String(i).padStart(4, '0'),
      name: 'Training stock',
      baseUnit: i % 2 ? 'KG' : 'PCS',
      type: 'TRADING_GOOD',
      reorderLevel: '1',
    })),
  );
  const rows = items.map((item, i) => ({
    itemId: item._id,
    locationId: i < 600 ? site : away,
    sourceDoc: { type: 'fixture', id: randomUUID(), number: 'REF' + i },
    postedAt: new Date(
      i === 0
        ? '2026-12-27T20:59:59.999Z'
        : i === 1
          ? '2026-12-28T21:00:00Z'
          : '2026-12-27T21:00:00Z',
    ),
  }));
  await StockBalance.insertMany(
    rows.map((r) => ({ ...r, onHand: '3', reserved: '2', value: 100 })),
  );
  const layers = await CostLayer.insertMany(
    rows.map((r) => ({
      ...r,
      receivedAt: r.postedAt,
      originalQty: '3',
      remainingQty: '3',
      unitCost: 33,
      valuation: 'extended',
      originalValue: 100,
      remainingValue: 100,
    })),
  );
  await StockMovement.insertMany(
    rows.map((r, i) => ({
      ...r,
      direction: 'IN',
      quantity: '3',
      movementType: 'OPENING',
      unitCost: 33,
      totalCost: 100,
      layerCreated: layers[i]!._id,
      movementNo: 'M' + i,
      postedBy: operator.id,
      idempotencyKey: randomUUID(),
    })),
  );
}, 30000);

it('trading reports scope stock before pagination, separate units and protect every copy', async () => {
  const before = (await snapshotStockState()).slice(1);
  const start = performance.now();
  const page = await read('low');
  const elapsed = performance.now() - start;
  expect(page.total).toEqual({
    count: 600,
    units: ['KG', 'PCS'].map((unit) => ({
      unit,
      amounts: { onHand: '900', reserved: '600', available: '300' },
    })),
  });
  expect(page.data).toHaveLength(20);
  expect(page.data[0]!.ref).toBe('SKU0000');
  const snapshot = page.snapshot;
  expect((await read('low', { page: 2, snapshot })).data[0]!.ref).toBe('SKU0020');
  const copy = await read('low', { page: 2, snapshot, format: 'excel' });
  expect(copy.shown.count).toBe(20);
  await run('low', { snapshot, format: 'excel', scope: 'filtered' }).expect(400);
  expect((await read('catalogue')).data.map((x) => x.ref)).toEqual(['SKU0600']);
  const filter = { item: 'SKU00' };
  const subset = await read('stock', filter);
  expect(
    (
      await read('stock', {
        ...filter,
        snapshot: subset.snapshot,
        format: 'print',
        scope: 'filtered',
      })
    ).shown.count,
  ).toBe(100);
  expect(await AuditLog.countDocuments({ entityType: 'trading_report' })).toBe(2);
  const from = '2026-12-28';
  expect((await read('movements', { from, to: from })).total.count).toBe(598);
  const then = performance.now(),
    financial = await read('valuation');
  expect(financial.total.money).toEqual({ value: 60000 });
  const valuation = performance.now() - then;
  const x = await StockBalance.findOne({ locationId: site }).orFail();
  const plan = await StockBalance.find({ locationId: site, itemId: x.itemId }).explain(
    'executionStats',
  );
  expect(JSON.stringify(plan)).toContain('IXSCAN');
  process.stdout.write(
    '600 scoped balances, two units, 600 movements and FIFO layers. Low stock ms ' +
      Math.round(elapsed) +
      ' valuation ms ' +
      Math.round(valuation) +
      '\n',
  );
  expect((await snapshotStockState()).slice(1)).toEqual(before);
}, 30000);

it('trading reports reject unauthorized sites, wildcard, withdrawn roles, client scope and derived price leaks', async () => {
  await request(app).get('/api/v1/reports/options').expect(401);
  await run('stock', { site: away }).expect(403);
  await run('valuation', {}, await reader(['*'])).expect(403);
  const limited = await reader(view);
  const page = (await run('stock', {}, limited).expect(200)).body;
  expect(JSON.stringify(page)).not.toMatch(/money|cost|valuation|profit|margin|value|KES/i);
  await run('valuation', {}, limited).expect(403);
  await run('stock', { snapshot: page.snapshot, format: 'print' }, limited).expect(403);
  await Role.updateOne({ _id: limited.role }, { $pull: { permissions: 'reports.read' } });
  await run('stock', {}, limited).expect(403);
  await run('stock', { costs: true }).expect(400);
});

it('trading reports use one snapshot during a concurrent update and reject stale copies or inconsistent ledger value', async () => {
  const before = await read('stock');
  const balance = await StockBalance.findOne({ locationId: site }).orFail();
  const original = AuditLog.create.bind(AuditLog);
  const spy = vi.spyOn(AuditLog, 'create').mockImplementationOnce((async (
    ...args: Parameters<typeof original>
  ) => {
    await StockBalance.updateOne({ _id: balance._id }, { $set: { reserved: '1.125' } });
    return original(...args);
  }) as typeof original);
  try {
    const concurrent = await read('stock', { snapshot: before.snapshot, format: 'print' });
    expect(concurrent.total).toEqual(before.total);
    expect(spy).toHaveBeenCalledOnce();
  } finally {
    spy.mockRestore();
  }
  await run('stock', { snapshot: before.snapshot, page: 2 }).expect(409);
  await run('stock', { snapshot: before.snapshot, format: 'excel' }).expect(409);
  expect((await read('stock')).total.units.some((u) => u.amounts.available === '300.875')).toBe(
    true,
  );
  await StockBalance.updateOne({ _id: balance._id }, { $inc: { value: 1 } });
  await run('valuation').expect(409);
});
