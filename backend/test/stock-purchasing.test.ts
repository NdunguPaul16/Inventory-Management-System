import request from 'supertest';
import { createTestApp, fixtureAccessToken, snapshotStockState } from './helpers.js';
import { Role } from '../src/modules/roles/model.js';
import { Item } from '../src/modules/inventory/items/model.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import { randomUUID } from 'node:crypto';
import { beforeAll, expect, it } from 'vitest';
import { receipt } from '@ims/shared';
import { AuditLog } from '../src/modules/audit/model.js';
import {
  StockMovement,
  StockBalance,
  CostLayer,
  SerialNumber,
} from '../src/modules/inventory/engine/models.js';
import { assertStockInvariants } from '../src/modules/inventory/engine/service.js';
import { downstreamState } from './order-effects.js';
import { draft } from './receiving-fixture.js';
import {
  stockBusiness,
  reviewedOrder,
  verifyDelivery,
  receipts,
  inv,
  type Business,
} from './stock-purchasing-scenario.js';

async function position(itemId: string, locationId: string, quantity: string, cents: number) {
  const where = { itemId, locationId };
  const balance = await StockBalance.findOne(where).orFail().lean();
  expect(balance.onHand.toString()).toBe(quantity);
  expect(balance.value).toBe(cents);
  const layers = await CostLayer.find(where).lean();
  expect(layers.reduce((n, l) => n + (l.remainingValue ?? 0), 0)).toBe(cents);
  // The acceptance cases enter whole base pieces only, even when packs are fractional.
  expect(layers.reduce((n, l) => n + BigInt(l.remainingQty.toString()), 0n)).toBe(BigInt(quantity));
  const movements = await StockMovement.find(where).lean();
  expect(movements.reduce((n, m) => n + (m.direction === 'IN' ? 1 : -1) * m.totalCost, 0)).toBe(
    cents,
  );
  expect(
    movements.reduce(
      (n, m) => n + (m.direction === 'IN' ? 1n : -1n) * BigInt(m.quantity.toString()),
      0n,
    ),
  ).toBe(BigInt(quantity));
}

async function purchaseJourney(b: Business) {
  const { maker, poster, controller, site, item, branch, get, post, action, commit } = b;
  const o = await reviewedOrder(b);
  const away = await b.actor('Branch receiver', ['prepare', 'submit'], randomUUID(), branch.id);
  const selector = receipts + '/orders';
  await get(b.buyer, selector).expect(403);
  await get(away, selector + '/' + o.id).expect(404);
  expect((await get(away, selector + '?outstanding=true').expect(200)).body.data).toEqual([]);
  const initial = await downstreamState();
  await verifyDelivery(b, o, 'Awaiting delivery', '10');
  const d = draft(o, '0.4');
  const first = receipt.parse((await b.create(d).expect(201)).body.data);
  expect(first.lines[0]).toMatchObject({
    factor: '10',
    ordered: '10',
    baseQuantity: '4',
    outstanding: '6',
  });
  await b.create(d).expect(409);
  await b.create(draft(o, '11', 0, true)).expect(400);
  await b.create(draft(o, '0')).expect(400);
  const sent = receipt.parse((await action(maker, first, 'submit').expect(200)).body.data);
  await action(maker, sent, 'post', { confirmEligibleNet: true }).expect(403);
  const returned = receipt.parse(
    (await action(poster, sent, 'return', { reason: 'Check packing slip' }).expect(200)).body.data,
  );
  const edited = receipt.parse(
    (await action(maker, returned, 'edit', { draft: d }).expect(200)).body.data,
  );
  const checked = receipt.parse((await action(maker, edited, 'submit').expect(200)).body.data);
  await verifyDelivery(b, o, 'Awaiting delivery', '10');
  const noNotes = (s: typeof initial) => s.filter((c) => c.name !== 'goods_received_notes');
  expect(noNotes(await downstreamState())).toEqual(noNotes(initial));
  const key = randomUUID();
  const posted = receipt.parse((await commit(checked, key).expect(200)).body.data);
  expect(posted.totalCents).toBe(4000);
  expect(posted.number).toMatch(/^GRN-\d{4}-\d+$/);
  expect((await commit(checked, key).expect(200)).body.data).toEqual(posted);
  await position(item.id, site.id, '4', 4000);
  await verifyDelivery(b, o, 'Part received', '6');
  await b.create(draft(o, '7', 1, true)).expect(400);
  const outstanding = await b.submit(draft(o, '6', 1, true));
  const rival = await b.submit(draft(o, '6', 1, true));
  const results = await Promise.all([commit(outstanding), commit(rival)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const last = receipt.parse(results.find((r) => r.status === 200)!.body.data);
  expect(last.totalCents).toBe(6000);
  expect(last.number).not.toBe(posted.number);
  await verifyDelivery(b, o, 'Fully received', '0');
  await position(item.id, site.id, '10', 10000);
  await action(controller, posted, 'reverse', { reason: 'Older delivery' }).expect(409);
  const undo = receipt.parse(
    (
      await action(controller, last, 'reverse', { reason: 'Replace supplier reference' }).expect(
        200,
      )
    ).body.data,
  );
  expect(undo.status).toBe('Reversed');
  await position(item.id, site.id, '4', 4000);
  await verifyDelivery(b, o, 'Part received', '6');
  const replacement = receipt.parse(
    (await commit(await b.submit(draft(o, '6', 3, true))).expect(200)).body.data,
  );
  expect(replacement.totalCents).toBe(6000);
  await position(item.id, site.id, '10', 10000);
  await verifyDelivery(b, o, 'Fully received', '0');
  const path = receipts + '/' + posted.id;
  await post(maker, path + '/export').expect(403);
  expect((await post(poster, path + '/export').expect(200)).body.data).toEqual(posted);
  const { entries } = (await get(poster, path + '/history').expect(200)).body.data;
  expect(entries.map((e: { action: string }) => e.action)).toEqual([
    'post',
    'submit',
    'edit',
    'return',
    'submit',
    'create',
  ]);
  for (const e of entries) {
    const log = await AuditLog.findById(e.auditId).orFail();
    expect([log.entityId, log.action, String(log.actorId)]).toEqual([
      posted.id,
      'receipt.' + e.action,
      e.actor,
    ]);
  }
  for (const note of [posted, undo, replacement]) {
    expect(
      (await post(poster, receipts + '/' + note.id + '/reconcile').expect(200)).body.data.ok,
    ).toBe(true);
  }
  expect(await StockMovement.countDocuments({ itemId: item.id })).toBe(4);
  expect((await get(maker, selector + '/' + o.id).expect(200)).body.data.order).toEqual(o);
  await assertStockInvariants();
}

async function checkStockScopes(b: Business, outgoingId: string, awayCount: string) {
  const { item, site, branch } = b;
  const reader = await b.identity('Scoped stock operator', [
    'inventory.balances.read',
    'inventory.balances.export',
    'inventory.reconciliation.read',
    'inventory.movements.read',
    'inventory.layers.read',
    'inventory.requests.read',
    'inventory.transfers.post',
    'inventory.counts.read',
    'inventory.counts.enter',
    'inventory.counts.freeze',
    'inventory.adjustments.request',
    'inventory.opening.request',
    'inventory.movements.reverse.request',
  ]);
  const token = 'Bearer ' + (await fixtureAccessToken(reader.id));
  let assignments: string[] | undefined;
  const api = createTestApp(undefined, (id) => (id === reader.id ? assignments : undefined));
  const get = (path: string) =>
    request(api)
      .get('/api/v1/inventory' + path)
      .set('Authorization', token);
  const post = (path: string, data: object) =>
    request(api)
      .post('/api/v1/inventory' + path)
      .set('Authorization', token)
      .set('Idempotency-Key', randomUUID())
      .send(data);
  const sourceDoc = { type: 'TEST', id: randomUUID(), number: 'PRIVATE-TEST' };
  const stock = { itemId: item.id, locationId: branch.id };
  const local = { ...stock, locationId: site.id };
  const before = await snapshotStockState();
  await get('/balances').set('X-Stock-Sites', 'all').expect(403);
  assignments = [];
  await get('/balances/export').expect(403);
  assignments = [site.id, '*'];
  await get('/balances').expect(403);
  assignments = [site.id];
  const path = '/items/' + item.id;
  const movements = await get(path + '/movements').expect(200);
  const transfer = movements.body.data.find((r: { _id: string }) => r._id === outgoingId);
  expect(transfer.layersConsumed).toHaveLength(3);
  expect(movements.text).not.toMatch(/unitCost|totalCost/);
  const layers = await get(path + '/layers?locationId=' + site.id).expect(200);
  expect(layers.body.data.length).toBeGreaterThan(0);
  expect(layers.text).not.toMatch(/unitCost|costHistory|originalValue|remainingValue/);
  for (const p of [
    '/balances',
    '/balances/export',
    '/counts',
    path + '/layers',
    path + '/movements',
  ]) {
    await get(p + '?locationId=' + branch.id).expect(403);
  }
  await get('/counts/' + awayCount).expect(404);
  await request(api)
    .patch('/api/v1/inventory/counts/' + awayCount + '/entry')
    .set('Authorization', token)
    .send({ countedQuantity: '11', reason: 'Check' })
    .expect(404);
  await post('/counts', stock).expect(403);
  await post('/movements/' + outgoingId + '/reverse', { reason: 'Out of scope' }).expect(404);
  await post('/adjustments', {
    ...stock,
    direction: 'IN',
    reason: 'Example',
    unitCost: 65531,
    quantity: '1',
    sourceDoc,
  }).expect(403);
  await post('/opening-stock/batches', {
    sourceDoc,
    lines: [local, stock].map((x, i) => ({
      ...x,
      lineId: String(i),
      quantity: '1',
      unitCost: 65531,
    })),
  }).expect(403);
  for (const [fromLocationId, toLocationId] of [
    [branch.id, site.id],
    [site.id, branch.id],
  ]) {
    await post('/transfers', {
      itemId: item.id,
      fromLocationId,
      toLocationId,
      quantity: '1',
      sourceDoc,
    }).expect(403);
  }
  expect(
    (await get('/options/locations').expect(200)).body.data.map((l: { id: string }) => l.id),
  ).toEqual([site.id]);
  await Role.updateOne(
    { _id: reader.roleId },
    { $push: { permissions: { $each: ['inventory.valuation.read', 'inventory.costs.read'] } } },
  );
  const other = await Location.findById(branch.id).orFail();
  const catalogueItem = await Item.findById(item.id).orFail();
  await post('/opening-stock/imports', {
    sourceDoc,
    lines: [
      {
        sku: catalogueItem.sku,
        locationCode: other.code,
        lineId: '1',
        quantity: '1',
        unitCost: 12,
      },
    ],
  }).expect(400);
  const visibleRequest = (await get('/requests?limit=1').expect(200)).body.data[0];
  expect(visibleRequest.payload.locationId).toBe(site.id);
  for (const p of ['/balances', '/balances/export']) {
    expect((await get(p + '?limit=1').expect(200)).body.data).toMatchObject([
      { locationId: { _id: site.id }, value: 2400 },
    ]);
    expect((await get(p + '?locationCode=' + other.code).expect(200)).body.data).toEqual([]);
    expect((await get(p + '?q=' + other.code).expect(200)).body.data).toEqual([]);
  }
  const valuation = '/valuation?asAt=' + encodeURIComponent(new Date().toISOString());
  expect((await get(valuation).expect(200)).body.data).toEqual([
    { itemId: item.id, locationId: site.id, quantity: '2', value: 2400 },
  ]);
  await get(valuation + '&locationId=' + branch.id).expect(403);
  expect((await get('/reconciliation').expect(200)).body.data).toEqual({
    checked: 1,
    differences: [],
  });
  expect((await get(path + '/movements').expect(200)).text).toContain('11200');
  assignments = [branch.id];
  await get('/requests/' + visibleRequest.id).expect(404);
  expect((await get('/requests?limit=1').expect(200)).body.data).toEqual([]);
  expect((await get('/counts/' + awayCount).expect(200)).body.data.bookValue).toBe(11200);
  assignments = undefined;
  await get(valuation).expect(403);
  expect(await snapshotStockState()).toEqual(before);
}

let business: Business;

async function stockOperators(b: Business) {
  const keeper = await b.identity('Stock clerk', [
    'inventory.costs.read',
    'inventory.transfers.post',
    'inventory.opening.request',
    'inventory.adjustments.request',
    'inventory.counts.freeze',
    'inventory.counts.enter',
  ]);
  const manager = await b.identity(
    'Independent stock approver',
    [
      'inventory.opening.approve',
      'inventory.opening.post',
      'inventory.adjustments.approve',
      'inventory.adjustments.post',
      'inventory.counts.approve',
      'inventory.counts.post',
      'inventory.reconciliation.read',
      'inventory.valuation.read',
      'inventory.movements.read',
    ],
    'Owner / Manager',
  );
  const observer = await b.identity('Quantity observer', ['inventory.balances.read']);
  const source = (number: string) => ({ type: 'STOCK_SHEET', number, id: randomUUID() });
  async function inbound(path: string, itemId: string, quantity: string, unitCost: number) {
    const body = {
      itemId,
      locationId: b.site.id,
      quantity,
      unitCost,
      sourceDoc: source(path),
      ...(path === 'adjustments' ? { direction: 'IN', reason: 'Additional pieces found' } : {}),
    };
    const r = await b.post(keeper, inv + '/' + path, body).expect(201);
    expect(r.body.data.status).toBe('PENDING_APPROVAL');
    const url = inv + '/requests/' + r.body.data.id;
    await b.post(keeper, url + '/approve').expect(403);
    await b.post(manager, url + '/approve').expect(200);
    const posted = await b.post(manager, url + '/post').expect(201);
    expect(posted.body.data.posting.replayed).toBe(false);
    const replay = await b.post(manager, url + '/post').expect(201);
    expect(replay.body.data.posting.replayed).toBe(true);
    for (const response of [posted, replay]) {
      expect(response.body.data.posting.movements[0].quantity).toBe(quantity);
      expect(response.text).not.toMatch(/unitCost|totalCost/);
    }
    expect(
      await AuditLog.countDocuments({ action: 'stock.action.post', entityId: r.body.data.id }),
    ).toBe(1);
  }
  const move = (itemId: string, quantity: string) => {
    const key = randomUUID();
    const data = {
      itemId,
      fromLocationId: b.site.id,
      toLocationId: b.branch.id,
      quantity,
      sourceDoc: source('MOVE'),
    };
    return () => b.post(keeper, inv + '/transfers', data).set('Idempotency-Key', key);
  };
  return { keeper, manager, observer, inbound, move };
}

let staff: Awaited<ReturnType<typeof stockOperators>>;
beforeAll(async () => {
  business = await stockBusiness();
  staff = await stockOperators(business);
}, 60000);

it('follows independent purchase and corrected receipts through FIFO transfer, count and valuation', async () => {
  const b = business;
  const { keeper, manager, inbound, move } = staff;
  const { item, site, branch, post, patch, get } = b;
  await purchaseJourney(b);
  await inbound('adjustments', item.id, '3', 1200);
  await position(item.id, site.id, '13', 13600);
  const transfer = move(item.id, '11');
  const result = (await transfer().expect(201)).body.data;
  // One outbound, then one inbound per consumed layer, in the original FIFO order.
  expect(result.movements).toMatchObject([
    { direction: 'OUT', quantity: '11', totalCost: 11200 },
    { direction: 'IN', quantity: '4', totalCost: 4000 },
    { direction: 'IN', quantity: '6', totalCost: 6000 },
    { direction: 'IN', quantity: '1', totalCost: 1200 },
  ]);
  await Role.updateOne({ _id: keeper.roleId }, { $pull: { permissions: 'inventory.costs.read' } });
  const replay = await transfer().expect(201);
  expect(replay.body.data.replayed).toBe(true);
  expect(replay.body.data.movements[0].quantity).toBe('11');
  expect(replay.text).not.toContain('totalCost');
  await Role.updateOne(
    { _id: keeper.roleId },
    { $addToSet: { permissions: 'inventory.costs.read' } },
  );
  const outgoing = await StockMovement.findOne({
    itemId: item.id,
    locationId: site.id,
    direction: 'OUT',
    totalCost: 11200,
  }).orFail();
  expect(outgoing.layersConsumed?.map((l) => l.totalCost)).toEqual([4000, 6000, 1200]);
  for (const slice of outgoing.layersConsumed!) {
    const child = await CostLayer.findOne({
      locationId: branch.id,
      createdFromLayerId: slice.layerId,
    }).orFail();
    expect(child.originalValue).toBe(slice.totalCost);
    expect(child.originalQty.toString()).toBe(slice.quantity.toString());
  }
  await position(item.id, site.id, '2', 2400);
  await position(item.id, branch.id, '11', 11200);
  const count = (
    await post(keeper, inv + '/counts', { itemId: item.id, locationId: branch.id }).expect(201)
  ).body.data;
  expect(count).toMatchObject({ bookQuantity: '11', bookValue: 11200 });
  await checkStockScopes(b, String(outgoing._id), count.id);
  const path = inv + '/counts/' + count.id;
  await patch(keeper, path + '/entry', {
    countedQuantity: '10',
    reason: 'One piece missing',
  }).expect(200);
  await post(keeper, path + '/approve').expect(403);
  await post(manager, path + '/approve').expect(200);
  const finished = (await post(manager, path + '/post').expect(201)).body.data;
  expect(finished).toMatchObject({ status: 'POSTED', varianceQuantity: '-1' });
  expect((await post(manager, path + '/post').expect(201)).body.data.movementIds).toEqual(
    finished.movementIds,
  );
  expect(await AuditLog.countDocuments({ entityId: count.id, action: 'stock.count.post' })).toBe(1);
  await position(item.id, branch.id, '10', 10200);
  const valuation = inv + '/valuation?asAt=' + encodeURIComponent(new Date().toISOString());
  expect((await get(manager, valuation).expect(200)).body.data).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ itemId: item.id, locationId: site.id, quantity: '2', value: 2400 }),
      expect.objectContaining({
        itemId: item.id,
        locationId: branch.id,
        quantity: '10',
        value: 10200,
      }),
    ]),
  );
  expect(
    (await get(manager, inv + '/items/' + item.id + '/movements').expect(200)).body.data,
  ).toHaveLength(10);
  expect((await get(manager, inv + '/reconciliation').expect(200)).body.data.differences).toEqual(
    [],
  );
  await assertStockInvariants();
}, 60000);

it('moves the oldest opening layer first and refuses an excess transfer without changing stock', async () => {
  const b = business;
  const { inbound, move, manager, observer } = staff;
  const itemId: string = (await b.createItem('STRIKE', 'Strike plate').expect(201)).body.data.id;
  await inbound('opening-stock', itemId, '3', 101);
  await inbound('adjustments', itemId, '4', 200);
  const before = await downstreamState();
  await move(itemId, '8')().expect(409);
  expect(await downstreamState()).toEqual(before);
  const result = (await move(itemId, '4')().expect(201)).body.data;
  expect(result.movements).toMatchObject([
    { direction: 'OUT', quantity: '4', totalCost: 503 },
    { direction: 'IN', quantity: '3', totalCost: 303 },
    { direction: 'IN', quantity: '1', totalCost: 200 },
  ]);
  await position(itemId, b.site.id, '3', 600);
  await position(itemId, b.branch.id, '4', 503);
  await b
    .get(observer, inv + '/valuation?asAt=' + encodeURIComponent(new Date().toISOString()))
    .expect(403);
  await b.get(observer, inv + '/items/' + itemId + '/movements').expect(403);
  expect((await b.get(manager, inv + '/reconciliation').expect(200)).body.data.differences).toEqual(
    [],
  );
  await assertStockInvariants();
});

it('conserves residual cents across tracked deliveries and rolls back both lines on a reused serial', async () => {
  const b = business;
  const order = await b.approve([
    { factor: '3', qty: '1', batch: true },
    { factor: '3', qty: '1', serial: true },
  ]);
  const [lot, tracked] = order.lines;
  const allocations: number[] = [];
  for (let i = 0; i < 3; i++) {
    const d = draft(order, '1', i, true);
    d.lines[0]!.batch = 'LOT-7';
    if (i === 1) {
      d.lines[1]!.serials = ['CLIP-0'];
      const duplicate = await b.submit(d);
      const before = await downstreamState();
      await b.commit(duplicate).expect(409);
      expect(await downstreamState()).toEqual(before);
      d.deliveryNote = randomUUID();
    }
    d.lines[1]!.serials = ['CLIP-' + i];
    const posted = receipt.parse((await b.commit(await b.submit(d)).expect(200)).body.data);
    expect(posted.lines[0]!.allocatedCents).toBe(posted.lines[1]!.allocatedCents);
    allocations.push(posted.lines[0]!.allocatedCents);
    expect(
      (await b.post(b.poster, receipts + '/' + posted.id + '/reconcile').expect(200)).body.data.ok,
    ).toBe(true);
  }
  expect(allocations).toEqual([3333, 3334, 3333]);
  expect(await SerialNumber.countDocuments({ itemId: tracked!.itemId })).toBe(3);
  expect(await CostLayer.countDocuments({ itemId: lot!.itemId, batch: 'LOT-7' })).toBe(3);
  for (const line of order.lines) await position(line.itemId, b.site.id, '3', 10000);
  await assertStockInvariants();
});
