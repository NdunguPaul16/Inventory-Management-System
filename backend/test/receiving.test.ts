import { randomUUID } from 'node:crypto';
import { downstreamState } from './order-effects.js';
import * as authority from '../src/modules/purchases/authority.js';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeAll, it, expect, vi } from 'vitest';
import {
  receipt,
  receiptOrderRow,
  type Receipt,
  type ReceiptDraft,
  type PurchaseOrder,
} from '@ims/shared';
import {
  receivingFixture,
  warehouse,
  draft,
  rehearseReceipts,
  type Actor,
} from './receiving-fixture.js';
import { inspectReceiving, stores } from '../src/modules/receiving/storage.js';
import {
  StockMovement,
  StockBalance,
  CostLayer,
  SerialNumber,
} from '../src/modules/inventory/engine/models.js';
import {
  postOpeningStock,
  transfer,
  postOut,
  reverse,
  assertStockInvariants,
} from '../src/modules/inventory/engine/service.js';
import { Item } from '../src/modules/inventory/items/model.js';
import { orderStorage } from '../src/modules/purchases/storage.js';
import { AuditLog } from '../src/modules/audit/model.js';
let f: Awaited<ReturnType<typeof receivingFixture>>;
const path = '/api/v1/goods-received-notes';
const get = (a: Actor, suffix = '') =>
  request(f.app)
    .get(path + suffix)
    .set('Authorization', a.bearer);
const send = (a: Actor, data: object, id?: string) =>
  request(f.app)
    .post(path + (id ? '/' + id + '/actions' : ''))
    .set('Authorization', a.bearer)
    .send({ requestId: randomUUID(), ...data });
const proof = (a: Actor, n: Receipt, k = 'reconcile') =>
  request(f.app)
    .post(path + '/' + n.id + '/' + k)
    .set('Authorization', a.bearer)
    .send({});
const create = (d: ReceiptDraft) => send(f.maker, { action: 'create', draft: d });
const act = (a: Actor, n: Receipt, action: string, extra: object = {}) =>
  send(a, { version: n.version, action, ...extra }, n.id);
const post = (n: Receipt, requestId: string = randomUUID()) =>
  act(f.poster, n, 'post', { confirmEligibleNet: true, requestId });
const undo = (n: Receipt) => act(f.controller, n, 'reverse', { reason: 'Incorrect delivery' });
async function saved(r: ReturnType<typeof send>, code = 200) {
  const response = await r;
  expect(response.status, response.body.error?.message).toBe(code);
  return receipt.parse(response.body.data);
}
async function submit(d: ReceiptDraft) {
  const n = await saved(create(d), 201);
  return saved(act(f.maker, n, 'submit'));
}
const settle = async (d: ReceiptDraft) => saved(post(await submit(d)));
async function picker(o: PurchaseOrder) {
  const r = await get(f.maker, '/orders?q=' + o.number).expect(200);
  expect(r.body.data).toHaveLength(1);
  return receiptOrderRow.parse(r.body.data[0]);
}
beforeAll(async () => {
  const db = mongoose.connection.db!;
  await expect(
    rehearseReceipts(db, () => {
      throw Error('Interrupted');
    }),
  ).rejects.toThrow('Interrupted');
  expect(await inspectReceiving(db)).toBe('absent');
  f = await receivingFixture();
}, 60000);

it('trading reports tie authorized PO quantities to net receipts, protected prices and reversals', async () => {
  const o = await f.approve();
  const run = (a: { bearer: string }, kind = 'purchases', extra = {}) =>
    request(f.app)
      .post('/api/v1/reports/run')
      .set('Authorization', a.bearer)
      .send({ kind, site: f.warehouseId, search: o.number, ...extra });
  const first = await run(f.buyer);
  expect(first.status, JSON.stringify(first.body.error)).toBe(200);
  expect(first.body.total.money.purchase).toBe(30000);
  expect(first.body.data[0].amounts.outstanding).toBe('72');
  const n = await settle(draft(o));
  const quantity = await f.actor('Report operator', []);
  const partial = (await run(quantity).expect(200)).body;
  expect(partial.data[0].amounts).toEqual({ ordered: '72', completed: '24', outstanding: '48' });
  expect(JSON.stringify(partial)).not.toMatch(/money|cents|price/i);
  expect((await run(quantity, 'receipts').expect(200)).body.total).not.toHaveProperty('money');
  expect((await run(f.maker, 'receipts').expect(200)).body.total.money).toEqual({ receipt: 10000 });
  await run(f.buyer, 'receipts').expect(403);
  await undo(n).expect(200);
  expect((await run(f.poster, 'receipts').expect(200)).body.total.money).toEqual({
    reversal: 10000,
  });
  expect((await run(f.buyer).expect(200)).body.data[0].amounts.outstanding).toBe('72');
  // Posted notes share the warehouse search below. A random UUID can contain "00a".
  await settle({ ...draft(o, '3', 2), deliveryNote: 'Report shipment' });
  expect(
    (await run(f.buyer, 'purchases', { outstanding: true }).expect(200)).body.total.count,
  ).toBe(0);
  expect((await run(f.buyer).expect(200)).body.data[0].amounts.completed).toBe('72');
}, 30000);
it('receives 24 then 48 against frozen 72, reserves supplier references and keeps drafts off stock', async () => {
  const o = await f.approve(),
    itemId = o.lines[0]!.itemId;
  await Item.updateOne(
    { _id: itemId },
    { $set: { unitConversions: [{ unit: 'BOX', baseQuantity: '12' }] } },
  );
  await get(f.maker, '/orders?q=Fictional').expect(200);
  const d = draft(o);
  d.deliveryNote = '00A   Box';
  const initial = await saved(create(d), 201);
  expect(initial.lines[0]).toMatchObject({
    ordered: '72',
    baseQuantity: '24',
    outstanding: '48',
    factor: '24',
  });
  await create({ ...d, deliveryNote: '00a box' }).expect(409);
  await create(draft(o, '4')).expect(400);
  await create({ ...draft(o), order: { ...d.order, version: 1 } }).expect(409);
  const n = await saved(act(f.maker, initial, 'submit'));
  expect(await StockMovement.countDocuments({ itemId })).toBe(0);
  expect(await stores().progress.findOne({ _id: o.id })).toBeNull();
  const key = randomUUID();
  const first = await saved(post(n, key));
  expect(await saved(post(n, key))).toEqual(first);
  await post({ ...n, version: 1 }, key).expect(409);
  await post(n).expect(409);
  await create(draft(o)).expect(409);
  const second = await settle({ ...draft(o, '2', 1), deliveryNote: '00B Box' });
  expect(second.lines[0]).toMatchObject({
    baseQuantity: '48',
    prior: { quantity: '24', cents: 10000 },
    outstanding: '0',
  });
  await undo(first).expect(409);
  expect((await orderStorage().orders.findOne({ _id: o.id }))?.order).toEqual(o);
  expect(await StockMovement.countDocuments({ itemId })).toBe(2);
  expect((await proof(f.poster, first).expect(200)).body.data).toMatchObject({
    ok: true,
    issues: [],
  });
  const matches = (await get(f.poster, '?status=Posted&q=00A').expect(200)).body.data;
  expect(matches).toHaveLength(1);
  expect(matches[0]).toMatchObject({ id: first.id, deliveryNote: first.deliveryNote });
  expect((await get(f.poster, '?status=Posted&q=00b').expect(200)).body.data).toMatchObject([
    { id: second.id, deliveryNote: second.deliveryNote },
  ]);
  await assertStockInvariants();
}, 30000);

it('requires independent people across aliases, sites, actions, renewal and revocation', async () => {
  const o = await f.approve(),
    n = await submit(draft(o));
  await request(f.app).get(path).expect(401);
  const admin = await f.identity('Operator', ['*']);
  const alias = await f.actor(
    'Alternate account',
    ['review', 'post', 'costs.read'],
    f.maker.person,
  );
  const away = await f.actor(
    'Other store',
    ['review', 'post', 'costs.read'],
    randomUUID(),
    String((await warehouse('Branch'))._id),
  );
  await get(admin).expect(403);
  await get(f.buyer).expect(403);
  await get(away, '/' + n.id).expect(404);
  await get(away, '/orders/' + o.id).expect(404);
  await request(f.app)
    .get(path + '/orders')
    .expect(401);
  for (const who of [admin, f.buyer]) await get(who, '/orders?outstanding=true').expect(403);
  for (const suffix of ['', '&outstanding=true']) {
    expect((await get(away, '/orders?q=' + o.number + suffix).expect(200)).body).toEqual({
      data: [],
      meta: { before: null },
    });
  }
  await get(away, '/orders?warehouseId=' + f.warehouseId).expect(400);
  await get(f.maker, '/' + n.id + '/history').expect(403);
  await proof(f.maker, n, 'export').expect(403);
  for (const who of [f.maker, alias])
    await act(who, n, 'post', { confirmEligibleNet: true }).expect(403);
  const returned = await saved(act(f.poster, n, 'return', { reason: 'Check count' }));
  expect(returned.reason).toBe('Check count');
  expect((await picker(o)).delivery?.status).toBe('Awaiting delivery');
  await act(f.maker, returned, 'submit').expect(409);
  const edit = await saved(act(f.maker, returned, 'edit', { draft: draft(o, '2') }));
  const next = await saved(act(f.maker, edit, 'submit'));
  const posted = await saved(post(next));
  const events = (await get(f.poster, '/' + n.id + '/history').expect(200)).body.data.entries;
  expect(events.map((e: { action: string }) => e.action)).toEqual([
    'post',
    'submit',
    'edit',
    'return',
    'submit',
    'create',
  ]);
  expect(events.at(-1).note.deliveryNote).toBe(n.deliveryNote);
  expect((await proof(f.poster, n, 'export').expect(200)).body.data).toEqual(posted);
  await stores().grants.updateOne(
    { _id: alias.id },
    { $set: { validFrom: new Date() }, $inc: { version: 1 } },
  );
  await get(alias).expect(403);
  await stores().grants.updateOne({ _id: away.id }, { $set: { active: false } });
  await get(away).expect(403);
  await get(away, '/orders').expect(403);
}, 30000);

it('serializes competing claims and a cancellation against the same order', async () => {
  const o = await f.approve();
  const first = await submit(draft(o, '3')),
    second = await submit(draft(o, '3'));
  const [results, concurrent] = await Promise.all([
    Promise.all([post(first), post(second)]),
    picker(o),
  ]);
  expect([
    { status: 'Awaiting delivery', lines: [{ lineIndex: 0, baseUnit: 'PCS', outstanding: '72' }] },
    { status: 'Fully received', lines: [{ lineIndex: 0, baseUnit: 'PCS', outstanding: '0' }] },
  ]).toContainEqual(concurrent.delivery);
  expect((await picker(o)).delivery?.status).toBe('Fully received');
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  await f.cancel(o).expect(409);
  expect(await StockMovement.countDocuments({ itemId: o.lines[0]!.itemId })).toBe(1);
  const other = await f.approve(),
    n = await submit(draft(other));
  const [delivery, cancellation] = await Promise.all([post(n), f.cancel(other)]);
  expect([delivery.status, cancellation.status].sort()).toEqual([200, 409]);
  expect(await StockMovement.countDocuments({ itemId: other.lines[0]!.itemId })).toBe(
    delivery.status === 200 ? 1 : 0,
  );
}, 30000);

it('rolls back a batch on second-line serial conflict and keeps serial, audit and lot evidence on success', async () => {
  const o = await f.approve([{ batch: true }, { factor: '2', serial: true }]);
  const d = draft(o);
  await create(d).expect(400);
  d.lines[0]!.batch = 'LOT-A';
  d.lines[1]!.serials = ['S-A', 'S-B'];
  const first = await settle(d);
  const bad = { ...d, progressVersion: 1, deliveryNote: randomUUID() };
  const next = await submit(bad);
  await post(next).expect(409);
  expect(await StockMovement.countDocuments({ 'sourceDoc.id': next.id })).toBe(0);
  expect(await CostLayer.countDocuments({ 'sourceDoc.id': next.id })).toBe(0);
  expect(await stores().progress.findOne({ _id: o.id })).toMatchObject({ version: 1 });
  expect(await SerialNumber.countDocuments({ itemId: o.lines[1]!.itemId })).toBe(2);
  expect((await proof(f.poster, first).expect(200)).body.data.ok).toBe(true);
  const reversed = await saved(undo(first));
  expect((await proof(f.poster, reversed).expect(200)).body.data.ok).toBe(true);
  await undo(first).expect(409);
  expect(await stores().progress.findOne({ _id: o.id })).toMatchObject({
    lines: [
      { quantity: '0', cents: 0 },
      { quantity: '0', cents: 0 },
    ],
  });
  await create({ ...d, progressVersion: 2 }).expect(409);
  await assertStockInvariants();
}, 30000);

it('allocates three loose pieces with no lost cent and reverses only the latest independent receipt', async () => {
  const o = await f.approve([{ factor: '3', qty: '1' }]);
  const a = await settle(draft(o, '1', 0, true)),
    b = await settle(draft(o, '1', 1, true)),
    c = await settle(draft(o, '1', 2, true));
  expect([a.totalCents, b.totalCents, c.totalCents]).toEqual([3333, 3334, 3333]);
  expect((await StockBalance.findOne({ itemId: o.lines[0]!.itemId }))?.value).toBe(10000);
  await undo(a).expect(409);
  await act(f.poster, c, 'reverse', { reason: 'Wrong delivery' }).expect(403);
  const undone = await saved(undo(c));
  expect(undone.lines[0]!.reversalId).toBeTruthy();
  expect((await proof(f.controller, undone)).body.data.ok).toBe(true);
  expect((await settle(draft(o, '1', 4, true))).totalCents).toBe(3333);
  await assertStockInvariants();
}, 30000);

it('keeps real lots intact across legacy stock, split issues, transfer, reversal and final exhaustion', async () => {
  const o = await f.approve([{ factor: '3', qty: '1', batch: true }]);
  const itemId = o.lines[0]!.itemId,
    locationId = f.warehouseId,
    postedBy = f.controller.id;
  const common = () => ({
    itemId,
    postedBy,
    sourceDoc: { type: 'TEST', number: 'TEST', id: randomUUID() },
    idempotencyKey: randomUUID(),
  });
  await postOpeningStock({ ...common(), locationId, quantity: '1', unitCost: 99 });
  const d = draft(o);
  d.lines[0]!.batch = 'LOT-23';
  const note = await settle(d);
  const layer = () => CostLayer.findById(note.lines[0]!.layerId).lean();
  expect(await layer()).toMatchObject({
    valuation: 'extended',
    originalValue: 10000,
    remainingValue: 10000,
    batch: 'LOT-23',
  });
  expect(await CostLayer.countDocuments({ 'sourceDoc.id': note.id })).toBe(1);
  await expect(
    reverse({ movementId: note.lines[0]!.movementId!, postedBy, idempotencyKey: randomUUID() }),
  ).rejects.toThrow(/receipt reversal/);
  const issue = (quantity: string) =>
    postOut({ ...common(), locationId, quantity, movementType: 'SALE' });
  expect((await issue('2')).movements[0]!.totalCost).toBe(3432);
  await expect(issue('0.' + '0'.repeat(65) + '1')).rejects.toThrow(/supported decimal range/);
  expect((await layer())?.remainingQty.toString()).toBe('2');
  expect((await layer())?.remainingValue).toBe(6667);
  await undo(note).expect(409);
  const target = String((await warehouse('Annex'))._id);
  const moved = await transfer({
    ...common(),
    fromLocationId: locationId,
    toLocationId: target,
    quantity: '1',
  });
  expect(moved.movements.map((m) => m.totalCost)).toEqual([3334, 3334]);
  expect((await layer())?.remainingValue).toBe(3333);
  expect(await CostLayer.findOne({ locationId: target, itemId }).lean()).toMatchObject({
    valuation: 'extended',
    batch: 'LOT-23',
    remainingValue: 3334,
  });
  const reversal = await reverse({
    movementId: moved.movementIds[0]!,
    postedBy,
    idempotencyKey: randomUUID(),
  });
  expect(reversal.movements.map((m) => m.totalCost)).toEqual([3334, 3334]);
  expect((await issue('2')).movements[0]!.totalCost).toBe(6667);
  expect((await layer())?.remainingValue).toBe(0);
  expect((await proof(f.poster, note)).body.data.ok).toBe(true);
  await assertStockInvariants();
}, 30000);

it('rejects changed stock identity, tax assumptions, tampered commands and audit failure', async () => {
  const taxed = await f.approve([{ tax: '2' }]);
  await create(draft(taxed)).expect(400);
  const o = await f.approve([{ discount: '1.50' }]);
  await create({ ...draft(o), acceptedOnly: false } as unknown as ReceiptDraft).expect(400);
  await send(f.maker, { action: 'create', draft: { ...draft(o), totalCents: 1 } }).expect(400);
  const n = await submit(draft(o));
  expect(n.totalCents).toBe(9950);
  const itemId = o.lines[0]!.itemId;
  await Item.updateOne({ _id: itemId }, { $set: { trackBatch: true } });
  await post(n).expect(409);
  await Item.updateOne({ _id: itemId }, { $set: { trackBatch: false } });
  const spy = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('Audit unavailable'));
  try {
    await post(n).expect(500);
  } finally {
    spy.mockRestore();
  }
  expect(await StockMovement.countDocuments({ itemId })).toBe(0);
  expect(await stores().progress.findOne({ _id: o.id })).toBeNull();
  expect(await stores().history.countDocuments({ 'note.id': n.id })).toBe(2);
  expect((await saved(post(n))).status).toBe('Posted');
}, 30000);
it('denies a concurrent withdrawal after the posting snapshot opens, before its grant lock', async () => {
  const o = await f.approve(),
    n = await submit(draft(o));
  const checker = await f.actor('Temporary reviewer', ['review', 'post', 'costs.read']);
  const authenticate = authority.purchasingActor;
  const spy = vi
    .spyOn(authority, 'purchasingActor')
    .mockImplementationOnce(async (auth, session) => {
      const actor = await authenticate(auth, session);
      expect(session?.inTransaction()).toBe(true);
      const changed = await stores().grants.updateOne(
        { _id: checker.id },
        { $set: { active: false }, $inc: { version: 1 } },
      );
      expect(changed.modifiedCount).toBe(1);
      return actor;
    });
  try {
    await act(checker, n, 'post', { confirmEligibleNet: true }).expect(403);
  } finally {
    spy.mockRestore();
  }
  expect(await StockMovement.countDocuments({ 'sourceDoc.id': n.id })).toBe(0);
  expect(await stores().progress.findOne({ _id: o.id })).toBeNull();
  expect(await stores().history.countDocuments({ 'note.id': n.id })).toBe(2);
}, 30000);

it('detects a changed lot and blocks unsafe reversal until the original evidence agrees', async () => {
  const o = await f.approve([{ batch: true }]),
    d = draft(o);
  d.lines[0]!.batch = 'ORIGINAL';
  const n = await settle(d);
  const filter = { _id: n.lines[0]!.layerId };
  await CostLayer.updateOne(filter, { $set: { batch: 'DIFFERENT' } });
  const check = (await proof(f.controller, n).expect(200)).body.data;
  expect(check.ok).toBe(false);
  expect(check.issues).toContain('Batch differs');
  await undo(n).expect(409);
  await CostLayer.updateOne(filter, { $set: { batch: 'ORIGINAL' } });
  expect((await proof(f.controller, n).expect(200)).body.data.ok).toBe(true);
}, 30000);
it('restores a separate authenticated copy with identical indexes, documents and a repeat-safe rehearsal', async () => {
  const db = mongoose.connection.db!;
  const restore = db.client.db('test_' + randomUUID().slice(0, 8));
  expect(restore.databaseName).not.toBe(db.databaseName);
  await rehearseReceipts(restore);
  for (const collection of Object.values(stores(db))) {
    const name = collection.collectionName;
    const rows = await db.collection(name).find().sort({ _id: 1 }).toArray();
    expect(rows.length).toBeGreaterThan(0);
    await restore.collection(name).insertMany(rows);
    expect(await restore.collection(name).find().sort({ _id: 1 }).toArray()).toEqual(rows);
    expect(await restore.collection(name).listIndexes().toArray()).toEqual(
      await collection.listIndexes().toArray(),
    );
  }
  await rehearseReceipts(restore);
  await expect(
    restore.collection('purchase_fulfillment').insertOne({ lines: [] }),
  ).rejects.toMatchObject({ code: 121 });
  await restore.collection('purchase_fulfillment').createIndex({ version: 1 });
  expect(await inspectReceiving(restore)).toBe('drift');
  await expect(rehearseReceipts(restore)).rejects.toThrow('Unexpected receiving storage');
}, 30000);

it('[C] keeps KES 104.20 and the independently approved half-pack unchanged across a rejected taxed receipt', async () => {
  const prior = await downstreamState();
  const o = await f.approve([
    { qty: '0.5', factor: '24', price: '210.40', discount: '2', tax: '1' },
  ]);
  expect(o).toMatchObject({
    status: 'Approved',
    totalCents: 10420,
    lines: [{ baseQuantity: '12', factor: '24', totalCents: 10420 }],
  });
  expect(o.number).toMatch(/^PO-\d{4}-\d{5}$/);
  expect(o.approved?.by).not.toBe(o.submitted?.by);
  expect(await downstreamState()).toEqual(prior);
  const stored = await orderStorage().orders.findOne({ _id: o.id });
  expect(stored?.order).toEqual(o);
  const response = await create(draft(o, '0.5'));
  expect(response.status).toBe(400);
  expect(response.body.error.message).toMatch(/tax/i);
  expect(await orderStorage().orders.findOne({ _id: o.id })).toEqual(stored);
  expect(await downstreamState()).toEqual(prior);
});

it('[C] I01 a received lot can be traced through transfer, supplier return and reversal', async () => {
  const o = await f.approve([{ factor: '2', qty: '1', price: '104.20', batch: true }]);
  const d = draft(o);
  const denied = await create(d).expect(400);
  expect(denied.body.error.message).toMatch(/batch/i);
  const batch = 'B-' + randomUUID();
  d.lines[0]!.batch = batch;
  const note = await settle(d);
  const itemId = o.lines[0]!.itemId;
  const target = String((await warehouse('Transit test'))._id);
  const common = () => ({
    itemId,
    quantity: '1',
    postedBy: f.poster.id,
    sourceDoc: { type: 'TEST', number: 'TEST', id: randomUUID() },
    idempotencyKey: randomUUID(),
  });
  const moved = await transfer({
    ...common(),
    fromLocationId: f.warehouseId,
    toLocationId: target,
  });
  const returned = await postOut({
    ...common(),
    locationId: target,
    movementType: 'PURCHASE_RETURN',
  });
  for (const id of [moved.movementIds[0], returned.movementIds[0]]) {
    expect(await StockMovement.findById(id).lean()).toMatchObject({
      layersConsumed: [{ batch, totalCost: 5210 }],
    });
  }
  const undoReturn = await reverse({
    movementId: returned.movementIds[0]!,
    postedBy: f.controller.id,
    idempotencyKey: randomUUID(),
  });
  expect(await StockMovement.findById(undoReturn.movementIds[0]).lean()).toMatchObject({
    batch,
    totalCost: 5210,
  });
  expect(await CostLayer.countDocuments({ itemId, batch, remainingValue: 5210 })).toBe(2);
  expect(await StockMovement.findById(note.lines[0]!.movementId).lean()).toMatchObject({
    batch,
    totalCost: 10420,
  });
  expect((await proof(f.poster, note).expect(200)).body.data.ok).toBe(true);
  await assertStockInvariants();
});

it('shows net posted progress per approved line, reopens reversed deliveries and leaves records untouched', async () => {
  const o = await f.approve([{ qty: '1' }, { qty: '2', baseUnit: 'KG', factor: '0.5' }]);
  const filter = '/orders?outstanding=true&q=' + o.number;
  const verify = async (status: string, pcs: string, kg: string) => {
    const row = await picker(o);
    expect(row).toEqual({
      id: o.id,
      number: o.number,
      warehouse: o.warehouse.name,
      supplier: o.supplier.name,
      delivery: {
        status,
        lines: [
          { lineIndex: 0, baseUnit: 'PCS', outstanding: pcs },
          { lineIndex: 1, baseUnit: 'KG', outstanding: kg },
        ],
      },
    });
    expect((await get(f.poster, filter).expect(200)).body.data).toEqual(
      status === 'Fully received' ? [] : [row],
    );
  };
  await verify('Awaiting delivery', '24', '1');
  const firstDraft = draft(o);
  firstDraft.lines[1]!.quantity = '0.5';
  const initial = await saved(create(firstDraft), 201);
  await verify('Awaiting delivery', '24', '1');
  const submitted = await saved(act(f.maker, initial, 'submit'));
  await verify('Awaiting delivery', '24', '1');
  const first = await saved(post(submitted));
  await verify('Part received', '0', '0.75');
  const rest = draft(o, '1.5', 1);
  rest.lines = rest.lines.slice(1);
  const second = await settle(rest);
  async function state() {
    return Promise.all([
      downstreamState(),
      AuditLog.find().sort({ _id: 1 }).lean(),
      ...[orderStorage().orders, orderStorage().history, stores().progress, stores().history].map(
        (c) => c.find().sort({ _id: 1 }).toArray(),
      ),
    ]);
  }
  const before = await state();
  await verify('Fully received', '0', '0');
  expect(await state()).toEqual(before);
  await saved(undo(second));
  await verify('Part received', '0', '0.75');
  await saved(undo(first));
  await verify('Awaiting delivery', '24', '1');
  expect((await orderStorage().orders.findOne({ _id: o.id }))?.order).toEqual(o);
  await assertStockInvariants();
}, 30000);

it('applies search and delivery filtering before cursor pagination, including long runs of completed orders', async () => {
  // Synthetic approved headers and snapshots exercise paging independently of posting.
  const o = await f.approve();
  const { orders, history } = orderStorage();
  const approval = await history.findOne({ 'order.id': o.id, action: 'approve' });
  const rows = Array.from({ length: 45 }, (_, i) => {
    const id = String(new mongoose.Types.ObjectId());
    return {
      _id: id,
      participants: [],
      receiptFence: i < 21 ? 0 : 1,
      order: {
        ...o,
        id,
        number: 'PO-2099-' + (10000 + i),
        supplier: { ...o.supplier, name: 'Page [A]' },
      },
    };
  });
  await orders.insertMany(rows);
  await history.insertMany(
    rows.map(({ order }) => ({
      order,
      action: 'approve' as const,
      actorId: approval!.actorId,
      requestId: randomUUID(),
      digest: approval!.digest,
    })),
  );
  await stores().progress.insertMany(
    rows.slice(21).map(({ _id }) => ({
      _id,
      version: 1,
      lines: [{ quantity: '72', cents: 30000 }],
    })),
  );
  const search = '/orders?q=' + encodeURIComponent('Page [A]');
  const filtered = search + '&outstanding=true';
  const ids = (url: string) =>
    get(f.maker, url)
      .expect(200)
      .then(({ body }) => ({
        ids: receiptOrderRow
          .array()
          .parse(body.data)
          .map((row) => row.id),
        before: body.meta.before,
      }));
  const expected = rows.map((r) => r._id).reverse();
  expect(await ids(search)).toEqual({ ids: expected.slice(0, 20), before: expected[19] });
  const first = await ids(filtered);
  expect(first).toEqual({ ids: expected.slice(24, 44), before: expected[43] });
  expect(await ids(filtered + '&before=' + first.before)).toEqual({
    ids: expected.slice(44),
    before: null,
  });
  await get(f.maker, filtered + '&before=invalid').expect(400);
  await get(f.maker, '/orders?outstanding=false').expect(400);
  await get(f.maker, '?outstanding=true').expect(400);
  await f.cancel(o).expect(200);
  expect((await get(f.maker, '/orders?q=' + o.number).expect(200)).body.data).toEqual([]);
}, 30000);

it('keeps inconsistent progress out of delivery claims and refuses a misleading filtered list', async () => {
  const o = await f.approve();
  await orderStorage().orders.updateOne({ _id: o.id }, { $set: { receiptFence: 1 } });
  expect((await picker(o)).delivery).toBeNull();
  await get(f.maker, '/orders?outstanding=true&q=' + o.number).expect(409);
  await stores().progress.insertOne({ _id: o.id, version: 1, lines: [] });
  expect((await picker(o)).delivery).toBeNull();
  await stores().progress.updateOne(
    { _id: o.id },
    { $set: { lines: [{ quantity: '73', cents: 30000 }] } },
  );
  expect((await picker(o)).delivery).toBeNull();
  await stores().progress.updateOne(
    { _id: o.id },
    { $set: { lines: [{ quantity: '72', cents: 30000 }] } },
  );
  await orderStorage().orders.updateOne(
    { _id: o.id },
    { $set: { 'order.lines.0.baseQuantity': '73' } },
  );
  expect((await picker(o)).delivery).toBeNull();
});
it('keeps financial terms out of a quantity receiver’s order, notes, action replay, history and authorized export', async () => {
  const order = await f.approve();
  const receiver = await f.actor('Quantity receiver', ['prepare', 'submit', 'audit', 'export']);
  const inspector = await f.actor('Quantity checker', ['review', 'post', 'reconcile']);
  const source = await get(receiver, '/orders/' + order.id).expect(200);
  expect(source.body.data.order.lines[0].baseQuantity).toBe('72');
  const command = { action: 'create', draft: draft(order), requestId: randomUUID() };
  const created = await send(receiver, command).expect(201);
  const id = created.body.data.id;
  const replay = await send(receiver, command).expect(201);
  expect(replay.body.data).toEqual(created.body.data);
  const submitted = await send(receiver, { action: 'submit', version: 1 }, id).expect(200);
  const detail = await get(inspector, '/' + id).expect(200);
  expect(detail.body.data.actions).not.toContain('post');
  expect(detail.body.data.note.lines[0]).toMatchObject({
    baseQuantity: '24',
    outstanding: '48',
    prior: { quantity: '0' },
  });
  const history = await get(receiver, '/' + id + '/history').expect(200);
  expect(history.body.data.entries).toHaveLength(2);
  const stored = receipt.parse((await get(f.poster, '/' + id).expect(200)).body.data.note);
  expect(stored.totalCents).toBe(10000);
  const copy = await proof(receiver, stored, 'export').expect(200);
  for (const response of [source, created, replay, submitted, detail, history, copy]) {
    expect(response.text).not.toMatch(/"([^"]*[Cc]ents|unitPrice|discount|tax|paymentTermsDays)":/);
    expect(response.headers['cache-control']).toContain('no-store');
  }
  await proof(inspector, stored, 'export').expect(403);
  await proof(inspector, stored).expect(403);
  await act(inspector, stored, 'post', { confirmEligibleNet: true }).expect(403);
  expect(await StockMovement.countDocuments({ 'sourceDoc.id': id })).toBe(0);
  const away = await f.actor(
    'Elsewhere',
    ['costs.read', 'audit', 'export'],
    randomUUID(),
    String((await warehouse('Remote fixture'))._id),
  );
  await get(away, '/' + id + '/history').expect(404);
  await proof(away, stored, 'export').expect(404);
});
