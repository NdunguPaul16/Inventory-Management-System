import { orderTable } from '../src/modules/sales/order-store.js';
import { rehearsal } from './fiscal-rehearsal.js';
import { localMatch, mockPayload, type MockCheck } from '../src/modules/sales/mock-fiscal.js';
import { localOutcome, type Lookup } from '../src/modules/sales/invoice-issuance.js';
import { localCredit } from '../src/modules/sales/credit-evidence.js';
import { creditRights, type CreditDesk } from '@ims/shared';
import { closeRead, closeExcel, pricingDay } from '@ims/shared';
import {
  settlementExcel,
  settlementPrint,
  settlementRights as grants,
  type CustomerStatement,
  type ReceiptResult,
} from '@ims/shared';
import { downstreamState } from './order-effects.js';
import { grossCollections, settlementRead } from '@ims/shared';
import { attestHandover } from './return-handover.js';
import { restoreSnapshot, position } from './outbound-reconciliation.js';
import { noteTable } from '../src/modules/sales/delivery-store.js';
import { provisionSales } from './sales-storage.js';
import { issueTable, issueIndexes, issueValidator } from '../src/modules/sales/issue-store.js';
import { deliveryState, matchesProgress } from '../src/modules/sales/picking.js';
import { Counter } from '../src/modules/counters/model.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { Session } from '../src/modules/auth/model.js';
import {
  postAdjustment,
  transfer,
  reverse,
  reconcileBalances,
} from '../src/modules/inventory/engine/service.js';
import { randomUUID, randomBytes, createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, beforeEach, it, expect, vi, inject } from 'vitest';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import {
  commercialRights as rights,
  invoiceCheckAccess,
  simulationAccess,
  type Simulation,
  pickingPermissions,
  kesText,
  draftRights,
  pricingRights,
  type SaleSnapshot,
} from '@ims/shared';
import { createTestApp, fixtureAccessToken, snapshotStockState } from './helpers.js';
import { customerCollection } from '../src/modules/customers/model.js';
import { createCustomer } from '../src/modules/customers/service.js';
import { draftCollection } from '../src/modules/sales/model.js';
import { pricingCollection } from '../src/modules/pricing/model.js';
import { Item } from '../src/modules/inventory/items/model.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import {
  StockBalance,
  StockMovement,
  SerialNumber,
  CostLayer,
} from '../src/modules/inventory/engine/models.js';
import { estimate } from '../src/modules/sales/estimate.js';
import { Role } from '../src/modules/roles/model.js';
import { User } from '../src/modules/users/model.js';

const base = [
  'customers.read',
  'inventory.items.read',
  'inventory.balances.read',
  draftRights.read,
  pricingRights.resolve,
];
const author = [
  ...base,
  rights.request,
  ...Object.values(draftRights).filter((g) => g !== draftRights.read),
  pricingRights.override,
];
async function person(permissions: string[]) {
  const role = await Role.create({ name: randomUUID(), permissions });
  const user = await User.create({
    name: 'Example',
    email: randomUUID() + '@example.test',
    roleIds: [role._id],
    passwordHash: randomUUID(),
  });
  return {
    id: String(user._id),
    role: role._id,
    token: 'Bearer ' + (await fixtureAccessToken(user._id, 900)),
  };
}
type Actor = Awaited<ReturnType<typeof person>>;
const app = createTestApp();
let maker: Actor, warehouseId: string, itemId: string, customerId: string;
beforeAll(provisionSales);
beforeEach(async () => {
  maker = await person(author);
  const key = randomUUID().slice(0, 8).toUpperCase();
  const warehouse = await Location.create({
    code: key,
    name: 'Training warehouse',
    type: 'WAREHOUSE',
  });
  warehouseId = String(warehouse._id);
  const item = await Item.create({
    sku: key,
    name: 'Sample item',
    type: 'TRADING_GOOD',
    baseUnit: 'PCS',
    unitConversions: [{ unit: 'BOX', baseQuantity: '2' }],
  });
  itemId = String(item._id);
  const { data: customer } = await createCustomer(
    { type: 'business', name: 'Training ' + key, requestId: randomUUID() },
    maker.id,
  );
  customerId = customer.id;
});

// Synthetic history only. No posting, reservation or fulfillment service is invoked.
async function stock(reserved = '0', batch?: string) {
  const sourceDoc = { type: 'fixture', id: randomUUID(), number: 'F1' };
  for (const [index, quantity, value, unitCost] of [
    [1, '3', 100, 33],
    [2, '2', 140, 70],
  ] as const) {
    const layer = await CostLayer.create({
      locationId: warehouseId,
      itemId,
      sourceDoc,
      receivedAt: new Date(2025, 0, index),
      originalQty: quantity,
      remainingQty: quantity,
      originalValue: value,
      remainingValue: value,
      unitCost,
      batch,
      ...(index === 1 ? { valuation: 'extended' } : {}),
    });
    await StockMovement.create({
      movementNo: randomUUID(),
      direction: 'IN',
      quantity,
      itemId,
      locationId: warehouseId,
      movementType: 'OPENING',
      unitCost,
      totalCost: value,
      sourceDoc,
      layerCreated: layer._id,
      idempotencyKey: randomUUID(),
      postedAt: layer.receivedAt,
      postedBy: maker.id,
    });
  }
  await StockBalance.create({ itemId, locationId: warehouseId, onHand: '5', reserved, value: 240 });
}
async function save(qty = ['1'], price = '1.00', as = maker, prior?: SaleSnapshot, unit = 'PCS') {
  const item = await Item.findById(itemId).orFail();
  const choice = (
    await request(app)
      .post('/api/v1/sales/pricing/resolve')
      .set('Authorization', as.token)
      .send({ itemId, unit, currency: 'KES', customerId })
      .expect(200)
  ).body.data;
  const path = '/api/v1/sales/drafts';
  const req = prior ? request(app).patch(path + '/' + prior.id) : request(app).post(path);
  const body = {
    requestId: randomUUID(),
    customerId,
    customerVersion: 1,
    currency: 'KES',
    ...(prior && {
      version: prior.version,
      ...(kesText(prior.lines[0]!.unitCents) !== price ? { priceReason: 'Updated terms' } : {}),
    }),
    lines: qty.map((quantity) => ({
      itemId,
      itemUpdatedAt: item.updatedAt.toISOString(),
      quantity,
      unit,
      unitPrice: price,
      review: {
        token: choice.token,
        ...(choice.originalCents !== null && kesText(choice.originalCents) !== price
          ? { overrideReason: 'Contract terms' }
          : {}),
      },
    })),
  };
  return (
    await req
      .set('Authorization', as.token)
      .send(body)
      .expect(prior ? 200 : 201)
  ).body.data as SaleSnapshot;
}
const simulate = (draft: SaleSnapshot, sites = [warehouseId]) =>
  mongoose.connection.transaction((session) => estimate(draft, warehouseId, sites, session), {
    readConcern: { level: 'snapshot' },
  });
it('conserves residual cents across repeated lines, spans layers and never consumes stock', async () => {
  await stock();
  const draft = await save(['1', '1', '2', '1']),
    boxes = await save(['2'], '1.00', maker, undefined, 'BOX');
  const before = await snapshotStockState();
  const result = await simulate(draft);
  expect(result.lines.map((l) => l.costCents)).toEqual([33, 34, 103, 70]);
  expect(result.lines[2]?.slices.map((s) => s.quantity)).toEqual(['1', '1']);
  expect(await simulate(draft)).toEqual(result);
  expect(await simulate(boxes)).toMatchObject({ lines: [{ costCents: 170 }] });
  expect(await snapshotStockState()).toEqual(before);
});
it('rejects wrong sites, excess demand and incomplete values', async () => {
  await stock();
  const draft = await save();
  await expect(simulate(draft, [String(new Types.ObjectId())])).rejects.toThrow();
  await expect(simulate(await save(['3', '3']))).rejects.toThrow();
  await CostLayer.updateOne({ itemId, valuation: 'extended' }, { $unset: { remainingValue: 1 } });
  await expect(simulate(draft)).rejects.toThrow();
});
it('does not guess which layers cover existing reservations', async () => {
  await stock('1');
  await expect(simulate(await save())).rejects.toThrow();
});
it.each(['trackSerial', 'trackBatch'])('requires complete %s eligibility', async (flag) => {
  await Item.updateOne({ _id: itemId }, { $set: { [flag]: true } });
  await stock();
  const draft = await save();
  await expect(simulate(draft)).rejects.toThrow();
  if (flag === 'trackBatch') await CostLayer.updateMany({ itemId }, { $set: { batch: 'LOT-1' } });
  else {
    const movement = await StockMovement.findOne({ itemId }).orFail();
    await SerialNumber.create(
      Array.from({ length: 5 }, () => ({
        itemId,
        locationId: warehouseId,
        serialNo: randomUUID(),
        status: 'IN_STOCK' as const,
        lastMovementId: movement._id,
      })),
    );
  }
  expect((await simulate(draft)).lines[0]?.costCents).toBe(33);
});
const reviewerRights = [
  ...base,
  'inventory.costs.read',
  rights.review,
  rights.evidence,
  rights.margin,
  rights.belowCost,
  rights.price,
];
const url = '/api/v1/sales/reviews';
async function trial(tax?: (draft: SaleSnapshot) => unknown) {
  const reviewer = await person(tax ? [...reviewerRights, rights.withdraw] : reviewerRights);
  const verified = new Map<string, { person: string; revision: number }>();
  const sites = new Map<string, string[] | 'all'>();
  const enroll = (actor: Actor, identity: string = randomUUID()) => {
    verified.set(actor.id, { person: identity, revision: 1 });
    sites.set(actor.id, [warehouseId]);
  };
  enroll(maker);
  enroll(reviewer);
  const policy = { version: 1, floorBps: 0 };
  const downstream = new Set<string>();
  const histories = new Map<string, unknown>();
  const customerScope = new Map<string, string[]>();
  const vouchers = new Map<string, unknown>();
  const supplies = new Map<string, unknown>();
  const parties = new Map<string, unknown>();
  const mock: {
    respond?: (input: MockCheck) => unknown;
    lookup?: (query: Lookup) => unknown;
    credit?: (query: Lookup) => unknown;
    errors?: unknown;
  } = {};
  let time = Date.now();
  const server = createTestApp(undefined, (id) => sites.get(id), {
    db: mongoose.connection.db!,
    ...(tax && { tax }),
    identify: (id) => verified.get(id),
    clearForCorrection: (orderId) => !downstream.has(orderId),
    invoiceHistory: (orderId) => histories.get(orderId),
    invoiceCustomers: (account) => customerScope.get(account) ?? [customerId],
    paymentEvidence: (id) => vouchers.get(id),
    invoiceSupply: (orderId) => supplies.get(orderId),
    documentParties: (id) => parties.get(id),
    mockResponse: (input) => (mock.respond ? mock.respond(input) : localMatch(input.payload)),
    invoiceOutcome: (q) => (mock.lookup ?? localOutcome)(q),
    creditOutcome: (q) => (mock.credit ?? localCredit)(q),
    creditErrors: () => mock.errors ?? [],
    policy: () => policy,
    now: () => new Date(time),
  });
  const read = (token: string, suffix = '') =>
    request(server)
      .get(url + suffix)
      .set('Authorization', token);
  const post = (actor: Actor, suffix: string, body: object) =>
    request(server)
      .post(url + suffix)
      .set('Authorization', actor.token)
      .send(body);
  const input = (draft: SaleSnapshot, site = warehouseId) => ({
    version: draft.version,
    draftId: draft.id,
    warehouseId: site,
  });
  const submit = (draft: SaleSnapshot, actor = maker, site = warehouseId) =>
    post(actor, '', input(draft, site));
  const report = (draft: SaleSnapshot) => post(maker, '/history', input(draft));
  const inspect = (id: string, a = reviewer) => read(a.token, '/' + id);
  const decide = (id: string, binding: string, a = reviewer, action = 'Approve') =>
    post(a, '/' + id + '/decision', { action, binding });
  const open = async (draft: SaleSnapshot) => {
    const { id } = (await submit(draft).expect(200)).body.data;
    const data = (await inspect(id).expect(200)).body.data;
    return { id, data, binding: data.binding as string };
  };
  return {
    server,
    downstream,
    vouchers,
    histories,
    customerScope,
    supplies,
    parties,
    mock,
    reviewer,
    verified,
    sites,
    enroll,
    policy,
    read,
    submit,
    report,
    inspect,
    decide,
    open,
    post,
    advance: (ms: number) => {
      time += ms;
    },
  };
}
it('keeps a loss on one line visible to independent reviewers only and expires at exactly 15 minutes', async () => {
  const t = await trial();
  await stock();
  const draft = await save(['3', '1'], '0.50');
  const before = await snapshotStockState();
  const { id, binding, data } = await t.open(draft);
  expect(data.terms.total.profitCents).toBe(30);
  expect(data.terms.lines[1].profitCents).toBe(-20);
  expect(data.terms).toMatchObject({ marginReview: true, belowCost: true, priceReview: true });
  const limited = await person(reviewerRights.filter((g) => g !== rights.belowCost));
  t.enroll(limited);
  const terms = (await t.inspect(id, limited).expect(200)).body.data;
  expect(terms.canApprove).toBe(false);
  await t.decide(id, terms.binding, limited).expect(403);
  const decision = (await t.decide(id, binding).expect(200)).body.data;
  expect(decision).toMatchObject({ status: 'Approved', confirmation: 'blocked' });
  for (const response of [await t.report(draft).expect(200), await t.submit(draft).expect(200)]) {
    expect(JSON.stringify(response.body)).not.toMatch(
      /profit|cent|margin|markup|cost|floor|binding|policy|slice|threshold|reviewer/i,
    );
    expect(response.headers['cache-control']).toContain('no-store');
  }
  await t.inspect(id, maker).expect(403);
  t.advance(899999);
  expect((await t.report(draft)).body.data[0].status).toBe('Approved');
  t.advance(1);
  expect((await t.report(draft)).body.data[0].status).toBe('Expired');
  expect((await t.inspect(id)).body.data.decision).toBe('Approve');
  expect((await snapshotStockState()).slice(1)).toEqual(before.slice(1));
  const logs = await AuditLog.find({ entityType: 'sale_review', entityId: draft.id }).lean();
  expect(logs.map((l) => l.action).sort()).toEqual([
    'sale_review.approved',
    'sale_review.requested',
  ]);
  expect(JSON.stringify(logs)).not.toMatch(/margin|cent|profit|threshold|floor|cost|slice/i);
  for (const name of [
    'sales_orders',
    'stock_reservations',
    'payments',
    'invoices',
    'journal_entries',
    'customer_balances',
  ])
    expect(await mongoose.connection.db!.collection(name).countDocuments()).toBe(0);
  await t.post(t.reviewer, '/' + id + '/confirm', {}).expect(404);
});
it('refuses self, replacement identities, wildcards, forged scope and revoked sessions or evidence grants', async () => {
  await stock();
  const t = await trial(),
    draft = await save();
  const { id, binding } = await t.open(draft);
  const other = await person(reviewerRights);
  t.enroll(other, t.verified.get(maker.id)!.person);
  await t.inspect(id, other).expect(404);
  await t.decide(id, binding, other).expect(404);
  await Role.updateOne(
    { _id: maker.role },
    { $addToSet: { permissions: { $each: reviewerRights } } },
  );
  await t.inspect(id, maker).expect(404);
  const admin = await person(['*']);
  t.enroll(admin);
  await t.inspect(id, admin).expect(403);
  t.sites.set(t.reviewer.id, []);
  await t.inspect(id).set('X-Stock-Sites', 'all').expect(403);
  t.sites.set(t.reviewer.id, [warehouseId]);
  await Role.updateOne({ _id: t.reviewer.role }, { $pull: { permissions: rights.evidence } });
  await t.inspect(id).expect(403);
  await t.decide(id, binding).expect(403);
  await Session.updateMany({ userId: maker.id }, { $set: { revokedAt: new Date() } });
  await t.submit(draft).expect(401);
});
it('serializes duplicate submissions and competing decisions and rolls back if the audit write fails', async () => {
  await stock();
  const t = await trial(),
    draft = await save();
  const replies = await Promise.all([t.submit(draft).expect(200), t.submit(draft).expect(200)]);
  const id = replies[0]!.body.data.id;
  expect(replies[1]!.body.data.id).toBe(id);
  const binding = (await t.inspect(id)).body.data.binding;
  const spy = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('Hidden cost 345'));
  try {
    const failed = await t.decide(id, binding).expect(500);
    expect(JSON.stringify(failed.body)).not.toContain('345');
  } finally {
    spy.mockRestore();
  }
  expect((await t.inspect(id)).body.data.status).toBe('Pending');
  const calls = await Promise.all([
    t.decide(id, binding),
    t.decide(id, binding, t.reviewer, 'Decline'),
  ]);
  expect(calls.map((x) => x.status).sort()).toEqual([200, 409]);
  expect(await AuditLog.countDocuments({ entityType: 'sale_review', entityId: draft.id })).toBe(2);
});
it('limits distinct drafts across replacement accounts and warehouses, including a concurrent last slot', async () => {
  await stock();
  const t = await trial();
  const alt = await person(author);
  t.enroll(alt, t.verified.get(maker.id)!.person.toUpperCase());
  const a = await save(),
    b = await save(),
    c = await save(['1'], '1.00', alt),
    d = await save();
  await t.submit(a).expect(200);
  await t.submit(a).expect(200);
  await t.submit(b).expect(200);
  const calls = await Promise.all([t.submit(c, alt), t.submit(d)]);
  expect(calls.map((r) => r.status).sort()).toEqual([200, 429]);
  expect(
    await AuditLog.countDocuments({
      action: 'sale_review.limited',
      actorId: { $in: [maker.id, alt.id] },
    }),
  ).toBe(1);
  t.advance(900000);
  await t
    .submit(calls[0]!.status === 429 ? c : d, calls[0]!.status === 429 ? alt : maker)
    .expect(200);
});
it.each(['quantity', 'price', 'policy', 'customer', 'stock', 'reviewer', 'site'])(
  'invalidates a decision when %s evidence changes and preserves its history',
  async (change) => {
    await stock();
    const t = await trial(),
      draft = await save(['1'], '0.90');
    const { id, binding } = await t.open(draft);
    await t.decide(id, binding).expect(200);
    if (change === 'price') await save(['1'], '0.80', maker, draft);
    if (change === 'quantity') await save(['2'], '0.90', maker, draft);
    if (change === 'policy') t.policy.version++;
    if (change === 'customer')
      await customerCollection().updateOne(
        { _id: new Types.ObjectId(customerId) },
        { $set: { isActive: false } },
      );
    if (change === 'stock') await StockBalance.updateOne({ itemId }, { $inc: { version: 1 } });
    if (change === 'reviewer') t.verified.get(t.reviewer.id)!.revision++;
    if (change === 'site') t.sites.set(maker.id, []);
    const view = (await t.inspect(id).expect(200)).body.data;
    expect(view).toMatchObject({ status: 'Invalidated', decision: 'Approve', canApprove: false });
    expect(view.draft.version).toBe(1);
  },
);
it('counts blocked estimates once each and never lets a fourth distinct submission probe cost', async () => {
  const t = await trial(),
    a = await save(),
    b = await save(),
    c = await save(),
    d = await save();
  for (const draft of [a, a, b, c]) await t.submit(draft).expect(409);
  await stock();
  await t.submit(d).expect(429);
  expect(await AuditLog.countDocuments({ action: 'sale_review.blocked', actorId: maker.id })).toBe(
    3,
  );
  t.advance(900000);
  await t.submit(d).expect(200);
});
it('binds approval and cumulative limits to the same person when changing the selected warehouse', async () => {
  const first = warehouseId;
  await stock();
  const t = await trial(),
    draft = await save();
  const { id, binding } = await t.open(draft);
  await t.decide(id, binding).expect(200);
  warehouseId = String(
    (await Location.create({ code: randomUUID().slice(0, 8), name: 'Second', type: 'WAREHOUSE' }))
      ._id,
  );
  await stock();
  await t.submit(draft).expect(403);
  t.sites.set(maker.id, [first, warehouseId]);
  await t.submit(draft).expect(200);
  t.sites.set(maker.id, [first]);
  expect((await t.inspect(id)).body.data.status).toBe('Invalidated');
  await t.submit(await save(), maker, first).expect(200);
  await t.submit(await save(), maker, first).expect(429);
});
it('requires separate price authority for overrides and detects a new catalogue revision', async () => {
  const pricing = await person([...new Set([...author, ...Object.values(pricingRights)])]);
  const update = async (amount: string, previous?: { id: string; version: number }) =>
    (
      await request(app)
        .post('/api/v1/sales/pricing')
        .set('Authorization', pricing.token)
        .send({
          definition: {
            kind: 'price',
            scope: 'default',
            targetId: null,
            itemId,
            unit: 'PCS',
            currency: 'KES',
            start: '2025-01-01',
            end: null,
            amount,
            active: true,
          },
          requestId: randomUUID(),
          itemUpdatedAt: (await Item.findById(itemId).orFail()).updatedAt.toISOString(),
          previous,
        })
        .expect(200)
    ).body.data;
  const original = await update('1.00');
  const t = await trial();
  await stock();
  const simple = await t.open(await save());
  expect(simple.data.terms.priceReview).toBe(false);
  const { id, binding, data } = await t.open(await save(['1'], '0.90'));
  expect(data.draft.pricing[0].overrideReason).toBe('Contract terms');
  const limited = await person(reviewerRights.filter((g) => g !== rights.price));
  t.enroll(limited);
  const terms = (await t.inspect(id, limited).expect(200)).body.data;
  expect(terms.canApprove).toBe(false);
  await t.decide(id, terms.binding, limited).expect(403);
  await t.decide(id, binding).expect(200);
  await update('1.10', { id: original.id, version: original.version });
  expect((await t.inspect(id)).body.data.status).toBe('Invalidated');
});

// Confirmation preparation only. Enable the exact permission before submission
// so that the review binds to the seller's actual role revision.
async function readyTrial(permissions = [...author, rights.confirm]) {
  maker = await person(permissions);
  const t = await trial();
  await stock();
  const draft = await save(['2', '3']);
  const { id, binding } = await t.open(draft);
  const path = '/' + id + '/confirmation-check';
  const input = { draftId: draft.id, version: draft.version, warehouseId };
  const check = (actor = maker, overrides = {}) => t.post(actor, path, { ...input, ...overrides });
  return { ...t, draft, id, path, binding, input, check };
}

it('checks the exact independent approval without accepting tax, allocating a number or writing data', async () => {
  const t = await readyTrial();
  expect((await t.check().expect(200)).body.data.status).toBe('Pending');
  await t.decide(t.id, t.binding).expect(200);
  const db = mongoose.connection.db!;
  const state = async () => ({
    stockAndAudit: await snapshotStockState(),
    names: (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort(),
    rows: await Promise.all(
      [
        'sales_review_events',
        draftCollection().collectionName,
        pricingCollection().collectionName,
        'customers',
        'sales_orders',
        'stock_reservations',
        'invoices',
        'payments',
        'journal_entries',
        'customer_balances',
      ].map((name) => db.collection(name).find().sort({ _id: 1 }).toArray()),
    ),
  });
  const before = await state();
  for (const result of await Promise.all([t.check(), t.check()])) {
    expect(result.status).toBe(200);
    expect(result.headers['cache-control']).toContain('no-store');
    expect(result.body).toEqual({
      data: {
        ...t.input,
        reviewId: t.id,
        status: 'Approved',
        checkedAt: expect.any(String),
        tax: 'unassessed',
        confirmation: 'blocked',
      },
    });
  }
  for (const extra of [
    { tax: 0 },
    { approved: true },
    { number: 'SO-2026-00001' },
    { actorId: maker.id },
  ])
    await t.check(maker, extra).expect(400);
  await t.check(maker, { version: 2 }).expect(404);
  await t.check(maker, { draftId: String(new Types.ObjectId()) }).expect(404);
  await t.post(maker, '/' + t.id + '/confirm', t.input).expect(404);
  await request(app)
    .post(url + t.path)
    .set('Authorization', maker.token)
    .send(t.input)
    .expect(404);
  t.advance(900000);
  expect((await t.check().expect(200)).body.data.status).toBe('Expired');
  expect(await state()).toEqual(before);
});

it('rejects wildcard substitution, another account for the same person and stale session or scope', async () => {
  const t = await readyTrial([...author, '*']);
  await t.check().expect(403);
  const replacement = await person([...author, rights.confirm]);
  t.enroll(replacement, t.verified.get(maker.id)!.person);
  await t.check(replacement).expect(404);
  await Role.updateOne({ _id: maker.role }, { $addToSet: { permissions: rights.confirm } });
  t.sites.set(maker.id, [String(new Types.ObjectId())]);
  await t.check().set('X-Stock-Sites', 'all').expect(403);
  t.sites.set(maker.id, [warehouseId]);
  await Session.updateMany({ userId: maker.id }, { $set: { revokedAt: new Date() } });
  await t.check().expect(401);
});

it('keeps a decline terminal and enforces withdrawal of the exact confirmation grant', async () => {
  const t = await readyTrial();
  await t.decide(t.id, t.binding, t.reviewer, 'Decline').expect(200);
  expect((await t.check().expect(200)).body.data).toMatchObject({
    status: 'Declined',
    confirmation: 'blocked',
  });
  await Role.updateOne({ _id: maker.role }, { $pull: { permissions: rights.confirm } });
  await t.check().expect(403);
});

it.each([
  'reviewer scope',
  'same person',
  'item',
  'customer',
  'FIFO',
  'availability',
  'price source',
  'version',
  'margin policy',
])('does not rely on an earlier approval after a change in %s', async (change) => {
  const t = await readyTrial();
  await t.decide(t.id, t.binding).expect(200);
  if (change === 'reviewer scope') t.sites.delete(t.reviewer.id);
  if (change === 'same person')
    t.verified.get(t.reviewer.id)!.person = t.verified.get(maker.id)!.person;
  if (change === 'item') await Item.updateOne({ _id: itemId }, { $set: { isActive: false } });
  if (change === 'customer')
    await customerCollection().updateOne(
      { _id: new Types.ObjectId(customerId) },
      { $set: { isActive: false } },
    );
  if (change === 'FIFO')
    await CostLayer.updateOne({ itemId }, { $set: { receivedAt: new Date(2025, 4, 1) } });
  if (change === 'availability')
    await StockBalance.updateOne({ itemId }, { $set: { reserved: '1' } });
  if (change === 'version') await save(['1'], '1.00', maker, t.draft);
  if (change === 'margin policy') t.policy.version++;
  if (change === 'price source') {
    const manager = await person([...new Set([...author, ...Object.values(pricingRights)])]);
    await request(app)
      .post('/api/v1/sales/pricing')
      .set('Authorization', manager.token)
      .send({
        definition: {
          kind: 'price',
          scope: 'default',
          targetId: null,
          itemId,
          unit: 'PCS',
          currency: 'KES',
          start: '2025-01-01',
          end: null,
          amount: '1.00',
          active: true,
        },
        requestId: randomUUID(),
        itemUpdatedAt: t.draft.lines[0]!.itemUpdatedAt,
      })
      .expect(200);
  }
  const result = await t.check().expect(200);
  expect(result.body.data).toMatchObject({ status: 'Invalidated', confirmation: 'blocked' });
  expect(JSON.stringify(result.body)).not.toMatch(
    /cost|profit|cent|margin|binding|threshold|reviewer|layer|policy/i,
  );
});

function schedule(draft: SaleSnapshot, rateBps = 1600) {
  return {
    version: 1,
    currency: 'KES',
    pricing: 'exclusive',
    domestic: true,
    sellerVatVerified: true,
    buyerId: draft.customer.id,
    buyerEvidence: 'verified',
    rules: [
      {
        itemId,
        basis: 'Fictional domestic goods',
        start: '2020-01-01',
        end: null,
        treatment: { classification: 'standard', rateBps },
      },
    ],
  };
}
it('binds the reviewed tax schedule while keeping margin on net proceeds', async () => {
  let rate = 1600;
  const t = await trial((d) => schedule(d, rate));
  await stock();
  const draft = await save(['1']);
  const { id, binding, data } = await t.open(draft);
  expect(data.assessment).toMatchObject({ netCents: 100, taxCents: 16, grossCents: 116 });
  expect(data.terms.total).toMatchObject({ netCents: 100, profitCents: 67 });
  await t.decide(id, binding).expect(200);
  rate = 1500;
  const historical = (await t.inspect(id)).body.data;
  expect(historical.status).toBe('Invalidated');
  expect(historical.assessment).toEqual(data.assessment);
});
it('does not permit unassessed goods to enter the assessed review path', async () => {
  const t = await trial((d) => ({ ...schedule(d), rules: [] }));
  await stock();
  await t.submit(await save()).expect(409);
});

const orders = () => orderTable(mongoose.connection.db!);
const sellerGrants = [...author, rights.orders, rights.confirm, rights.print];
async function accepted(
  quantities = ['1', '1'],
  sellingUnit = 'BOX',
  batch?: string,
  serial = false,
) {
  maker = await person(sellerGrants);
  let rate = 1600;
  const t = await trial((d) => schedule(d, rate));
  await stock('0', batch);
  if (serial) {
    await Item.updateOne({ _id: itemId }, { trackSerial: true });
    const movement = await StockMovement.findOne({ itemId }).orFail();
    await SerialNumber.create(
      Array.from({ length: 5 }, () => ({
        itemId,
        locationId: warehouseId,
        serialNo: randomUUID().toUpperCase(),
        status: 'IN_STOCK' as const,
        lastMovementId: movement._id,
      })),
    );
  }
  if (batch)
    await CostLayer.updateOne(
      { itemId, remainingQty: Types.Decimal128.fromString('2') },
      { batch: 'Second lot' },
    );
  const draft = await save(quantities, '1.00', maker, undefined, sellingUnit);
  const { id, binding } = await t.open(draft);
  await t.decide(id, binding).expect(200);
  const selection = { draftId: draft.id, version: 1, warehouseId, reviewId: id };
  const review = (await t.post(maker, '/orders/preview', selection).expect(200)).body.data;
  const command = { ...selection, requestId: randomUUID(), binding: review.binding };
  const confirm = (changes = {}, actor = maker) =>
    t.post(actor, '/orders/confirm', { ...command, ...changes });
  const withdraw = (actor = t.reviewer) =>
    t.post(actor, '/' + id + '/withdraw', { reason: 'Terms changed', binding });
  return { ...t, id, draft, selection, command, confirm, withdraw, changeRate: () => rate++ };
}

const queue = '/picking/search';
it('distinguishes unavailable delivery evidence from net posted quantities per line', () => {
  const ordered = ['0.3', '12'];
  expect(deliveryState(ordered, null)).toMatchObject({
    progress: 'Awaiting delivery',
    evidence: 'unavailable',
    lines: [
      { delivered: null, outstanding: '0.3' },
      { delivered: null, outstanding: '12' },
    ],
  });
  expect(deliveryState(ordered, ['0', '0'])).toMatchObject({
    progress: 'Awaiting delivery',
    evidence: 'posted',
  });
  const partial = deliveryState(ordered, ['0.1', '12']);
  expect(partial.progress).toBe('Partially delivered');
  expect(partial.lines.map((l) => l.outstanding)).toEqual(['0.2', '0']);
  expect(matchesProgress('Outstanding', partial.progress)).toBe(true);
  const full = deliveryState(ordered, ordered);
  expect(full.progress).toBe('Fully delivered');
  expect(matchesProgress('Outstanding', full.progress)).toBe(false);
  expect(matchesProgress('All', full.progress)).toBe(true);
  for (const bad of [['1'], ['0', '13'], ['-1', '0']])
    expect(() => deliveryState(ordered, bad)).toThrow();
});

async function pickingTrial(...options: Parameters<typeof accepted>) {
  const t = await accepted(...options);
  const doc = (await t.confirm().expect(201)).body.data;
  const picker = await person([...pickingPermissions]);
  t.enroll(picker);
  const path = '/picking/' + doc.id;
  return {
    ...t,
    doc,
    picker,
    path,
    search: (filter = {}) => t.post(picker, queue, filter),
    detail: () => t.read(picker.token, path),
  };
}

it('previews the original packs with exact reserved stock shared once and no financial or business writes', async () => {
  const t = await pickingTrial();
  await Item.updateOne(
    { _id: itemId },
    { name: 'Renamed', unitConversions: [{ unit: 'BOX', baseQuantity: '99' }] },
  );
  await StockBalance.updateOne({ itemId, locationId: warehouseId }, { reserved: '2.125' });
  const snapshot = async () => [
    ...(await snapshotStockState()),
    ...(await Promise.all(
      [
        'sales_orders',
        'sales_review_events',
        'stock_reservations',
        'invoices',
        'payments',
        'journal_entries',
        'customers',
        draftCollection().collectionName,
      ].map((name) => mongoose.connection.db!.collection(name).find().sort({ _id: 1 }).toArray()),
    )),
  ];
  const before = await snapshot();
  const [page, preview, again] = await Promise.all([
    t.search().expect(200),
    t.detail().expect(200),
    t.detail().expect(200),
  ]);
  expect(again.body).toEqual(preview.body);
  expect(page.body.data).toMatchObject([
    { number: t.doc.number, progress: 'Awaiting delivery', evidence: 'unavailable' },
  ]);
  expect(preview.body.data.lines).toMatchObject([
    {
      name: 'Sample item',
      quantity: '1',
      unit: 'BOX',
      factor: '2',
      baseQuantity: '2',
      baseUnit: 'PCS',
      onHand: '5',
      reserved: '2.125',
      available: '2.875',
      delivered: null,
      outstanding: '2',
      covered: '2',
      shortage: '0',
    },
    {
      covered: '0.875',
      shortage: '1.125',
      outstanding: '2',
      trackSerial: false,
      trackBatch: false,
    },
  ]);
  for (const reply of [page, preview]) {
    expect(reply.headers['cache-control']).toContain('no-store');
    expect(JSON.stringify(reply.body)).not.toMatch(
      /cost|profit|cent|binding|margin|assessment|price|value|policy|layer|decision|tax|reviewer|person|itemId/i,
    );
  }
  expect(await snapshot()).toEqual(before);
  await t.read(t.picker.token, '/orders/' + t.doc.id).expect(403);
  await t.search({ delivered: '2' }).expect(400);
  await StockBalance.updateOne({ itemId, locationId: warehouseId }, { reserved: '6' });
  await t.detail().expect(409);
});

it('limits discovery and direct picking to named active sites and rechecks role, identity and session', async () => {
  const t = await pickingTrial();
  for (const actor of [
    maker,
    await person(['*']),
    await person([...base, 'sales.*']),
    await person([rights.picking]),
  ]) {
    t.enroll(actor);
    await t.post(actor, queue, {}).expect(403);
    await t.read(actor.token, t.path).expect(403);
  }
  const other = await Location.create({
    code: randomUUID().slice(0, 8),
    name: 'Other',
    type: 'WAREHOUSE',
  });
  for (const sites of [[], 'all' as const]) {
    t.sites.set(t.picker.id, sites);
    await t.search().expect(403);
    await t.detail().expect(403);
  }
  t.sites.set(t.picker.id, [String(other._id)]);
  expect((await t.search({ order: t.doc.number }).expect(200)).body.data).toEqual([]);
  await t.search({ warehouseId }).expect(403);
  await t.detail().set('X-Stock-Sites', 'all').expect(404);
  t.enroll(t.picker);
  await Location.updateOne({ _id: warehouseId }, { isActive: false });
  await t.detail().expect(403);
  await Location.updateOne({ _id: warehouseId }, { isActive: true });
  t.verified.delete(t.picker.id);
  await t.search().expect(403);
  t.enroll(t.picker);
  await Role.updateOne({ _id: t.picker.role }, { $pull: { permissions: rights.picking } });
  await t.detail().expect(403);
  await Role.updateOne({ _id: t.picker.role }, { $addToSet: { permissions: rights.picking } });
  await t.detail().expect(200);
  await Session.updateMany({ userId: t.picker.id }, { revokedAt: new Date() });
  await t.detail().expect(401);
  await t.search().expect(401);
});

it.each(['trackBatch', 'trackSerial'] as const)(
  'retains %s requirements and refuses changed tracking',
  async (flag) => {
    maker = await person(sellerGrants);
    const t = await trial((d) => schedule(d, 1600));
    await Item.updateOne({ _id: itemId }, { $set: { [flag]: true } });
    await stock('0', flag === 'trackBatch' ? 'Training lot' : undefined);
    if (flag === 'trackSerial') {
      const movement = await StockMovement.findOne({ itemId }).orFail();
      await SerialNumber.create(
        Array.from({ length: 5 }, () => ({
          itemId,
          locationId: warehouseId,
          serialNo: randomUUID(),
          status: 'IN_STOCK' as const,
          lastMovementId: movement._id,
        })),
      );
    }
    const draft = await save();
    const { id, binding } = await t.open(draft);
    await t.decide(id, binding).expect(200);
    const input = { draftId: draft.id, version: 1, warehouseId, reviewId: id };
    const result = await t.post(maker, '/orders/preview', input).expect(200);
    const doc = (
      await t
        .post(maker, '/orders/confirm', {
          ...input,
          binding: result.body.data.binding,
          requestId: randomUUID(),
        })
        .expect(201)
    ).body.data;
    const picker = await person([...pickingPermissions]);
    t.enroll(picker);
    const read = () => t.read(picker.token, '/picking/' + doc.id);
    expect((await read().expect(200)).body.data.lines[0][flag]).toBe(true);
    const operator = await person(dispatchGrants);
    t.enroll(operator);
    const api = '/deliveries/' + doc.id;
    const serials: string[] = [];
    const inputLine = { version: 0, lines: [{ line: 1, quantity: '1', serials }] };
    const propose = () => t.post(operator, api + '/preview', inputLine);
    if (flag === 'trackSerial') {
      await propose().expect(409);
      serials.push('INVALID');
      await propose().expect(409);
      serials[0] = (await SerialNumber.findOne({ itemId }).orFail()).serialNo;
    }
    const prepared = (await propose().expect(200)).body;
    const line = prepared.data.lines[0];
    expect(line.serials).toEqual(serials);
    expect(line.batches).toEqual(
      flag === 'trackBatch' ? [{ batch: 'Training lot', quantity: '1' }] : [],
    );
    const saveNote = () =>
      t.post(operator, api + '/save', {
        ...inputLine,
        requestId: randomUUID(),
        binding: prepared.binding,
      });
    if (flag === 'trackBatch') {
      await CostLayer.updateMany({ itemId }, { batch: 'Changed' });
      await saveNote().expect(409);
      await CostLayer.updateMany({ itemId }, { batch: 'Training lot' });
    } else {
      await SerialNumber.updateOne({ serialNo: serials[0] }, { status: 'ISSUED' });
      await saveNote().expect(409);
      await SerialNumber.updateOne({ serialNo: serials[0] }, { status: 'IN_STOCK' });
    }
    await saveNote().expect(201);
    await Item.updateOne({ _id: itemId }, { $set: { [flag]: false } });
    await read().expect(409);
  },
);

const dispatchGrants = [
  ...pickingPermissions,
  rights.deliveryRead,
  rights.deliveryCreate,
  rights.deliveryEdit,
  rights.deliveryCheck,
  rights.deliveryPrint,
  rights.deliveryExport,
];
async function dispatchTrial(...options: Parameters<typeof accepted>) {
  const t = await pickingTrial(...options);
  const editor = await person(dispatchGrants),
    checker = await person([...pickingPermissions, rights.deliveryRead, rights.deliveryCheck]);
  t.enroll(editor);
  t.enroll(checker);
  const path = '/deliveries/' + t.doc.id;
  const read = (actor = editor, version?: number) =>
    t.read(actor.token, path + (version ? '/revisions/' + version : ''));
  const action = (suffix: string, body: object, actor = editor) =>
    t.post(actor, path + '/' + suffix, body);
  const plan = (quantities = ['1', '0'], version = 0) => ({
    version,
    lines: quantities.map((quantity, i) => ({ line: i + 1, quantity, serials: [] as string[] })),
  });
  const command = async (input = plan()) => ({
    ...input,
    requestId: randomUUID(),
    binding: (await action('preview', input).expect(200)).body.binding,
  });
  return { ...t, editor, checker, readNote: read, action, plan, command };
}
it('delivery drafts distribute fractional repeated demand over FIFO batches without consuming layers', async () => {
  await Item.updateOne({ _id: itemId }, { trackBatch: true });
  const t = await accepted(['2', '3'], 'PCS', 'First lot');
  const doc = (await t.confirm().expect(201)).body.data;
  const operator = await person(dispatchGrants);
  t.enroll(operator);
  const api = '/deliveries/' + doc.id;
  const plan = {
    version: 0,
    lines: [
      { line: 1, quantity: '1.125', serials: [] },
      { line: 2, quantity: '2.25', serials: [] },
    ],
  };
  const before = (await snapshotStockState()).slice(2);
  const review = (await t.post(operator, api + '/preview', plan).expect(200)).body;
  expect(review.data.lines).toMatchObject([
    {
      plannedBase: '1.125',
      remaining: '0.875',
      batches: [{ batch: 'First lot', quantity: '1.125' }],
    },
    {
      plannedBase: '2.25',
      remaining: '0.75',
      batches: [
        { batch: 'First lot', quantity: '1.875' },
        { batch: 'Second lot', quantity: '0.375' },
      ],
    },
  ]);
  const command = { ...plan, requestId: randomUUID(), binding: review.binding };
  await t.post(operator, api + '/save', command).expect(201);
  expect((await snapshotStockState()).slice(2)).toEqual(before);
});
it('delivery drafts retain original conversions, history and independent checks without ledger or fiscal effects', async () => {
  const t = await dispatchTrial();
  const snapshot = async () => [
    ...(await snapshotStockState()).slice(2),
    ...(await Promise.all(
      [
        'sales_orders',
        'stock_reservations',
        'invoices',
        'payments',
        'journal_entries',
        'customer_balances',
        draftCollection().collectionName,
      ].map((n) => mongoose.connection.db!.collection(n).find().sort({ _id: 1 }).toArray()),
    )),
  ];
  await Item.updateOne({ _id: itemId }, { unitConversions: [{ unit: 'BOX', baseQuantity: '50' }] });
  const before = await snapshot();
  expect((await t.readNote().expect(200)).body.data).toBeNull();
  const command = await t.command();
  const [a, b] = await Promise.all([t.action('save', command), t.action('save', command)]);
  expect([a.status, b.status].sort()).toEqual([200, 201]);
  expect(a.body).toEqual(b.body);
  const note = a.body.data;
  expect(note).toMatchObject({
    version: 1,
    status: 'Draft',
    number: expect.stringMatching(/^DN-\d{4}-\d{5}$/),
    content: {
      number: t.doc.number,
      lines: [
        {
          planned: '1',
          factor: '2',
          plannedBase: '2',
          remaining: '0',
          outstanding: '2',
          delivered: null,
        },
        { plannedBase: '0', remaining: '2' },
      ],
    },
  });
  await t.action('save', { ...command, binding: '0'.repeat(64) }).expect(409);
  const edit = await t.command(t.plan(['1', '1'], 1));
  const results = await Promise.all([
    t.action('save', edit),
    t.action('save', { ...edit, requestId: randomUUID() }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expect((await t.readNote().expect(200)).body.data).toMatchObject({
    number: note.number,
    version: 2,
  });
  expect((await t.readNote(t.editor, 1).expect(200)).body).toEqual(a.body);
  await t.action('check', { version: 1 }, t.checker).expect(409);
  const check = await t.action('check', { version: 2 }, t.checker).expect(200);
  expect(check.body.data).toMatchObject({ version: 2, posting: 'disabled' });
  for (const format of ['print', 'excel']) {
    const copy = await t.action('copy', { version: 2, format }).expect(200);
    expect(copy.body.data.version).toBe(2);
    expect(JSON.stringify(copy.body)).not.toMatch(
      /cost|cents|margin|profit|person|price|valuation|layer|assessment|binding|tax|requestId|fingerprint/i,
    );
  }
  const history = await noteTable(mongoose.connection.db!).find({ orderId: t.doc.id }).toArray();
  expect(history).toHaveLength(2);
  const logs = await AuditLog.find({
    entityType: 'delivery_draft',
    entityId: { $in: history.map((r) => r._id) },
  }).lean();
  expect(logs.map((l) => l.action).sort()).toEqual(
    ['check', 'create', 'edit', 'export', 'print'].map((s) => 'delivery_draft.' + s),
  );
  expect(logs.every((l) => Object.keys(l.after ?? {}).join() === 'version')).toBe(true);
  expect((await t.detail().expect(200)).body.data.lines[0].outstanding).toBe('2');
  expect((await t.search().expect(200)).body.data[0].progress).toBe('Awaiting delivery');
  expect(await snapshot()).toEqual(before);
});
it('delivery drafts deny wildcard, self-check, replacement identity, wrong sites and revoked sessions', async () => {
  const t = await dispatchTrial();
  const other = await person(dispatchGrants);
  t.enroll(other, t.verified.get(t.editor.id)!.person);
  const admin = await person(['*']);
  t.enroll(admin);
  for (const who of [admin, t.picker]) {
    await t.readNote(who).expect(403);
    await t.action('preview', t.plan(), who).expect(403);
  }
  await t.action('preview', t.plan(), t.checker).expect(403);
  await t.action('save', await t.command()).expect(201);
  for (const actor of [other, t.editor]) await t.action('check', { version: 1 }, actor).expect(403);
  await t.action('copy', { version: 1, format: 'excel' }, t.checker).expect(403);
  await t.action('preview', t.plan(['1', '1'], 1), t.checker).expect(403);
  const otherSite = await Location.create({
    code: randomUUID().slice(0, 8),
    name: 'Alternative',
    type: 'WAREHOUSE',
  });
  t.sites.set(other.id, [String(otherSite._id)]);
  await t.readNote(other).expect(404);
  await t.readNote(other, 1).expect(404);
  await t.action('copy', { version: 1, format: 'print' }, other).expect(404);
  await t.action('preview', t.plan(['1', '1'], 1), other).expect(404);
  t.sites.set(other.id, [String(otherSite._id), warehouseId]);
  await t.readNote(other).expect(200);
  await Role.updateOne({ _id: other.role }, { $pull: { permissions: rights.deliveryRead } });
  await t.readNote(other).expect(403);
  await Session.updateMany({ userId: t.editor.id }, { revokedAt: new Date() });
  await t.readNote().expect(401);
  await t.action('check', { version: 1 }).expect(401);
});
it('delivery drafts reject forged tracking and over-delivery and roll back on mandatory audit failure', async () => {
  const t = await dispatchTrial();
  for (const quantities of [['2', '0'], ['0', '0'], ['0.5', '1'], ['1']])
    await t.action('preview', t.plan(quantities)).expect(409);
  const forged = t.plan();
  forged.lines[0]!.serials.push('OTHER');
  await t.action('preview', forged).expect(409);
  await t.action('preview', { ...t.plan(), warehouseId }).expect(400);
  const command = await t.command();
  const counters = await Counter.find().lean();
  const fail = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('hidden'));
  try {
    await t.action('save', command).expect(500);
  } finally {
    fail.mockRestore();
  }
  expect((await t.readNote().expect(200)).body.data).toBeNull();
  expect(await Counter.find().lean()).toEqual(counters);
  await StockBalance.updateOne({ locationId: warehouseId, itemId }, { reserved: '1' });
  await t.action('save', command).expect(409);
  await StockBalance.updateOne({ locationId: warehouseId, itemId }, { reserved: '0' });
  await t.action('save', command).expect(201);
  await StockBalance.updateOne({ locationId: warehouseId, itemId }, { onHand: '2' });
  await t.action('check', { version: 1 }, t.checker).expect(409);
  await t.readNote().expect(200);
});
const issueGrants = [
  ...pickingPermissions,
  rights.deliveryRead,
  rights.deliveryCheck,
  rights.release,
  rights.issue,
  rights.issued,
  rights.issuePrint,
  rights.issueExport,
];
async function issueTrial(...options: Parameters<typeof accepted>) {
  const t = await dispatchTrial(...options);
  const operator = await person(issueGrants);
  t.enroll(operator);
  const plan = async (qty = ['1', '0']) => {
    const saved = await t.action('save', await t.command(t.plan(qty))).expect(201);
    const { number, version } = saved.body.data;
    return { number, version };
  };
  const release = async (selection: object, who = operator) => {
    const { checkId } = (await t.action('release', selection, who).expect(201)).body.data;
    return { ...selection, checkId, requestId: randomUUID() };
  };
  const postNote = (input: object, who = operator) => t.action('issue', input, who);
  const history = (who = operator) => t.read(who.token, '/deliveries/' + t.doc.id + '/posted');
  return { ...t, operator, prepare: plan, release, postNote, history };
}
it('stock issue applies FIFO once, keeps separate history, and closes only the remaining order lines', async () => {
  const t = await issueTrial();
  const selection = await t.prepare();
  const command = await t.release(selection);
  expect((await t.detail()).body.data.progress).toBe('Awaiting delivery');
  const [first, retry] = await Promise.all([t.postNote(command), t.postNote(command)]);
  expect([first.status, retry.status].sort()).toEqual([200, 201]);
  expect(first.body).toEqual(retry.body);
  expect(first.body.data).toMatchObject({
    status: 'Posted',
    progress: 'Partially delivered',
    number: selection.number,
  });
  expect(JSON.stringify(first.body)).not.toMatch(
    /cost|profit|cents|price|margin|stamp|person|layer|binding/i,
  );
  const data = (await t.detail().expect(200)).body.data;
  expect(data.lines.map((l: { outstanding: string }) => l.outstanding)).toEqual(['0', '2']);
  expect((await t.search({ progress: 'Partially delivered' })).body.data[0].id).toBe(t.doc.id);
  await t.postNote({ ...command, requestId: randomUUID() }).expect(409);
  await t.postNote({ ...command, version: 10 }).expect(409);
  expect((await t.readNote()).body.data).toBeNull();
  await t.action('preview', t.plan(['1', '1'])).expect(409);
  const next = await t.prepare(['0', '1']);
  expect(next.number).not.toBe(selection.number);
  expect(next.version).toBe(2);
  await t.postNote(await t.release(next)).expect(201);
  expect((await t.detail()).body.data.progress).toBe('Fully delivered');
  expect((await t.search({ progress: 'Outstanding' })).body.data).toEqual([]);
  expect((await t.search({ progress: 'Fully delivered' })).body.data[0].id).toBe(t.doc.id);
  const notes = (await t.history().expect(200)).body.data;
  const found = await t
    .post(t.operator, queue, { delivery: selection.number.toLowerCase(), progress: 'All' })
    .expect(200);
  expect(found.body.data.map((o: { id: string }) => o.id)).toEqual([t.doc.id]);
  expect(
    (await t.post(t.operator, queue, { delivery: 'DN-0000', progress: 'All' })).body.data,
  ).toEqual([]);
  expect((await t.readNote(t.editor, 1)).body.data.number).toBe(selection.number);
  expect(notes.map((n: { number: string }) => n.number)).toEqual([next.number, selection.number]);
  const movements = await StockMovement.find({ itemId, direction: 'OUT' }).sort({ movementNo: 1 });
  expect(movements.map((m) => m.totalCost)).toEqual([67, 103]);
  expect(movements[1]!.layersConsumed?.map((l) => l.totalCost)).toEqual([33, 70]);
  const balance = await StockBalance.findOne({ itemId }).orFail();
  expect([balance.onHand.toString(), balance.reserved.toString(), balance.value]).toEqual([
    '1',
    '0',
    70,
  ]);
  await t.postNote(command).expect(200);
  await t.action('posted/costs', selection, t.operator).expect(403);
  const finance = await person([
    ...pickingPermissions,
    rights.issued,
    rights.issueCosts,
    'inventory.costs.read',
  ]);
  t.enroll(finance);
  const cost = (await t.action('posted/costs', next, finance).expect(200)).body.data;
  expect(cost).toMatchObject({ actualCents: 103, reconciled: true });
  expect(cost.lines[0].slices.map((s: { actualCents: number }) => s.actualCents)).toEqual([33, 70]);
  for (const format of ['print', 'excel']) {
    const result = await t.action('posted/copy', { ...selection, format }, t.operator).expect(200);
    expect(result.body).toEqual(first.body);
  }
});
it('stock issue excludes preparers, replacement accounts, wildcards, stale sessions and unassigned sites', async () => {
  const t = await issueTrial(),
    selection = await t.prepare();
  const alias = await person(issueGrants),
    admin = await person(['*']),
    postOnly = await person(issueGrants.filter((p) => p !== rights.release));
  t.enroll(alias, t.verified.get(t.editor.id)!.person);
  t.enroll(admin);
  t.enroll(postOnly);
  for (const actor of [alias, admin, postOnly, t.checker])
    await t.action('release', selection, actor).expect(403);
  const input = await t.release(selection);
  await t.postNote(input, alias).expect(403);
  await t.postNote(input, admin).expect(403);
  await t.postNote({ ...input, warehouseId: randomUUID() }).expect(400);
  t.sites.set(postOnly.id, [String(new Types.ObjectId())]);
  await t.postNote(input, postOnly).expect(404);
  await t.history(postOnly).expect(404);
  t.sites.set(postOnly.id, [warehouseId]);
  await t.search({ delivery: selection.number }).expect(403);
  await Session.updateMany({ userId: t.operator.id }, { revokedAt: new Date() });
  await t.postNote(input).expect(401);
  await t.postNote(input, postOnly).expect(403);
  expect(await StockMovement.countDocuments({ itemId, direction: 'OUT' })).toBe(0);
});
it('stock issue expires at fifteen minutes and binds the last review to current permissions, policy and version', async () => {
  const t = await issueTrial(),
    selection = await t.prepare();
  const command = await t.release(selection);
  t.advance(900000);
  await t.postNote(command).expect(409);
  const second = await t.release(selection);
  const third = await t.release(selection);
  await t.postNote(second).expect(409);
  t.policy.version++;
  const blocked = await t.postNote(third).expect(409);
  expect(JSON.stringify(blocked.body)).not.toMatch(/cost|cent|margin|threshold|profit|policy/i);
  t.policy.version--;
  await t.action('save', await t.command(t.plan(['1', '1'], 1))).expect(201);
  await t.postNote(third).expect(409);
  const current = await t.release({ ...selection, version: 2 });
  await Role.updateOne({ _id: t.operator.role }, { $pull: { permissions: rights.issue } });
  await t.postNote(current).expect(403);
  expect(await StockMovement.countDocuments({ itemId, direction: 'OUT' })).toBe(0);
});
it('stock issue blocks changed commercial cost even after a fresh review and rejects unclear reservations', async () => {
  const t = await issueTrial(),
    selection = await t.prepare();
  const command = await t.release(selection);
  await StockBalance.updateOne({ itemId }, { reserved: '1' });
  await t.postNote(command).expect(409);
  await StockBalance.updateOne({ itemId }, { reserved: '0' });
  await postAdjustment({
    itemId,
    locationId: warehouseId,
    direction: 'OUT',
    quantity: '1',
    postedBy: maker.id,
    reason: 'Fictional adjustment',
    idempotencyKey: randomUUID(),
    sourceDoc: { type: 'fixture', id: randomUUID(), number: 'F2' },
  });
  const before = await snapshotStockState();
  await t.postNote(command).expect(409);
  const stop = await t.action('release', selection, t.operator).expect(409);
  expect(stop.body.error.message).toContain('new commercial review');
  expect(await snapshotStockState()).toEqual(before);
});
it('stock issue rolls back both movements and all stock, fulfillment and numbering on final audit failure', async () => {
  const t = await issueTrial();
  const input = await t.release(await t.prepare(['1', '1']));
  const before = await snapshotStockState();
  const db = mongoose.connection.db!;
  const other = async () =>
    Promise.all(
      [
        'sales_orders',
        'stock_reservations',
        'journal_entries',
        'payments',
        'invoices',
        'customer_balances',
      ].map((c) => db.collection(c).find({}).sort({ _id: 1 }).toArray()),
    );
  const baseline = await other();
  const original = AuditLog.create.bind(AuditLog);
  let seen = 0;
  const failure = vi.spyOn(AuditLog, 'create').mockImplementation((async (
    ...args: Parameters<typeof original>
  ) => {
    if (++seen === 3) throw new Error('interrupted');
    return original(...args);
  }) as typeof original);
  try {
    await t.postNote(input).expect(500);
  } finally {
    failure.mockRestore();
  }
  expect(seen).toBe(3);
  expect(await snapshotStockState()).toEqual(before);
  expect((await t.history()).body.data).toEqual([]);
  await t.postNote(input).expect(201);
  expect(await other()).toEqual(baseline);
  const movement = await StockMovement.findOne({ itemId, direction: 'OUT' }).orFail();
  await expect(
    reverse({ movementId: movement._id, postedBy: maker.id, idempotencyKey: randomUUID() }),
  ).rejects.toThrow('Delivery reversal is disabled');
  const audits = await AuditLog.find({ entityId: String(movement._id) }).lean();
  expect(audits).toHaveLength(1);
  expect(JSON.stringify(audits)).not.toMatch(/cost|cents|margin|layersConsumed/i);
});
it.each(['transfer', 'adjustment'] as const)(
  'stock issue races a competing %s for the last eligible units',
  async (kind) => {
    const t = await issueTrial();
    const input = await t.release(await t.prepare(['1', '1']));
    const destination = await Location.create({
      code: randomUUID().slice(0, 8),
      name: 'Other site',
      type: 'WAREHOUSE',
    });
    const common = {
      itemId,
      quantity: '3',
      postedBy: maker.id,
      idempotencyKey: randomUUID(),
      sourceDoc: { type: 'fixture', id: randomUUID(), number: 'F3' },
    };
    const [posting, competing] = await Promise.allSettled([
      t.postNote(input),
      kind === 'transfer'
        ? transfer({
            ...common,
            fromLocationId: warehouseId,
            toLocationId: String(destination._id),
          })
        : postAdjustment({
            ...common,
            direction: 'OUT',
            reason: 'Fictional count',
            locationId: warehouseId,
          }),
    ]);
    if (posting.status === 'rejected') throw posting.reason;
    expect([201, 409]).toContain(posting.value.status);
    expect(posting.value.status === 201).toBe(competing.status === 'rejected');
    expect(await StockMovement.countDocuments({ itemId, direction: 'OUT' })).toBe(
      posting.value.status === 201 ? 2 : 1,
    );
    expect((await reconcileBalances([warehouseId, String(destination._id)])).differences).toEqual(
      [],
    );
  },
);
it('stock issue races two confirmed deliveries in separate application processes', async () => {
  const t = await issueTrial();
  const input = await t.release(await t.prepare(['1', '1']));
  const draft = await save(['2'], '1.00', maker, undefined, 'BOX');
  const { id, binding } = await t.open(draft);
  await t.decide(id, binding).expect(200);
  const source = { draftId: draft.id, version: 1, warehouseId, reviewId: id };
  const reviewed = (await t.post(maker, '/orders/preview', source).expect(200)).body.data;
  const second = (
    await t
      .post(maker, '/orders/confirm', {
        ...source,
        requestId: randomUUID(),
        binding: reviewed.binding,
      })
      .expect(201)
  ).body.data;
  const path = '/deliveries/' + second.id;
  const plan = t.plan(['2']);
  const proposal = await t.post(t.editor, path + '/preview', plan).expect(200);
  const { number, version } = (
    await t
      .post(t.editor, path + '/save', {
        ...plan,
        requestId: randomUUID(),
        binding: proposal.body.binding,
      })
      .expect(201)
  ).body.data;
  const { checkId, checkedAt } = (
    await t.post(t.operator, path + '/release', { number, version }).expect(201)
  ).body.data;
  const worker = fork(new URL('./issue-worker.mjs', import.meta.url), [], {
    execArgv: ['--import', 'tsx'],
    silent: true,
  });
  const message = async () =>
    Promise.race([
      once(worker, 'message').then(([value]) => value),
      once(worker, 'exit').then(() => -1),
    ]);
  try {
    const ready = message();
    worker.send({
      uri: inject('mongoUri'),
      dbName: mongoose.connection.db!.databaseName,
      people: Object.fromEntries(t.verified),
      sites: Object.fromEntries(t.sites),
      actor: t.operator.token,
      path: url + path + '/issue',
      body: { number, version, checkId, requestId: randomUUID() },
      now: checkedAt,
    });
    expect(await ready).toBe('ready');
    const response = message();
    worker.send('post');
    const [local, remote] = await Promise.all([t.postNote(input), response]);
    expect([local.status, remote].sort()).toEqual([201, 409]);
    expect(await issueTable(mongoose.connection.db!).countDocuments({ warehouseId })).toBe(1);
    expect((await StockBalance.findOne({ itemId }).orFail()).onHand.toString()).toBe('1');
    expect((await reconcileBalances([warehouseId])).differences).toEqual([]);
  } finally {
    if (worker.connected) worker.disconnect();
  }
});
it('stock issue preserves fractional batches and the last residual cent through the final shipment', async () => {
  await Item.updateOne({ _id: itemId }, { trackBatch: true });
  const t = await issueTrial(['2', '3'], 'PCS', 'First lot');
  const first = await t.prepare(['1.125', '2.25']);
  const command = await t.release(first);
  await CostLayer.updateMany({ itemId }, { batch: 'Replaced' });
  await t.postNote(command).expect(409);
  await CostLayer.updateOne(
    { itemId, originalQty: Types.Decimal128.fromString('3') },
    { batch: 'First lot' },
  );
  await CostLayer.updateOne(
    { itemId, originalQty: Types.Decimal128.fromString('2') },
    { batch: 'Second lot' },
  );
  const result = (await t.postNote(await t.release(first)).expect(201)).body.data;
  expect(result.content.lines[1].batches).toEqual([
    { batch: 'First lot', quantity: '1.875' },
    { batch: 'Second lot', quantity: '0.375' },
  ]);
  await t.postNote(await t.release(await t.prepare(['0.875', '0.75']))).expect(201);
  const costs = (
    await StockMovement.find({ itemId, direction: 'OUT' }).sort({ movementNo: 1 })
  ).map((m) => m.totalCost);
  // First extended slice rounds 37.5 to 38. Ordinary layer retains 114, then 53.
  expect(costs).toEqual([38, 88, 61, 53]);
  expect((await StockBalance.findOne({ itemId }).orFail()).value).toBe(0);
  expect((await reconcileBalances([warehouseId])).differences).toEqual([]);
});
it('stock issue verifies unique serials at the selected site and links issued pieces to the movement', async () => {
  const t = await issueTrial(['1', '1'], 'PCS', undefined, true);
  const pieces = await SerialNumber.find({ itemId });
  const plan = t.plan(['1', '1']);
  plan.lines[0]!.serials.push(pieces[0]!.serialNo);
  plan.lines[1]!.serials.push(pieces[0]!.serialNo);
  await t.action('preview', plan).expect(409);
  plan.lines[1]!.serials = [pieces[1]!.serialNo];
  const { number, version } = (await t.action('save', await t.command(plan)).expect(201)).body.data;
  const command = await t.release({ number, version });
  await SerialNumber.updateOne({ _id: pieces[0]!._id }, { locationId: new Types.ObjectId() });
  await t.postNote(command).expect(409);
  await SerialNumber.updateOne({ _id: pieces[0]!._id }, { locationId: warehouseId });
  await t.postNote(command).expect(201);
  const out = await StockMovement.find({ itemId, direction: 'OUT' });
  expect(out).toHaveLength(2);
  for (const m of out)
    expect(
      await SerialNumber.countDocuments({
        itemId,
        lastMovementId: m._id,
        serialNo: m.serialNumbers[0],
        status: 'ISSUED',
      }),
    ).toBe(1);
  expect(await SerialNumber.countDocuments({ itemId, status: 'IN_STOCK' })).toBe(3);
});
it('stock issue restores an authenticated encrypted fictional BSON archive and reconciles FIFO evidence', async () => {
  const t = await issueTrial();
  await t.postNote(await t.release(await t.prepare(['1', '1']))).expect(201);
  const target = await restoreArchive();
  await verifyArchive(target, 70, '1');
});
async function restoreArchive() {
  const db = mongoose.connection.db!;
  const client = db.client;
  expect(process.env.NODE_ENV).toBe('test');
  expect(client.options.hosts[0]?.host).toBe('127.0.0.1');
  expect([27017, 27018]).not.toContain(client.options.hosts[0]?.port);
  expect(client.options.credentials?.username).toBe('fixture_runner');
  expect(db.databaseName).toMatch(/^test_[a-f0-9]{8}$/);
  const target = client.db('test_' + randomUUID().slice(0, 8));
  expect(target.databaseName).not.toBe(db.databaseName);
  expect(await target.listCollections().hasNext()).toBe(false);
  const names = [
    'posted_deliveries',
    'delivery_draft_revisions',
    'sales_orders',
    'sales_review_events',
    'stock_movements',
    'stock_balances',
    'cost_layers',
    'serial_numbers',
    'posting_requests',
    'audit_logs',
    'counters',
  ];
  const bson = mongoose.mongo.BSON;
  const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
  const records = await Promise.all(
    names.map(async (name) => ({
      name,
      docs: await db.collection(name).find().sort({ _id: 1 }).toArray(),
    })),
  );
  const bytes = bson.serialize({ records });
  const key = randomBytes(32),
    iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
  const checksum = hash(encrypted);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(cipher.getAuthTag());
  expect(hash(encrypted)).toBe(checksum);
  const restored = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  expect(hash(restored)).toBe(hash(bytes));
  const archive = bson.deserialize(restored) as { records: typeof records };
  for (const { name, docs } of archive.records) {
    expect(names).toContain(name);
    await target.createCollection(
      name,
      name === 'posted_deliveries' ? { validator: issueValidator } : {},
    );
    if (docs.length) await target.collection(name).insertMany(docs);
    const recovered = await target.collection(name).find().sort({ _id: 1 }).toArray();
    expect(hash(bson.serialize({ recovered }))).toBe(hash(bson.serialize({ recovered: docs })));
  }
  await issueTable(target).createIndexes(issueIndexes);
  return target;
}
async function verifyArchive(
  target: Awaited<ReturnType<typeof restoreArchive>>,
  expected: number,
  qty: string,
) {
  const row = await issueTable(target).findOne({ warehouseId });
  expect(row?.note.progress).toBe('Fully delivered');
  const moves = await target
    .collection('stock_movements')
    .find({ locationId: new Types.ObjectId(warehouseId) })
    .toArray();
  const layers = await target
    .collection('cost_layers')
    .find({ itemId: new Types.ObjectId(itemId) })
    .toArray();
  const balance = await target
    .collection('stock_balances')
    .findOne({ itemId: new Types.ObjectId(itemId) });
  expect(
    moves
      .filter((m) => m.direction === 'OUT')
      .map((m) => m.movementNo)
      .sort(),
  ).toEqual(row!.note.movements.map((m) => m.reference).sort());
  expect(moves.reduce((n, m) => n + (m.direction === 'OUT' ? -1 : 1) * m.totalCost, 0)).toBe(
    expected,
  );
  expect(layers.reduce((n, l) => n + l.remainingValue, 0)).toBe(balance!.value);
  expect(balance!.value).toBe(expected);
  expect(balance!.onHand.toString()).toBe(qty);
  expect(
    await target
      .collection('audit_logs')
      .countDocuments({ entityId: row!._id, action: 'sales_delivery.post' }),
  ).toBe(1);
  // The random restore lives only until the suite's temporary mongod shuts down.
}
const correctionGrants = [
  ...pickingPermissions,
  rights.issued,
  rights.reversalRead,
  rights.reversalReview,
  rights.reversalPost,
  rights.reversalPrint,
  rights.reversalExport,
  rights.reversalRequest,
];
async function correctionTrial(
  qty = ['1', '1'],
  unit = 'BOX',
  batch?: string,
  serial = false,
  ordered = qty,
) {
  const t = await issueTrial(ordered, unit, batch, serial);
  const proposal = t.plan(qty);
  const pieces = await SerialNumber.find({ itemId });
  if (serial) proposal.lines[0]!.serials = pieces.slice(0, Number(qty[0])).map((p) => p.serialNo);
  const { number, version } = (await t.action('save', await t.command(proposal)).expect(201)).body
    .data;
  const note = { number, version };
  await t.postNote(await t.release(note)).expect(201);
  const requester = await person(correctionGrants),
    checker = await person(correctionGrants);
  t.enroll(requester);
  t.enroll(checker);
  const run = (command: object, who = requester) =>
    t.action('corrections', { ...note, ...command }, who);
  const input = (amounts = qty) => ({
    action: 'preview',
    lines: amounts.map((quantity, i) => ({ line: i + 1, quantity })),
    reason: 'Scanned too many before dispatch',
    beforeDispatch: true,
  });
  const requestFor = async (amounts = qty) => {
    const preview = await run(input(amounts)).expect(200);
    return {
      ...input(amounts),
      action: 'request',
      requestId: randomUUID(),
      binding: preview.body.binding,
    };
  };
  const review = (reference: string, revision = 1, decision = 'Approved') => ({
    action: 'review',
    decision,
    reason: 'Warehouse count verified',
    requestId: randomUUID(),
    reference,
    revision,
  });
  const posting = (reference: string, revision = 2) => ({
    action: 'post',
    reference,
    revision,
    confirm: true,
    requestId: randomUUID(),
  });
  const authorize = async (amounts = qty) => {
    const pending = (await run(await requestFor(amounts)).expect(201)).body.data;
    const approval = (await run(review(pending.reference), checker).expect(201)).body.data;
    return posting(approval.reference);
  };
  return {
    ...t,
    note,
    requester,
    checker,
    run,
    input,
    requestFor,
    review,
    posting,
    authorize,
    pieces,
  };
}
it('delivery correction restores cumulative residual cents once per original slice, reopens fulfillment and allows a new checked issue', async () => {
  const t = await correctionTrial(['3'], 'PCS');
  const original = await StockMovement.findOne({ itemId, direction: 'OUT' }).lean();
  const finance = await person([...correctionGrants, rights.issueCosts, 'inventory.costs.read']);
  t.enroll(finance);
  const values = [];
  for (const [i, cents] of [33, 34, 33].entries()) {
    const command = await t.authorize(['1']);
    const [first, again] = await Promise.all([
      t.run(command, t.checker),
      t.run(command, t.checker),
    ]);
    expect([first.status, again.status].sort()).toEqual([200, 201]);
    expect(first.body).toEqual(again.body);
    expect(JSON.stringify(first.body)).not.toMatch(
      /cost|profit|cents|price|margin|stamp|person|layer|binding/i,
    );
    const copy = { reference: command.reference, revision: 3 };
    for (const action of ['print', 'excel'])
      expect((await t.run({ ...copy, action }).expect(200)).body).toEqual(first.body);
    await t.run({ ...copy, action: 'costs' }).expect(403);
    const report = (await t.run({ ...copy, action: 'costs' }, finance).expect(200)).body.data;
    expect(report).toMatchObject({
      originalCents: 100,
      restoredCents: cents,
      netCents: [67, 33, 0][i],
      reconciled: true,
    });
    values.push((await StockBalance.findOne({ itemId }).orFail()).value);
    expect((await t.detail().expect(200)).body.data.progress).toBe(
      i === 2 ? 'Awaiting delivery' : 'Partially delivered',
    );
    await t.run({ ...command, requestId: randomUUID() }, t.checker).expect(409);
  }
  expect(values).toEqual([173, 207, 240]);
  expect(await StockMovement.findOne({ itemId, direction: 'OUT' }).lean()).toEqual(original);
  const history = (await t.run({ action: 'history' }).expect(200)).body;
  expect(history.data).toHaveLength(9);
  expect(history.remaining[0].quantity).toBe('0');
  await t.run(t.input(['1'])).expect(409);
  const next = await t.prepare(['3']);
  await t.postNote(await t.release(next)).expect(201);
  expect((await t.detail()).body.data.progress).toBe('Fully delivered');
  expect((await StockBalance.findOne({ itemId }).orFail()).value).toBe(140);
});
it('delivery correction preserves historical pack factors across repeated lines, lots and receipt ages', async () => {
  await Item.updateOne({ _id: itemId }, { trackBatch: true });
  const t = await correctionTrial(['1', '1'], 'BOX', 'First lot');
  await Item.updateOne({ _id: itemId }, { unitConversions: [{ unit: 'BOX', baseQuantity: '9' }] });
  await t.run(t.input(['0', '1.5'])).expect(409);
  await t.run(t.input(['0', '2'])).expect(409);
  const command = await t.authorize(['0', '1']);
  const result = (await t.run(command, t.checker).expect(201)).body.data;
  expect(result.lines[0]).toMatchObject({
    factor: '2',
    restore: '2',
    batches: [
      { batch: 'Second lot', quantity: '1' },
      { batch: 'First lot', quantity: '1' },
    ],
  });
  const moves = await StockMovement.find({ itemId, movementType: 'SALE_REVERSAL' }).sort({
    movementNo: 1,
  });
  expect(moves.map((m) => m.totalCost)).toEqual([70, 33]);
  for (const m of moves) {
    const layer = await CostLayer.findById(m.layerCreated).orFail();
    const origin = await CostLayer.findById(layer.createdFromLayerId).orFail();
    expect(layer.receivedAt).toEqual(origin.receivedAt);
    expect(layer.batch).toBe(origin.batch);
    await expect(
      reverse({ movementId: m._id, postedBy: maker.id, idempotencyKey: randomUUID() }),
    ).rejects.toThrow('Delivery reversal is disabled');
  }
  expect((await StockBalance.findOne({ itemId }).orFail()).value).toBe(173);
  expect((await reconcileBalances([warehouseId])).differences).toEqual([]);
});

it('delivery correction rejects conflicting requests, self review, issuer aliases, wildcards, unassigned warehouses and unauthorized copies', async () => {
  const t = await correctionTrial();
  const before = (await snapshotStockState()).slice(2);
  const command = await t.requestFor(),
    other = { ...command, requestId: randomUUID() };
  const replies = await Promise.all([t.run(command), t.run(other)]);
  expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
  const pending = replies.find((r) => r.status === 201)!.body.data;
  expect(pending.reference).toMatch(/^DR-/);
  expect((await t.run(replies[0]!.status === 201 ? command : other).expect(200)).body.data).toEqual(
    pending,
  );
  await t.run({ ...command, reason: 'Different mistake' }).expect(409);
  const alias = await person(correctionGrants),
    admin = await person(['*']);
  t.enroll(alias, t.verified.get(t.operator.id)!.person);
  t.enroll(admin);
  for (const a of [t.requester, t.operator, alias, admin])
    await t.run(t.review(pending.reference), a).expect(403);
  t.enroll(alias, t.verified.get(t.requester.id)!.person);
  await t.run(t.review(pending.reference), alias).expect(403);
  t.sites.set(t.checker.id, [String(new Types.ObjectId())]);
  await t.run({ action: 'history' }, t.checker).expect(404);
  t.sites.set(t.checker.id, [warehouseId]);
  await t.run({ ...t.review(pending.reference), warehouseId }, t.checker).expect(400);
  await t.run(t.posting(pending.reference, 1), t.checker).expect(409);
  const rejected = (await t.run(t.review(pending.reference, 1, 'Rejected'), t.checker).expect(201))
    .body.data;
  expect(rejected.status).toBe('Rejected');
  await t.run(t.posting(pending.reference), t.checker).expect(409);
  expect((await snapshotStockState()).slice(2)).toEqual(before);
  const post = await t.authorize();
  expect(post.reference).not.toBe(pending.reference);
  await t.run(post, t.requester).expect(403);
  await t.run(post, t.checker).expect(201);
  const reader = await person([...pickingPermissions, rights.issued, rights.reversalRead]);
  t.enroll(reader);
  for (const action of ['print', 'excel', 'costs'])
    await t.run({ reference: post.reference, revision: 3, action }, reader).expect(403);
});
it('delivery correction requires fresh authorization, a valid requester session and unchanged grants', async () => {
  const t = await correctionTrial();
  const command = await t.authorize();
  t.advance(900000);
  await t.run(command, t.checker).expect(409);
  await t.run(t.review(command.reference, 2), t.checker).expect(201);
  const next = t.posting(command.reference, 3);
  await t.run(command, t.checker).expect(409);
  t.verified.get(t.requester.id)!.revision++;
  await t.run(next, t.checker).expect(403);
  t.verified.get(t.requester.id)!.revision--;
  await Session.updateMany({ userId: t.requester.id }, { revokedAt: new Date() });
  await t.run(next, t.checker).expect(403);
  await Role.updateOne({ _id: t.checker.role }, { $pull: { permissions: rights.reversalPost } });
  await t.run(next, t.checker).expect(403);
  expect(await StockMovement.countDocuments({ itemId, movementType: 'SALE_REVERSAL' })).toBe(0);
});
it('delivery correction binds the last issued serials to their original site and movement', async () => {
  const t = await correctionTrial(['2'], 'PCS', undefined, true);
  const command = await t.authorize(['1']);
  const last = t.pieces[1]!;
  const issued = await SerialNumber.findById(last._id).orFail();
  await SerialNumber.updateOne({ _id: last._id }, { lastMovementId: new Types.ObjectId() });
  await t.run(command, t.checker).expect(409);
  await SerialNumber.updateOne({ _id: last._id }, { lastMovementId: issued.lastMovementId });
  const restored = (await t.run(command, t.checker).expect(201)).body.data;
  expect(restored.lines[0].serials).toEqual([last.serialNo]);
  const movement = await StockMovement.findOne({ itemId, movementType: 'SALE_REVERSAL' }).orFail();
  expect(
    await SerialNumber.countDocuments({
      lastMovementId: movement._id,
      status: 'IN_STOCK',
      serialNo: last.serialNo,
    }),
  ).toBe(1);
  expect(await SerialNumber.countDocuments({ itemId, status: 'ISSUED' })).toBe(1);
});
it.each(['transfer', 'adjustment', 'reservation', 'count', 'dispatch or financial link'] as const)(
  'delivery correction refuses a later %s even after approval',
  async (kind) => {
    const t = await correctionTrial();
    const command = await t.authorize();
    const common = {
      itemId,
      quantity: '1',
      postedBy: maker.id,
      idempotencyKey: randomUUID(),
      sourceDoc: { type: 'fixture', id: randomUUID(), number: 'F4' },
    };
    if (kind === 'transfer') {
      const destination = await Location.create({
        code: randomUUID().slice(0, 8),
        name: 'Other site',
        type: 'WAREHOUSE',
      });
      await transfer({
        ...common,
        fromLocationId: warehouseId,
        toLocationId: String(destination._id),
      });
    } else if (kind === 'adjustment')
      await postAdjustment({
        ...common,
        locationId: warehouseId,
        direction: 'OUT',
        reason: 'Fictional adjustment',
      });
    else if (kind === 'reservation') await StockBalance.updateOne({ itemId }, { reserved: '1' });
    else if (kind === 'count') {
      const { freezeStockCount } = await import('../src/modules/inventory/count-service.js');
      await freezeStockCount({ itemId, locationId: warehouseId }, maker.id);
    } else t.downstream.add(t.doc.id);
    const before = await snapshotStockState();
    await t.run(command, t.checker).expect(409);
    expect(await snapshotStockState()).toEqual(before);
    await t.run(t.review(command.reference, 2, 'Rejected'), t.checker).expect(201);
  },
);
it('delivery correction blocks an earlier issue after a subsequent shipment', async () => {
  const t = await issueTrial(),
    first = await t.prepare();
  await t.postNote(await t.release(first)).expect(201);
  await t.postNote(await t.release(await t.prepare(['0', '1']))).expect(201);
  const who = await person(correctionGrants);
  t.enroll(who);
  const res = await t
    .action(
      'corrections',
      {
        ...first,
        action: 'preview',
        beforeDispatch: true,
        reason: 'Mistaken issue',
        lines: [
          { line: 1, quantity: '1' },
          { line: 2, quantity: '0' },
        ],
      },
      who,
    )
    .expect(409);
  expect(res.body.error.message).toContain('later delivery');
});

it.each(['issue', 'correction'] as const)(
  'rolls back %s when a separate role update withdraws posting rights during the transaction',
  async (kind) => {
    // Interrupt just after the final audit insert, before the last authorization read.
    const prepare = async () => {
      if (kind === 'correction') {
        const t = await correctionTrial();
        const command = await t.authorize();
        return {
          role: t.checker.role,
          grant: rights.reversalPost,
          action: 'delivery_reversal.posted',
          run: () => t.run(command, t.checker),
        };
      }
      const t = await issueTrial();
      const command = await t.release(await t.prepare());
      return {
        role: t.operator.role,
        grant: rights.issue,
        action: 'sales_delivery.post',
        run: () => t.postNote(command),
      };
    };
    const op = await prepare();
    const snapshot = async () => [
      ...(await snapshotStockState()),
      ...(await Promise.all(
        [
          'sales_review_events',
          'delivery_draft_revisions',
          'posted_deliveries',
          'sales_orders',
        ].map((name) => mongoose.connection.db!.collection(name).find().sort({ _id: 1 }).toArray()),
      )),
    ];
    const before = await snapshot();
    const original = AuditLog.create.bind(AuditLog);
    let withdrawals = 0;
    const race = vi.spyOn(AuditLog, 'create').mockImplementation((async (
      ...args: Parameters<typeof original>
    ) => {
      const saved = await original(...args);
      const docs: unknown = args[0];
      if (Array.isArray(docs) && docs[0]?.action === op.action) {
        const result = await Role.updateOne({ _id: op.role }, { $pull: { permissions: op.grant } });
        withdrawals += result.modifiedCount;
      }
      return saved;
    }) as typeof original);
    try {
      await op.run().expect(403);
    } finally {
      race.mockRestore();
    }
    expect(withdrawals).toBe(1);
    await op.run().expect(403);
    expect(await snapshot()).toEqual(before);
  },
);

it('delivery correction restores an encrypted fictional backup with complete posting and audit links after rollback', async () => {
  const t = await correctionTrial();
  const post = await t.authorize();
  const before = await snapshotStockState();
  const original = AuditLog.create.bind(AuditLog);
  let seen = 0;
  const failure = vi.spyOn(AuditLog, 'create').mockImplementation((async (
    ...args: Parameters<typeof original>
  ) => {
    if (++seen === 4) throw new Error('Final audit interrupted');
    return original(...args);
  }) as typeof original);
  try {
    await t.run(post, t.checker).expect(500);
  } finally {
    failure.mockRestore();
  }
  expect(seen).toBe(4);
  expect(await snapshotStockState()).toEqual(before);
  expect((await t.detail()).body.data.progress).toBe('Fully delivered');
  expect((await t.run({ action: 'history' })).body.data.at(-1).status).toBe('Approved');
  const restored = (await t.run(post, t.checker).expect(201)).body.data;
  const target = await restoreArchive();
  await verifyArchive(target, 240, '5');
  const events = await target
    .collection('sales_review_events')
    .find({ kind: 'delivery-correction', warehouseId })
    .sort({ sequence: 1 })
    .toArray();
  expect(events.map((e) => e.record.status)).toEqual(['Pending', 'Approved', 'Posted']);
  expect(events[2]!.record).toEqual(restored);
  const source = events[2]!._id;
  const records = await target
    .collection('stock_movements')
    .find({ 'sourceDoc.id': source })
    .toArray();
  expect(records).toHaveLength(3);
  expect(records.reduce((n, m) => n + m.totalCost, 0)).toBe(170);
  expect(
    await target
      .collection('posting_requests')
      .countDocuments({ movementIds: { $all: records.map((m) => m._id) } }),
  ).toBe(1);
  expect(
    await target
      .collection('audit_logs')
      .countDocuments({ entityId: source, action: 'delivery_reversal.posted' }),
  ).toBe(1);
});
it('delivery correction serializes independent processes racing different commands for one approval', async () => {
  const t = await correctionTrial();
  const post = await t.authorize();
  const now = (await t.run({ action: 'history' })).body.data.at(-1).at;
  const worker = fork(new URL('./issue-worker.mjs', import.meta.url), [], {
    execArgv: ['--import', 'tsx'],
    silent: true,
  });
  const message = () =>
    Promise.race([once(worker, 'message').then(([v]) => v), once(worker, 'exit').then(() => -1)]);
  try {
    const ready = message();
    worker.send({
      uri: inject('mongoUri'),
      dbName: mongoose.connection.db!.databaseName,
      people: Object.fromEntries(t.verified),
      sites: Object.fromEntries(t.sites),
      actor: t.checker.token,
      path: url + '/deliveries/' + t.doc.id + '/corrections',
      body: { ...t.note, ...post, requestId: randomUUID() },
      now,
    });
    expect(await ready).toBe('ready');
    const response = message();
    worker.send('post');
    const [local, remote] = await Promise.all([t.run(post, t.checker), response]);
    expect([local.status, remote].sort()).toEqual([201, 409]);
    expect((await StockBalance.findOne({ itemId }).orFail()).value).toBe(240);
    expect(await StockMovement.countDocuments({ itemId, movementType: 'SALE_REVERSAL' })).toBe(3);
    expect((await reconcileBalances([warehouseId])).differences).toEqual([]);
  } finally {
    if (worker.connected) worker.disconnect();
  }
});
it('delivery correction verifies a fractional cross-lot tail and rejects altered evidence', async () => {
  await Item.updateOne({ _id: itemId }, { trackBatch: true });
  const t = await correctionTrial(['3.375'], 'PCS', 'First lot', false, ['4']);
  const input = await t.authorize(['0.5']);
  const first = (await t.run(input, t.checker).expect(201)).body.data;
  expect(first.lines[0].batches).toEqual([
    { batch: 'Second lot', quantity: '0.375' },
    { batch: 'First lot', quantity: '0.125' },
  ]);
  expect((await StockBalance.findOne({ itemId }).orFail()).value).toBe(144);
  const next = await t.authorize(['2.875']);
  await CostLayer.updateMany({ itemId }, { batch: 'Changed' });
  await t.run(next, t.checker).expect(409);
  expect(await StockMovement.countDocuments({ itemId, movementType: 'SALE_REVERSAL' })).toBe(2);
});

it('delivery correction invalidates the reviewer login after rotation and refuses substituted display evidence', async () => {
  const t = await correctionTrial();
  const post = await t.authorize();
  await Session.updateMany({ userId: t.checker.id }, { revokedAt: new Date() });
  const replacement = {
    ...t.checker,
    token: 'Bearer ' + (await fixtureAccessToken(new Types.ObjectId(t.checker.id), 900)),
  };
  await t.run(post, replacement).expect(403);
  t.advance(900000);
  await t.run(t.review(post.reference, 2), replacement).expect(201);
  const revised = t.posting(post.reference, 3);
  const db = mongoose.connection.db!;
  await db
    .collection('sales_review_events')
    .updateOne(
      { 'record.reference': post.reference, 'record.revision': 3 },
      { $set: { 'record.lines.0.restore': '100' } },
    );
  await t.run(revised, replacement).expect(409);
  expect(await StockMovement.countDocuments({ itemId, movementType: 'SALE_REVERSAL' })).toBe(0);
});

const returnRights = [
  ...pickingPermissions,
  rights.issued,
  rights.returnRead,
  rights.returnRequest,
  rights.returnReceive,
  rights.returnInspect,
  rights.returnReview,
  rights.returnPost,
  rights.returnPrint,
  rights.returnExport,
];
async function returnTrial(...options: Parameters<typeof correctionTrial>) {
  const t = await correctionTrial(...options),
    clerk = await person(returnRights),
    judge = await person([
      ...returnRights,
      rights.issueCosts,
      rights.returnCosts,
      'inventory.costs.read',
    ]);
  t.enroll(clerk);
  t.enroll(judge);
  const run = (command: object, who = clerk) => t.action('returns', { ...t.note, ...command }, who);
  const history = async () => (await run({ action: 'history' }).expect(200)).body;
  const handover = () => attestHandover(t.note.number);
  const requestFor = async (quantity = '1', destination = warehouseId, row = 1) => ({
    action: 'request',
    destination,
    reason: 'Goods returned intact',
    lines: [{ row, quantity }],
    binding: (await history()).binding,
    requestId: randomUUID(),
  });
  const receive = (reference: string, quantity = '1', row = 1) => ({
    action: 'receive',
    reference,
    revision: 1,
    counts: [{ row, quantity }],
    discrepancy: null,
    requestId: randomUUID(),
  });
  const inspect = (reference: string, restock = '1', row = 1) => ({
    action: 'inspect',
    reference,
    revision: 2,
    lines: [{ row, restock, quarantine: '0', damaged: '0' }],
    inspection: 'Seals checked',
    requestId: randomUUID(),
  });
  const review = (reference: string, revision = 3) => ({
    action: 'review',
    reference,
    revision,
    decision: 'Approved',
    reason: 'Physical inspection witnessed',
    requestId: randomUUID(),
  });
  const post = (reference: string, revision = 4) => ({
    action: 'post',
    reference,
    revision,
    requestId: randomUUID(),
  });
  const prepareReturn = async (quantity = '1', destination = warehouseId, row = 1) => {
    const { reference } = (await run(await requestFor(quantity, destination, row)).expect(201)).body
      .data;
    await run(receive(reference, quantity, row)).expect(201);
    await run(inspect(reference, quantity, row)).expect(201);
    await run(review(reference), judge).expect(201);
    return post(reference);
  };
  return {
    ...t,
    clerk,
    judge,
    ret: run,
    handover,
    returnHistory: history,
    claim: requestFor,
    receive,
    inspect,
    decide: review,
    returnPost: post,
    prepareReturn,
  };
}
const simWriter = [
  ...simulationAccess,
  rights.simulationCreate,
  rights.simulationEdit,
  rights.simulationWithdraw,
];
async function draftTrial(issued = ['1'], unit = 'PCS', ordered = issued, attest = true) {
  const t = await returnTrial(issued, unit, undefined, false, ordered);
  await Role.updateOne({ _id: maker.role }, { $addToSet: { permissions: { $each: simWriter } } });
  const inspector = await person([...simulationAccess, rights.simulationReview]);
  t.enroll(inspector);
  const id = t.doc.id;
  if (attest) await t.handover();
  const issue = await issueTable(mongoose.connection.db!).findOne({ orderId: id });
  const supply = {
    orderId: id,
    customerId,
    warehouseId,
    supplyId: randomUUID(),
    version: 1,
    domestic: true,
    partiesVerified: true,
    singleSupply: true,
    earlierEventsExcluded: true,
    historyComplete: true,
    at: issue!.note.postedAt,
    deliveries: [t.note.number],
  };
  const external = { orderId: id, customerId, warehouseId, firstPaymentAt: null, claims: [] };
  t.supplies.set(id, supply);
  t.histories.set(id, external);
  const path = '/simulations/prepare/' + id;
  const inspect = (ref: string) => '/simulations/review/' + ref;
  const view = async (): Promise<Simulation> =>
    (await t.read(maker.token, path).expect(200)).body.data;
  const review = async (ref: string): Promise<Simulation> =>
    (await t.read(inspector.token, inspect(ref)).expect(200)).body.data;
  const saveCmd = (v: Simulation, quantities: string[], edit = false) => ({
    action: edit ? 'edit' : 'create',
    requestId: randomUUID(),
    binding: v.binding,
    quantities,
    ...(edit && { reference: v.current!.reference, revision: v.current!.revision }),
  });
  const act = (v: Simulation, action = 'approve') => ({
    action,
    requestId: randomUUID(),
    binding: v.binding,
    reference: v.current!.reference,
    revision: v.current!.revision,
    reason: 'Verified example',
  });
  const write = (cmd: object, who = maker) => t.post(who, path, cmd);
  const judgeDraft = (cmd: ReturnType<typeof act>, who = inspector) =>
    t.post(who, inspect(cmd.reference), cmd);
  const create = async (q = ['1']): Promise<Simulation> =>
    (await write(saveCmd(await view(), q)).expect(201)).body.data;
  const approve = async (draft: Simulation): Promise<Simulation> =>
    (await judgeDraft(act(await review(draft.current!.reference))).expect(201)).body.data;
  return {
    ...t,
    inspector,
    supply,
    external,
    inspect,
    path,
    view,
    review,
    saveCmd,
    act,
    write,
    judgeDraft,
    create,
    approve,
  };
}
it('invoice simulation reconciles successive exact portions, preserving stock, orders, fiscal boundaries and original prices', async () => {
  const t = await draftTrial();
  const untouched = async () =>
    (await allRecords()).filter(
      ([n]) => !['sales_review_events', 'audit_logs'].includes(String(n)),
    );
  await Item.updateOne({ _id: itemId }, { unitConversions: [{ unit: 'BOX', baseQuantity: '99' }] });
  const before = await untouched();
  const totals = [];
  for (const amount of ['0.33', '0.33', '0.34']) {
    const saved = await t.create([amount]);
    expect(saved.current).toMatchObject({
      status: 'Pending',
      revision: 1,
      reference: expect.stringMatching(/^SIM-[A-F0-9]{24}$/),
    });
    expect(saved.canIssue).toBe(false);
    expect(saved.actions).not.toContain('create');
    const reviewed = await t.approve(saved);
    expect(reviewed.approval).toBe('Current');
    const { netCents, taxCents, grossCents } = reviewed.current!.totals;
    totals.push([netCents, taxCents, grossCents]);
  }
  expect(totals).toEqual([
    [33, 5, 38],
    [33, 6, 39],
    [34, 5, 39],
  ]);
  const final = await t.view();
  expect(final.history).toHaveLength(6);
  expect(final.lines[0]!.prior).toMatchObject({
    netCents: 100,
    taxCents: 16,
    grossCents: 116,
    base: '1',
  });
  expect(final.lines[0]!.remaining.grossCents).toBe(0);
  expect(final.actions).not.toContain('create');
  await t.write(t.saveCmd(final, ['1'])).expect(409);
  expect(await untouched()).toEqual(before);
  expect(
    await AuditLog.countDocuments({ entityType: 'invoice_simulation', entityId: t.doc.id }),
  ).toBe(6);
  expect(JSON.stringify(final)).not.toMatch(
    /cost|profit|person|stamp|fingerprint|layer|margin|threshold|sessionId|supplyId/i,
  );
}, 30000);
it('invoice simulation respects partial handover, original packs, separate rows and zero selections', async () => {
  const t = await draftTrial(['1', '0'], 'BOX', ['1', '1']);
  await Item.updateOne({ _id: itemId }, { unitConversions: [{ unit: 'BOX', baseQuantity: '99' }] });
  const state = await t.view();
  expect(state.holds).toEqual([]);
  expect(state.lines[0]!.available).toMatchObject({ base: '2', quantity: '1', grossCents: 116 });
  expect(state.lines[1]!.available.base).toBe('0');
  for (const quantities of [['1', '0'], ['2', '2'], ['3', '0'], ['2']])
    await t.write(t.saveCmd(state, quantities)).expect(409);
  await t.write({ ...t.saveCmd(state, ['2', '0']), grossCents: 1 }).expect(400);
  const reviewed = await t.approve(await t.create(['2', '0']));
  expect(reviewed.current!.totals).toEqual({ netCents: 100, taxCents: 16, grossCents: 116 });
  expect((await t.view()).lines[1]!.remaining.grossCents).toBe(116);
}, 30000);
it('invoice simulation serializes retries, competing allocations, stale edits and delayed independent decisions', async () => {
  const t = await draftTrial(['2']);
  const initial = await t.view();
  const cmd = t.saveCmd(initial, ['1']);
  const replies = await Promise.all([t.write(cmd), t.write(cmd)]);
  expect(replies.map((r) => r.status).sort()).toEqual([200, 201]);
  expect(replies[0]!.body.data.current.reference).toBe(replies[1]!.body.data.current.reference);
  await t.write({ ...cmd, quantities: ['2'] }).expect(409);
  await t.write({ ...cmd, requestId: randomUUID() }).expect(409);
  const v = await t.view();
  expect(v.lines[0]!.unclaimed).toMatchObject({ base: '1', netCents: 100, grossCents: 116 });
  expect(v.lines[0]!.available.base).toBe('2');
  const delayed = t.act(await t.review(v.current!.reference));
  const edited = await Promise.all([
    t.write(t.saveCmd(v, ['2'], true)),
    t.write(t.saveCmd(v, ['0.5'], true)),
  ]);
  expect(edited.map((r) => r.status).sort()).toEqual([201, 409]);
  await t.judgeDraft(delayed).expect(409);
  const newer = await t.view();
  expect(newer.history).toHaveLength(2);
  const rejected = t.act(await t.review(newer.current!.reference), 'reject');
  await t.judgeDraft(rejected).expect(201);
  const freed = await t.view();
  expect(freed.current).toBeNull();
  expect(freed.lines[0]!.available.base).toBe('2');
  const race = await Promise.all([
    t.write(t.saveCmd(freed, ['2'])),
    t.write(t.saveCmd(freed, ['2'])),
  ]);
  expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
  const next = await t.view();
  await t.write(t.act(next, 'withdraw')).expect(201);
  expect((await t.view()).history.map((e) => e.status)).toEqual([
    'Pending',
    'Pending',
    'Rejected',
    'Pending',
    'Withdrawn',
  ]);
}, 30000);

it('invoice simulation enforces independent people, named sites, creator access and exact grants even for admins', async () => {
  const t = await draftTrial();
  const saved = await t.create();
  const path = t.inspect(saved.current!.reference);
  const approved = t.act(await t.review(saved.current!.reference));
  await t.read(t.inspector.token, t.path).expect(404);
  await Role.updateOne(
    { _id: maker.role },
    { $addToSet: { permissions: rights.simulationReview } },
  );
  await t.read(maker.token, path).expect(403);
  const alias = await person([...simulationAccess, rights.simulationReview]);
  t.enroll(alias, t.verified.get(maker.id)!.person);
  await t.judgeDraft(approved, alias).expect(403);
  const star = await person(['*', 'sales.*', 'sales.orders.simulations.*']);
  t.enroll(star);
  await t.read(star.token, path).expect(403);
  t.sites.set(t.inspector.id, 'all');
  await t.read(t.inspector.token, path).expect(403);
  t.sites.set(t.inspector.id, [String(new Types.ObjectId())]);
  await t.read(t.inspector.token, path).expect(404);
  t.sites.set(t.inspector.id, [warehouseId]);
  await Role.updateOne(
    { _id: t.inspector.role },
    { $pull: { permissions: rights.simulationReview } },
  );
  await t.judgeDraft(approved).expect(403);
  await Session.updateMany({ userId: maker.id }, { revokedAt: new Date() });
  await t.read(maker.token, t.path).expect(401);
}, 30000);
it('invoice simulation rechecks external history, timing, original decision, customer and changed rate without repricing', async () => {
  const t = await draftTrial();
  const valid = await t.view();
  const cmd = t.saveCmd(valid, ['1']);
  t.supplies.delete(t.doc.id);
  expect((await t.view()).holds).toContain('supply');
  await t.write(cmd).expect(409);
  t.supplies.set(t.doc.id, { ...t.supply, earlierEventsExcluded: false });
  expect((await t.view()).holds).toContain('supply');
  t.supplies.set(t.doc.id, t.supply);
  t.histories.delete(t.doc.id);
  expect((await t.view()).holds).toContain('missing');
  const at = t.supply.at;
  t.histories.set(t.doc.id, {
    ...t.external,
    firstPaymentAt: at,
    claims: [
      { reference: 'a', at, state: 'issued' },
      { reference: 'A', at, state: 'unknown' },
    ],
  });
  const held = await t.view();
  expect(held.holds).toEqual(
    expect.arrayContaining(['previous', 'payment', 'duplicate', 'uncertain']),
  );
  expect(held.actions).toEqual([]);
  t.histories.set(t.doc.id, t.external);
  const saved = await t.create();
  const reviewed = await t.approve(saved);
  expect(reviewed.approval).toBe('Current');
  t.advance(900000);
  const expired = await t.review(reviewed.current!.reference);
  expect(expired.approval).toBe('Expired');
  expect(expired.actions).toContain('approve');
  await t.judgeDraft(t.act(expired)).expect(201);
  t.changeRate();
  const stale = await t.view();
  expect(stale.approval).toBe('Invalidated');
  expect(stale.holds).toContain('tax');
  expect(stale.current!.totals.grossCents).toBe(116);
  await customerCollection().updateOne(
    { _id: new Types.ObjectId(customerId) },
    { $set: { isActive: false } },
  );
  expect((await t.view()).holds).toContain('buyer');
}, 30000);
it('invoice simulation preserves handover, pending correction and return holds, including approval after a new claim', async () => {
  const t = await draftTrial(['2'], 'PCS', ['2'], false);
  expect((await t.view()).holds).toContain('custody');
  const change = await t.authorize(['1']);
  expect((await t.view()).holds).toContain('correction');
  await t.run(change, t.checker).expect(201);
  await t.handover();
  t.supplies.set(t.doc.id, {
    ...t.supply,
    at: (await mongoose.connection.db!.collection('sales_review_events').findOne({
      kind: 'customer-handover',
      deliveryId: (await issueTable(mongoose.connection.db!).findOne({ orderId: t.doc.id }))!._id,
    }))!.at,
  });
  const view = await t.view();
  expect(view.lines[0]!.available.base).toBe('1');
  await t.write(t.saveCmd(view, ['2'])).expect(409);
  const next = await t.create();
  const decision = t.act(await t.review(next.current!.reference));
  await t.ret(await t.claim()).expect(201);
  await t.judgeDraft(decision).expect(409);
  const held = await t.view();
  expect(held.holds).toContain('returns');
  expect(held.actions).toEqual(['withdraw']);
  await t.write(t.act(held, 'withdraw')).expect(201);
}, 30000);
it('invoice simulation rolls back on final reviewer permission withdrawal and on audit failure', async () => {
  const t = await draftTrial();
  const saved = await t.create();
  const cmd = t.act(await t.review(saved.current!.reference));
  const snapshot = async () =>
    Promise.all([
      mongoose.connection.db!.collection('sales_review_events').find().sort({ _id: 1 }).toArray(),
      AuditLog.find({ entityType: 'invoice_simulation' }).lean(),
      snapshotStockState(),
    ]);
  const before = await snapshot();
  const original = AuditLog.create.bind(AuditLog);
  let changed = 0;
  const race = vi.spyOn(AuditLog, 'create').mockImplementation((async (
    ...args: Parameters<typeof original>
  ) => {
    const result = await original(...args);
    changed += (
      await Role.updateOne(
        { _id: t.inspector.role },
        { $pull: { permissions: rights.simulationReview } },
      )
    ).modifiedCount;
    return result;
  }) as typeof original);
  try {
    await t.judgeDraft(cmd).expect(403);
  } finally {
    race.mockRestore();
  }
  expect(changed).toBe(1);
  expect(await snapshot()).toEqual(before);
  const edit = t.saveCmd(saved, ['0.25'], true);
  const fail = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('Simulated failure'));
  try {
    await t.write(edit).expect(500);
  } finally {
    fail.mockRestore();
  }
  expect(await snapshot()).toEqual(before);
  await t.write(edit).expect(201);
}, 30000);
it('invoice simulation revalidates the preparer, rejects corrupted history and withholds stale decisions', async () => {
  const t = await draftTrial();
  const saved = await t.create();
  const reference = saved.current!.reference;
  const decision = t.act(await t.review(reference));
  await Role.updateOne({ _id: maker.role }, { $pull: { permissions: rights.simulationCreate } });
  await t.judgeDraft(decision).expect(409);
  expect((await t.review(reference)).actions).not.toContain('approve');
  const result = await mongoose.connection
    .db!.collection('sales_review_events')
    .updateOne(
      { kind: 'invoice-simulation', orderId: t.doc.id },
      { $set: { 'record.totals.netCents': 900 } },
    );
  expect(result.modifiedCount).toBe(1);
  await t.read(maker.token, t.path).expect(409);
}, 30000);

const sealRights = [...simulationAccess, rights.simulationReview, rights.finalReview];
async function preparationTrial(portion = '1', additional: string[] = []) {
  const t = await draftTrial();
  const judge = await person([...sealRights, ...additional]);
  t.enroll(judge);
  const saved = await t.create([portion]);
  const ref = saved.current!.reference;
  const read = async (a = judge): Promise<Simulation> =>
    (await t.read(a.token, t.inspect(ref)).expect(200)).body.data;
  const prior = await read();
  await t.approve(saved);
  const checked = await read();
  const cmd = t.act(checked, 'prepare');
  const post = (body: object = cmd, a = judge) => t.post(a, t.inspect(ref), body);
  return {
    ...t,
    returnJudge: t.judge,
    judge,
    ref,
    readFinal: read,
    prior,
    checked,
    cmd,
    seal: post,
  };
}
const docRights = [rights.document, rights.print, rights.documentPrint];
async function documentTrial(extra: string[] = []) {
  const t = await preparationTrial('0.5', [...docRights, ...extra]);
  const evidence = {
    orderId: t.doc.id,
    warehouseId,
    customerId,
    version: 1,
    seller: { name: 'Example seller', address: 'Example Road', marker: 'MOCK-SELLER-111' },
    buyer: { name: t.doc.customer.name, address: 'Example Street', marker: 'MOCK-BUYER-222' },
  };
  t.parties.set(t.doc.id, evidence);
  await t.seal().expect(409);
  const ready = (await t.seal(t.act(await t.readFinal(), 'prepare')).expect(201)).body
    .data as Simulation;
  expect(ready.document).toMatchObject({ available: true, record: null });
  const command = (v: Simulation, action = 'document') => ({
    requestId: randomUUID(),
    action,
    reference: v.current!.reference,
    revision: v.current!.revision,
    preparation: v.readiness!.records[0]!.preparation,
    binding: v.binding,
  });
  const send = async (v = ready, action = 'document'): Promise<Simulation> =>
    (await t.seal(command(v, action)).expect(201)).body.data;
  const journal = () =>
    mongoose.connection
      .db!.collection('sales_review_events')
      .find({ kind: 'invoice-document', orderId: t.doc.id })
      .sort({ sequence: 1 })
      .toArray();
  const initial = await mongoose.connection
    .db!.collection('sales_review_events')
    .countDocuments({ kind: 'invoice-document', action: 'document' });
  const slot = (offset: number) => String(initial + offset).padStart(8, '0');
  return { ...t, evidence, ready, command, send, journal, slot };
}
async function finishInSeparateHost(
  t: Awaited<ReturnType<typeof documentTrial>>,
  body: object,
  actor = t.judge,
  shutdownBeforeCommit = false,
) {
  const worker = fork(new URL('./issue-worker.mjs', import.meta.url), [], {
    execArgv: ['--import', 'tsx'],
    silent: true,
  });
  const exited = once(worker, 'exit');
  const next = () =>
    Promise.race([once(worker, 'message').then(([value]) => value), exited.then(() => -1)]);
  try {
    const ready = next();
    worker.send({
      uri: inject('mongoUri'),
      dbName: mongoose.connection.db!.databaseName,
      people: Object.fromEntries(t.verified),
      sites: Object.fromEntries(t.sites),
      actor: actor.token,
      path: url + t.inspect(t.ref),
      body,
      now: t.ready.checkedAt,
      commercial: {
        shutdownBeforeCommit,
        customerId,
        orderId: t.doc.id,
        tax: schedule(t.draft),
        history: t.external,
        supply: t.supply,
        parties: t.evidence,
      },
    });
    expect(await ready).toBe('ready');
    const status = next();
    worker.send('post');
    if (shutdownBeforeCommit) {
      expect(await status).toBe(-1);
      expect((await exited)[0]).toBe(17);
      return;
    }
    expect(await status).toBe(201);
    expect((await exited)[0]).toBe(0);
  } finally {
    if (worker.connected) worker.disconnect();
  }
}

it('recovers a committed fictional copy after the original HTTP host exits without handing back the document', async () => {
  const t = await documentTrial();
  const request = t.command(t.ready);
  await finishInSeparateHost(t, request);
  const restored = await t.readFinal();
  expect(restored.document?.history.map((h) => h.state)).toEqual(['pending']);
  expect(restored.document?.record?.reference).toBe('MOCK-DOC-' + t.slot(1));
  expect((await t.seal(request).expect(200)).body.data.document).toEqual(restored.document);
  expect(await t.journal()).toHaveLength(1);
  t.customerScope.set(t.judge.id, []);
  await t.seal(request).expect(404);
  expect(await t.journal()).toHaveLength(1);
}, 30000);

it('fictional document preserves the approved partial, reconciles the mock and leaves business records unchanged', async () => {
  const t = await documentTrial();
  const other = async () =>
    (await allRecords()).filter(
      ([n]) => !['sales_review_events', 'audit_logs'].includes(String(n)),
    );
  const before = await other();
  const saved = await packets(t.doc.id);
  const view = await t.send();
  const d = view.document!.record!;
  expect(d).toMatchObject({
    reference: 'MOCK-DOC-' + t.slot(1),
    preparation: t.ready.readiness!.records[0]!.preparation,
    order: t.doc.number,
    deliveries: t.supply.deliveries,
    seller: t.evidence.seller,
    buyer: t.evidence.buyer,
    lines: [{ quantity: '0.5', unitCents: 100, netCents: 50, taxCents: 8, grossCents: 58 }],
    grossCents: 58,
  });
  const payload = mockPayload(d);
  expect(view.document!.payload).toBe(payload.identity);
  expect(JSON.stringify(view)).not.toMatch(
    /cost|margin|profit|sessionId|supplyId|person|fingerprint|floorBps|auditId|stamp|fiscalId|invoiceNumber/i,
  );
  const checked = await t.send(view, 'mock');
  expect(checked.document!.history.at(-1)).toMatchObject({
    state: 'matched',
    receipt: 'MOCK-ACK-' + t.slot(1),
  });
  await t.seal(t.command(checked, 'mock')).expect(409);
  const printed = await t.send(checked, 'preview');
  expect(printed.canIssue).toBe(false);
  expect(printed.document!.record).toEqual(d);
  expect((await t.journal())[0]!.payload).toEqual(payload);
  expect(await packets(t.doc.id)).toEqual(saved);
  expect(await other()).toEqual(before);
  expect(
    await AuditLog.countDocuments({ entityType: 'invoice_document', entityId: t.doc.id }),
  ).toBe(3);
}, 30000);
it('fictional document serializes competing preparation, recognizes a lost reply and preserves failed or cancelled slots', async () => {
  const t = await documentTrial();
  const first = t.command(t.ready);
  const second = t.command(t.ready);
  const race = await Promise.all([t.seal(first), t.seal(second)]);
  expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
  const won = race[0].status === 201 ? first : second;
  await t.seal(won).expect(200);
  const view = await t.readFinal();
  await t.seal({ ...won, action: 'preview' }).expect(409);
  expect(await t.journal()).toHaveLength(1);
  t.mock.respond = ({ payload }) => ({
    ...localMatch(payload),
    result: 'cancelled',
    receipt: null,
  });
  expect((await t.send(view, 'mock')).document!.history.at(-1)?.state).toBe('cancelled');
  const later = await t.approve(await t.create(['0.5']));
  const path = t.inspect(later.current!.reference);
  const next = (await t.read(t.judge.token, path).expect(200)).body.data as Simulation;
  const prepared = (await t.post(t.judge, path, t.act(next, 'prepare')).expect(201)).body.data;
  const doc = (await t.post(t.judge, path, t.command(prepared)).expect(201)).body.data;
  expect(doc.document.record.reference).toBe('MOCK-DOC-' + t.slot(2));
  t.mock.respond = ({ payload }) => ({ ...localMatch(payload), result: 'rejected', receipt: null });
  const rejected = (await t.post(t.judge, path, t.command(doc, 'mock')).expect(201)).body.data;
  expect(rejected.document.history.at(-1).state).toBe('rejected');
  await t.post(t.judge, path, t.command(rejected, 'mock')).expect(409);
}, 30000);
it('fictional document refuses to credit a mock receipt twice across distinct partials', async () => {
  const t = await documentTrial();
  const first = await t.send(await t.send(), 'mock');
  const receipt = first.document!.history.at(-1)!.receipt;
  expect(receipt).toBe('MOCK-ACK-' + t.slot(1));
  const later = await t.approve(await t.create(['0.5']));
  const path = t.inspect(later.current!.reference);
  const next = (await t.read(t.judge.token, path).expect(200)).body.data as Simulation;
  const prepared = (await t.post(t.judge, path, t.act(next, 'prepare')).expect(201)).body.data;
  const doc = (await t.post(t.judge, path, t.command(prepared)).expect(201)).body.data;
  t.mock.respond = ({ payload }) => ({ ...localMatch(payload), receipt });
  const checked = (await t.post(t.judge, path, t.command(doc, 'mock')).expect(201)).body.data;
  expect(checked.document.history.at(-1)).toMatchObject({ state: 'conflict', receipt: null });
  expect((await t.readFinal()).document!.history.at(-1)).toMatchObject({
    state: 'matched',
    receipt,
  });
  expect((await t.view()).lines[0]!.remaining.grossCents).toBe(0);
  const operator = await workspaceOperator(t);
  const problems = (await operator.run({ task: 'unmatched' }).expect(200)).body;
  expect(problems.total).toBe(1);
  expect(problems.data[0]).toMatchObject({
    acknowledgement: 'conflict',
    flags: expect.arrayContaining(['blocked', 'discrepancy']),
  });
}, 30000);
it('fictional document requires reconciliation after interruption and only accepts a matching delayed acknowledgement once', async () => {
  const t = await documentTrial();
  const view = await t.send();
  const modes: string[] = [];
  t.mock.respond = ({ mode, payload }) => {
    modes.push(mode);
    if (mode === 'check') throw Error('interrupted');
    return localMatch(payload);
  };
  const cmd = t.command(view, 'mock');
  const waiting = (await t.seal(cmd).expect(201)).body.data as Simulation;
  expect(waiting.document!.history.at(-1)?.state).toBe('uncertain');
  await t.seal(cmd).expect(200);
  await t.seal(t.command(view, 'mock')).expect(409);
  const late = t.command(waiting, 'mock');
  const replies = await Promise.all([t.seal(late), t.seal(late)]);
  expect(replies.map((r) => r.status).sort()).toEqual([200, 201]);
  expect(modes).toEqual(['check', 'reconcile']);
  expect((await t.readFinal()).document!.history.map((h) => h.state)).toEqual([
    'pending',
    'uncertain',
    'matched',
  ]);
}, 30000);
it('fictional document permits one retry on verified non-receipt, then freezes conflicting evidence', async () => {
  const t = await documentTrial();
  const view = await t.send();
  t.mock.respond = () => null;
  const waiting = await t.send(view, 'mock');
  t.mock.respond = ({ payload }) => ({ ...localMatch(payload), result: 'not-sent', receipt: null });
  const clear = await t.send(waiting, 'mock');
  expect(clear.document!.history.at(-1)?.state).toBe('retryable');
  t.mock.respond = ({ payload }) => ({ ...localMatch(payload), grossCents: 59 });
  const conflict = await t.send(clear, 'mock');
  expect(conflict.document!.history.at(-1)).toMatchObject({ state: 'conflict', receipt: null });
  await t.seal(t.command(conflict, 'mock')).expect(409);
}, 30000);
it('fictional document requires private parties, warehouse, explicit grants, separate people and unexpired evidence', async () => {
  const t = await documentTrial();
  const cmd = t.command(t.ready);
  expect((await t.review(t.ref)).document).toBeUndefined();
  expect((await t.view()).document).toBeUndefined();
  for (const who of [
    await person([...sealRights, '*']),
    await person([...sealRights, ...docRights]),
  ]) {
    t.enroll(who, t.verified.get(maker.id)!.person);
    await t.seal(cmd, who).expect(403);
  }
  const star = await person([...sealRights, '*']);
  t.enroll(star);
  await t.seal(cmd, star).expect(403);
  await t.seal({ ...cmd, amount: 1 }).expect(400);
  t.sites.set(t.judge.id, [String(new Types.ObjectId())]);
  await t.seal(cmd).expect(404);
  t.sites.set(t.judge.id, [warehouseId]);
  t.parties.delete(t.doc.id);
  expect((await t.readFinal()).document?.hold).toBe('parties');
  await t.seal(cmd).expect(409);
  t.parties.set(t.doc.id, t.evidence);
  const view = await t.send();
  const viewer = await person([...sealRights, rights.document, rights.documentPrint]);
  t.enroll(viewer);
  await t.seal(t.command(view, 'preview'), viewer).expect(403);
  t.parties.set(t.doc.id, { ...t.evidence, version: 2 });
  expect((await t.readFinal()).document?.hold).toBe('changed');
  await t.seal(t.command(view, 'mock')).expect(409);
  t.parties.set(t.doc.id, t.evidence);
  t.advance(900000);
  await t.seal(t.command(view, 'preview')).expect(409);
  await Session.updateMany({ userId: t.judge.id }, { revokedAt: new Date() });
  await t.seal(cmd).expect(401);
}, 30000);
it('fictional document rolls back number and evidence on failed audit or simultaneous grant withdrawal', async () => {
  const t = await documentTrial();
  const cmd = t.command(t.ready);
  const original = AuditLog.create.bind(AuditLog);
  const fail = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('interrupted'));
  try {
    await t.seal(cmd).expect(500);
  } finally {
    fail.mockRestore();
  }
  expect(await t.journal()).toHaveLength(0);
  const other = await person([...sealRights, ...docRights]);
  t.enroll(other);
  const independent = t.command(await t.readFinal(other));
  const race = vi.spyOn(AuditLog, 'create').mockImplementation((async (
    ...args: Parameters<typeof original>
  ) => {
    const result = await original(...args);
    await Role.updateOne({ _id: other.role }, { $pull: { permissions: rights.document } });
    return result;
  }) as typeof original);
  try {
    await t.seal(independent, other).expect(403);
  } finally {
    race.mockRestore();
  }
  expect(await t.journal()).toHaveLength(0);
  expect(
    await AuditLog.countDocuments({ entityType: 'invoice_document', entityId: t.doc.id }),
  ).toBe(0);
  const made = (await t.seal(cmd).expect(201)).body.data;
  expect(made.document.record.reference).toBe('MOCK-DOC-' + t.slot(1));
  await mongoose.connection
    .db!.collection('sales_review_events')
    .updateOne({ kind: 'invoice-document', orderId: t.doc.id }, { $set: { identity: 'altered' } });
  await t.read(t.judge.token, t.inspect(t.ref)).expect(409);
}, 30000);

const invoiceGrants = [
  rights.issueHistory,
  rights.trialIssue,
  rights.trialLookup,
  rights.trialPrint,
  rights.trialExcel,
  rights.export,
  rights.documentExport,
];
const invoiceOf = (v: Simulation) => v.document!.issuance!.invoice!;
async function invoiceTrial() {
  const t = await documentTrial(invoiceGrants);
  const privateCopy = await t.send();
  const matched = await t.send(privateCopy, 'mock');
  expect(matched.document!.issuance?.canStart).toBe(true);
  const start = (v = matched) => ({ ...t.command(v, 'trialIssue'), confirm: true });
  const follow = (v: Simulation, action = 'trialLookup') => ({
    ...t.command(v, action),
    number: invoiceOf(v).number,
  });
  const move = async (cmd: object): Promise<Simulation> =>
    (await t.seal(cmd).expect(201)).body.data;
  return { ...t, privateCopy, matched, start, follow, move };
}
it('trial invoice recovers the only committed number after its HTTP host exits', async () => {
  const t = await invoiceTrial();
  const original = t.start();
  await finishInSeparateHost(t, original);
  const pending = await t.readFinal();
  const number = invoiceOf(pending).number;
  expect(number).toMatch(/^SIM-INV-\d{8}$/);
  expect(invoiceOf(pending).history.map((h) => h.state)).toEqual(['pending']);
  await t.seal(original).expect(200);
  await t.seal(t.start(pending)).expect(409);
  const recovered = await t.move(t.follow(pending));
  expect(invoiceOf(recovered).number).toBe(number);
  expect(invoiceOf(recovered).history.at(-1)?.state).toBe('accepted');
  expect((await t.journal()).filter((e) => e.action === 'trialIssue')).toHaveLength(1);
}, 30000);
it('trial invoice freezes seller changes and requires independent history and copy access', async () => {
  const t = await invoiceTrial();
  const pending = await t.move(t.start());
  const number = invoiceOf(pending).number;
  await t.seal(t.follow(pending, 'trialExcel')).expect(409);
  const seller = await t.view();
  expect(seller.actions).toEqual([]);
  expect(JSON.stringify(seller)).not.toContain(number);
  await t.write(t.act(seller, 'withdraw')).expect(409);
  await t.write(t.saveCmd(seller, ['0.25'], true)).expect(409);
  await t.write(t.saveCmd(seller, ['0.5'])).expect(409);
  const desk = await workspaceOperator(t, [...deskGrants, rights.issueHistory]);
  const waiting = (await desk.run({ reference: number, task: 'recovery' }).expect(200)).body;
  expect(waiting.data[0].invoice.state).toBe('pending');
  await t.move(t.follow(pending));
  const found = (await desk.run({ reference: number, task: 'issued' }).expect(200)).body;
  expect(found.data[0].invoice).toMatchObject({ number, state: 'accepted' });
  expect(found.canExport).toBe(false);
  await desk
    .run({ reference: number, task: 'issued', format: 'excel', snapshot: found.snapshot })
    .expect(403);
  expect(
    (await (await workspaceOperator(t)).run({ reference: number }).expect(200)).body.total,
  ).toBe(0);
}, 30000);
it('trial invoice reconciles one reply and preserves delivery, cost and downstream records', async () => {
  const t = await invoiceTrial();
  const physical = async () =>
    (await allRecords()).filter(
      ([n]) => !['sales_review_events', 'audit_logs'].includes(String(n)),
    );
  const before = await physical();
  const original = t.start();
  const pending = await t.move(original);
  const number = invoiceOf(pending).number;
  expect(number).toMatch(/^SIM-INV-\d{8}$/);
  expect(invoiceOf(pending).history.map((h) => h.state)).toEqual(['pending']);
  const lookup = t.follow(pending);
  const race = await Promise.all([t.seal(lookup), t.seal(lookup)]);
  expect(race.map((r) => r.status).sort()).toEqual([200, 201]);
  const accepted = await t.readFinal();
  expect(invoiceOf(accepted).history.at(-1)).toMatchObject({
    state: 'accepted',
    receipt: 'SIM-ACK-' + number.slice(-8),
  });
  expect(accepted.document?.record).toEqual(t.matched.document?.record);
  expect(accepted.canIssue).toBe(false);
  const print = await t.move(t.follow(accepted, 'trialPrint'));
  const excel = await t.move(t.follow(print, 'trialExcel'));
  expect(invoiceOf(excel)).toEqual(invoiceOf(accepted));
  expect((await t.journal()).map((e) => e.action)).toEqual([
    'document',
    'mock',
    'trialIssue',
    'trialLookup',
    'trialPrint',
    'trialExcel',
  ]);
  expect(
    await AuditLog.countDocuments({ entityType: 'invoice_document', entityId: t.doc.id }),
  ).toBe(6);
  expect(await physical()).toEqual(before);
  expect(JSON.stringify(excel)).not.toMatch(
    /cost|margin|profit|sessionId|supplyId|person|fingerprint|floorBps|auditId|stamp|fiscalId/i,
  );
}, 30000);
it('trial invoice races two different submissions and reconciles an interrupted lookup after approval expiry without another issue', async () => {
  const t = await invoiceTrial();
  const race = await Promise.all([t.seal(t.start()), t.seal(t.start())]);
  expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
  const pending = await t.readFinal();
  const seen: string[] = [];
  t.mock.lookup = (q) => {
    seen.push(q.number);
    if (seen.length === 1) throw Error('Lost local status');
    return localOutcome(q);
  };
  const command = t.follow(pending);
  const uncertain = await t.move(command);
  await t.seal(command).expect(200);
  expect(seen).toHaveLength(1);
  t.advance(900001);
  const late = await t.readFinal();
  expect(late.document?.hold).toBe('approval');
  expect(late.actions).not.toContain('approve');
  expect(late.document?.issuance?.canLookup).toBe(true);
  const done = await t.move(t.follow(late));
  expect(invoiceOf(done).history.map((h) => h.state)).toEqual(['pending', 'uncertain', 'accepted']);
  expect(seen).toEqual([invoiceOf(uncertain).number, invoiceOf(uncertain).number]);
  await t.seal(t.follow(done)).expect(409);
  expect((await t.view()).actions).toEqual(['create']);
}, 30000);
it.each(['rejected', 'conflict'])(
  'trial invoice keeps the number and freezes the allocation after %s',
  async (state) => {
    const t = await invoiceTrial();
    const pending = await t.move(t.start());
    t.mock.lookup = (q) =>
      state === 'rejected' ? { ...q, state, receipt: null } : { ...localOutcome(q), taxCents: 1 };
    const final = await t.move(t.follow(pending));
    expect(invoiceOf(final).history.at(-1)).toMatchObject({ state, receipt: null });
    expect(invoiceOf(final).number).toBe(invoiceOf(pending).number);
    expect(final.document?.issuance).toMatchObject({
      canStart: false,
      canLookup: false,
      canPrint: false,
      canExport: false,
    });
    await t.seal(t.start(final)).expect(409);
    await t.seal(t.follow(final)).expect(409);
    expect((await t.view()).actions).toEqual([]);
  },
  30000,
);
it('trial invoice requires separate, exact, current grants, site and customer assignment, verified identity and a live session', async () => {
  const t = await invoiceTrial();
  await t.seal(t.start(t.privateCopy)).expect(409);
  const other = await person([...sealRights, ...docRights, ...invoiceGrants]);
  t.enroll(other);
  const otherView = await t.readFinal(other);
  expect(otherView.document?.issuance?.canStart).toBe(false);
  await t.seal(t.start(otherView), other).expect(409);
  t.enroll(other, t.verified.get(maker.id)!.person);
  await t.seal(t.start(), other).expect(403);
  const limited = await person([...sealRights, ...docRights, '*']);
  t.enroll(limited);
  await t.seal(t.start(), limited).expect(403);
  t.customerScope.set(t.judge.id, []);
  await t.seal(t.start()).expect(404);
  t.customerScope.set(t.judge.id, [customerId]);
  t.sites.set(t.judge.id, []);
  await t.seal(t.start()).expect(403);
  t.sites.set(t.judge.id, [String(new Types.ObjectId())]);
  await t.seal(t.start()).expect(404);
  t.sites.set(t.judge.id, [warehouseId]);
  const pending = await t.move(t.start());
  expect((await t.readFinal(limited)).document?.issuance).toBeUndefined();
  await t.seal(t.follow(pending), limited).expect(403);
  await Session.updateMany({ userId: t.judge.id }, { revokedAt: new Date() });
  await t.seal(t.follow(pending)).expect(401);
}, 30000);
it('trial invoice recovers after controlled shutdown inside a transaction and keeps the original allocation', async () => {
  const t = await invoiceTrial();
  const body = t.start();
  const before = await t.journal();
  await finishInSeparateHost(t, body, t.judge, true);
  const recovered = await t.readFinal();
  expect(recovered.document?.issuance).toMatchObject({ invoice: null, canStart: true });
  expect(await t.journal()).toEqual(before);
  expect(recovered.binding).toBe(body.binding);
  const saved = await t.move(body);
  expect(invoiceOf(saved).history.map((h) => h.state)).toEqual(['pending']);
  expect(await t.journal()).toHaveLength(before.length + 1);
}, 30000);
it('trial invoice rejects changed parties, uncertain timing and expired review', async () => {
  const t = await invoiceTrial();
  t.evidence.version++;
  await t.seal(t.start()).expect(409);
  t.evidence.version--;
  t.supply.earlierEventsExcluded = false;
  await t.seal(t.start()).expect(409);
  t.supply.earlierEventsExcluded = true;
  t.histories.set(t.doc.id, {
    ...t.external,
    claims: [{ reference: 'Fictional prior claim', state: 'unknown', at: t.supply.at }],
  });
  await t.seal(t.start()).expect(409);
  t.histories.set(t.doc.id, t.external);
  t.advance(900000);
  await t.seal(t.start()).expect(409);
  expect(await t.journal()).toHaveLength(2);
}, 30000);
it('trial invoice rolls back both sequence and event on failed audit or simultaneous grant withdrawal', async () => {
  const t = await invoiceTrial();
  const before = await t.journal();
  const fence = () =>
    mongoose.connection
      .db!.collection<{ _id: string }>('sales_review_events')
      .findOne({ _id: 'trial' });
  const counters = await fence();
  const fail = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('interrupted'));
  try {
    await t.seal(t.start()).expect(500);
  } finally {
    fail.mockRestore();
  }
  expect(await fence()).toEqual(counters);
  const original = AuditLog.create.bind(AuditLog);
  const race = vi.spyOn(AuditLog, 'create').mockImplementation((async (
    ...args: Parameters<typeof original>
  ) => {
    const result = await original(...args);
    await Role.updateOne({ _id: t.judge.role }, { $pull: { permissions: rights.trialIssue } });
    return result;
  }) as typeof original);
  try {
    await t.seal(t.start()).expect(403);
  } finally {
    race.mockRestore();
  }
  expect(await fence()).toEqual(counters);
  expect(await t.journal()).toEqual(before);
}, 30000);
it('trial invoice protects partials in allocation order, rejects a duplicate receipt and detects damaged history', async () => {
  const t = await invoiceTrial();
  const next = await t.approve(await t.create(['0.5']));
  const path = t.inspect(next.current!.reference);
  const read = async (): Promise<Simulation> =>
    (await t.read(t.judge.token, path).expect(200)).body.data;
  const save = async (body: object): Promise<Simulation> =>
    (await t.post(t.judge, path, body).expect(201)).body.data;
  const prepared = await save(t.act(await read(), 'prepare'));
  const second = await save(t.command(await save(t.command(prepared)), 'mock'));
  expect(second.document?.issuance?.priorHold).toBe(true);
  await t.post(t.judge, path, t.start(second)).expect(409);
  const first = await t.move(t.follow(await t.move(t.start(await t.readFinal()))));
  const pending = await save(t.start(await read()));
  const receipt = invoiceOf(first).history.at(-1)!.receipt;
  t.mock.lookup = (q) => ({ ...localOutcome(q), receipt });
  const conflict = await save(t.follow(pending));
  expect(invoiceOf(conflict).history.at(-1)!.state).toBe('conflict');
  expect(invoiceOf(conflict).number).not.toBe(invoiceOf(first).number);
  expect((await t.view()).lines[0]?.remaining.grossCents).toBe(0);
  const changed = await mongoose.connection
    .db!.collection('sales_review_events')
    .updateOne(
      { orderId: t.doc.id, action: 'trialIssue' },
      { $set: { 'issue.number': 'SIM-INV-99999999' } },
    );
  expect(changed.modifiedCount).toBe(1);
  await t.read(t.judge.token, t.inspect(t.ref)).expect(409);
  await t.read(maker.token, t.path).expect(409);
}, 30000);
it('trial invoice preserves original cents and delivery links across later return custody and posting', async () => {
  const t = await invoiceTrial();
  const done = await t.move(t.follow(await t.move(t.start())));
  const post = await t.prepareReturn('0.5');
  expect(invoiceOf(await t.readFinal()).returnReview).toBe(true);
  await t.ret(post, t.returnJudge).expect(201);
  const after = await t.readFinal();
  expect(invoiceOf(after)).toEqual({ ...invoiceOf(done), returnReview: true });
  expect(after.document!.record).toEqual(done.document!.record);
  expect(after.holds).toContain('returns');
  expect((await t.view()).actions).toEqual([]);
  expect(await t.journal()).toHaveLength(4);
}, 30000);

const creditGrants = [
  ...sealRights,
  ...docRights,
  ...invoiceGrants,
  rights.creditHistory,
  ...Object.values(creditRights),
];
async function creditTrial(physical = true) {
  const t = await invoiceTrial();
  const issued = await t.move(t.follow(await t.move(t.start())));
  const invoice = invoiceOf(issued).number;
  const error = {
    reference: 'ERR-TEST01',
    invoice,
    order: t.doc.number,
    customerNo: t.doc.customer.customerNo,
    warehouseId,
    delivery: t.note.number,
    line: 1,
    base: '0.5',
    kind: 'quantity-overbilled',
    independentlyVerified: true,
    taxAgreed: true,
  };
  let source = error.reference;
  if (physical) {
    const post = await t.prepareReturn('0.5');
    source = post.reference;
    await t.ret(post, t.returnJudge).expect(201);
  } else t.mock.errors = [error];
  const writer = await person(creditGrants),
    judge = await person(creditGrants);
  t.enroll(writer);
  t.enroll(judge);
  const run = (body: object, user = writer) => t.post(user, t.inspect(t.ref) + '/credits', body);
  const desk = async (user = writer): Promise<CreditDesk> =>
    (await run({ action: 'history' }, user).expect(200)).body.data;
  const command = (v: CreditDesk, action: string, options: object = {}) => ({
    action,
    binding: v.binding,
    requestId: randomUUID(),
    ...(action === 'create'
      ? { source, quantities: ['0.25'] }
      : v.current
        ? { reference: v.current.reference, version: v.current.version }
        : {}),
    ...(['create', 'edit', 'approve', 'reject', 'withdraw'].includes(action) && {
      reason: 'Checked fictional return and invoice',
    }),
    ...(action === 'issue' && { confirm: true }),
    ...(action === 'lookup' && { number: v.current!.number }),
    ...options,
  });
  const step = async (
    v: CreditDesk,
    action: string,
    user = writer,
    options: object = {},
  ): Promise<CreditDesk> => (await run(command(v, action, options), user).expect(201)).body.data;
  const approveCredit = async () => {
    await step(await step(await desk(), 'create'), 'submit');
    return step(await desk(judge), 'approve', judge);
  };
  return {
    ...t,
    issued,
    invoice,
    error,
    source,
    writer,
    creditJudge: judge,
    run,
    desk,
    commandCredit: command,
    step,
    approveCredit,
  };
}
it('settlement options require named customers, explicit sites and a current verified session', async () => {
  const t = await trial(() => undefined);
  const read = await person([...new Set(settlementRead)]);
  const ask = (who = read, body = {}) => t.post(who, '/settlement/options', body);
  const admin = await person(['*', 'finance.read', 'receipts.create']);
  t.enroll(admin);
  await ask(admin).expect(403);
  await ask().expect(403);
  t.enroll(read);
  const r = await ask().expect(200);
  expect(r.headers['cache-control']).toContain('no-store');
  expect(r.body.sites).toMatchObject([{ id: warehouseId }]);
  expect(r.body.customers).toMatchObject([{ id: customerId }]);
  expect(Object.keys(r.body.customers[0]).sort()).toEqual(['customerNo', 'id', 'isActive', 'name']);
  await ask(read, { customerId }).expect(400);
  t.customerScope.set(read.id, []);
  await ask().expect(403);
  t.customerScope.set(read.id, [customerId]);
  t.sites.set(read.id, 'all');
  await ask().expect(403);
  t.sites.set(read.id, [warehouseId]);
  await Session.updateMany({ userId: read.id }, { $set: { revokedAt: new Date() } });
  await ask().expect(401);
});

it('settlement sources reconcile the accepted invoice and credit without changing stock or authoring history', async () => {
  const t = await creditTrial();
  const user = await person([...new Set(settlementRead)]);
  t.enroll(user);
  const read = (site = warehouseId) => t.post(user, '/settlement/documents', { site, customerId });
  const inspect = async () => (await read().expect(200)).body;
  await read(String(new Types.ObjectId())).expect(403);
  expect((await inspect()).documents).toMatchObject([
    { number: t.invoice, cents: 58, invoice: null },
  ]);
  const j = t.creditJudge;
  await t.step(await t.approveCredit(), 'issue', j);
  expect((await inspect()).documents).toHaveLength(1);
  const accepted = await t.step(await t.desk(j), 'lookup', j);
  const before = await allRecords();
  expect((await inspect()).documents).toMatchObject([
    { number: t.invoice, cents: 58, invoice: null },
    { number: accepted.history.at(-1)!.number, cents: 29, invoice: t.invoice },
  ]);
  t.customerScope.set(user.id, [String(new Types.ObjectId())]);
  const denied = await read().expect(403);
  expect(JSON.stringify(denied.body)).not.toContain(t.invoice);
  expect(await allRecords()).toEqual(before);
});

const settlementGrants = [
  ...new Set([...settlementRead, ...Object.values(grants), ...settlementExcel, ...settlementPrint]),
];
async function cashDesk(
  t: Pick<Awaited<ReturnType<typeof trial>>, 'enroll' | 'post' | 'vouchers'>,
) {
  const clerk = await person(settlementGrants),
    checker = await person(settlementGrants);
  t.enroll(clerk);
  t.enroll(checker);
  const scope = { customerId, site: warehouseId };
  const call = (u: Actor, cmd: object) => t.post(u, '/settlement', { ...scope, ...cmd });
  const view = async (u = clerk, asOf?: string): Promise<CustomerStatement> =>
    (await call(u, { action: 'account', asOf }).expect(200)).body;
  const cmd = async (u: Actor, action: string, extra: object) => ({
    action,
    requestId: randomUUID(),
    binding: (await view(u)).binding,
    ...extra,
  });
  const step = async (u: Actor, action: string, extra: object): Promise<ReceiptResult> =>
    (await call(u, await cmd(u, action, extra)).expect(201)).body;
  const prepare = async (plan: object) => (await step(clerk, 'prepare', { plan })).ref;
  const ready = async (plan: object) => {
    const ref = await prepare(plan);
    await step(checker, 'approve', { ref });
    return { ...(await cmd(checker, 'post', { ref })), ref };
  };
  const post = async (plan: object): Promise<ReceiptResult> =>
    (await call(checker, await ready(plan)).expect(201)).body;
  const voucher = (amountCents: number, method = 'Cash', splits: object[] = []) => {
    const evidence = randomUUID().toUpperCase();
    const input = {
      paymentDay: pricingDay(new Date()),
      amountCents,
      evidence,
      reference: 'REF-' + evidence.slice(0, 14),
      method,
    };
    t.vouchers.set(evidence, { ...input, ...scope, currency: 'KES' });
    return { kind: 'receipt', ...input, splits };
  };
  return { checker, clerk, call, view, cmd, step, ready, post, voucher, prepare };
}
it('settlement splits one receipt across two accepted invoices, then uses the advance and a second payment', async () => {
  const t = await invoiceTrial();
  const next = await t.approve(await t.create(['0.5']));
  const path = t.inspect(next.current!.reference);
  const read = async (): Promise<Simulation> =>
    (await t.read(t.judge.token, path).expect(200)).body.data;
  const save = async (body: object): Promise<Simulation> =>
    (await t.post(t.judge, path, body).expect(201)).body.data;
  const prepared = await save(t.act(await read(), 'prepare'));
  await save(t.command(await save(t.command(prepared)), 'mock'));
  const a = invoiceOf(await t.move(t.follow(await t.move(t.start(await t.readFinal()))))).number;
  const b = invoiceOf(await save(t.follow(await save(t.start(await read()))))).number;
  const d = await cashDesk(t);
  const before = await downstreamState();
  expect(await d.view()).toMatchObject({ due: 116, paid: 0 });
  const invalid = d.voucher(120, 'Cash', [{ invoice: a, cents: 59 }]);
  await d.call(d.clerk, await d.cmd(d.clerk, 'prepare', { plan: invalid })).expect(409);
  const p = await d.post(
    d.voucher(100, 'M-Pesa', [
      { invoice: a, cents: 40 },
      { invoice: b, cents: 50 },
    ]),
  );
  expect(await d.view()).toMatchObject({ due: 26, paid: 90, advances: 10 });
  const collected = grossCollections((await d.view()).history);
  expect(collected).toMatchObject({ count: 1, cents: 100 });
  await d.post({ kind: 'allocate', source: p.number, splits: [{ invoice: a, cents: 10 }] });
  expect(grossCollections((await d.view()).history)).toEqual(collected);
  await d.post(
    d.voucher(16, 'Bank', [
      { invoice: a, cents: 8 },
      { invoice: b, cents: 8 },
    ]),
  );
  const settled = await d.view();
  expect(settled).toMatchObject({ due: 0, paid: 116, advances: 0 });
  expect(settled.links).toHaveLength(5);
  expect(grossCollections(settled.history)).toEqual({
    count: 2,
    cents: 116,
    methods: [
      { method: 'Cash', count: 0, cents: 0 },
      { method: 'M-Pesa', count: 1, cents: 100 },
      { method: 'Bank', count: 1, cents: 16 },
    ],
  });
  expect(await downstreamState()).toEqual(before);
}, 90000);
it('settlement holds excess credits separately, respects historical dates and compensates each payment link once', async () => {
  const t = await creditTrial();
  const j = t.creditJudge;
  await t.step(await t.approveCredit(), 'issue', j);
  const note = (await t.step(await t.desk(j), 'lookup', j)).history.at(-1)!;
  const d = await cashDesk(t),
    invoice = t.invoice;
  const date = (await d.view()).day;
  t.advance(86400000 * 31);
  expect((await d.view()).ageing).toEqual([0, 58, 0, 0]);
  const pay = await d.post(d.voucher(70, 'Bank', [{ invoice, cents: 20 }]));
  await d.post({ kind: 'allocate', source: pay.number, splits: [{ invoice, cents: 20 }] });
  const over = { kind: 'allocate', source: note.number, splits: [{ invoice, cents: 19 }] };
  await d.call(d.clerk, await d.cmd(d.clerk, 'prepare', { plan: over })).expect(409);
  await d.post({ ...over, splits: [{ invoice, cents: 18 }] });
  const full = await d.view();
  expect(full).toMatchObject({ due: 0, paid: 40, credited: 18, unusedCredit: 11, advances: 30 });
  expect(await d.view(d.clerk, date)).toMatchObject({
    due: 58,
    advances: 0,
    unusedCredit: 29,
    links: [],
    queue: [],
  });
  for (const action of ['excel', 'print']) {
    expect(
      (await d.call(d.clerk, { action, binding: full.binding, number: pay.number }).expect(200))
        .body,
    ).toEqual(full);
  }
  t.advance(86400000);
  const reversal = { kind: 'reverse', source: pay.number, reason: 'Incorrect voucher' };
  await d.post(reversal);
  const reversed = await d.view();
  expect(reversed).toMatchObject({ due: 40, paid: 0, credited: 18, advances: 0, unusedCredit: 11 });
  expect(grossCollections(reversed.history)).toMatchObject({ count: 1, cents: 70 });
  expect(grossCollections(reversed.history)).toEqual(grossCollections(full.history));
  expect(reversed.links.slice(3).map((l) => l.undo)).toEqual(
    full.links.slice(0, 2).map((l) => l.id),
  );
  expect((await d.view(d.clerk, full.day)).links).toEqual(full.links);
  await d.call(d.clerk, await d.cmd(d.clerk, 'prepare', { plan: reversal })).expect(409);
  await d.call(d.clerk, { action: 'excel', binding: full.binding }).expect(409);
  const replacement = await d.post({
    ...d.voucher(40, 'Cash', [{ invoice, cents: 40 }]),
    corrects: pay.number,
  });
  expect(replacement.number).not.toBe(pay.number);
  expect((await d.view()).due).toBe(0);
}, 90000);

it('settlement requires trusted amounts, active assignments, distinct people and a live, unexpired approval', async () => {
  const t = await trial(() => undefined);
  const d = await cashDesk(t);
  const voucher = d.voucher(301);
  const bad = async (plan: object) =>
    d.call(d.clerk, await d.cmd(d.clerk, 'prepare', { plan })).expect(409);
  await bad({ ...voucher, amountCents: 300 });
  await bad({ ...voucher, paymentDay: '2099-01-01' });
  const ref = await d.prepare(voucher);
  const twin = await person(settlementGrants);
  t.enroll(twin, t.verified.get(d.clerk.id)!.person);
  for (const u of [twin, d.clerk]) await d.call(u, await d.cmd(u, 'approve', { ref })).expect(403);
  const plain = await person([...new Set(settlementRead)]);
  t.enroll(plain);
  for (const action of ['print', 'excel'])
    await d.call(plain, { action, binding: (await d.view(plain)).binding }).expect(403);
  await d.call(plain, await d.cmd(plain, 'prepare', { plan: voucher })).expect(403);
  await d.step(d.checker, 'approve', { ref });
  const post = await d.cmd(d.checker, 'post', { ref });
  t.vouchers.delete(voucher.evidence);
  await d.call(d.checker, post).expect(403);
  t.vouchers.set(voucher.evidence, {
    method: voucher.method,
    evidence: voucher.evidence,
    amountCents: 301,
    paymentDay: voucher.paymentDay,
    reference: voucher.reference,
    site: warehouseId,
    customerId,
    currency: 'KES',
  });
  t.advance(900000);
  await d.call(d.checker, await d.cmd(d.checker, 'post', { ref })).expect(403);
  await d.step(d.clerk, 'withdraw', { ref });
  const again = await d.ready(voucher);
  await Session.updateMany({ userId: d.clerk.id }, { $set: { revokedAt: new Date() } });
  await d.call(d.checker, again).expect(403);
  await d.step(d.checker, 'reject', { ref: again.ref });
  expect((await d.view(plain)).rows).toEqual([]);
});
it('settlement rolls back audit failure and lost authorization, recovers the single number and refuses recycled references', async () => {
  const t = await trial(() => undefined);
  const d = await cashDesk(t);
  const voucher = d.voucher(150);
  const command = await d.ready(voucher);
  const before = await allRecords();
  const fail = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('interrupted'));
  try {
    await d.call(d.checker, command).expect(500);
  } finally {
    fail.mockRestore();
  }
  expect(await allRecords()).toEqual(before);
  const pair = await Promise.all([d.call(d.checker, command), d.call(d.checker, command)]);
  expect(pair.map((x) => x.status).sort()).toEqual([200, 201]);
  const original = pair[0]!.body;
  expect(original).toMatchObject({
    number: expect.stringMatching(/^SIM-RC-\d{8}$/),
    action: 'post',
  });
  expect(pair[1]!.body).toEqual(original);
  const recover = { action: 'recover', requestId: command.requestId };
  expect((await d.call(d.checker, recover).expect(200)).body).toEqual(original);
  await d.call(d.clerk, recover).expect(403);
  await d.call(d.checker, { ...command, binding: '0'.repeat(64) }).expect(409);
  await d.post({ kind: 'reverse', source: original.number, reason: 'Wrong cash record' });
  const dupe = { ...voucher, reference: ' ' + voucher.reference.toLowerCase() + ' ' };
  await d.call(d.clerk, await d.cmd(d.clerk, 'prepare', { plan: dupe })).expect(409);
  const other = await d.ready(d.voucher(20));
  const insert = AuditLog.create.bind(AuditLog);
  const revoke = vi.spyOn(AuditLog, 'create').mockImplementation((async (
    ...args: Parameters<typeof insert>
  ) => {
    const result = await insert(...args);
    await Role.updateOne({ _id: d.checker.role }, { $pull: { permissions: grants.post } });
    return result;
  }) as typeof insert);
  try {
    await d.call(d.checker, other).expect(403);
  } finally {
    revoke.mockRestore();
  }
  expect((await d.view()).rows).toHaveLength(1);
});
it('settlement prevents two postings spending the same advance and detects changed allocation history', async () => {
  const t = await creditTrial();
  const d = await cashDesk(t);
  const source = (await d.post(d.voucher(58))).number;
  const plan = { kind: 'allocate', source, splits: [{ invoice: t.invoice, cents: 58 }] };
  const limited = await person([...new Set([...settlementRead, grants.prepare])]);
  t.enroll(limited);
  await d.call(limited, await d.cmd(limited, 'prepare', { plan })).expect(403);
  const a = await d.ready(plan),
    b = await d.ready(plan);
  const race = await Promise.all([
    d.call(d.checker, { ...a, binding: b.binding }),
    d.call(d.checker, b),
  ]);
  expect(race.map((x) => x.status).sort()).toEqual([201, 409]);
  const statement = await d.view();
  expect(statement).toMatchObject({ paid: 58, due: 0, advances: 0 });
  expect(statement.links).toHaveLength(1);
  const stale = statement.queue[0]!;
  expect(stale.stale).toBe(true);
  await d.call(d.checker, await d.cmd(d.checker, 'post', { ref: stale.ref })).expect(403);
  const tamper = await mongoose.connection
    .db!.collection('sales_review_events')
    .updateOne({ kind: 'settlement-allocation', invoice: t.invoice }, { $set: { cents: 57 } });
  expect(tamper.modifiedCount).toBe(1);
  await d.call(d.clerk, { action: 'account' }).expect(409);
}, 60000);
it('settlement protects site boundaries and blocks a recycled method reference across customer and warehouse assignments', async () => {
  const t = await trial(() => undefined);
  const d = await cashDesk(t);
  const paid = d.voucher(45);
  const original = await d.post(paid);
  const warehouse = await Location.create({
    code: 'WH' + randomUUID().slice(0, 6),
    name: 'Other training site',
    type: 'WAREHOUSE',
  });
  const other = (
    await createCustomer(
      { type: 'business', name: 'Second training customer', requestId: randomUUID() },
      maker.id,
    )
  ).data;
  const target = { site: String(warehouse._id), customerId: other.id };
  const ask = (input: object) => d.call(d.clerk, { ...target, ...input });
  await ask({ action: 'account' }).expect(403);
  t.sites.set(d.clerk.id, [warehouseId, target.site]);
  await ask({ action: 'account' }).expect(403);
  t.customerScope.set(d.clerk.id, [customerId, other.id]);
  const second = (await ask({ action: 'account' }).expect(200)).body;
  expect(second.rows).toEqual([]);
  const create = (plan: object) =>
    ask({ action: 'prepare', requestId: randomUUID(), binding: second.binding, plan });
  await create({ kind: 'reverse', source: original.number, reason: 'Other warehouse' }).expect(409);
  const plan = { ...paid, evidence: 'OTHER-CASH', reference: paid.reference.toLowerCase() };
  t.vouchers.set(plan.evidence, {
    ...target,
    currency: 'KES',
    paymentDay: paid.paymentDay,
    reference: paid.reference,
    method: 'Cash',
    evidence: plan.evidence,
    amountCents: 45,
  });
  const blocked = await create(plan).expect(409);
  expect(blocked.text).not.toContain(original.number!);
  expect((await d.view()).advances).toBe(45);
});

async function dayTrial() {
  const t = await creditTrial();
  const reader = await person([...new Set([...closeRead, ...closeExcel])]);
  t.enroll(reader);
  const day = pricingDay(new Date(t.issued.checkedAt));
  const close = (options: object = {}, user = reader) =>
    request(t.server)
      .post('/api/v1/reports/close')
      .set('Authorization', user.token)
      .send({ day, site: warehouseId, ...options });
  return { ...t, reader, close, day };
}
it('day close carries yesterday’s return but books only the subsequent accepted partial credit on its Nairobi day', async () => {
  const t = await dayTrial();
  const j = t.creditJudge;
  const numbered = await t.step(await t.approveCredit(), 'issue', j);
  t.advance(86400000);
  const accepted = await t.step(await t.desk(j), 'lookup', j);
  const day = pricingDay(new Date(accepted.history.at(-1)!.at));
  expect(day).not.toBe(t.day);
  const before = await allRecords();
  const previous = (await t.close().expect(200)).body;
  expect(previous).toMatchObject({
    invoiceCents: 58,
    creditCents: 0,
    netCents: 58,
    stock: null,
    rows: [
      {
        tasks: expect.arrayContaining(['recovery', 'returns']),
        carried: [],
        lines: [{ billed: '0.5', awaiting: '0.5', credited: '0' }],
      },
    ],
  });
  expect(previous.rows[0].events.at(-1).ref).toBe(numbered.current!.number);
  const today = (await t.close({ day, task: 'returns' }).expect(200)).body;
  expect(today).toMatchObject({
    invoiceCents: 0,
    creditCents: 29,
    netCents: -29,
    activity: 1,
    rows: [
      {
        carried: ['returns', 'billing'],
        lines: [{ handed: '1', unbilled: '0.5', credited: '0.25', awaiting: '0.25' }],
      },
    ],
  });
  expect((await t.close({ day, task: 'recovery' }).expect(200)).body).toMatchObject({
    total: 0,
    netCents: 0,
    rows: [],
    tasks: [],
  });
  expect(await allRecords()).toEqual(before);
});
it('day close rejects wildcard, self-review, wrong sites, changed audience, stale copies and revoked sessions without disclosure', async () => {
  const t = await dayTrial();
  const admin = await person(['*']);
  t.enroll(admin);
  await t.close({}, admin).expect(403);
  const alias = await person([...closeRead]);
  t.enroll(alias, t.verified.get(maker.id)!.person);
  expect((await t.close({}, alias).expect(200)).body).toMatchObject({
    rows: [],
    total: 0,
    netCents: 0,
  });
  await t.close({ site: String(new Types.ObjectId()) }).expect(403);
  const { snapshot, cutoff } = (await t.close().expect(200)).body;
  const copy = { snapshot, cutoff, format: 'excel' };
  await t.close({ ...copy, format: 'print' }).expect(403);
  await t.close({ ...copy, task: 'credit' }).expect(409);
  await t.close({ ...copy, cutoff: new Date(Date.parse(cutoff) - 1).toISOString() }).expect(409);
  await t.close({ page: 2, cutoff, snapshot }).expect(409);
  t.customerScope.set(t.reader.id, []);
  expect((await t.close().expect(200)).body).toMatchObject({
    total: 0,
    activity: 0,
    tasks: [],
    stock: null,
    invoiceCents: 0,
    rows: [],
  });
  expect(JSON.stringify((await t.close(copy).expect(409)).body)).not.toContain(t.invoice);
  t.customerScope.delete(t.reader.id);
  const insert = AuditLog.create.bind(AuditLog);
  const revoke = vi.spyOn(AuditLog, 'create').mockImplementation((async (
    ...args: Parameters<typeof insert>
  ) => {
    const result = await insert(...args);
    await Role.updateOne(
      { _id: t.reader.role },
      { $pull: { permissions: 'reports.close.export' } },
    );
    return result;
  }) as typeof insert);
  try {
    await t.close(copy).expect(403);
  } finally {
    revoke.mockRestore();
  }
  expect(await AuditLog.countDocuments({ entityType: 'trading_report', entityId: snapshot })).toBe(
    0,
  );
  await Session.updateMany({ userId: t.reader.id }, { revokedAt: new Date() });
  await t.close().expect(401);
});
it('day close withholds corrupted or duplicate restoration figures and never repairs the source', async () => {
  const t = await dayTrial();
  const move = await StockMovement.findOne({ itemId, 'sourceDoc.type': 'CUSTOMER_RETURN' })
    .lean()
    .orFail();
  await StockMovement.create({
    ...move,
    _id: new Types.ObjectId(),
    movementNo: randomUUID(),
    idempotencyKey: randomUUID(),
  });
  const before = await allRecords();
  const failed = await t.close().expect(409);
  expect(failed.body.error.message).toContain('duplicate stock');
  expect(JSON.stringify(failed.body)).not.toContain(t.invoice);
  expect(await allRecords()).toEqual(before);
});
it('trial credit preserves invoice, stock and settlement across partial credit, duplicate submission and lost outcome', async () => {
  const t = await creditTrial();
  const j = t.creditJudge;
  const physical = async () =>
    (await allRecords()).filter(
      ([n]) => !['sales_review_events', 'audit_logs'].includes(String(n)),
    );
  const before = await physical();
  const initial = await t.desk();
  expect(initial.hold).toBeNull();
  expect(initial.sources[0]?.available).toEqual(['0.5']);
  expect(initial.remaining[0]?.grossCents).toBe(58);
  await t.run(t.commandCredit(initial, 'create', { quantities: ['0.51'] })).expect(409);
  await t.run(t.commandCredit(initial, 'create', { quantities: ['0.001'] })).expect(409);
  const approved = await t.approveCredit();
  const issue = t.commandCredit(approved, 'issue');
  const race = await Promise.all([t.run(issue, j), t.run(issue, j)]);
  expect(race.map((r) => r.status).sort()).toEqual([200, 201]);
  const pending = await t.desk(j);
  expect(pending.current?.number).toMatch(/^SIM-CN-\d{8}$/);
  t.mock.credit = () => null;
  const uncertain = await t.step(pending, 'lookup', j);
  expect(uncertain.current?.status).toBe('Uncertain');
  t.advance(900001);
  t.mock.credit = localCredit;
  const accepted = await t.step(await t.desk(j), 'lookup', j);
  expect(accepted.history.at(-1)).toMatchObject({
    status: 'Accepted',
    number: pending.current!.number,
    totals: { netCents: 25, taxCents: 4, grossCents: 29 },
  });
  expect(accepted.sources[0]?.available).toEqual(['0.25']);
  expect(accepted.remaining[0]?.grossCents).toBe(29);
  const note = accepted.history.at(-1)!;
  for (const action of ['print', 'excel']) {
    const copy = await t.step(await t.desk(j), action, j, {
      reference: note.reference,
      version: note.version,
      number: note.number,
    });
    expect(copy.history).toEqual(accepted.history);
  }
  const closed = await t.step(await t.step(await t.approveCredit(), 'issue', j), 'lookup', j);
  expect(closed.prior[0]?.grossCents).toBe(58);
  expect(closed.remaining[0]?.grossCents).toBe(0);
  expect(closed.actions).not.toContain('create');
  expect((await t.readFinal()).document!.record).toEqual(t.issued.document!.record);
  expect(await physical()).toEqual(before);
}, 30000);
it('trial credit holds damaged and quarantined quantities and checks both warehouses', async () => {
  const t = await creditTrial(false);
  t.mock.errors = [];
  const other = String(
    (
      await Location.create({
        name: 'Training return warehouse',
        code: randomUUID().slice(0, 8),
        type: 'WAREHOUSE',
      })
    )._id,
  );
  for (const a of [t.clerk, t.returnJudge]) t.sites.set(a.id, [warehouseId, other]);
  const { reference } = (await t.ret(await t.claim('0.5', other)).expect(201)).body.data;
  await t.run({ action: 'history' }).expect(403);
  t.sites.set(t.writer.id, [warehouseId, other]);
  expect((await t.desk()).actions).not.toContain('create');
  await t.ret(t.receive(reference, '0.5')).expect(201);
  await t
    .ret({
      action: 'inspect',
      revision: 2,
      reference,
      requestId: randomUUID(),
      inspection: 'Checked fictional seals',
      lines: [{ row: 1, restock: '0.25', damaged: '0.125', quarantine: '0.125' }],
    })
    .expect(201);
  await t.ret(t.decide(reference), t.returnJudge).expect(201);
  expect((await t.desk()).actions).not.toContain('create');
  await t.ret(t.returnPost(reference), t.returnJudge).expect(201);
  const v = await t.desk();
  expect(v.sources[0]).toMatchObject({ available: ['0.25'], held: ['0.25'] });
  await t.run(t.commandCredit(v, 'create', { source: reference, quantities: ['0.5'] })).expect(409);
  await t.step(v, 'create', t.writer, { source: reference });
  await t.run({ action: 'history' }, t.creditJudge).expect(403);
  expect(
    (
      await StockMovement.findOne({ itemId, movementType: 'SALE_RETURN' }).orFail()
    ).quantity.toString(),
  ).toBe('0.25');
}, 30000);
it('trial credit checks overbilling evidence, simultaneous edits, independent people, rejection and withdrawal', async () => {
  const t = await creditTrial(false);
  const j = t.creditJudge;
  const before = await snapshotStockState();
  t.mock.errors = [{ ...t.error, taxAgreed: false }];
  expect((await t.desk()).actions).not.toContain('create');
  t.mock.errors = [t.error];
  const draft = await t.step(await t.desk(), 'create');
  const edit = t.commandCredit(draft, 'edit', { quantities: ['0.5'] });
  const race = await Promise.all([t.run(edit), t.run({ ...edit, requestId: randomUUID() })]);
  expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
  const revised = await t.desk();
  expect(revised.current?.totals.grossCents).toBe(58);
  const submitted = await t.step(revised, 'submit');
  await t.run(t.commandCredit(submitted, 'approve')).expect(403);
  const alt = await person(creditGrants);
  t.enroll(alt, t.verified.get(t.writer.id)!.person);
  await t.run(t.commandCredit(await t.desk(alt), 'approve'), alt).expect(403);
  const rejected = await t.step(await t.desk(j), 'reject', j);
  expect(rejected.history.at(-1)?.status).toBe('Rejected');
  await t.step(await t.step(await t.desk(), 'create'), 'withdraw');
  const approved = await t.approveCredit();
  t.mock.errors = [{ ...t.error, base: '0.1' }];
  await t.run(t.commandCredit(approved, 'issue'), j).expect(409);
  expect((await t.desk(j)).actions).not.toContain('issue');
  const [audits, ...stock] = await snapshotStockState();
  expect(stock).toEqual(before.slice(1));
  expect(audits!.slice(0, before[0]!.length)).toEqual(before[0]);
  expect(audits!.slice(before[0]!.length).map((a) => a.action)).toEqual(
    ['create', 'edit', 'submit', 'reject', 'create', 'withdraw', 'create', 'submit', 'approve'].map(
      (action) => 'invoice-credit.' + action,
    ),
  );
}, 30000);
it('trial credit requires exact grants and active sessions, checks approval expiry and rolls the counter back', async () => {
  const t = await creditTrial(false),
    j = t.creditJudge;
  const wild = await person([...sealRights, ...docRights, ...invoiceGrants, '*']);
  t.enroll(wild);
  await t.run({ action: 'history' }, wild).expect(403);
  t.customerScope.set(j.id, []);
  await t.run({ action: 'history' }, j).expect(404);
  t.customerScope.set(j.id, [customerId]);
  const approved = await t.approveCredit();
  const cmd = t.commandCredit(approved, 'issue');
  const fail = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(Error('interrupted'));
  try {
    await t.run(cmd, j).expect(500);
  } finally {
    fail.mockRestore();
  }
  expect((await t.desk(j)).binding).toBe(approved.binding);
  const original = AuditLog.create.bind(AuditLog);
  const race = vi.spyOn(AuditLog, 'create').mockImplementation((async (
    ...args: Parameters<typeof original>
  ) => {
    const result = await original(...args);
    await Role.updateOne({ _id: j.role }, { $pull: { permissions: rights.creditIssue } });
    return result;
  }) as typeof original);
  try {
    await t.run(cmd, j).expect(403);
  } finally {
    race.mockRestore();
  }
  expect((await t.desk()).current?.number).toBeNull();
  t.advance(900000);
  expect((await t.desk()).hold).toMatch(/expired/);
  await Session.updateMany({ userId: t.writer.id }, { revokedAt: new Date() });
  await t.run({ action: 'history' }).expect(401);
}, 30000);
for (const rejected of [true, false])
  it(
    'trial credit freezes ' +
      (rejected ? 'rejection' : 'conflicting cents') +
      ' and detects changed history',
    async () => {
      const t = await creditTrial(false),
        j = t.creditJudge;
      const pending = await t.step(await t.approveCredit(), 'issue', j);
      t.mock.credit = (q) =>
        rejected
          ? { ...q, state: 'rejected', receipt: null }
          : { ...localCredit(q), taxCents: 777 };
      const v = await t.step(pending, 'lookup', j);
      expect(v.current?.status).toBe(rejected ? 'Declined' : 'Conflict');
      expect(v.actions).toEqual([]);
      expect((await t.desk()).actions).toEqual([]);
      expect(v.prior[0]?.grossCents).toBe(0);
      expect(JSON.stringify(v)).not.toMatch(
        /person|sessionId|fingerprint|margin|costCents|actorId|stamp/i,
      );
      await mongoose.connection
        .db!.collection('sales_review_events')
        .updateOne(
          { kind: 'invoice-credit', source: t.ref },
          { $set: { 'record.reason': 'Altered' } },
        );
      await t.run({ action: 'history' }).expect(409);
    },
    30000,
  );
it('trial credit search filters by assigned customer, exact history and separate copy rights', async () => {
  const t = await creditTrial(false),
    j = t.creditJudge;
  const issued = await t.step(await t.approveCredit(), 'issue', j);
  const accepted = await t.step(issued, 'lookup', j);
  const note = accepted.history.at(-1)!;
  const limited = await workspaceOperator(t, [...deskGrants, rights.issueHistory, '*']);
  const authorized = await workspaceOperator(t, [
    ...deskGrants,
    rights.issueHistory,
    rights.creditHistory,
  ]);
  expect((await limited.run({ reference: note.number }).expect(200)).body.total).toBe(0);
  expect((await authorized.run({ reference: note.number }).expect(200)).body.total).toBe(1);
  const v = await t.desk(authorized.who);
  for (const action of ['print', 'excel']) {
    expect(v.actions).not.toContain(action);
    await t
      .run(
        t.commandCredit(v, action, {
          reference: note.reference,
          version: note.version,
          number: note.number,
        }),
        authorized.who,
      )
      .expect(403);
  }
  t.customerScope.set(authorized.who.id, []);
  expect((await authorized.run({ reference: note.number }).expect(200)).body.total).toBe(0);
}, 30000);
const exportRights = [...sealRights, rights.document, rights.documentExport, rights.export];
it('commercial workbook requires an independent site reviewer, both export rights and a current matched record', async () => {
  const t = await documentTrial();
  const operator = await person(exportRights);
  t.enroll(operator);
  const view = await t.send();
  await t.seal(t.command(view, 'excel')).expect(403);
  const request = async () => t.command(await t.readFinal(operator), 'excel');
  await t.seal(await request(), operator).expect(409);
  await t.send(view, 'mock');
  for (const rightsToTry of [
    [...sealRights, ...docRights, rights.export, '*'],
    [...sealRights, ...docRights, rights.documentExport],
  ]) {
    const limited = await person(rightsToTry);
    t.enroll(limited);
    const info = await t.readFinal(limited);
    expect(info.document?.canExport).toBe(false);
    await t.seal(t.command(info, 'excel'), limited).expect(403);
  }
  const ready = await t.readFinal(operator);
  expect(ready.document).toMatchObject({ canExport: true, canPrint: false });
  const cmd = t.command(ready, 'excel');
  await t.seal({ ...cmd, unitCents: 1 }, operator).expect(400);
  await t.seal({ ...cmd, revision: 1 }, operator).expect(409);
  await t.seal(t.command(ready, 'preview'), operator).expect(403);
  t.sites.set(operator.id, []);
  await t.seal(cmd, operator).expect(403);
  t.sites.set(operator.id, [String(new Types.ObjectId())]);
  await t.seal(cmd, operator).expect(404);
  t.sites.set(operator.id, [warehouseId]);
  const fail = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(Error('interrupted'));
  try {
    await t.seal(cmd, operator).expect(500);
  } finally {
    fail.mockRestore();
  }
  expect((await t.journal()).map((e) => e.action)).toEqual(['document', 'mock']);
  const first = await t.seal(cmd, operator).expect(201);
  expect((await t.seal(cmd, operator).expect(200)).body).toEqual(first.body);
  expect((await t.journal()).map((e) => e.action)).toEqual(['document', 'mock', 'excel']);
  expect(JSON.stringify(first.body)).not.toMatch(
    /margin|cost|profit|person|sessionId|privateKey|fingerprint|auditId|threshold/i,
  );
  await Role.updateOne({ _id: operator.role }, { $pull: { permissions: rights.documentExport } });
  await t.seal(cmd, operator).expect(403);
  expect((await t.readFinal(operator)).document?.canExport).toBe(false);
}, 30000);

it('commercial workbook reconciles two deliveries and two private copies to one approved sale and unchanged FIFO', async () => {
  const t = await draftTrial(['1'], 'PCS', ['2']);
  const siteReviewer = await person([...exportRights, rights.print, rights.documentPrint]);
  t.enroll(siteReviewer);
  expect(t.doc).toMatchObject({
    status: 'Confirmed',
    warehouseId,
    customer: { id: customerId },
    lines: [{ sku: t.draft.lines[0]!.sku, quantity: '2', unitCents: 100 }],
    assessment: { netCents: 200, taxCents: 32, grossCents: 232 },
  });
  const eligible = await invoiceRead(t);
  expect((await eligible().expect(200)).body.data).toMatchObject({
    progress: 'Partially delivered',
    lines: [{ outstanding: '1', handedOver: '1' }],
  });
  const next = await t.prepare(['1']);
  await t.postNote(await t.release(next)).expect(201);
  expect((await eligible().expect(200)).body.data.reasons).toContain('custody');
  await attestHandover(next.number);
  t.supplies.set(t.doc.id, { ...t.supply, deliveries: [t.note.number, next.number] });
  expect((await eligible().expect(200)).body.data).toMatchObject({
    progress: 'Fully delivered',
    lines: [{ outstanding: '0', handedOver: '2' }],
  });
  t.parties.set(t.doc.id, {
    orderId: t.doc.id,
    warehouseId,
    customerId,
    version: 1,
    seller: { name: 'Training seller', address: 'Training Road', marker: 'MOCK-SELLER-111' },
    buyer: { name: t.doc.customer.name, address: 'Example Street', marker: 'MOCK-BUYER-222' },
  });
  const business = async () =>
    (await allRecords()).filter(
      ([name]) => !['sales_review_events', 'audit_logs'].includes(String(name)),
    );
  const before = await business();
  const issued = await StockMovement.find({ itemId, direction: 'OUT' }).sort({ movementNo: 1 });
  expect(issued.map((m) => m.totalCost)).toEqual([33, 34]);
  const copies = [];
  for (const amount of ['0.5', '1.5']) {
    const draft = await t.create([amount]);
    await t.approve(draft);
    const path = t.inspect(draft.current!.reference);
    const read = async (): Promise<Simulation> =>
      (await t.read(siteReviewer.token, path).expect(200)).body.data;
    const seal = await t.post(siteReviewer, path, t.act(await read(), 'prepare')).expect(201);
    let view = seal.body.data as Simulation;
    const prep = view.readiness!.records[0]!.preparation;
    for (const action of ['document', 'mock', 'excel', 'preview']) {
      const cmd = {
        action,
        requestId: randomUUID(),
        binding: view.binding,
        preparation: prep,
        revision: view.current!.revision,
        reference: view.current!.reference,
      };
      view = (await t.post(siteReviewer, path, cmd).expect(201)).body.data;
    }
    expect(view.canIssue).toBe(false);
    expect(view.document!.history.at(-1)?.state).toBe('matched');
    expect(view.document!.record!.deliveries).toEqual([t.note.number, next.number]);
    copies.push({ read, record: view.document!.record! });
  }
  expect(copies.map((c) => c.record.grossCents)).toEqual([58, 174]);
  expect(copies.reduce((sum, c) => sum + c.record.grossCents, 0)).toBe(t.doc.assessment.grossCents);
  expect((await t.view()).lines[0]!.remaining).toMatchObject({
    base: '0',
    netCents: 0,
    taxCents: 0,
    grossCents: 0,
  });
  expect(await business()).toEqual(before);
  expect((await reconcileBalances([warehouseId])).differences).toEqual([]);
  t.advance(900000);
  for (const copy of copies) {
    const old = await copy.read();
    expect(old.document).toMatchObject({
      record: copy.record,
      hold: 'approval',
      canPrint: false,
      canExport: false,
    });
  }
}, 30000);

const billingPath = '/simulations/billing';
const billingGrants = [rights.billing, rights.billingExport, rights.documentExport, rights.export];
async function billingTrial(...options: Parameters<typeof draftTrial>) {
  const t = await draftTrial(...options);
  await Role.updateOne(
    { _id: maker.role },
    { $addToSet: { permissions: { $each: billingGrants } } },
  );
  const path = billingPath + '/' + t.doc.id;
  const searchBilling = (body: object = {}, who = maker) => t.post(who, billingPath, body);
  const openBilling = () => t.read(maker.token, path);
  const bill = (body: object) => t.post(maker, path, body);
  return { ...t, searchBilling, openBilling, bill };
}

it('billing readiness keeps repeated lines and historical conversion separate from missing and partial handovers', async () => {
  const t = await billingTrial(['1', '0'], 'BOX', ['1', '1'], false);
  const missing = (await t.searchBilling({ task: 'custody' }).expect(200)).body;
  expect(missing.summary).toMatchObject({ ready: 0, blocked: 1, readyGrossCents: 0 });
  expect(missing.data[0].lines[0]).toMatchObject({
    issued: '2',
    handedOver: '0',
    unclaimed: { base: '0' },
  });
  expect((await t.openBilling().expect(200)).body.data.actions).toEqual([]);
  await t.handover();
  await Item.updateOne({ _id: itemId }, { unitConversions: [{ unit: 'BOX', baseQuantity: '99' }] });
  const report = await t
    .searchBilling({
      task: 'ready',
      customer: t.doc.customer.customerNo,
      reference: t.note.number,
      warehouseId,
    })
    .expect(200);
  expect(report.headers['cache-control']).toBe('private, no-store');
  expect(report.body.data[0]).toMatchObject({
    canIssue: false,
    progress: 'Partially delivered',
    flags: expect.arrayContaining(['unallocated', 'ready']),
    lines: [
      {
        line: 1,
        handedOver: '2',
        factor: '2',
        unitCents: 100,
        unclaimed: { quantity: '1', base: '2', grossCents: 116 },
      },
      { line: 2, handedOver: '0', unclaimed: { base: '0' } },
    ],
  });
  expect(report.body.summary.readyGrossCents).toBe(116);
  const next = await t.prepare(['0', '1']);
  await t.postNote(await t.release(next)).expect(201);
  expect((await t.searchBilling().expect(200)).body.summary.blocked).toBe(1);
  await attestHandover(next.number);
  t.supplies.set(t.doc.id, { ...t.supply, deliveries: [t.note.number, next.number] });
  const both = (await t.searchBilling().expect(200)).body;
  expect(both.summary.readyGrossCents).toBe(232);
  expect(both.data[0].deliveries).toHaveLength(2);
  expect(both.data[0].progress).toBe('Fully delivered');
  t.changeRate();
  expect((await t.searchBilling().expect(200)).body.summary.readyGrossCents).toBe(0);
}, 30000);

it('billing readiness exports only unchanged balances with a restricted audit and no financial or inventory side effects', async () => {
  const t = await billingTrial(['2']);
  await t.approve(await t.create(['0.5']));
  const before = await allRecords();
  const screen = (await t.searchBilling().expect(200)).body;
  expect(screen).toMatchObject({
    total: 1,
    summary: { ready: 1, readyGrossCents: 174 },
    canExport: true,
  });
  expect(screen.data[0].lines[0]).toMatchObject({
    handedOver: '2',
    allocated: '0.5',
    pending: '0',
    unclaimed: { base: '1.5', netCents: 150, taxCents: 24, grossCents: 174 },
  });
  expect(screen.data[0].flags).toContain('partial');
  expect(await allRecords()).toEqual(before);
  const request = { format: 'excel', snapshot: screen.snapshot };
  const copy = (await t.searchBilling(request).expect(200)).body;
  expect(copy.data).toEqual(screen.data);
  expect(JSON.stringify(copy)).not.toMatch(
    /costCents|profit|margin|email|phone|sessionId|supplyId|actorId|binding|fingerprint|MOCK-ACK/i,
  );
  const business = (entries: typeof before) =>
    entries.filter(([n]) => !['audit_logs', 'sales_review_events'].includes(String(n)));
  expect(business(await allRecords())).toEqual(business(before));
  const reportCount = () =>
    AuditLog.countDocuments({
      actorId: maker.id,
      entityType: 'trading_report',
      action: 'trading_report.excel',
    });
  expect(await reportCount()).toBe(1);
  const insert = AuditLog.create.bind(AuditLog);
  const revoke = vi.spyOn(AuditLog, 'create').mockImplementation((async (
    ...args: Parameters<typeof insert>
  ) => {
    const value = await insert(...args);
    await Role.updateOne({ _id: maker.role }, { $pull: { permissions: rights.billingExport } });
    return value;
  }) as typeof insert);
  try {
    await t.searchBilling(request).expect(403);
  } finally {
    revoke.mockRestore();
  }
  expect(await reportCount()).toBe(1);
  const fresh = (await t.searchBilling().expect(200)).body;
  expect(fresh.canExport).toBe(false);
  await t.searchBilling({ ...request, snapshot: fresh.snapshot }).expect(403);
}, 30000);

it('billing readiness rechecks concurrent submissions, prevents self approval and releases withdrawn shares only', async () => {
  const t = await billingTrial();
  const before = (await t.searchBilling().expect(200)).body;
  const first = (await t.openBilling().expect(200)).body.data;
  const command = t.saveCmd(first, ['0.25']);
  const race = await Promise.all([
    t.bill(command),
    t.bill(command),
    t.bill({ ...command, requestId: randomUUID() }),
  ]);
  expect(race.filter((r) => r.status === 201)).toHaveLength(1);
  expect(race.every((r) => [200, 201, 409].includes(r.status))).toBe(true);
  await t.searchBilling({ snapshot: before.snapshot, format: 'excel' }).expect(409);
  const held = (await t.searchBilling({ task: 'pending' }).expect(200)).body;
  expect(held.summary).toMatchObject({ pending: 1, ready: 0, readyGrossCents: 0 });
  expect(held.data[0].lines[0]).toMatchObject({
    pending: '0.25',
    allocated: '0.25',
    unclaimed: { base: '0.75' },
  });
  const current = (await t.openBilling().expect(200)).body.data;
  await t.bill(t.act(current, 'approve')).expect(403);
  await t.bill(t.act(current, 'withdraw')).expect(201);
  const released = (await t.searchBilling({ task: 'released' }).expect(200)).body;
  expect(released.summary.readyGrossCents).toBe(116);
  expect(released.data[0].drafts[0].status).toBe('Withdrawn');
  await t.approve(await t.create(['0.5']));
  await t.approve(await t.create(['0.5']));
  const full = (await t.searchBilling({ task: 'full' }).expect(200)).body;
  expect(full.summary.full).toBe(1);
  expect(full.data[0].lines[0]).toMatchObject({ allocated: '1', unclaimed: { base: '0' } });
  t.advance(900000);
  const expired = (await t.searchBilling({ task: 'expired' }).expect(200)).body;
  expect(expired.summary).toMatchObject({ ready: 0, blocked: 1 });
  expect(expired.data[0].lines[0].allocated).toBe('1');
  expect((await t.openBilling().expect(200)).body.data.actions).not.toContain('create');
}, 30000);

it('billing readiness preserves exact residual cents and refuses stale, duplicate and uncertain evidence', async () => {
  const t = await billingTrial();
  const first = (await t.openBilling().expect(200)).body.data;
  await t.approve(await t.create(['0.33']));
  await t.bill(t.saveCmd(first, ['0.33'])).expect(409);
  const next = (await t.openBilling().expect(200)).body.data;
  await t.bill(t.saveCmd(next, ['0.33'])).expect(409);
  await t.create(['0.33']);
  const blocked = (await t.searchBilling({ task: 'blocked' }).expect(200)).body;
  expect(blocked.data[0].warnings.join()).toMatch(/rounding/);
  expect(blocked.data[0].lines[0]).toMatchObject({
    allocated: '0.66',
    unclaimed: { base: '0.34', grossCents: 39 },
  });
  const claim = { reference: 'Prior', state: 'unknown', at: t.supply.at };
  t.histories.set(t.doc.id, { ...t.external, claims: [claim, claim] });
  const changed = (await t.searchBilling().expect(200)).body;
  expect(changed.data[0].warnings.join()).toMatch(/Repeated claim/);
  expect(changed.summary.readyGrossCents).toBe(0);
  await t
    .searchBilling({ format: 'excel', snapshot: blocked.snapshot, task: 'blocked' })
    .expect(409);
}, 30000);

it('billing readiness accounts for posted corrections once and keeps received returns on hold across sites', async () => {
  const t = await billingTrial(['3'], 'PCS', ['3'], false);
  const change = await t.authorize(['1']);
  expect((await t.searchBilling({ task: 'correction' }).expect(200)).body.summary.blocked).toBe(1);
  await t.run(change, t.checker).expect(201);
  await t.handover();
  const net = (await t.searchBilling().expect(200)).body;
  expect(net.data[0].lines[0]).toMatchObject({
    issued: '2',
    corrected: '1',
    handedOver: '2',
    returned: '0',
  });
  const other = String(
    (
      await Location.create({
        name: 'Another site',
        code: randomUUID().slice(0, 8),
        type: 'WAREHOUSE',
      })
    )._id,
  );
  for (const actor of [t.clerk, t.judge]) t.sites.set(actor.id, [warehouseId, other]);
  const post = await t.prepareReturn('1', other);
  expect((await t.searchBilling().expect(200)).body).toMatchObject({
    total: 0,
    summary: { readyGrossCents: 0, blocked: 0 },
  });
  await t.openBilling().expect(403);
  t.sites.set(maker.id, [warehouseId, other]);
  const pending = (await t.searchBilling({ task: 'returns' }).expect(200)).body;
  expect(pending.summary.blocked).toBe(1);
  expect(pending.data[0].lines[0].returned).toBe('1');
  await t.ret(post, t.judge).expect(201);
  const posted = (await t.searchBilling({ warehouseId }).expect(200)).body;
  expect(posted.data[0].lines[0]).toMatchObject({ returned: '1', handedOver: '2', allocated: '0' });
  expect(posted.summary.readyGrossCents).toBe(0);
  await t
    .searchBilling({ task: 'returns', snapshot: pending.snapshot, format: 'excel' })
    .expect(409);
}, 30000);

it('billing readiness conceals unassigned customers, sites and other sellers and requires a current exact grant', async () => {
  const t = await billingTrial();
  const other = await person([...simWriter, ...billingGrants]);
  t.enroll(other, t.verified.get(maker.id)!.person);
  expect((await t.searchBilling({}, other).expect(200)).body.total).toBe(0);
  const old = (await t.openBilling().expect(200)).body.data;
  t.customerScope.set(maker.id, []);
  const missing = (await t.searchBilling({ reference: t.note.number }).expect(200)).body;
  expect(missing).toMatchObject({ total: 0, data: [], summary: { readyGrossCents: 0 } });
  expect(JSON.stringify(missing)).not.toContain(t.doc.number);
  await t.openBilling().expect(404);
  await t.read(maker.token, t.path).expect(404);
  await t.read(maker.token, '/orders/' + t.doc.id).expect(404);
  await t.post(maker, '/orders/' + t.doc.id + '/copy', { format: 'excel' }).expect(404);
  expect((await t.post(maker, '/orders/search', {}).expect(200)).body.data).toEqual([]);
  await t.bill(t.saveCmd(old, ['1'])).expect(404);
  t.customerScope.set(maker.id, [customerId]);
  t.sites.set(maker.id, 'all');
  await t.searchBilling().expect(403);
  t.sites.set(maker.id, [String(new Types.ObjectId())]);
  expect((await t.searchBilling().expect(200)).body.total).toBe(0);
  t.sites.set(maker.id, [warehouseId]);
  await Role.updateOne({ _id: maker.role }, { $pull: { permissions: rights.billing } });
  await Role.updateOne({ _id: maker.role }, { $addToSet: { permissions: '*' } });
  await t.openBilling().expect(403);
  await t.searchBilling().expect(403);
  await Session.updateMany({ userId: maker.id }, { $set: { revokedAt: new Date() } });
  await t.searchBilling().expect(401);
}, 30000);

it('billing readiness filters before paging and rechecks the second warehouse before a whole-result export', async () => {
  const t = await billingTrial();
  const first = warehouseId;
  warehouseId = String(
    (
      await Location.create({
        code: randomUUID().slice(0, 8),
        name: 'Second dispatch site',
        type: 'WAREHOUSE',
      })
    )._id,
  );
  await stock();
  for (const who of [maker, t.reviewer, t.editor, t.operator])
    t.sites.set(who.id, [first, warehouseId]);
  const draft = await save();
  const { id, binding } = await t.open(draft);
  await t.post(t.reviewer, '/' + id + '/decision', { action: 'Approve', binding }).expect(200);
  const choice = { draftId: draft.id, version: 1, warehouseId, reviewId: id };
  const checked = (await t.post(maker, '/orders/preview', choice).expect(200)).body.data;
  const order = (
    await t
      .post(maker, '/orders/confirm', {
        ...choice,
        binding: checked.binding,
        requestId: randomUUID(),
      })
      .expect(201)
  ).body.data;
  const path = '/deliveries/' + order.id;
  const plan = t.plan(['1']);
  const preview = await t.post(t.editor, path + '/preview', plan).expect(200);
  const { number, version } = (
    await t
      .post(t.editor, path + '/save', {
        ...plan,
        binding: preview.body.binding,
        requestId: randomUUID(),
      })
      .expect(201)
  ).body.data;
  const { checkId } = (await t.post(t.operator, path + '/release', { number, version }).expect(201))
    .body.data;
  await t
    .post(t.operator, path + '/issue', { number, version, checkId, requestId: randomUUID() })
    .expect(201);
  const page = (await t.searchBilling({ limit: 1 }).expect(200)).body;
  expect(page.total).toBe(2);
  expect(page.data).toHaveLength(1);
  expect(page.sites).toHaveLength(2);
  const next = (await t.searchBilling({ page: 2, limit: 1, snapshot: page.snapshot }).expect(200))
    .body;
  expect(new Set([page.data[0].order, next.data[0].order])).toEqual(
    new Set([order.number, t.doc.number]),
  );
  const ready = (await t.searchBilling({ limit: 1, task: 'ready' }).expect(200)).body;
  expect(ready).toMatchObject({ total: 1, data: [{ order: t.doc.number }] });
  const only = (await t.searchBilling({ warehouseId, limit: 1 }).expect(200)).body;
  expect(only).toMatchObject({
    total: 1,
    data: [{ order: order.number }],
    summary: { readyGrossCents: 0 },
  });
  const request = { snapshot: page.snapshot, limit: 1, format: 'excel' };
  expect((await t.searchBilling(request).expect(200)).body.data).toHaveLength(2);
  t.sites.set(maker.id, [first]);
  await t.searchBilling(request).expect(409);
  const after = (await t.searchBilling({}).expect(200)).body;
  expect(after.total).toBe(1);
  expect(JSON.stringify(after)).not.toContain(order.number);
}, 30000);

const deskPath = '/simulations/workspace';
const deskGrants = [...exportRights, rights.reconciliation, rights.reconciliationExport];
async function workspaceOperator(
  t: Pick<Awaited<ReturnType<typeof trial>>, 'enroll' | 'post'>,
  grants: string[] = deskGrants,
  identity?: string,
) {
  const who = await person([...grants]);
  t.enroll(who, identity);
  return { who, run: (body: object = {}) => t.post(who, deskPath, body) };
}
it('invoice workspace pages private allocations once, flags residual tax and invalidates stale pages and copies', async () => {
  const t = await draftTrial();
  const { run } = await workspaceOperator(t);
  const first = await t.approve(await t.create(['0.33']));
  const second = await t.create(['0.33']);
  const before = await allRecords();
  const report = await run({ limit: 1 }).expect(200);
  expect(report.headers['cache-control']).toBe('private, no-store');
  expect(report.body).toMatchObject({
    total: 2,
    summary: { activeGrossCents: 77, pending: 1, blocked: 1 },
    canExport: true,
  });
  const { snapshot } = report.body;
  const next = await run({ snapshot, limit: 1, page: 2 }).expect(200);
  expect([report.body.data[0].reference, next.body.data[0].reference].sort()).toEqual(
    [first.current!.reference, second.current!.reference].sort(),
  );
  const held = await run({
    task: 'discrepancy',
    customer: t.doc.customer.customerNo.toLowerCase(),
    warehouseId,
  }).expect(200);
  expect(held.body.total).toBe(1);
  expect(held.body.data[0]).toMatchObject({
    reference: second.current!.reference,
    expectedTax: 5,
    portion: { netCents: 33, taxCents: 6 },
    remaining: { grossCents: 39 },
    flags: expect.arrayContaining(['pending', 'blocked', 'partial', 'discrepancy']),
  });
  expect((await run({ customer: 'unknown' }).expect(200)).body.summary.activeGrossCents).toBe(0);
  expect(await allRecords()).toEqual(before);
  await run({ snapshot, page: 2, limit: 1, task: 'pending' }).expect(409);
  const [during] = await Promise.all([run({ snapshot, limit: 1, page: 2 }), t.approve(second)]);
  expect([200, 409]).toContain(during.status);
  if (during.status === 200) {
    expect(during.body.snapshot).toBe(snapshot);
    expect(during.body.data).toEqual(next.body.data);
  }
  await run({ snapshot, limit: 1, page: 2 }).expect(409);
  await run({ snapshot, limit: 1, format: 'excel' }).expect(409);
  const fresh = (await run({}).expect(200)).body;
  expect(fresh.summary.pending).toBe(0);
  expect(fresh.summary.activeGrossCents).toBe(77);
}, 30000);
it('invoice workspace follows preparation, unmatched outcome, expiry and immutable historical retrieval', async () => {
  const t = await documentTrial();
  const { run, who } = await workspaceOperator(t);
  expect((await run({}).expect(200)).body.data[0]).toMatchObject({
    preparation: 'Current',
    portion: { grossCents: 58 },
    unclaimed: { grossCents: 58 },
  });
  const view = await t.send();
  t.mock.respond = () => null;
  const uncertain = await t.send(view, 'mock');
  const waiting = (await run({ task: 'unmatched' }).expect(200)).body;
  expect(waiting.data[0]).toMatchObject({
    acknowledgement: 'uncertain',
    flags: expect.arrayContaining(['blocked', 'unmatched']),
  });
  t.mock.respond = ({ payload }) => localMatch(payload);
  const matched = await t.send(uncertain, 'mock');
  const ref = matched.document!.record!.reference;
  const report = (await run({ reference: ref }).expect(200)).body;
  expect(report).toMatchObject({
    total: 1,
    summary: { unmatched: 0, blocked: 0, activeGrossCents: 58 },
  });
  expect(report.data[0].flags).toContain('matched');
  t.advance(600000);
  expect((await run({ task: 'expiring' }).expect(200)).body.total).toBe(1);
  t.advance(300000);
  expect((await run({ task: 'expired' }).expect(200)).body.data[0]).toMatchObject({
    preparation: 'Expired',
    approval: 'Expired',
    document: ref,
  });
  await run({ snapshot: report.snapshot, format: 'excel', reference: ref }).expect(409);
  const old = (await t.read(who.token, t.inspect(t.ref)).expect(200)).body;
  expect(old.data.document.record).toEqual(matched.document!.record);
  expect(old.data.document.canExport).toBe(false);
}, 30000);
it('invoice workspace hides other customers, preparers, wildcard access and inaccessible return sites before totals', async () => {
  const t = await draftTrial();
  const note = await t.create();
  const ref = note.current!.reference;
  const { who, run } = await workspaceOperator(t);
  const alias = await workspaceOperator(t, deskGrants, t.verified.get(maker.id)!.person);
  expect((await alias.run().expect(200)).body.total).toBe(0);
  for (const required of [
    rights.reconciliation,
    rights.finalReview,
    'customers.read',
    rights.document,
  ]) {
    const limited = await workspaceOperator(t, [...deskGrants.filter((g) => g !== required), '*']);
    await limited.run().expect(403);
  }
  const other = String(
    (
      await Location.create({
        name: 'Training return warehouse',
        code: randomUUID().slice(0, 8),
        type: 'WAREHOUSE',
      })
    )._id,
  );
  const empty = async () => {
    const r = (await run({ reference: ref }).expect(200)).body;
    expect(r).toMatchObject({ total: 0, data: [], summary: { pending: 0, activeGrossCents: 0 } });
    expect(JSON.stringify(r)).not.toContain(ref);
  };
  const visible = (await run({}).expect(200)).body;
  expect(visible.total).toBe(1);
  t.customerScope.set(who.id, []);
  await empty();
  await t.read(who.token, t.inspect(ref)).expect(404);
  await run({ format: 'excel', snapshot: visible.snapshot }).expect(409);
  t.customerScope.set(who.id, [customerId]);
  t.sites.set(who.id, 'all');
  await run().expect(403);
  t.sites.set(who.id, [other]);
  await empty();
  t.sites.set(who.id, [warehouseId]);
  expect((await run({ warehouseId: other }).expect(200)).body.total).toBe(0);
  t.sites.set(t.clerk.id, [warehouseId, other]);
  await t.ret(await t.claim('1', other)).expect(201);
  await empty();
  t.sites.set(who.id, [warehouseId, other]);
  const blocked = (await run({ task: 'blocked' }).expect(200)).body;
  expect(blocked.total).toBe(1);
  expect(blocked.data[0].warnings.join()).toContain('Return history');
  await Session.updateMany({ userId: who.id }, { $set: { revokedAt: new Date() } });
  await run().expect(401);
}, 30000);
it('invoice workspace exports only the verified filtered set with restricted audit and rechecks revocation before commit', async () => {
  const t = await draftTrial();
  const a = await t.approve(await t.create(['0.25']));
  await t.create(['0.5']);
  const { who, run } = await workspaceOperator(t);
  const readOnly = await workspaceOperator(
    t,
    deskGrants.filter((g) => g !== rights.reconciliationExport),
  );
  const restricted = (await readOnly.run().expect(200)).body;
  expect(restricted.canExport).toBe(false);
  await readOnly.run({ format: 'excel', snapshot: restricted.snapshot }).expect(403);
  const q = { task: 'pending', limit: 1 };
  const screen = (await run(q).expect(200)).body;
  const request = { ...q, format: 'excel', snapshot: screen.snapshot };
  const business = async () =>
    (await allRecords()).filter(
      ([n]) => !['audit_logs', 'sales_review_events'].includes(String(n)),
    );
  const before = await business();
  const copy = (await run(request).expect(200)).body;
  expect(copy.data).toEqual(screen.data);
  expect(copy.total).toBe(1);
  expect(JSON.stringify(copy)).not.toMatch(
    /margin|profit|costCents|sessionId|supplyId|actorId|phone|email|fingerprint|MOCK-ACK/i,
  );
  expect(JSON.stringify(copy)).not.toContain(a.current!.reference);
  expect(await business()).toEqual(before);
  const count = () => AuditLog.countDocuments({ entityType: 'trading_report', actorId: who.id });
  expect(await count()).toBe(1);
  const insert = AuditLog.create.bind(AuditLog);
  const during = vi.spyOn(AuditLog, 'create').mockImplementation((async (
    ...args: Parameters<typeof insert>
  ) => {
    const value = await insert(...args);
    await Role.updateOne(
      { _id: who.role },
      { $pull: { permissions: rights.reconciliationExport } },
    );
    return value;
  }) as typeof insert);
  try {
    await run(request).expect(403);
  } finally {
    during.mockRestore();
  }
  expect(await count()).toBe(1);
}, 30000);
it('invoice workspace excludes released claims and fails closed on altered allocation history', async () => {
  const t = await draftTrial();
  const saved = await t.create();
  const { run } = await workspaceOperator(t);
  await t.judgeDraft(t.act(await t.review(saved.current!.reference), 'reject')).expect(201);
  const old = (await run({ task: 'closed' }).expect(200)).body;
  expect(old).toMatchObject({ total: 1, summary: { activeGrossCents: 0, outstanding: 0 } });
  t.histories.delete(t.doc.id);
  expect((await run().expect(200)).body.data[0].warnings.join()).toContain('external history');
  const result = await mongoose.connection
    .db!.collection('sales_review_events')
    .updateOne(
      { kind: 'invoice-simulation', orderId: t.doc.id },
      { $set: { 'record.totals.taxCents': 90 } },
    );
  expect(result.modifiedCount).toBe(1);
  const failed = await run().expect(409);
  expect(JSON.stringify(failed.body)).not.toContain(saved.current!.reference);
}, 30000);

const packets = (orderId: string) =>
  mongoose.connection
    .db!.collection('sales_review_events')
    .find({ kind: 'invoice-preparation', orderId })
    .sort({ sequence: 1 })
    .toArray();
it('private preparation binds the approved evidence, expires and leaves the entire business database unchanged', async () => {
  const t = await preparationTrial();
  expect(t.prior.readiness?.canPrepare).toBe(false);
  expect(t.checked.readiness?.canPrepare).toBe(true);
  const other = async () =>
    (await allRecords()).filter(
      ([n]) => !['sales_review_events', 'audit_logs'].includes(String(n)),
    );
  const before = await other();
  const originalHistory = t.checked.history;
  t.advance(60000);
  const result = (await t.seal().expect(201)).body.data as Simulation;
  expect(result.readiness?.records).toMatchObject([
    {
      reference: t.ref,
      revision: 2,
      preparation: expect.stringMatching(/^PREP-[0-9A-F]{24}$/),
      state: 'Current',
      expiresAt: t.checked.current!.expiresAt,
      totals: { netCents: 100, taxCents: 16, grossCents: 116 },
    },
  ]);
  expect(result.canIssue).toBe(false);
  expect(result.history).toEqual(originalHistory);
  expect(result.lines).toEqual(t.checked.lines);
  expect(result.readiness?.canPrepare).toBe(false);
  expect(JSON.stringify(result)).not.toMatch(
    /cost|margin|profit|sessionId|supplyId|person|fingerprint|floorBps|auditId|stamp|fiscalId|invoiceNumber/i,
  );
  expect(await other()).toEqual(before);
  const copy = await packets(t.doc.id);
  expect(copy).toHaveLength(1);
  expect(copy[0]).toMatchObject({
    orderId: t.doc.id,
    approved: {
      record: t.checked.current,
      snapshot: { order: t.doc, deliveries: t.checked.deliveries, supply: t.supply },
    },
    policy: { commercialVersion: 1, taxVersion: t.doc.assessment.version },
    basis: t.checked.lines,
  });
  expect(
    await AuditLog.countDocuments({ entityType: 'invoice_preparation', entityId: t.doc.id }),
  ).toBe(1);
  t.advance(840000);
  expect((await t.readFinal()).readiness?.records[0]?.state).toBe('Expired');
  await t.seal({ ...t.cmd, requestId: randomUUID() }).expect(409);
  expect(await packets(t.doc.id)).toEqual(copy);
}, 30000);
it('private preparation serializes matching retries, conflicting requests and concurrent independent reviewers', async () => {
  const t = await preparationTrial();
  const other = await person(sealRights);
  t.enroll(other);
  const second = t.act(await t.readFinal(other), 'prepare');
  const results = await Promise.all([t.seal(), t.seal(), t.seal(second, other)]);
  const status = results.map((r) => r.status);
  expect([
    [201, 200, 409],
    [200, 201, 409],
    [409, 409, 201],
  ]).toContainEqual(status);
  const first = status[2] === 201 ? second : t.cmd;
  const actor = status[2] === 201 ? other : t.judge;
  const reply = await t.seal(first, actor).expect(200);
  expect(reply.body.data.readiness.records[0].preparation).toBe(
    (await packets(t.doc.id))[0]!.preparation,
  );
  await t.seal({ ...first, reason: 'Changed evidence' }, actor).expect(409);
  await t.seal({ ...first, requestId: randomUUID() }, actor).expect(409);
  expect(await packets(t.doc.id)).toHaveLength(1);
}, 30000);
it('private preparation preserves partial balances, blocks stale allocation views and invalidates withdrawn evidence', async () => {
  const t = await preparationTrial('0.5');
  const second = await t.create(['0.5']);
  await t.seal().expect(409);
  const renewed = await t.readFinal();
  await t.seal(t.act(renewed, 'prepare')).expect(201);
  const approved = await t.approve(second);
  const path = t.inspect(approved.current!.reference);
  const current = (await t.read(t.judge.token, path).expect(200)).body.data;
  await t.post(t.judge, path, t.act(current, 'prepare')).expect(201);
  const records = await packets(t.doc.id);
  expect(records.map((p) => p.approved.record.totals.grossCents)).toEqual([58, 58]);
  const view = await t.view();
  expect(view.lines[0]!.remaining.grossCents).toBe(0);
  expect(view.readiness?.records).toHaveLength(2);
  await t.write(t.act(view, 'withdraw')).expect(201);
  const after = await t.view();
  expect(after.lines[0]!.unclaimed.grossCents).toBe(58);
  expect(after.readiness?.records.map((r) => r.state)).toEqual(['Current', 'Invalidated']);
  expect(await packets(t.doc.id)).toEqual(records);
}, 30000);
it('private preparation detects residual-cent conflicts without changing approved amounts', async () => {
  const t = await preparationTrial('0.33');
  await t.seal().expect(201);
  const later = await t.approve(await t.create(['0.33']));
  const path = t.inspect(later.current!.reference);
  const next = (await t.read(t.judge.token, path).expect(200)).body.data as Simulation;
  expect(next.current!.totals.taxCents).toBe(6);
  expect(next.readiness).toMatchObject({
    canPrepare: false,
    holds: ['rounding'],
    taxCheck: { documentTax: 5, groupedTax: 5, matches: false },
  });
  await t.post(t.judge, path, t.act(next, 'prepare')).expect(409);
  expect(await packets(t.doc.id)).toHaveLength(1);
}, 30000);
it('private preparation enforces independent people, exact grants, active sites, current sessions and explicit decisions', async () => {
  const t = await preparationTrial();
  await t.seal(t.act(t.prior, 'prepare')).expect(409);
  await t.seal(t.cmd, t.inspector).expect(403);
  await t.seal({ ...t.cmd, revision: 1 }).expect(409);
  await t.seal({ ...t.cmd, amount: 100 }).expect(400);
  const alias = await person(sealRights);
  t.enroll(alias, t.verified.get(maker.id)!.person);
  await t.seal(t.cmd, alias).expect(403);
  const star = await person(['*', 'sales.*', rights.simulationReview, ...simulationAccess]);
  t.enroll(star);
  await t.seal(t.cmd, star).expect(403);
  t.sites.set(t.judge.id, [String(new Types.ObjectId())]);
  await t.seal().expect(404);
  t.sites.set(t.judge.id, 'all');
  await t.seal().expect(403);
  t.sites.set(t.judge.id, [warehouseId]);
  await Session.updateMany({ userId: t.judge.id }, { revokedAt: new Date() });
  await t.seal().expect(401);
  expect(await packets(t.doc.id)).toEqual([]);
}, 30000);
it('private preparation stops after policy, payment, supply and return changes and invalidates earlier evidence', async () => {
  const t = await preparationTrial();
  t.policy.version++;
  expect((await t.readFinal()).readiness?.holds).toContain('policy');
  await t.seal().expect(409);
  t.policy.version--;
  t.histories.set(t.doc.id, { ...t.external, firstPaymentAt: t.supply.at });
  await t.seal().expect(409);
  t.histories.set(t.doc.id, t.external);
  t.supplies.delete(t.doc.id);
  await t.seal().expect(409);
  t.supplies.set(t.doc.id, t.supply);
  await t.seal().expect(201);
  const before = await packets(t.doc.id);
  await t.ret(await t.claim()).expect(201);
  expect((await t.readFinal()).readiness?.records[0]?.state).toBe('Invalidated');
  t.changeRate();
  expect((await t.readFinal()).holds).toContain('tax');
  expect(await packets(t.doc.id)).toEqual(before);
}, 30000);
it('private preparation aborts on failed audit or permission withdrawal at commit, then rejects corrupted evidence', async () => {
  const t = await preparationTrial();
  const original = AuditLog.create.bind(AuditLog);
  const fail = vi
    .spyOn(AuditLog, 'create')
    .mockRejectedValueOnce(new Error('Fictional audit interruption'));
  try {
    await t.seal().expect(500);
  } finally {
    fail.mockRestore();
  }
  expect(await packets(t.doc.id)).toEqual([]);
  let changed = 0;
  const race = vi.spyOn(AuditLog, 'create').mockImplementation((async (
    ...args: Parameters<typeof original>
  ) => {
    const result = await original(...args);
    changed += (
      await Role.updateOne({ _id: t.judge.role }, { $pull: { permissions: rights.finalReview } })
    ).modifiedCount;
    return result;
  }) as typeof original);
  try {
    await t.seal().expect(403);
  } finally {
    race.mockRestore();
  }
  expect(changed).toBe(1);
  expect(await packets(t.doc.id)).toEqual([]);
  expect(
    await AuditLog.countDocuments({ entityType: 'invoice_preparation', entityId: t.doc.id }),
  ).toBe(0);
  await Role.updateOne({ _id: t.judge.role }, { $addToSet: { permissions: rights.finalReview } });
  await t.seal(t.act(await t.readFinal(), 'prepare')).expect(201);
  await mongoose.connection
    .db!.collection('sales_review_events')
    .updateOne({ kind: 'invoice-preparation', orderId: t.doc.id }, { $set: { reason: 'Altered' } });
  await t.read(t.judge.token, t.inspect(t.ref)).expect(409);
}, 30000);

it('private preparation rehearses synthetic numbering, interrupted work, bounded retry and matching receipts in isolation', async () => {
  const t = await preparationTrial();
  await t.seal().expect(201);
  const [snapshot] = await packets(t.doc.id);
  const p = {
    preparation: snapshot!.preparation,
    fingerprint: snapshot!.fingerprint,
    approved: snapshot!.approved,
  };
  const fake = rehearsal();
  const extra = (suffix: string) => ({ ...p, preparation: 'MOCK-INPUT-' + suffix });
  const before = await Counter.find().lean();
  await expect(fake.prepare(p, true)).rejects.toThrow('Interrupted before commit');
  expect(await fake.jobs()).toEqual([]);
  const [a, b, c, d, e] = await Promise.all([
    fake.prepare(p),
    fake.prepare(p),
    fake.prepare(extra('C')),
    fake.prepare(extra('D')),
    fake.prepare(extra('E')),
  ]);
  expect(a).toEqual(b);
  expect(new Set([a.identity, c.identity, d.identity, e.identity]).size).toBe(4);
  expect((await fake.jobs()).map((j) => j.identity)).toEqual([
    'MOCK-ONLY-00000001',
    'MOCK-ONLY-00000002',
    'MOCK-ONLY-00000003',
    'MOCK-ONLY-00000004',
  ]);
  await expect(fake.prepare({ ...p, fingerprint: 'changed' })).rejects.toThrow(
    'Conflicting replay',
  );
  const uncertain = await fake.record(p, 'interrupt');
  expect(uncertain.state).toBe('uncertain');
  await expect(fake.record(p, 'retry')).rejects.toThrow('Reconciliation required');
  await expect(fake.record(p, 'ack', fake.ack(c, 1))).rejects.toThrow('Unmatched response');
  const success = await fake.record(p, 'ack', fake.ack(a, 1));
  expect(success.state).toBe('successful');
  expect(await fake.record(p, 'ack', fake.ack(a, 1))).toEqual(success);
  await expect(fake.record(extra('C'), 'ack', fake.ack(c, 1))).rejects.toThrow(
    'Unreconciled receipt',
  );
  expect((await fake.record(extra('C'), 'refused')).state).toBe('failed');
  await expect(fake.record(extra('C'), 'retry')).rejects.toThrow('Reconciliation required');
  expect((await fake.record(extra('D'), 'cancel')).state).toBe('cancelled');
  expect((await fake.prepare(extra('D'))).identity).toBe(d.identity);
  for (const i of [1, 2]) {
    await fake.record(extra('E'), 'unknown');
    expect(await fake.record(extra('E'), 'confirmed-unsent')).toMatchObject({
      state: 'pending',
      attempts: i,
      payload: e.payload,
      identity: e.identity,
    });
  }
  await fake.record(extra('E'), 'unknown');
  await expect(fake.record(extra('E'), 'confirmed-unsent')).rejects.toThrow(
    'Reconciliation required',
  );
  expect((await fake.prepare(extra('F'))).identity).toBe('MOCK-ONLY-00000005');
  expect(await Counter.find().lean()).toEqual(before);
  expect(await packets(t.doc.id)).toEqual([snapshot]);
}, 30000);

it('private preparation refuses an expired previous share and a revoked draft session while preserving the original approvals', async () => {
  const t = await preparationTrial('0.5');
  t.advance(60000);
  const next = await t.approve(await t.create(['0.5']));
  const path = t.inspect(next.current!.reference);
  const get = async () => (await t.read(t.judge.token, path).expect(200)).body.data as Simulation;
  const previous = await get();
  expect(previous.readiness?.canPrepare).toBe(true);
  await t.post(t.judge, path, t.act(previous, 'prepare')).expect(201);
  const initial = await get();
  expect(initial.readiness?.records[0]?.expiresAt).toBe(t.checked.current!.expiresAt);
  t.advance(840000);
  const after = await get();
  expect(after.approval).toBe('Current');
  expect(after.readiness?.holds).toContain('stale');
  expect(after.readiness?.records[0]?.state).toBe('Expired');
  await t.post(t.judge, path, t.act(previous, 'prepare')).expect(409);
  await Session.updateMany({ userId: t.inspector.id }, { revokedAt: new Date() });
  const denied = await get();
  expect(denied.approval).toBe('Invalidated');
  expect(denied.history).toEqual(previous.history);
  await t.post(t.judge, path, t.act(denied, 'prepare')).expect(409);
  expect(await packets(t.doc.id)).toHaveLength(1);
}, 30000);

async function invoiceRead(t: Pick<Awaited<ReturnType<typeof pickingTrial>>, 'read' | 'doc'>) {
  await Role.updateOne(
    { _id: maker.role },
    { $addToSet: { permissions: { $each: [...invoiceCheckAccess] } } },
  );
  const path = '/orders/' + t.doc.id + '/invoice-check';
  return (who = maker) => t.read(who.token, path);
}
async function allRecords() {
  const db = mongoose.connection.db!;
  const names = (await db.listCollections({}, { nameOnly: true }).toArray())
    .map((r) => r.name)
    .sort();
  return Promise.all(
    names.map(async (name) => [name, await db.collection(name).find().sort({ _id: 1 }).toArray()]),
  );
}
it('invoice check flags payment before stock, duplicate previous references and uncertain fiscal outcomes without writing', async () => {
  const t = await dispatchTrial();
  await t.action('save', await t.command()).expect(201);
  const get = await invoiceRead(t);
  const before = await allRecords();
  const unknown = await get().expect(200);
  expect(unknown.body.data.reasons).toEqual(
    expect.arrayContaining(['timing', 'unissued', 'missing']),
  );
  expect(unknown.body.data.deliveries).toEqual([]);
  const at = new Date(Date.parse(t.doc.confirmedAt) - 60000).toISOString();
  const source = {
    orderId: t.doc.id,
    customerId,
    warehouseId,
    firstPaymentAt: at,
    claims: [
      { reference: 'Prior-A', state: 'issued', at },
      { reference: ' prior-a ', state: 'unknown', at },
    ],
  };
  t.histories.set(t.doc.id, source);
  const [a, b] = await Promise.all([get().expect(200), get().expect(200)]);
  expect(a.headers['cache-control']).toContain('no-store');
  expect(a.body).toEqual(b.body);
  expect(a.body.data).toMatchObject({
    canIssue: false,
    external: { firstPaymentAt: at, firstInvoiceAt: at, claims: 2 },
  });
  expect(a.body.data.reasons).toEqual(
    expect.arrayContaining(['payment', 'previous', 'duplicate', 'uncertain', 'unissued']),
  );
  expect(JSON.stringify(a.body)).not.toMatch(
    /prior-a|profit|margin|cost|person|threshold|binding|cents|stamp|token|customerId/i,
  );
  t.histories.set(t.doc.id, { ...source, customerId: 'wrong' });
  await get().expect(409);
  await get().query({ canIssue: true }).expect(400);
  expect(await allRecords()).toEqual(before);
}, 30000);

it('invoice check replays historical prices and tax for repeated lines and partial handover independently of current rates', async () => {
  const t = await returnTrial(['1', '0'], 'BOX', undefined, false, ['1', '1']);
  const get = await invoiceRead(t);
  const first = (await get().expect(200)).body.data;
  expect(first.lines).toEqual([
    { issued: '2', handedOver: '0', corrected: '0', outstanding: '0' },
    { issued: '0', handedOver: '0', corrected: '0', outstanding: '2' },
  ]);
  expect(first.reasons).toEqual(expect.arrayContaining(['custody', 'partial']));
  await t.handover();
  t.changeRate();
  await Item.updateOne({ _id: itemId }, { unitConversions: [{ unit: 'BOX', baseQuantity: '99' }] });
  const before = await allRecords();
  const result = (await get().expect(200)).body.data;
  expect(result.lines[0].handedOver).toBe('2');
  expect(result.reasons).not.toContain('custody');
  expect(result.reasons).toContain('partial');
  expect(result.canIssue).toBe(false);
  expect(await allRecords()).toEqual(before);
}, 30000);

it('invoice check preserves exact fractions and fails closed on changed tax or conversion evidence', async () => {
  const t = await pickingTrial(['0.25'], 'PCS');
  const get = await invoiceRead(t);
  const original = (await orders().findOne({ _id: t.doc.id }))!;
  expect(original.document.assessment).toMatchObject({ netCents: 25, taxCents: 4, grossCents: 29 });
  expect((await get().expect(200)).body.data.lines[0].outstanding).toBe('0.25');
  await orders().updateOne({ _id: t.doc.id }, { $set: { 'document.assessment.taxCents': 5 } });
  await get().expect(409);
  await orders().updateOne(
    { _id: t.doc.id },
    { $set: { 'document.assessment.taxCents': 4, 'document.lines.0.factor': '2' } },
  );
  await get().expect(409);
}, 30000);

it('invoice check counts only posted corrections, verifies handover and never nets a return as a credit', async () => {
  const t = await returnTrial(['3'], 'PCS');
  const get = await invoiceRead(t);
  const change = await t.authorize(['1']);
  expect((await get().expect(200)).body.data.reasons).toContain('correction');
  await t.run(change, t.checker).expect(201);
  await t.handover();
  await t.ret(await t.prepareReturn(), t.judge).expect(201);
  const before = await allRecords();
  const outcome = (await get().expect(200)).body.data;
  expect(outcome.lines).toEqual([
    { issued: '2', handedOver: '2', corrected: '1', outstanding: '1' },
  ]);
  expect(outcome.reasons).toContain('returns');
  expect(outcome.reasons).not.toContain('correction');
  expect(await allRecords()).toEqual(before);
  const db = mongoose.connection.db!;
  const delivery = await issueTable(db).findOne({ orderId: t.doc.id });
  const changed = await db
    .collection('sales_review_events')
    .updateOne(
      { kind: 'customer-handover', deliveryId: delivery!._id },
      { $set: { proof: 'changed' } },
    );
  expect(changed.modifiedCount).toBe(1);
  await get().expect(409);
}, 30000);

it('invoice check detects a missing posting behind a retained delivery audit', async () => {
  const t = await returnTrial(['1'], 'PCS');
  const get = await invoiceRead(t);
  await get().expect(200);
  const changed = await issueTable(mongoose.connection.db!).updateOne(
    { orderId: t.doc.id },
    { $set: { orderId: String(new Types.ObjectId()) } },
  );
  expect(changed.modifiedCount).toBe(1);
  await get().expect(409);
}, 30000);

it('invoice check requires exact creator, person, grants, warehouse and live session', async () => {
  const t = await pickingTrial();
  const path = '/orders/' + t.doc.id + '/invoice-check';
  await t.read(maker.token, path).expect(403);
  const get = await invoiceRead(t);
  const other = await person([...invoiceCheckAccess]);
  t.enroll(other);
  await get(other).expect(404);
  t.sites.set(maker.id, 'all');
  await get().expect(403);
  t.sites.set(maker.id, [String(new Types.ObjectId())]);
  await get().expect(404);
  t.sites.set(maker.id, [warehouseId]);
  const personId = t.verified.get(maker.id)!;
  t.enroll(maker);
  await get().expect(404);
  t.verified.set(maker.id, personId);
  await get().expect(200);
  await Role.updateOne({ _id: maker.role }, { $set: { permissions: ['*'] } });
  await get().expect(403);
  await Role.updateOne({ _id: maker.role }, { $set: { permissions: [...invoiceCheckAccess] } });
  await Session.updateMany({ userId: maker.id }, { $set: { revokedAt: new Date() } });
  await get().expect(401);
}, 30000);

it('invoice check withholds cross-site returns and blocks issuance even with complete fulfillment and no prior claims', async () => {
  const t = await returnTrial(['2'], 'PCS');
  await t.handover();
  const get = await invoiceRead(t);
  t.histories.set(t.doc.id, {
    orderId: t.doc.id,
    customerId,
    warehouseId,
    firstPaymentAt: null,
    claims: [],
  });
  expect((await get().expect(200)).body.data).toMatchObject({
    canIssue: false,
    reasons: ['timing'],
    progress: 'Fully delivered',
  });
  const other = String(
    (await Location.create({ name: 'Sample second site', code: 'RX', type: 'WAREHOUSE' }))._id,
  );
  t.sites.set(t.clerk.id, [warehouseId, other]);
  await t.ret(await t.claim('1', other)).expect(201);
  await get().expect(403);
  t.sites.set(maker.id, [warehouseId, other]);
  expect((await get().expect(200)).body.data.reasons).toContain('returns');
  await Location.updateOne({ _id: other }, { isActive: false });
  await get().expect(403);
}, 30000);

const reportRights = [
  ...returnRights,
  'reports.read',
  rights.issueCosts,
  rights.returnCosts,
  'inventory.costs.read',
  'inventory.movements.read',
  'inventory.reconciliation.read',
  rights.orders,
  rights.reportMargin,
  rights.margin,
  rights.evidence,
  draftRights.read,
  rights.reversalRead,
];
it('trading reports tie actual FIFO to fully delivered creator lines and remove returned lines from provisional margin', async () => {
  const t = await returnTrial(['3'], 'PCS');
  await t.handover();
  const reader = await person(reportRights);
  t.enroll(reader);
  await Role.updateOne(
    { _id: maker.role },
    { $addToSet: { permissions: { $each: reportRights } } },
  );
  const run = (kind: string, actor = reader, site = warehouseId) =>
    request(t.server)
      .post('/api/v1/reports/run')
      .set('Authorization', actor.token)
      .send({ kind, site });
  const read = async (kind: string, actor = reader) => {
    const r = await run(kind, actor);
    expect(r.status, kind + JSON.stringify(r.body.error)).toBe(200);
    return r.body;
  };
  expect((await read('sales')).data[0].amounts).toEqual({
    ordered: '3',
    completed: '3',
    outstanding: '0',
  });
  expect((await read('sales')).total).not.toHaveProperty('money');
  expect((await read('deliveries')).data[0].amounts.issued).toBe('3');
  expect((await read('orders')).data).toEqual([]);
  expect((await read('margin')).data).toEqual([]);
  const price = (await read('orders', maker)).total.money.net;
  const before = await snapshotStockState();
  const margin = await read('margin', maker);
  expect(margin.total.money).toEqual({ net: price, cost: 100, profit: price - 100 });
  expect(margin.data[0].margin).toMatch(/%$/);
  expect(await snapshotStockState()).toEqual(before);
  await t.ret(await t.prepareReturn(), t.judge).expect(201);
  expect((await read('costs')).total.money).toEqual({ issuedCost: 100, restoredCost: 33 });
  expect((await read('margin', maker)).data).toEqual([]);
  expect((await read('sales')).data[0].amounts.outstanding).toBe('0');
  expect((await read('returns')).data[0].amounts.restocked).toBe('1');
  expect((await read('custody')).data).toEqual([]);
  const { reference } = (await t.ret(await t.claim('2')).expect(201)).body.data;
  await t.ret(t.receive(reference, '2')).expect(201);
  expect((await read('custody')).data[0].amounts.held).toBe('2');
  await t
    .ret({
      ...t.inspect(reference),
      lines: [{ row: 1, restock: '0', quarantine: '1', damaged: '1' }],
    })
    .expect(201);
  expect((await read('custody')).data[0].amounts).toMatchObject({
    held: '2',
    quarantine: '1',
    damaged: '1',
    restocked: '0',
  });
  await Role.updateOne({ _id: maker.role }, { $pull: { permissions: rights.reportMargin } });
  await run('margin', maker).expect(403);
}, 30000);
it('trading reports keep corrections separate from posted dispatch and reconcile net delivery', async () => {
  const t = await returnTrial(['3'], 'PCS');
  await t.run(await t.authorize(['1']), t.checker).expect(201);
  const reader = await person(reportRights);
  t.enroll(reader);
  const read = async (kind: string) =>
    (
      await request(t.server)
        .post('/api/v1/reports/run')
        .set('Authorization', reader.token)
        .send({ kind, site: warehouseId })
        .expect(200)
    ).body;
  expect((await read('sales')).data[0].amounts).toEqual({
    ordered: '3',
    completed: '2',
    outstanding: '1',
  });
  expect((await read('corrections')).data[0].amounts.corrected).toBe('1');
  expect((await read('costs')).total.money).toEqual({ issuedCost: 100, restoredCost: 33 });
}, 30000);
it('trading reports require both sites before counting held goods and protect changed batches and packing factors', async () => {
  await Item.updateOne({ _id: itemId }, { trackBatch: true });
  const t = await returnTrial(['1', '1'], 'BOX', 'First lot');
  const other = String(
    (await Location.create({ code: 'REVIEW', name: 'Returns site', type: 'WAREHOUSE' }))._id,
  );
  await t.handover();
  for (const who of [t.clerk, t.judge]) t.sites.set(who.id, [warehouseId, other]);
  const cmd = await t.prepareReturn('1', other, 3);
  const reader = await person(reportRights);
  t.enroll(reader);
  const run = (kind: string) =>
    request(t.server)
      .post('/api/v1/reports/run')
      .set('Authorization', reader.token)
      .send({ kind, site: other });
  await run('returns').expect(403);
  t.sites.set(reader.id, [other]);
  expect((await run('custody').expect(200)).body.total.count).toBe(0);
  t.sites.set(reader.id, [warehouseId, other]);
  await Item.updateOne({ _id: itemId }, { unitConversions: [{ unit: 'BOX', baseQuantity: '9' }] });
  expect((await run('custody').expect(200)).body.data[0]).toMatchObject({
    tracking: 'Second lot',
    detail: expect.stringContaining('1 BOX = 2 PCS'),
  });
  await t.ret(cmd, t.judge).expect(201);
  expect((await run('costs').expect(200)).body.total.money).toEqual({ restoredCost: 70 });
  t.sites.set(reader.id, [other]);
  expect((await run('costs').expect(200)).body.total).toEqual({ count: 0, units: [] });
}, 30000);
it('customer return needs trusted corrected handover, locks competing claims and blocks further reversal', async () => {
  const t = await returnTrial(['3'], 'PCS');
  await t.ret(await t.claim()).expect(409);
  await t.run(await t.authorize(['1']), t.checker).expect(201);
  await t.handover();
  await t.run(t.input(['1'])).expect(409);
  expect((await t.returnHistory()).remaining[0].available).toBe('2');
  await t.ret(await t.claim('2.001')).expect(409);
  const cmd = await t.claim('2');
  const results = await Promise.all([t.ret(cmd), t.ret({ ...cmd, requestId: randomUUID() })]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expect((await t.returnHistory()).remaining).toEqual([]);
  expect((await t.ret({ action: 'history' }).expect(200)).body.data).toHaveLength(1);
});
it('customer return restores exact cents once, preserves fulfillment, isolates costs and verifies posting links', async () => {
  const t = await returnTrial(['3'], 'PCS');
  await t.handover();
  const before = await orders().findOne({ _id: t.doc.id });
  for (const cents of [33, 34, 33]) {
    const cmd = await t.prepareReturn();
    const pair = await Promise.all([t.ret(cmd, t.judge), t.ret(cmd, t.judge)]);
    expect(pair.map((x) => x.status).sort()).toEqual([200, 201]);
    expect(pair[0]!.body).toEqual(pair[1]!.body);
    expect(JSON.stringify(pair[0]!.body)).not.toMatch(
      /cost|profit|cents|price|margin|stamp|person|layer|binding/i,
    );
    const target = { reference: cmd.reference, revision: 5 };
    for (const action of ['print', 'excel'])
      expect((await t.ret({ ...target, action }).expect(200)).body).toEqual(pair[0]!.body);
    await t.ret({ ...target, action: 'costs' }).expect(403);
    expect(
      (await t.ret({ ...target, action: 'costs' }, t.judge).expect(200)).body.data.restoredCents,
    ).toBe(cents);
    await t.ret({ ...cmd, requestId: randomUUID() }, t.judge).expect(409);
  }
  expect((await t.returnHistory()).remaining).toEqual([]);
  expect(await orders().findOne({ _id: t.doc.id })).toEqual(before);
  expect((await t.detail()).body.data.progress).toBe('Fully delivered');
  expect((await StockBalance.findOne({ itemId }).orFail()).value).toBe(240);
  const moves = await StockMovement.find({ itemId, movementType: 'SALE_RETURN' }).sort({
    movementNo: 1,
  });
  expect(moves.map((x) => x.totalCost)).toEqual([33, 34, 33]);
  for (const move of moves) {
    const layer = await CostLayer.findById(move.layerCreated).orFail();
    expect(layer.receivedAt).toEqual(move.postedAt);
    expect(layer.createdFromLayerId).toBeDefined();
    expect(move.reversalOf).toBeUndefined();
    await expect(
      reverse({ movementId: move._id, postedBy: maker.id, idempotencyKey: randomUUID() }),
    ).rejects.toThrow('Delivery reversal is disabled');
  }
  for (const name of [
    'invoices',
    'credit_notes',
    'refunds',
    'payments',
    'journal_entries',
    'customer_balances',
    'receivables',
    'stock_reservations',
  ])
    expect(await mongoose.connection.db!.collection(name).countDocuments()).toBe(0);
  await CostLayer.updateOne({ _id: moves[0]!.layerCreated }, { originalValue: 99 });
  await t.ret({ action: 'history' }).expect(409);
});
it('customer return distinguishes custody, discrepancies and held quantities from fractional saleable stock', async () => {
  const t = await returnTrial(['3'], 'PCS');
  await t.handover();
  const { reference } = (await t.ret(await t.claim('3')).expect(201)).body.data;
  const before = await snapshotStockState();
  const receive = t.receive(reference, '2.5');
  await t.ret(receive).expect(409);
  await t.ret({ ...receive, discrepancy: 'Half unit missing' }).expect(201);
  const inspect = t.inspect(reference, '0.125');
  await t.ret(inspect).expect(409);
  await t
    .ret({ ...inspect, lines: [{ row: 1, restock: '0.125', quarantine: '1.375', damaged: '1' }] })
    .expect(201);
  await t.ret(t.decide(reference)).expect(403);
  await t.ret(t.decide(reference), t.judge).expect(201);
  expect((await snapshotStockState()).slice(1)).toEqual(before.slice(1));
  expect(
    (
      await AuditLog.find({ entityType: 'customer_return', 'after.reference': reference }).sort({
        _id: 1,
      })
    ).map((e) => e.action),
  ).toEqual([
    'customer_return.requested',
    'customer_return.received',
    'customer_return.inspected',
    'customer_return.approved',
  ]);
  await t.ret(t.returnPost(reference), t.judge).expect(201);
  const m = await StockMovement.findOne({ itemId, movementType: 'SALE_RETURN' }).orFail();
  expect(m.quantity.toString()).toBe('0.125');
  expect(m.totalCost).toBe(4);
  expect((await t.returnHistory()).remaining[0].available).toBe('0.5');
  await t.ret(await t.claim('0.51')).expect(409);
});

it('customer return authorizes both warehouses, keeps original pack and batch, and recovers encrypted stock evidence', async () => {
  await Item.updateOne({ _id: itemId }, { trackBatch: true });
  const t = await returnTrial(['1', '1'], 'BOX', 'First lot');
  await Item.updateOne({ _id: itemId }, { unitConversions: [{ unit: 'BOX', baseQuantity: '9' }] });
  const other = String(
    (await Location.create({ code: 'RT2', name: 'Returns site', type: 'WAREHOUSE' }))._id,
  );
  await t.handover();
  const cmd = await t.claim('1', other, 3);
  await t.ret(cmd).expect(403);
  t.sites.set(t.clerk.id, [warehouseId, other]);
  const { reference } = (await t.ret(cmd).expect(201)).body.data;
  await t.ret({ action: 'history' }, t.judge).expect(403);
  t.sites.set(t.judge.id, [other]);
  await t.ret({ action: 'history' }, t.judge).expect(404);
  t.sites.set(t.judge.id, [warehouseId, other]);
  await t.ret(t.receive(reference, '1', 3)).expect(201);
  await t.ret(t.inspect(reference, '1', 3)).expect(201);
  await t.ret(t.decide(reference), t.judge).expect(201);
  const result = (await t.ret(t.returnPost(reference), t.judge).expect(201)).body.data;
  expect(result.lines[0]).toMatchObject({
    row: 3,
    line: 2,
    batch: 'Second lot',
    factor: '2',
    baseUnit: 'PCS',
  });
  expect(
    (await StockMovement.findOne({ itemId, movementType: 'SALE_RETURN' }).orFail()).batch,
  ).toBe('Second lot');
  await restoreSnapshot(mongoose.connection.db!, async (db) => {
    await position(db, itemId, warehouseId)('1', 70);
    await position(db, itemId, other)('1', 70);
    const event = await db.collection('sales_review_events').findOne({
      kind: 'customer-return',
      'record.reference': reference,
      'record.status': 'Posted',
    });
    expect(event?.record).toEqual(result);
    expect(
      await db
        .collection('audit_logs')
        .countDocuments({ action: 'customer_return.posted', 'after.reference': reference }),
    ).toBe(1);
    expect(
      await db
        .collection('stock_movements')
        .countDocuments({ 'sourceDoc.id': event?._id, totalCost: 70 }),
    ).toBe(1);
  });
}, 60000);
it('customer return binds individual serials, rejects fractional or changed tracking and holds rejected goods', async () => {
  const t = await returnTrial(['2'], 'PCS', undefined, true);
  await t.handover();
  await t.ret(await t.claim('0.5')).expect(409);
  const cmd = await t.prepareReturn('1', warehouseId, 2);
  const piece = await SerialNumber.findById(t.pieces[1]!._id).orFail();
  await SerialNumber.updateOne({ _id: piece._id }, { lastMovementId: new Types.ObjectId() });
  await t.ret(cmd, t.judge).expect(409);
  await SerialNumber.updateOne({ _id: piece._id }, { lastMovementId: piece.lastMovementId });
  await t.ret(cmd, t.judge).expect(201);
  expect((await SerialNumber.findById(piece._id).orFail()).status).toBe('IN_STOCK');
  const { reference } = (await t.ret(await t.claim()).expect(201)).body.data;
  await t.ret(t.receive(reference)).expect(201);
  await t.ret({ ...t.decide(reference, 2), decision: 'Rejected' }, t.judge).expect(201);
  expect((await t.returnHistory()).remaining).toEqual([]);
  expect((await SerialNumber.findById(t.pieces[0]!._id).orFail()).status).toBe('ISSUED');
  await expect(
    postAdjustment({
      itemId,
      locationId: warehouseId,
      direction: 'IN',
      quantity: '1',
      unitCost: 10,
      postedBy: maker.id,
      reason: 'Fictional count',
      idempotencyKey: randomUUID(),
      serialNumbers: [t.pieces[0]!.serialNo],
      sourceDoc: { type: 'fixture', id: randomUUID(), number: 'F3' },
    }),
  ).rejects.toThrow('authorized delivery or return');
  expect(await StockMovement.countDocuments({ itemId, movementType: 'SALE_RETURN' })).toBe(1);
});
it('customer return rejects wildcard, duplicate person, expired approval, stale sessions and tampered custody', async () => {
  const t = await returnTrial(['2'], 'PCS');
  await t.handover();
  const wildcard = await person(['*']),
    alias = await person(returnRights);
  t.enroll(wildcard);
  t.enroll(alias, t.verified.get(t.clerk.id)!.person);
  await t.ret({ action: 'history' }, wildcard).expect(403);
  const { reference } = (await t.ret(await t.claim()).expect(201)).body.data;
  await t.ret(t.receive(reference)).expect(201);
  await t.ret(t.inspect(reference)).expect(201);
  await t.ret(t.decide(reference), alias).expect(403);
  await t.ret(t.decide(reference), t.judge).expect(201);
  t.advance(900000);
  await t.ret(t.returnPost(reference), t.judge).expect(409);
  await t.ret(t.decide(reference, 4), t.judge).expect(201);
  await t.ret(t.returnPost(reference, 5), t.clerk).expect(403);
  await Session.updateMany({ userId: t.clerk.id }, { revokedAt: new Date() });
  await t.ret(t.returnPost(reference, 5), t.judge).expect(403);
  await mongoose.connection
    .db!.collection('sales_review_events')
    .updateOne(
      { kind: 'customer-return', 'record.reference': reference, 'record.revision': 3 },
      { $set: { 'record.lines.0.condition.restock': '20' } },
    );
  await t.ret(t.returnPost(reference, 5), t.judge).expect(409);
  expect(await StockMovement.countDocuments({ itemId, movementType: 'SALE_RETURN' })).toBe(0);
});
it('customer return rolls back all writes on concurrent authority withdrawal at the final audit insert', async () => {
  const t = await returnTrial(['2'], 'PCS');
  await t.handover();
  const cmd = await t.prepareReturn();
  const snapshot = async () => [
    ...(await snapshotStockState()),
    await mongoose.connection
      .db!.collection('sales_review_events')
      .find()
      .sort({ _id: 1 })
      .toArray(),
  ];
  const before = await snapshot(),
    original = AuditLog.create.bind(AuditLog);
  let changed = 0;
  const race = vi.spyOn(AuditLog, 'create').mockImplementation((async (
    ...args: Parameters<typeof original>
  ) => {
    const saved = await original(...args);
    const docs: unknown = args[0];
    if (Array.isArray(docs) && docs[0]?.action === 'customer_return.posted')
      changed += (
        await Role.updateOne({ _id: t.judge.role }, { $pull: { permissions: rights.returnPost } })
      ).modifiedCount;
    return saved;
  }) as typeof original);
  try {
    await t.ret(cmd, t.judge).expect(403);
  } finally {
    race.mockRestore();
  }
  expect(changed).toBe(1);
  await t.ret(cmd, t.judge).expect(403);
  expect(await snapshot()).toEqual(before);
});
it('customer return finalizes all-held goods with no valuation, even on replay', async () => {
  const t = await returnTrial(['3'], 'PCS');
  await t.handover();
  const { reference } = (await t.ret(await t.claim('3')).expect(201)).body.data;
  await t.ret(t.receive(reference, '3')).expect(201);
  await t
    .ret({
      ...t.inspect(reference),
      lines: [{ row: 1, restock: '0', quarantine: '1', damaged: '2' }],
    })
    .expect(201);
  await t.ret(t.decide(reference), t.judge).expect(201);
  const before = await snapshotStockState(),
    cmd = t.returnPost(reference);
  await t.ret(cmd, t.judge).expect(201);
  await t.ret(cmd, t.judge).expect(200);
  expect((await snapshotStockState()).slice(1)).toEqual(before.slice(1));
  expect((await t.returnHistory()).remaining).toEqual([]);
  await mongoose.connection
    .db!.collection('sales_review_events')
    .updateOne(
      { kind: 'customer-return', 'record.reference': reference, 'record.revision': 5 },
      { $set: { kind: 'missing-shape' } },
    );
  await t.ret({ action: 'history' }).expect(409);
});
it('keeps inconsistent historical evidence out of picking', async () => {
  const t = await pickingTrial();
  await orders().updateOne({ _id: t.doc.id }, { $set: { 'document.lines.0.factor': '99' } });
  await t.detail().expect(409);
});

it('issues one commercial commitment across concurrent retries, without posting or exposing private terms', async () => {
  const t = await accepted();
  const before = (await snapshotStockState()).slice(2);
  const other = () =>
    Promise.all(
      [
        'stock_reservations',
        'invoices',
        'payments',
        'journal_entries',
        'customer_balances',
        'receivables',
      ].map((n) => mongoose.connection.db!.collection(n).find().toArray()),
    );
  const finance = await other();
  const [a, b] = await Promise.all([t.confirm(), t.confirm()]);
  expect([a.status, b.status].sort()).toEqual([200, 201]);
  expect(a.body).toEqual(b.body);
  const doc = a.body.data;
  expect(doc).toMatchObject({
    number: expect.stringMatching(/^SO-\d{4}-\d{5}$/),
    status: 'Confirmed',
    assessment: { netCents: 200, taxCents: 32, grossCents: 232 },
  });
  expect(doc.lines[0]).toMatchObject({ unit: 'BOX', factor: '2', baseQuantity: '2' });
  expect(JSON.stringify(doc)).not.toMatch(
    /cost|profit|margin|stamp|reason|person|token|binding|reviewer|layer|floor|private|evidence/i,
  );
  await t.confirm({ requestId: randomUUID() }).expect(409);
  await t.confirm({ version: 2 }).expect(409);
  expect(await orders().countDocuments({ draftId: t.draft.id })).toBe(1);
  expect(await AuditLog.countDocuments({ action: 'sale_order.confirm', entityId: doc.id })).toBe(1);
  expect((await snapshotStockState()).slice(2)).toEqual(before);
  expect(await other()).toEqual(finance);
  expect((await t.report(t.draft)).body.data[0].status).toBe('Confirmed');
  await t.withdraw().expect(409);
  const edit = await request(t.server)
    .patch('/api/v1/sales/drafts/' + t.draft.id)
    .set('Authorization', maker.token)
    .send({
      requestId: randomUUID(),
      customerId,
      customerVersion: 1,
      version: 1,
      currency: 'KES',
      lines: [
        {
          quantity: '1',
          itemId,
          itemUpdatedAt: t.draft.lines[0]!.itemUpdatedAt,
          unit: 'BOX',
          unitPrice: '1.00',
          review: { token: t.draft.pricing![0]!.token },
        },
      ],
    });
  expect(edit.status).toBe(409);
  await Item.updateOne({ _id: itemId }, { name: 'Changed' });
  t.advance(900000);
  const path = '/orders/' + doc.id;
  expect((await t.read(maker.token, path).expect(200)).body.data).toEqual(doc);
  expect((await t.confirm().expect(200)).body.data).toEqual(doc);
  await t.post(maker, path + '/copy', { format: 'excel' }).expect(403);
  expect((await t.post(maker, path + '/copy', { format: 'print' }).expect(200)).body.data).toEqual(
    doc,
  );
  const result = await t.post(maker, '/orders/search', { q: doc.number, warehouseId }).expect(200);
  expect(result.body.data.map((r: { id: string }) => r.id)).toEqual([doc.id]);
  t.sites.delete(maker.id);
  await t.read(maker.token, path).expect(403);
  await t.confirm().expect(403);
});
it('aborts the SO number, record and audit on audit failure, then recovers via the same request', async () => {
  const t = await accepted();
  const before = await snapshotStockState();
  const spy = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('Private detail'));
  try {
    const r = await t.confirm().expect(500);
    expect(JSON.stringify(r.body)).not.toContain('Private detail');
  } finally {
    spy.mockRestore();
  }
  expect(await orders().countDocuments({ draftId: t.draft.id })).toBe(0);
  expect(await snapshotStockState()).toEqual(before);
  await t.confirm().expect(201);
});
it('blocks another seller, forged tax, missing proof, wrong site, wildcard and cancelled authority', async () => {
  const t = await accepted();
  const other = await person(sellerGrants);
  t.enroll(other, t.verified.get(maker.id)!.person);
  await t.confirm({}, other).expect(404);
  await t.confirm({ tax: 0 }).expect(400);
  await t.confirm({ binding: '0'.repeat(64) }).expect(409);
  await t.confirm({ warehouseId: new Types.ObjectId().toString() }).expect(403);
  await Role.updateOne({ _id: maker.role }, { permissions: [...author, rights.orders, '*'] });
  await t.confirm().expect(403);
  await Session.updateMany({ userId: maker.id }, { revokedAt: new Date() });
  await t.confirm().expect(401);
});
it.each([
  'tax',
  'stock',
  'warehouse',
  'customer',
  'reviewer',
  'withdrawn',
  'expiry',
  'FIFO',
  'price',
  'margin',
  'item',
])('blocks confirmation on changed %s', async (reason) => {
  const t = await accepted();
  if (reason === 'tax') t.changeRate();
  if (reason === 'margin') t.policy.floorBps = 1;
  if (reason === 'warehouse') await Location.updateOne({ _id: warehouseId }, { isActive: false });
  if (reason === 'customer')
    await customerCollection().updateOne(
      { _id: new Types.ObjectId(customerId) },
      { $set: { isActive: false } },
    );
  if (reason === 'item') await Item.updateOne({ _id: itemId }, { isActive: false });
  if (reason === 'expiry') t.advance(900000);
  if (reason === 'reviewer') t.sites.delete(t.reviewer.id);
  if (reason === 'FIFO')
    await CostLayer.updateOne({ itemId }, { receivedAt: new Date(2020, 0, 1) });
  if (reason === 'stock') await StockBalance.updateOne({ itemId }, { reserved: '2' });
  if (reason === 'price') await save(['1'], '1.20', maker, t.draft, 'BOX');
  if (reason === 'withdrawn') {
    await t.withdraw(maker).expect(403);
    await t.withdraw().expect(200);
    const history = (await t.inspect(t.id)).body.data;
    expect(history).toMatchObject({
      status: 'Withdrawn',
      decision: 'Approve',
      withdrawal: { reason: 'Terms changed' },
    });
  }
  await t.confirm().expect(reason === 'warehouse' ? 403 : 409);
  expect(await orders().countDocuments({ draftId: t.draft.id })).toBe(0);
});
it('allows either withdrawal or confirmation to win, never both', async () => {
  const t = await accepted();
  const [c, w] = await Promise.all([t.confirm(), t.withdraw()]);
  expect([
    [201, 409],
    [409, 200],
  ]).toContainEqual([c.status, w.status]);
});
it('rejects a conflicting key racing the original', async () => {
  const t = await accepted();
  const result = await Promise.all([t.confirm(), t.confirm({ requestId: randomUUID() })]);
  expect(result.map((r) => r.status).sort()).toEqual([201, 409]);
});
it('numbers across sites, scopes history before pagination and rechecks copy access', async () => {
  const t = await accepted();
  const first = (await t.confirm().expect(201)).body.data;
  const initial = warehouseId;
  warehouseId = String(
    (
      await Location.create({
        code: randomUUID().slice(0, 8).toUpperCase(),
        name: 'Second site',
        type: 'WAREHOUSE',
      })
    )._id,
  );
  await stock();
  for (const who of [maker, t.reviewer]) t.sites.set(who.id, [initial, warehouseId]);
  const draft = await save();
  const { id, binding } = await t.open(draft);
  await t.decide(id, binding).expect(200);
  const selection = { draftId: draft.id, version: 1, warehouseId, reviewId: id };
  const preview = (await t.post(maker, '/orders/preview', selection).expect(200)).body.data;
  const second = (
    await t
      .post(maker, '/orders/confirm', {
        ...selection,
        binding: preview.binding,
        requestId: randomUUID(),
      })
      .expect(201)
  ).body.data;
  expect(Number(second.number.slice(-5))).toBe(Number(first.number.slice(-5)) + 1);
  const picker = await person([...pickingPermissions]);
  t.enroll(picker);
  t.sites.set(picker.id, [initial, warehouseId]);
  const search = async (filter = {}) =>
    (await t.post(picker, queue, { limit: 1, ...filter }).expect(200)).body;
  const top = await search({ customer: first.customer.customerNo.toLowerCase() });
  expect(top.next).toBe(second.id);
  expect(top.sites).toHaveLength(2);
  expect((await search({ cursor: top.next })).data[0].id).toBe(first.id);
  expect(
    (
      await search({
        warehouseId: initial,
        customer: 'training',
        order: first.number.toLowerCase(),
      })
    ).data[0].id,
  ).toBe(first.id);
  expect((await search({ customer: '.*' })).data).toEqual([]);
  for (const progress of ['Fully delivered', 'Partially delivered'])
    expect(await search({ progress })).toMatchObject({ data: [], next: null });
  t.sites.set(picker.id, [initial]);
  expect(await search()).toMatchObject({ data: [{ id: first.id }], next: null });
  await t.read(picker.token, '/picking/' + second.id).expect(404);
  expect(
    (await t.read(picker.token, '/picking/' + first.id).expect(200)).body.data.lines[0].available,
  ).toBe('5');
  const page = (await t.post(maker, '/orders/search', { limit: 1 }).expect(200)).body;
  expect(page.next).toBe(second.id);
  const next = (await t.post(maker, '/orders/search', { cursor: page.next, limit: 1 }).expect(200))
    .body;
  expect(next.data[0].id).toBe(first.id);
  t.sites.set(maker.id, [initial]);
  const scoped = (await t.post(maker, '/orders/search', { limit: 1 }).expect(200)).body;
  expect(scoped.next).toBeNull();
  expect(scoped.data[0].id).toBe(first.id);
  await t.read(maker.token, '/orders/' + second.id).expect(403);
  await t.post(maker, '/orders/search', { warehouseId }).expect(403);
  await Role.updateOne(
    { _id: maker.role },
    { permissions: [...author, rights.orders, rights.export] },
  );
  await t.post(maker, '/orders/' + first.id + '/copy', { format: 'print' }).expect(403);
  await t.post(maker, '/orders/' + first.id + '/copy', { format: 'excel' }).expect(200);
});
it('detects a competing reservation after evaluation and rolls back before commit', async () => {
  const t = await accepted();
  const original = AuditLog.create.bind(AuditLog);
  const spy = vi
    .spyOn(AuditLog, 'create')
    .mockImplementationOnce(async (...args: Parameters<typeof original>) => {
      await StockBalance.updateOne({ itemId }, { reserved: '3' });
      return original(...args);
    });
  try {
    await t.confirm().expect(409);
  } finally {
    spy.mockRestore();
  }
  expect(await orders().countDocuments({ draftId: t.draft.id })).toBe(0);
  expect((await StockBalance.findOne({ itemId }))?.reserved.toString()).toBe('3');
});
it('fails closed on five-digit exhaustion and rolls back the counter', async () => {
  const t = await accepted();
  const year = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', year: 'numeric' }).format(),
  );
  const _id = 'SO-' + year;
  await Counter.updateOne({ _id }, { prefix: 'SO', seq: 99999, year }, { upsert: true });
  await t.confirm().expect(409);
  expect((await Counter.findById(_id))?.seq).toBe(99999);
});
