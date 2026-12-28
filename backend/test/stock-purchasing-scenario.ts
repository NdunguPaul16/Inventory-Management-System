import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import {
  categoryRecordSchema,
  poOrder,
  receipt,
  receiptOrderRow,
  z,
  type PurchaseOrder,
  type Receipt,
  type ReceiptDraft,
} from '@ims/shared';
import { Category } from '../src/modules/inventory/categories/model.js';
import { StockAction } from '../src/modules/inventory/action-model.js';
import { StockCount } from '../src/modules/inventory/count-model.js';
import { Supplier } from '../src/modules/suppliers/model.js';
import { downstreamState } from './order-effects.js';
import { disposable, receivingFixture, type Actor } from './receiving-fixture.js';

export const orders = '/purchase-orders';
export const receipts = '/goods-received-notes';
export const inv = '/inventory';
const record = z.object({ id: z.string(), updatedAt: z.string() });

// Use real logins and routes after the existing disposable fixture provisions separate duties.
export async function stockBusiness(options: Parameters<typeof receivingFixture>[1] = {}) {
  const db = mongoose.connection.db!;
  disposable(db);
  expect((await db.command({ connectionStatus: 1 })).authInfo.authenticatedUsers).toHaveLength(1);
  const f = await receivingFixture(undefined, { ...options, reviewerCopies: true });
  await Promise.all([Category.init(), Supplier.init(), StockAction.init(), StockCount.init()]);
  const catalogue = await f.identity('Catalogue clerk', [
    'inventory.categories.read',
    'inventory.categories.create',
    'inventory.items.read',
    'inventory.items.create',
    'inventory.items.update',
    'inventory.locations.read',
    'inventory.locations.create',
    'suppliers.create',
    'suppliers.read',
    'suppliers.update',
  ]);
  const url = (path: string) => '/api/v1' + path;
  const get = (who: Actor, path: string) =>
    request(f.app).get(url(path)).set('Authorization', who.bearer);
  const post = (who: Actor, path: string, body: object = {}) =>
    request(f.app).post(url(path)).set('Authorization', who.bearer).send(body);
  const patch = (who: Actor, path: string, body: object) =>
    request(f.app).patch(url(path)).set('Authorization', who.bearer).send(body);
  const people = [catalogue, f.buyer, f.reviewer, f.maker, f.poster, f.controller];
  expect(new Set(people.map((p) => p.id)).size).toBe(people.length);
  for (const person of people) {
    const me = (await get(person, '/auth/me').expect(200)).body.data;
    expect(me.id).toBe(person.id);
    expect(me.permissions.sort()).toEqual([...person.permissions].sort());
    expect(me.permissions).not.toContain('*');
  }
  const site = record.parse(
    (await get(catalogue, inv + '/locations/' + f.warehouseId).expect(200)).body.data,
  );
  const branch = record.parse(
    (
      await post(catalogue, inv + '/locations', {
        name: 'Riverside store',
        code: 'RIVER',
        type: 'WAREHOUSE',
      }).expect(201)
    ).body.data,
  );
  const category = categoryRecordSchema.parse(
    (await post(catalogue, inv + '/categories', { name: 'Fittings' }).expect(201)).body.data,
  );
  const createItem = (sku: string, name: string) =>
    post(catalogue, inv + '/items', {
      sku,
      name,
      type: 'TRADING_GOOD',
      baseUnit: 'PCS',
      categoryId: category.id,
      unitConversions: [{ unit: 'BOX', baseQuantity: '10' }],
      preferredPurchaseUnit: 'BOX',
      allowFractionalPacks: true,
    });
  const first = await createItem('LATCH', 'Brass latch').expect(201);
  const item = record.parse(first.body.data);
  expect(first.body.data).toMatchObject({
    categoryId: category.id,
    preferredPurchaseUnit: 'BOX',
    allowFractionalPacks: true,
    baseUnit: 'PCS',
  });
  await createItem('latch', 'Duplicate latch').expect(409);
  const supplierInput = {
    name: 'Sample Fittings Supply',
    supportedCurrencies: ['KES'],
    kraPin: 'B123456789C',
  };
  const supplier = record.parse(
    (await post(catalogue, '/suppliers', supplierInput).expect(201)).body.data,
  );
  await post(catalogue, '/suppliers', {
    ...supplierInput,
    name: 'Duplicate',
    kraPin: ' b123456789c ',
  }).expect(409);
  const poStep = (actor: Actor, o: PurchaseOrder, action: string, extra: object = {}) =>
    post(actor, orders + '/' + o.id + '/actions', {
      requestId: randomUUID(),
      version: o.version,
      action,
      ...extra,
    });
  const create = (draft: ReceiptDraft) =>
    post(f.maker, receipts, { action: 'create', requestId: randomUUID(), draft });
  const action = (actor: Actor, n: Receipt, action: string, extra: object = {}) =>
    post(actor, receipts + '/' + n.id + '/actions', {
      action,
      version: n.version,
      requestId: randomUUID(),
      ...extra,
    });
  const submit = async (d: ReceiptDraft) => {
    const saved = receipt.parse((await create(d).expect(201)).body.data);
    return receipt.parse((await action(f.maker, saved, 'submit').expect(200)).body.data);
  };
  const commit = (n: Receipt, requestId = randomUUID()) =>
    action(f.poster, n, 'post', { requestId, confirmEligibleNet: true });
  return {
    ...f,
    catalogue,
    branch,
    site,
    item,
    supplier,
    get,
    post,
    patch,
    createItem,
    poStep,
    create,
    action,
    submit,
    commit,
  };
}
export type Business = Awaited<ReturnType<typeof stockBusiness>>;

export async function reviewedOrder(b: Business) {
  const { buyer, reviewer, site, item, supplier, poStep } = b;
  const terms = (price: string) => ({
    supplierId: supplier.id,
    supplierUpdatedAt: supplier.updatedAt,
    warehouseId: site.id,
    warehouseUpdatedAt: site.updatedAt,
    currency: 'KES',
    expectedDate: '2027-06-15',
    lines: [
      {
        itemId: item.id,
        itemUpdatedAt: item.updatedAt,
        unit: 'BOX',
        quantity: '1',
        unitPrice: price,
        discount: '10',
        tax: '0',
      },
    ],
  });
  const before = await downstreamState();
  const command = { action: 'create', requestId: randomUUID(), draft: terms('120') };
  const saved = poOrder.parse((await b.post(buyer, orders, command).expect(201)).body.data.order);
  expect(saved).toMatchObject({ status: 'Draft', number: null, totalCents: 11000 });
  expect((await b.post(buyer, orders, command).expect(201)).body.data.order.id).toBe(saved.id);
  const step = async (a: Actor, o: PurchaseOrder, action: string, extra: object = {}) =>
    poOrder.parse((await poStep(a, o, action, extra).expect(200)).body.data.order);
  const pending = await step(buyer, saved, 'submit');
  expect(pending.number).toMatch(/^PO-\d{4}-\d{5}$/);
  await poStep(buyer, pending, 'approve').expect(403);
  const rejected = await step(reviewer, pending, 'reject', { reason: 'Correct price' });
  const edited = await step(buyer, rejected, 'edit', { draft: terms('110') });
  const resubmitted = await step(buyer, edited, 'submit');
  await poStep(reviewer, pending, 'approve').expect(409);
  const order = await step(reviewer, resubmitted, 'approve');
  expect(order).toMatchObject({
    revision: 2,
    status: 'Approved',
    number: pending.number,
    approved: { by: reviewer.id },
    totalCents: 10000,
    lines: [
      {
        unit: 'BOX',
        factor: '10',
        baseUnit: 'PCS',
        baseQuantity: '10',
        allowFractionalPacks: true,
        grossCents: 11000,
        discountCents: 1000,
      },
    ],
  });
  expect(await downstreamState()).toEqual(before);
  const itemPath = inv + '/items/' + item.id;
  const unitConversions = [{ unit: 'BOX', baseQuantity: '12' }];
  const current = (await b.get(b.catalogue, itemPath).expect(200)).body.data;
  const version = z.number().int().parse(current.version);
  await b.patch(b.catalogue, itemPath, { unitConversions }).expect(409);
  await b.patch(b.catalogue, itemPath, { unitConversions, version }).expect(400);
  const changed = await b
    .patch(b.catalogue, itemPath, { unitConversions, version, preferredPurchaseUnit: 'BOX' })
    .expect(200);
  expect(changed.body.data.unitConversions).toEqual(unitConversions);
  const history = (await b.get(reviewer, orders + '/' + order.id + '/history').expect(200)).body
    .data.entries;
  expect(history.map((e: { action: string }) => e.action)).toEqual([
    'approve',
    'submit',
    'edit',
    'reject',
    'submit',
    'create',
  ]);
  expect(history[0].order).toEqual(order);
  expect(history[5].order.totalCents).toBe(11000);
  await b.post(buyer, orders + '/' + order.id + '/export').expect(403);
  expect(
    (await b.post(reviewer, orders + '/' + order.id + '/export').expect(200)).body.data,
  ).toEqual(order);
  return order;
}

export async function verifyDelivery(
  b: Business,
  o: PurchaseOrder,
  status: string,
  remaining: string,
) {
  const path = receipts + '/orders?q=' + o.number;
  const [row] = receiptOrderRow
    .array()
    .length(1)
    .parse((await b.get(b.maker, path).expect(200)).body.data);
  expect(row?.delivery).toEqual({
    status,
    lines: [{ lineIndex: 0, baseUnit: 'PCS', outstanding: remaining }],
  });
  expect((await b.get(b.maker, path + '&outstanding=true').expect(200)).body.data).toEqual(
    remaining === '0' ? [] : [row],
  );
}
