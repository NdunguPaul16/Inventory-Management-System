import { randomUUID } from 'node:crypto';
import {
  closeRead,
  settlementRights as receiptGrants,
  closeStock,
  closeExcel,
  closePrint,
  pricingDay,
  type TradingClose,
} from '@ims/shared';
import { postAdjustment } from '../src/modules/inventory/engine/service.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { billingAccess, workspaceAccess, type Simulation } from '@ims/shared';
import { orderTable } from '../src/modules/sales/order-store.js';
import { issueTable } from '../src/modules/sales/issue-store.js';
import { attestHandover } from './return-handover.js';
import { beforeAll, describe, it, expect } from 'vitest';
import mongoose from 'mongoose';
import { commercialRights as r, draftRights, pricingRights, pickingPermissions } from '@ims/shared';
import { downstreamState } from './order-effects.js';
import { draft, type Actor } from './receiving-fixture.js';
import { stockBusiness, reviewedOrder, verifyDelivery } from './stock-purchasing-scenario.js';
import { provisionSales } from './sales-storage.js';
import { position, verifyClosing, restoreTradingDay } from './outbound-reconciliation.js';

const reviews = '/sales/reviews';
const financial = /cost|profit|cents|price|margin|stamp|person|layer|binding/i;
const people = new Map<string, { person: string; revision: number }>();
const sites = new Map<string, string[]>();
async function tradingDay() {
  const vouchers = new Map<string, unknown>();
  await provisionSales();
  const db = mongoose.connection.db!;
  const customers = new Map<string, string[]>(),
    supplies = new Map<string, unknown>(),
    histories = new Map<string, unknown>(),
    parties = new Map<string, unknown>();
  const b = await stockBusiness({
    stockAssignment: (id) => sites.get(id),
    commercialReview: {
      db,
      identify: (id) => people.get(id),
      invoiceCustomers: (id) => customers.get(id) ?? [],
      paymentEvidence: (id) => vouchers.get(id),
      invoiceSupply: (id) => supplies.get(id),
      invoiceHistory: (id) => histories.get(id),
      documentParties: (id) => parties.get(id),
      policy: () => ({ version: 1, floorBps: 0 }),
      clearForCorrection: () => true,
      tax: (d) => ({
        version: 1,
        currency: 'KES',
        pricing: 'exclusive',
        domestic: true,
        sellerVatVerified: true,
        buyerId: d.customer.id,
        buyerEvidence: 'verified',
        rules: [
          {
            itemId: d.lines[0]!.itemId,
            basis: 'Fictional domestic goods',
            start: '2020-01-01',
            end: null,
            treatment: { classification: 'standard', rateBps: 1600 },
          },
        ],
      }),
    },
  });
  const { get, post, catalogue, site, branch } = b;
  const other: string = (
    await post(catalogue, '/inventory/locations', {
      name: 'Hill store',
      code: 'HILL',
      type: 'WAREHOUSE',
    }).expect(201)
  ).body.data.id;
  const locations = [site.id, branch.id, other];
  const staff = async (
    name: string,
    permissions: string[],
    scope = locations.slice(0, 2),
    manager = false,
  ) => {
    const actor = await b.identity(
      name,
      [...new Set(permissions)],
      manager ? 'Owner / Manager' : undefined,
    );
    sites.set(actor.id, scope);
    people.set(actor.id, { person: randomUUID(), revision: 1 });
    return actor;
  };
  const keeper = await staff(
    'Transfer clerk',
    ['inventory.opening.request', 'inventory.transfers.post', 'inventory.costs.read'],
    locations,
  );
  const manager = await staff(
    'Stock supervisor',
    [
      'inventory.opening.approve',
      'inventory.opening.post',
      'inventory.reconciliation.read',
      'inventory.valuation.read',
      'inventory.movements.read',
    ],
    locations,
    true,
  );
  const common = [
    'customers.read',
    'inventory.items.read',
    'inventory.balances.read',
    draftRights.read,
    pricingRights.resolve,
  ];
  const pricing = await staff('Price manager', [...common, ...Object.values(pricingRights)]);
  const seller = await staff('Sales desk', [
    ...common,
    ...billingAccess,
    r.simulationCreate,
    'customers.create',
    ...Object.values(draftRights),
    r.request,
    r.confirm,
    r.orders,
    r.print,
  ]);
  const reviewer = await staff('Commercial reviewer', [
    ...common,
    'inventory.costs.read',
    r.review,
    r.evidence,
    r.margin,
    r.belowCost,
    r.price,
  ]);
  const pick = [...pickingPermissions, r.deliveryRead, r.deliveryCheck];
  const maker = await staff('Pick and pack', [...pick, r.deliveryCreate, r.deliveryEdit]);
  const checker = await staff('Check only', [...pick, r.release, r.issued]);
  const issue = [...pick, r.issue, r.issued, r.reversalRead, r.reversalRequest, r.reversalReview];
  const issuer = await staff('Issue clerk', issue);
  const combined = await staff('Checker with issue grant', [...issue, r.release]);
  const correction = [
    ...pickingPermissions,
    r.issued,
    r.reversalRead,
    r.reversalReview,
    r.reversalPost,
  ];
  const auditor = await staff('Corrections reviewer', correction);
  const outsider = await staff(
    'Hill store controller',
    [...correction, ...issue, r.release],
    [other],
  );
  const finance = await staff('Cost accountant', [
    ...pickingPermissions,
    r.issued,
    r.reversalRead,
    r.issueCosts,
    'inventory.costs.read',
  ]);
  return {
    b,
    get,
    post,
    db,
    locations,
    keeper,
    manager,
    pricing,
    seller,
    reviewer,
    maker,
    checker,
    issuer,
    combined,
    auditor,
    outsider,
    finance,
    customers,
    vouchers,
    supplies,
    histories,
    parties,
    staff,
  };
}
type Day = Awaited<ReturnType<typeof tradingDay>>;
let day: Day;

async function supply({ b, get, post, locations, keeper, manager }: Day) {
  const { site, item } = b;
  const purchase = await reviewedOrder(b);
  const sourceDoc = () => ({ type: 'STOCK_SHEET', number: 'TRIAL', id: randomUUID() });
  const opening = await post(keeper, '/inventory/opening-stock', {
    itemId: item.id,
    locationId: site.id,
    quantity: '5',
    unitCost: 801,
    sourceDoc: sourceDoc(),
  }).expect(201);
  const path = '/inventory/requests/' + opening.body.data.id;
  await post(manager, path + '/approve').expect(200);
  await post(manager, path + '/post').expect(201);
  const check = position(mongoose.connection.db!, item.id, site.id);
  await check('5', 4005);
  for (const [delivery, quantity, value] of [
    [draft(purchase, '0.4'), '9', 8005],
    [draft(purchase, '6', 1, true), '15', 14005],
  ] as const) {
    await b.commit(await b.submit(delivery)).expect(200);
    await check(quantity, value);
  }
  await verifyDelivery(b, purchase, 'Fully received', '0');
  for (const [i, quantity, value] of [
    [1, '2', 1602],
    [2, '1', 801],
  ] as const) {
    const destination = locations[i]!;
    await post(keeper, '/inventory/transfers', {
      itemId: item.id,
      fromLocationId: site.id,
      toLocationId: destination,
      quantity,
      sourceDoc: sourceDoc(),
    })
      .set('Idempotency-Key', randomUUID())
      .expect(201);
    await position(mongoose.connection.db!, item.id, destination)(quantity, value);
  }
  await check('12', 11602);
  expect(
    (await get(manager, '/inventory/reconciliation').expect(200)).body.data.differences,
  ).toEqual([]);
}

async function sale(
  { b, get, post, pricing, seller, reviewer, maker, outsider }: Day,
  customerId: string,
  warehouseId: string,
  box: boolean,
) {
  const itemId = b.item.id,
    unit = box ? 'BOX' : 'PCS',
    quantity = box ? '1' : '2',
    amount = box ? '180.00' : '14.00';
  const { updatedAt: itemUpdatedAt } = (
    await get(b.catalogue, '/inventory/items/' + itemId).expect(200)
  ).body.data;
  const key = { itemId, unit, currency: 'KES' };
  await post(pricing, '/sales/pricing', {
    requestId: randomUUID(),
    itemUpdatedAt,
    definition: {
      ...key,
      kind: 'price',
      scope: 'default',
      targetId: null,
      start: '2025-01-01',
      end: null,
      amount,
      active: true,
    },
  }).expect(200);
  const choice = (await post(seller, '/sales/pricing/resolve', { ...key, customerId }).expect(200))
    .body.data;
  expect(choice.originalCents).toBe(box ? 18000 : 1400);
  const draft = (
    await post(seller, '/sales/drafts', {
      requestId: randomUUID(),
      customerId,
      customerVersion: 1,
      currency: 'KES',
      lines: [
        {
          itemId,
          itemUpdatedAt,
          quantity,
          unit,
          unitPrice: amount,
          review: { token: choice.token },
        },
      ],
    }).expect(201)
  ).body.data;
  const input = { version: 1, draftId: draft.id, warehouseId };
  const reviewId = (await post(seller, reviews, input).expect(200)).body.data.id;
  const path = reviews + '/' + reviewId;
  const review = (await get(reviewer, path).expect(200)).body.data;
  expect(review.assessment).toMatchObject(
    box
      ? { netCents: 18000, taxCents: 2880, grossCents: 20880 }
      : { netCents: 2800, taxCents: 448, grossCents: 3248 },
  );
  expect(review.terms.total.profitCents).toBe(box ? 6398 : 1198);
  await post(reviewer, path + '/decision', { action: 'Approve', binding: review.binding }).expect(
    200,
  );
  const selection = { ...input, reviewId };
  const preview = (await post(seller, reviews + '/orders/preview', selection).expect(200)).body
    .data;
  const doc = (
    await post(seller, reviews + '/orders/confirm', {
      ...selection,
      binding: preview.binding,
      requestId: randomUUID(),
    }).expect(201)
  ).body.data;
  const detail = reviews + '/picking/' + doc.id;
  await get(outsider, detail).set('X-Stock-Sites', 'all').expect(404);
  expect(
    (await post(outsider, reviews + '/picking/search', { order: doc.number }).expect(200)).body
      .data,
  ).toEqual([]);
  const progress = async (expected: string, outstanding: string) => {
    const found = (await get(maker, detail).expect(200)).body.data;
    expect(found.progress).toBe(expected);
    expect(found.lines[0].outstanding).toBe(outstanding);
    expect(JSON.stringify(found)).not.toMatch(financial);
  };
  await progress('Awaiting delivery', box ? '12' : '2');
  return { id: doc.id as string, progress };
}

async function dispatch(
  { post, maker, checker, issuer, combined, outsider }: Day,
  orderId: string,
  quantity: string,
  three: boolean,
) {
  const path = reviews + '/deliveries/' + orderId;
  const input = { version: 0, lines: [{ quantity, line: 1, serials: [] }] };
  const stock = await downstreamState();
  const { binding } = (await post(maker, path + '/preview', input).expect(200)).body;
  const { number, version } = (
    await post(maker, path + '/save', { ...input, binding, requestId: randomUUID() }).expect(201)
  ).body.data;
  const note = { number, version };
  const operator = three ? issuer : combined;
  await post(outsider, path + '/release', note).expect(404);
  const { checkId } = (await post(three ? checker : combined, path + '/release', note).expect(201))
    .body.data;
  const command = { ...note, checkId, requestId: randomUUID() };
  if (three) await post(checker, path + '/issue', command).expect(403);
  expect(await downstreamState()).toEqual(stock);
  const issue = () => post(operator, path + '/issue', command);
  const saved = await issue().expect(201);
  expect(saved.body.data.status).toBe('Posted');
  expect(saved.text).not.toMatch(financial);
  expect((await issue().expect(200)).body).toEqual(saved.body);
  return { path: path + '/corrections', operator, note };
}

async function correct(
  { post, auditor, finance, outsider }: Day,
  issued: Awaited<ReturnType<typeof dispatch>>,
  quantity: string,
  cents: number,
  net: number,
) {
  const { path, operator, note } = issued;
  const run = (who: Actor, command: object) => post(who, path, { ...note, ...command });
  const change = {
    lines: [{ line: 1, quantity }],
    beforeDispatch: true,
    reason: 'Pick error identified before dispatch',
  };
  const { binding } = (await run(operator, { ...change, action: 'preview' }).expect(200)).body;
  const { reference } = (
    await run(operator, { ...change, action: 'request', requestId: randomUUID(), binding }).expect(
      201,
    )
  ).body.data;
  const review = {
    action: 'review',
    decision: 'Approved',
    reason: 'Independent count verified',
    reference,
    revision: 1,
    requestId: randomUUID(),
  };
  await run(outsider, review).expect(404);
  await run(operator, review).expect(403);
  await run(auditor, review).expect(201);
  const result = await run(auditor, {
    action: 'post',
    reference,
    revision: 2,
    requestId: randomUUID(),
    confirm: true,
  }).expect(201);
  expect(result.text).not.toMatch(financial);
  const cost = { reference, revision: 3, action: 'costs' };
  await run(operator, cost).expect(403);
  expect((await run(finance, cost).expect(200)).body.data).toMatchObject({
    restoredCents: cents,
    netCents: net,
    reconciled: true,
  });
}

// Both independent checks use the same completed day. No test depends on another test running.
beforeAll(async () => {
  day = await tradingDay();
  const { b, post, get, db, seller, manager, locations } = day;
  await supply(day);
  const unrelated = async () =>
    Promise.all(
      ['stock_movements', 'cost_layers', 'stock_balances'].map((name) =>
        db
          .collection(name)
          .find({ locationId: new mongoose.Types.ObjectId(locations[2]) })
          .sort({ _id: 1 })
          .toArray(),
      ),
    );
  const hill = await unrelated();
  const { id } = (
    await post(seller, '/customers', {
      name: 'Fictional Joinery',
      type: 'business',
      requestId: randomUUID(),
    }).expect(201)
  ).body.data;
  const before = await downstreamState();
  const bulk = await sale(day, id, b.site.id, true);
  const retail = await sale(day, id, b.branch.id, false);
  const orders = () => db.collection('sales_orders').find().sort({ _id: 1 }).toArray();
  const confirmed = await orders();
  expect(await downstreamState()).toEqual(before);
  const main = position(db, b.item.id, b.site.id),
    branch = position(db, b.item.id, b.branch.id);
  const box = await dispatch(day, bulk.id, '1', true);
  await main('0', 0);
  await bulk.progress('Fully delivered', '0');
  await correct(day, box, '1', 11602, 0);
  await main('12', 11602);
  await bulk.progress('Awaiting delivery', '12');
  await dispatch(day, bulk.id, '1', true);
  await bulk.progress('Fully delivered', '0');

  const piece = await dispatch(day, retail.id, '1', false);
  const observer = await day.staff('Independent day reader', [...closeRead, ...closeStock]);
  day.customers.set(observer.id, [id]);
  const partial = await post(observer, '/reports/close', {
    day: pricingDay(new Date()),
    site: b.branch.id,
    task: 'deliveries',
  }).expect(200);
  expect(partial.body.rows[0].lines[0]).toMatchObject({
    ordered: '2',
    issued: '1',
    outstanding: '1',
    handed: '0',
  });
  expect(partial.body.stock).toMatchObject([
    { opening: '0', incoming: '2', outgoing: '1', closing: '1', fifoCents: 801 },
  ]);
  await branch('1', 801);
  await retail.progress('Partially delivered', '1');
  // Half of 801 cents rounds to 401. The last half must recover only the remaining 400.
  await correct(day, piece, '0.5', 401, 400);
  await branch('1.5', 1202);
  await retail.progress('Partially delivered', '1.5');
  await correct(day, piece, '0.5', 400, 0);
  await branch('2', 1602);
  await retail.progress('Awaiting delivery', '2');
  await dispatch(day, retail.id, '2', false);
  await retail.progress('Fully delivered', '0');
  expect(
    (await get(manager, '/inventory/reconciliation').expect(200)).body.data.differences,
  ).toEqual([]);
  expect(await orders()).toEqual(confirmed);
  expect(await unrelated()).toEqual(hill);
});

it('reconciles actual receipts, sales, corrections and reissues across three sites', async () => {
  await verifyClosing(day.db, day.b.item.id, day.locations);
});

it('rejects tampered data and reconciles the encrypted trading day on a second authenticated replica', async () => {
  await restoreTradingDay(day.db, day.b.item.id, day.locations);
});

// Build and verify the invoiced, returned and credited day only for this scenario.
// Keep the same database, identities, historical snapshots and original assertions.
async function creditedDay() {
  const { b, db, seller, post, customers, supplies, histories, parties } = day;
  const warehouseId = b.branch.id;
  const order = await orderTable(db).findOne({ 'document.warehouseId': warehouseId });
  const doc = order!.document;
  const customerId = doc.customer.id;
  const reader = await day.staff(
    'End of day reviewer',
    [...closeRead, ...closeStock, ...closePrint, ...closeExcel, 'inventory.balances.export'],
    [warehouseId],
  );
  customers.set(reader.id, [customerId]);
  const query = { day: pricingDay(new Date()), site: warehouseId };
  const close = async (options: object = {}): Promise<TradingClose> =>
    (await post(reader, '/reports/close', { ...query, ...options }).expect(200)).body;
  expect((await close()).rows[0]?.tasks).toEqual(['handover']);
  const note = (await issueTable(db).find({ orderId: doc.id }).toArray()).find(
    (e) => e.note.content.lines[0]?.plannedBase === '2',
  )!.note;
  const root = reviews + '/simulations/';
  const before = await downstreamState();
  const report = () =>
    post(seller, root + 'billing', { warehouseId, reference: doc.number }).expect(200);
  customers.set(seller.id, [customerId]);
  expect((await report()).body.summary.ready).toBe(0);
  await attestHandover(note.number);
  histories.set(doc.id, {
    orderId: doc.id,
    warehouseId,
    customerId,
    firstPaymentAt: null,
    claims: [],
  });
  supplies.set(doc.id, {
    orderId: doc.id,
    warehouseId,
    customerId,
    supplyId: randomUUID(),
    version: 1,
    domestic: true,
    partiesVerified: true,
    singleSupply: true,
    earlierEventsExcluded: true,
    historyComplete: true,
    at: note.postedAt,
    deliveries: [note.number],
  });
  parties.set(doc.id, {
    orderId: doc.id,
    warehouseId,
    customerId,
    version: 1,
    seller: { name: 'Training seller', address: 'Training Road', marker: 'MOCK-SELLER-111' },
    buyer: { name: doc.customer.name, address: 'Training Avenue', marker: 'MOCK-BUYER-222' },
  });
  const ready = (await report()).body;
  expect(ready.summary).toMatchObject({ ready: 1, readyGrossCents: 3248 });
  expect(ready.data[0].lines[0]).toMatchObject({
    handedOver: '2',
    corrected: '1',
    unclaimed: { base: '2', grossCents: 3248 },
  });
  const operator = await day.staff(
    'Independent private reviewer',
    [...workspaceAccess, r.issueHistory, r.trialIssue, r.trialLookup],
    [warehouseId],
  );
  customers.set(operator.id, [customerId]);
  const bill = root + 'billing/' + doc.id;
  const start = (await day.get(seller, bill).expect(200)).body.data;
  const draft = (
    await post(seller, bill, {
      action: 'create',
      binding: start.binding,
      requestId: randomUUID(),
      quantities: ['2'],
    }).expect(201)
  ).body.data;
  const reference = draft.current.reference;
  expect((await close()).rows[0]?.tasks).toEqual(expect.arrayContaining(['billing', 'approval']));
  const path = root + 'review/' + reference;
  const read = async (): Promise<Simulation> =>
    (await day.get(operator, path).expect(200)).body.data;
  let view = await read();
  const perform = async (action: string, other: object = {}) => {
    const response = await post(operator, path, {
      action,
      reference,
      revision: view.current!.revision,
      requestId: randomUUID(),
      binding: view.binding,
      ...other,
    }).expect(201);
    view = response.body.data;
  };
  for (const action of ['approve', 'prepare'])
    await perform(action, { reason: 'Independent handover and terms checked' });
  const preparation = view.readiness!.records[0]!.preparation;
  for (const action of ['document', 'mock']) await perform(action, { preparation });
  expect(view.document?.history.at(-1)?.state).toBe('matched');
  expect(view.document?.record).toMatchObject({
    order: doc.number,
    deliveries: [note.number],
    grossCents: 3248,
    netCents: 2800,
    taxCents: 448,
  });
  await perform('trialIssue', { preparation, confirm: true });
  const frozen = view.document!.issuance!.invoice!;
  expect(frozen.history[0]?.state).toBe('pending');
  const interrupted = await close();
  expect(interrupted.invoiceCents).toBe(0);
  expect(interrupted.rows[0]?.tasks).toContain('lookup');
  await perform('trialLookup', { preparation, number: frozen.number });
  const recovered = await read();
  expect(recovered.document?.issuance?.invoice?.history.at(-1)?.state).toBe('accepted');
  expect(recovered.document?.record?.grossCents).toBe(3248);
  expect(await close()).toMatchObject({
    invoiceCents: 3248,
    netCents: 3248,
    rows: [{ tasks: [], lines: [{ billed: '2', unbilled: '0' }] }],
  });
  expect((await report()).body.summary).toMatchObject({ full: 1, readyGrossCents: 0 });
  expect(await downstreamState()).toEqual(before);
  await verifyClosing(db, b.item.id, day.locations);

  // The return alone restores the 1602 cost cents. The separate credit reverses
  // the 3248 billed cents without restoring another item or changing that order.
  const rights = [
    ...pickingPermissions,
    r.issued,
    r.returnRead,
    r.returnRequest,
    r.returnReceive,
    r.returnInspect,
    r.returnReview,
    r.returnPost,
  ];
  const clerk = await day.staff('Returns clerk', rights),
    checker = await day.staff('Inspection reviewer', rights);
  const returns = (actor: Actor, body: object) =>
    post(actor, reviews + '/deliveries/' + doc.id + '/returns', {
      number: note.number,
      version: note.version,
      ...body,
    });
  const { binding } = (await returns(clerk, { action: 'history' }).expect(200)).body;
  const claim = (
    await returns(clerk, {
      action: 'request',
      binding,
      requestId: randomUUID(),
      destination: warehouseId,
      reason: 'Complete fictional return',
      lines: [{ row: 1, quantity: '2' }],
    }).expect(201)
  ).body.data;
  const transition = (body: object, actor = clerk) =>
    returns(actor, { reference: claim.reference, requestId: randomUUID(), ...body }).expect(201);
  await transition({
    action: 'receive',
    revision: 1,
    counts: [{ row: 1, quantity: '2' }],
    discrepancy: null,
  });
  await transition({
    action: 'inspect',
    revision: 2,
    lines: [{ row: 1, restock: '2', damaged: '0', quarantine: '0' }],
    inspection: 'Seals checked',
  });
  await transition(
    { action: 'review', revision: 3, decision: 'Approved', reason: 'Verified complete return' },
    checker,
  );
  await transition({ action: 'post', revision: 4 }, checker);
  await position(db, b.item.id, warehouseId)('2', 1602);
  const restored = await downstreamState();
  expect((await close()).rows[0]).toMatchObject({
    tasks: ['returns'],
    lines: [{ awaiting: '2', restocked: '2' }],
  });
  const base = [...workspaceAccess, r.issueHistory, r.creditHistory];
  const writer = await day.staff('Credit clerk', [...base, r.creditPrepare]);
  const judge = await day.staff('Credit reviewer', [
    ...base,
    r.creditReview,
    r.creditIssue,
    r.creditRecover,
  ]);
  for (const a of [writer, judge]) customers.set(a.id, [customerId]);
  const run = (actor: Actor, body: object) => post(actor, path + '/credits', body);
  const history = async (actor: Actor) =>
    (await run(actor, { action: 'history' }).expect(200)).body.data;
  const startCredit = await history(writer);
  const draftNote = (
    await run(writer, {
      action: 'create',
      source: claim.reference,
      binding: startCredit.binding,
      quantities: ['2'],
      reason: 'Complete return verified',
      requestId: randomUUID(),
    }).expect(201)
  ).body.data;
  const advance = async (actor: Actor, v: typeof draftNote, action: string, extra: object = {}) =>
    (
      await run(actor, {
        action,
        reference: v.current.reference,
        version: v.current.version,
        binding: v.binding,
        requestId: randomUUID(),
        ...extra,
      }).expect(201)
    ).body.data;
  await advance(writer, draftNote, 'submit');
  expect((await close()).rows[0]?.tasks).toContain('credit');
  const approved = await advance(judge, await history(judge), 'approve', {
    reason: 'Original invoice and return checked',
  });
  const numbered = await advance(judge, approved, 'issue', { confirm: true });
  expect(await close()).toMatchObject({
    creditCents: 0,
    rows: [{ tasks: expect.arrayContaining(['recovery', 'returns']) }],
  });
  const accepted = await advance(judge, numbered, 'lookup', { number: numbered.current.number });
  expect(accepted.history.at(-1)).toMatchObject({
    status: 'Accepted',
    invoice: frozen.number,
    totals: { netCents: 2800, taxCents: 448, grossCents: 3248 },
  });
  expect(accepted.remaining[0].base).toBe('0');
  expect((await read()).document?.record).toEqual(recovered.document!.record);
  expect(await downstreamState()).toEqual(restored);
  await position(db, b.item.id, warehouseId)('2', 1602);
  expect(await orderTable(db).findOne({ _id: order!._id })).toEqual(order);
  const events = () => db.collection('sales_review_events').find().sort({ _id: 1 }).toArray();
  const original = await events();
  const result = await close();
  expect(result).toMatchObject({
    total: 1,
    invoiceCents: 3248,
    creditCents: 3248,
    netCents: 0,
    stockWarning: null,
    stock: [{ opening: '0', closing: '2', fifo: '2', closingCents: 1602, fifoCents: 1602 }],
    rows: [{ tasks: [], lines: [{ outstanding: '0', billed: '2', credited: '2', awaiting: '0' }] }],
  });
  const { snapshot, cutoff } = result;
  const copies = () =>
    AuditLog.countDocuments({ entityType: 'trading_report', entityId: snapshot });
  expect(await copies()).toBe(0);
  for (const format of ['print', 'excel'])
    expect(await close({ format, snapshot, cutoff })).toEqual(result);
  expect(await copies()).toBe(2);
  expect(await events()).toEqual(original);
  expect(await downstreamState()).toEqual(restored);
  return {
    warehouseId,
    customerId,
    order,
    frozen,
    accepted,
    restored,
    close,
    result,
    snapshot,
    cutoff,
  };
}

describe('settlement of the verified commercial day', () => {
  let verified: Awaited<ReturnType<typeof creditedDay>>;
  beforeAll(async () => {
    verified = await creditedDay();
  });
  it('connects purchased stock and net delivered goods to billing without another FIFO issue', async () => {
    const { b, db, post, customers } = day;
    const {
      warehouseId,
      customerId,
      order,
      frozen,
      accepted,
      restored,
      close,
      result,
      snapshot,
      cutoff,
    } = verified;
    // Independent settlement after the original stock and commercial close assertions.
    const trialRights = [
      ...closeRead,
      ...closePrint,
      ...closeExcel,
      ...Object.values(receiptGrants),
    ];
    const payer = await day.staff('Fictional payment recorder', trialRights, [warehouseId]);
    const authorizer = await day.staff('Fictional payment reviewer', trialRights, [warehouseId]);
    for (const u of [payer, authorizer]) customers.set(u.id, [customerId]);
    const scope = { site: warehouseId, customerId };
    const cash = (u: Actor, cmd: object) => post(u, reviews + '/settlement', { ...scope, ...cmd });
    const account = async (u: Actor) => (await cash(u, { action: 'account' }).expect(200)).body;
    const commit = async (u: Actor, action: string, fields: object) =>
      (
        await cash(u, {
          action,
          binding: (await account(u)).binding,
          requestId: randomUUID(),
          ...fields,
        }).expect(201)
      ).body;
    const authorize = async (plan: object) => {
      const { ref } = await commit(payer, 'prepare', { plan });
      await commit(authorizer, 'approve', { ref });
      return commit(authorizer, 'post', { ref });
    };
    const payment = {
      paymentDay: pricingDay(new Date()),
      method: 'Cash',
      evidence: 'CASH-TRAINING-123',
      reference: 'VOUCHER-123',
      amountCents: 4000,
    };
    day.vouchers.set(payment.evidence, { ...scope, ...payment, currency: 'KES' });
    const settlementReceipt = await authorize({
      ...payment,
      kind: 'receipt',
      splits: [{ invoice: frozen.number, cents: 3248 }],
    });
    expect(await account(payer)).toMatchObject({
      due: 0,
      paid: 3248,
      advances: 752,
      unusedCredit: 3248,
    });
    await authorize({
      kind: 'reverse',
      source: settlementReceipt.number,
      reason: 'Correct the fictional tender',
    });
    await authorize({
      kind: 'allocate',
      source: accepted.history.at(-1)!.number,
      splits: [{ invoice: frozen.number, cents: 3248 }],
    });
    expect(await account(payer)).toMatchObject({
      paid: 0,
      due: 0,
      credited: 3248,
      unusedCredit: 0,
      advances: 0,
    });
    expect(await downstreamState()).toEqual(restored);
    await position(db, b.item.id, warehouseId)('2', 1602);
    expect(await orderTable(db).findOne({ _id: order!._id })).toEqual(order);
    await postAdjustment({
      itemId: b.item.id,
      locationId: warehouseId,
      direction: 'OUT',
      quantity: '1',
      postedBy: day.manager.id,
      reason: 'Fictional count adjustment',
      idempotencyKey: randomUUID(),
      sourceDoc: { type: 'fixture', id: randomUUID(), number: 'A1' },
    });
    expect((await close()).stock).toMatchObject([
      { closing: '1', fifo: '1', closingCents: 801, fifoCents: 801 },
    ]);
    expect((await close({ snapshot, cutoff })).stock).toEqual(result.stock);
  });
});
