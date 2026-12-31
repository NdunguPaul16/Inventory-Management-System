import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { receipt, balanceSchema, poOrder } from '@ims/shared';
import { downstreamState } from './order-effects.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { StockMovement } from '../src/modules/inventory/engine/models.js';
import { inspectReceiving } from '../src/modules/receiving/storage.js';
import { fulfillmentReady } from '../src/modules/receiving/reconcile.js';
import { inspectOrders } from '../src/modules/purchases/storage.js';
import { position, restoreSnapshot } from './outbound-reconciliation.js';
import mongoose from 'mongoose';
import { assertStockInvariants } from '../src/modules/inventory/engine/service.js';
import { draft } from './receiving-fixture.js';
import {
  inv,
  orders,
  receipts,
  stockBusiness,
  verifyDelivery,
} from './stock-purchasing-scenario.js';

// The comparison sheet is independent of book balances. All inputs are whole PCS and integer cents.
it('closes a two-warehouse pilot day against signed quantities, layer slices and independent counts', async () => {
  const assignments = new Map<string, string[]>();
  const b = await stockBusiness({ stockAssignment: (id) => assignments.get(id) });
  const { site, branch, item, get, post, patch } = b;
  const hinge = (await b.createItem('HINGE', 'Steel hinge').expect(201)).body.data.id as string;
  const bolt = (await b.createItem('BOLT', 'Door bolt').expect(201)).body.data.id as string;
  const clerk = await b.identity('Pilot clerk', [
    'inventory.opening.request',
    'inventory.adjustments.request',
    'inventory.transfers.post',
    'inventory.counts.freeze',
    'inventory.counts.enter',
    'inventory.costs.read',
  ]);
  const manager = await b.identity(
    'Pilot reviewer',
    [
      'inventory.opening.approve',
      'inventory.opening.post',
      'inventory.adjustments.approve',
      'inventory.adjustments.post',
      'inventory.counts.approve',
      'inventory.counts.post',
    ],
    'Owner / Manager',
  );
  const auditor = await b.identity('Pilot verifier', [
    'inventory.reconciliation.read',
    'inventory.valuation.read',
    'inventory.balances.read',
    'inventory.balances.export',
  ]);
  const both = [site.id, branch.id];
  await get(auditor, inv + '/balances').expect(403);
  for (const person of [clerk, manager, auditor]) assignments.set(person.id, both);
  const source = (number: string) => ({ id: randomUUID(), type: 'PILOT', number });
  const controlled = async (path: string, body: object) => {
    const id = (await post(clerk, inv + path, body).expect(201)).body.data.id as string;
    const url = inv + '/requests/' + id;
    await post(clerk, url + '/approve').expect(403);
    await post(manager, url + '/approve').expect(200);
    const send = async () => (await post(manager, url + '/post').expect(201)).body.data.posting;
    const first = await send();
    expect(first.replayed).toBe(false);
    expect(await send()).toMatchObject({ movementIds: first.movementIds, replayed: true });
    expect(
      await AuditLog.countDocuments({
        entityId: id,
        action: 'stock.action.post',
        actorId: manager.id,
      }),
    ).toBe(1);
  };
  await controlled('/opening-stock/batches', {
    sourceDoc: source('START'),
    lines: [
      [hinge, '5', 249],
      [bolt, '3', 1200],
    ].map(([itemId, quantity, unitCost], i) => ({
      itemId,
      locationId: site.id,
      quantity,
      unitCost,
      lineId: String(i + 1),
    })),
  });
  await controlled('/opening-stock', {
    sourceDoc: source('LATCH'),
    itemId: item.id,
    locationId: site.id,
    quantity: '4',
    unitCost: 805,
  });
  const beforeOrder = await downstreamState();
  const orderDraft = {
    warehouseId: site.id,
    warehouseUpdatedAt: site.updatedAt,
    supplierId: b.supplier.id,
    supplierUpdatedAt: b.supplier.updatedAt,
    currency: 'KES',
    expectedDate: '2027-06-15',
    lines: [
      {
        itemId: item.id,
        itemUpdatedAt: item.updatedAt,
        unit: 'BOX',
        quantity: '1',
        unitPrice: '100',
        discount: '0',
        tax: '0',
      },
    ],
  };
  const save = () =>
    post(b.buyer, orders, { action: 'create', requestId: randomUUID(), draft: orderDraft });
  // First-use locks advance both versions. A stale selection must be refreshed.
  await save().expect(409);
  orderDraft.warehouseUpdatedAt = (
    await get(b.catalogue, inv + '/locations/' + site.id).expect(200)
  ).body.data.updatedAt;
  orderDraft.lines[0]!.itemUpdatedAt = (
    await get(b.catalogue, inv + '/items/' + item.id).expect(200)
  ).body.data.updatedAt;
  const saved = poOrder.parse((await save().expect(201)).body.data.order);
  const submitted = poOrder.parse(
    (await b.poStep(b.buyer, saved, 'submit').expect(200)).body.data.order,
  );
  await b.poStep(b.buyer, submitted, 'approve').expect(403);
  const order = poOrder.parse(
    (await b.poStep(b.reviewer, submitted, 'approve').expect(200)).body.data.order,
  );
  expect(order).toMatchObject({
    status: 'Approved',
    totalCents: 10000,
    lines: [{ factor: '10', baseQuantity: '10' }],
  });
  expect(
    (await post(b.reviewer, orders + '/' + order.id + '/export').expect(200)).body.data,
  ).toEqual(order);
  expect(await downstreamState()).toEqual(beforeOrder);
  await verifyDelivery(b, order, 'Awaiting delivery', '10');
  const deliveryTotals = [];
  for (const i of [0, 1]) {
    const input = draft(order, i === 0 ? '0.4' : '6', i, i === 1);
    input.deliveryNote = 'PILOT-SLIP-' + (i + 1);
    input.deliveryDate = new Date(Date.now() + 10800000).toISOString().slice(0, 10);
    const pending = await b.submit(input);
    await b.create(input).expect(409);
    await b.action(b.maker, pending, 'post', { confirmEligibleNet: true }).expect(403);
    const note = receipt.parse((await b.commit(pending).expect(200)).body.data);
    expect(note.totalCents).toBe(i === 0 ? 4000 : 6000);
    await verifyDelivery(
      b,
      order,
      i === 0 ? 'Part received' : 'Fully received',
      i === 0 ? '6' : '0',
    );
    const url = receipts + '/' + note.id;
    expect((await post(b.poster, url + '/reconcile').expect(200)).body.data.ok).toBe(true);
    const copy = receipt.parse((await post(b.poster, url + '/export').expect(200)).body.data);
    expect(copy).toEqual(note);
    deliveryTotals.push(copy.totalCents);
  }
  expect(deliveryTotals.reduce((total, cents) => total + cents, 0)).toBe(order.totalCents);
  const move = {
    itemId: item.id,
    fromLocationId: site.id,
    toLocationId: branch.id,
    quantity: '7',
    sourceDoc: source('MOVE'),
  };
  const key = randomUUID();
  const transfer = () => post(clerk, inv + '/transfers', move).set('Idempotency-Key', key);
  assignments.set(clerk.id, [site.id]);
  await transfer().expect(403);
  assignments.set(clerk.id, both);
  const posted = (await transfer().expect(201)).body.data;
  expect(posted.movements).toMatchObject([
    { direction: 'OUT', totalCost: 4 * 805 + 3 * 1000 },
    { direction: 'IN', totalCost: 4 * 805 },
    { direction: 'IN', totalCost: 3 * 1000 },
  ]);
  expect((await transfer().expect(201)).body.data.replayed).toBe(true);
  await controlled('/adjustments', {
    sourceDoc: source('FOUND'),
    itemId: hinge,
    locationId: site.id,
    direction: 'IN',
    reason: 'Sealed packet found on second shelf',
    quantity: '2',
    unitCost: 1234,
  });
  // One missing latch comes from the oldest 805-cent opening slice at the destination.
  const register = [
    [item.id, site.id, 4 + 4 + 6 - 7, 7, 7 * 1000],
    [item.id, branch.id, 7, 6, 3 * 805 + 3 * 1000],
    [hinge, site.id, 5 + 2, 7, 5 * 249 + 2 * 1234],
    [bolt, site.id, 3, 3, 3 * 1200],
    [hinge, branch.id, 0, 0, 0],
    [bolt, branch.id, 0, 0, 0],
  ] as const;
  for (const [itemId, locationId, book, physical] of register) {
    const count = (await post(clerk, inv + '/counts', { itemId, locationId }).expect(201)).body
      .data;
    expect(count.bookQuantity).toBe(String(book));
    const path = inv + '/counts/' + count.id;
    await patch(clerk, path + '/entry', {
      countedQuantity: String(physical),
      reason:
        book === physical ? 'Agreed with count sheet' : 'One latch missing on independent recount',
    }).expect(200);
    await post(manager, path + '/approve').expect(200);
    const done = (await post(manager, path + '/post').expect(201)).body.data;
    expect(done).toMatchObject({ status: 'POSTED', varianceQuantity: String(physical - book) });
    expect(done.movementIds).toHaveLength(book === physical ? 0 : 1);
    expect(
      await AuditLog.countDocuments({
        entityId: count.id,
        action: 'stock.count.post',
        actorId: manager.id,
      }),
    ).toBe(1);
  }
  const balances = balanceSchema
    .array()
    .length(register.length)
    .parse((await get(auditor, inv + '/balances/export').expect(200)).body.data);
  for (const [itemId, locationId, , physical, cents] of register) {
    const row = balances.find((x) => x.itemId._id === itemId && x.locationId._id === locationId);
    expect(row).toMatchObject({
      onHand: { $numberDecimal: String(physical) },
      reserved: { $numberDecimal: '0' },
      value: cents,
    });
    await position(mongoose.connection.db!, itemId, locationId)(String(physical), cents);
    const movements = await StockMovement.find({ itemId, locationId }).lean();
    for (const m of movements) {
      expect(
        await AuditLog.countDocuments({
          entityId: String(m._id),
          actorId: m.postedBy,
          action: 'stock.post.' + m.direction.toLowerCase(),
        }),
      ).toBe(1);
    }
  }
  expect(await StockMovement.countDocuments()).toBe(10);
  for (const id of [item.id, hinge, bolt, b.supplier.id]) {
    expect(
      await AuditLog.countDocuments({
        entityId: id,
        actorId: b.catalogue.id,
        action: id === b.supplier.id ? 'supplier.create' : 'item.create',
      }),
    ).toBe(1);
  }
  expect(balances.reduce((sum, row) => sum + row.value!, 0)).toBe(19728);
  for (const siteId of both) {
    assignments.set(auditor.id, [siteId]);
    expect((await get(auditor, inv + '/reconciliation').expect(200)).body.data).toEqual({
      checked: 3,
      differences: [],
    });
  }
  assignments.set(auditor.id, both);
  expect((await get(auditor, inv + '/reconciliation').expect(200)).body.data).toEqual({
    checked: 6,
    differences: [],
  });
  await assertStockInvariants();
  expect(await fulfillmentReady(mongoose.connection.db!, true)).toBe(true);
  await restoreSnapshot(mongoose.connection.db!, async (copy) => {
    expect(await inspectOrders(copy)).toBe('ready');
    expect(await inspectReceiving(copy)).toBe('ready');
    expect(await fulfillmentReady(copy, true)).toBe(true);
    for (const [itemId, locationId, , physical, cents] of register)
      await position(copy, itemId, locationId)(String(physical), cents);
    expect(await copy.collection('audit_logs').countDocuments({ action: 'stock.count.post' })).toBe(
      6,
    );
  });
}, 60000);
