import { randomUUID } from 'node:crypto';
import { fixture } from './operational-fixture.js';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { poPermissions, poOrder, policyBoard, receipt } from '@ims/shared';
import { createApp } from '../src/app.js';
import { draft } from './receiving-fixture.js';
import { position } from './outbound-reconciliation.js';
import { recoverClose } from './operational-recovery.js';
import { Role } from '../src/modules/roles/model.js';
import { configuredStorageReady } from '../src/config/runtime-storage.js';
import { Session } from '../src/modules/auth/model.js';
import { assignStock } from '../src/modules/purchases/operational-access.js';
import type { AuthContext } from '../src/middleware/require-permission.js';
import { createStockAction } from '../src/modules/inventory/action-service.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { installed, checkStructure } from '../src/modules/purchases/policy.js';
import { stores } from '../src/modules/receiving/storage.js';
import { StockAction } from '../src/modules/inventory/action-model.js';
import { openingDigest, verifyOpening } from '../src/modules/inventory/opening-sheet.js';
import { Item } from '../src/modules/inventory/items/model.js';

const inv = '/inventory',
  po = '/purchase-orders',
  gr = '/goods-received-notes',
  board = po + '/responsibilities',
  enroll = po + '/enrollment';
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
const source = (number: string) => ({ type: 'PILOT', id: randomUUID(), number });

it('binds verified operators, reviews and copies to the independently approved sites throughout a two-store working day', async ({
  onTestFinished,
}) => {
  onTestFinished(() => {
    vi.useRealTimers();
  });
  if (iso(10800000).slice(0, 10) !== iso(10800000 + 120000).slice(0, 10)) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() - 180000);
  }
  const {
    sheet,
    db,
    options,
    secondFactor,
    get,
    post,
    catalogue,
    a,
    b,
    admin,
    coordinator,
    independent,
    proposal,
    buyer,
    reviewer,
    clerk,
    single,
    manager,
    observer,
    receiver,
    inspector,
    restricted,
  } = await fixture();
  // Only the disposable offline writer above requires test mode.
  vi.stubEnv('NODE_ENV', 'development');
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const policy = (await installed())!;
  for (const patch of [
    { person: manager.person },
    { person: admin.person },
    { person: inspector.person.toUpperCase() },
    { permissions: ['*'] },
    { permissions: ['inventory.opening.approve'] },
    { sites: [a, a] },
    { sites: [clerk.account] },
  ]) {
    const altered = structuredClone(policy);
    Object.assign(altered.charter.operations![0]!, patch);
    Object.assign(
      altered.bindings.find((m) => m.account === clerk.account)!,
      patch,
    );
    expect(() => checkStructure(altered)).toThrow();
  }
  const compact = structuredClone(policy);
  compact.charter.mode = 'compact';
  compact.charter.members[1]!.person = compact.bindings[1]!.person = admin.person;
  compact.charter.operations![0]!.person = compact.bindings[5]!.person = buyer.person;
  expect(checkStructure(compact).charter.mode).toBe('compact');
  const root = await admin.login();
  await get(root, inv + '/balances').expect(403);
  await post(root, board, proposal).expect(403);
  await get(root, gr + '/access').expect(403);
  secondFactor.mockResolvedValueOnce(false);
  await post(coordinator, board, proposal).expect(403);
  await post(coordinator, board, proposal).expect(200);
  const pending = policyBoard.parse((await get(independent, board).expect(200)).body.data);
  expect(pending).toMatchObject({
    state: 'pending',
    reviewerCopies: [poPermissions.audit, poPermissions.export],
  });
  expect(JSON.stringify(pending)).not.toContain(clerk.person);
  const stale = await clerk.login();
  await get(stale, inv + '/balances').expect(403);
  const sign = { action: 'approve', version: 2 };
  await post(coordinator, board, sign).expect(403);
  // Interrupt the last receiving assignment. Earlier grants and audit must roll back.
  const conflict = {
    _id: restricted.account,
    roleId: restricted.role,
    person: randomUUID(),
    permissions: restricted.permissions,
    warehouseId: b,
    verified: true as const,
    active: true,
    version: 1,
    fence: 0,
    validFrom: new Date(),
    until: new Date(proposal.expiresAt),
  };
  await stores().grants.insertOne(conflict);
  await post(independent, board, sign).expect(403);
  expect((await installed())?.state).toBe('pending');
  expect(await stores().grants.countDocuments()).toBe(1);
  expect(await AuditLog.countDocuments({ action: 'purchase.policy.approve' })).toBe(0);
  await stores().grants.deleteOne({ _id: conflict._id, person: conflict.person });
  const approvals = await Promise.all([
    post(independent, board, sign),
    post(independent, board, sign),
  ]);
  expect(approvals.map((r) => r.status).sort()).toEqual([200, 409]);
  await get(stale, inv + '/balances').expect(401);
  for (const who of [buyer, reviewer]) {
    const target = { userId: who.account, policyVersion: 3 };
    await post(coordinator, enroll, {
      ...target,
      action: 'request',
      warehouseId: a,
      version: 0,
      duty: who === buyer ? 'Buyer' : 'Independent Reviewer',
    }).expect(200);
    await post(independent, enroll, { ...target, action: 'approve', version: 1 }).expect(200);
  }
  const worker = await clerk.login(),
    checker = await manager.login(),
    limited = await single.login(),
    auditor = await observer.login();
  expect((await get(worker, '/auth/me').expect(200)).body.data.advancedExperience).toBe(true);
  expect((await get(checker, '/auth/me').expect(200)).body.data.permissions.sort()).toEqual(
    [...manager.permissions].sort(),
  );
  await get(checker, '/audit-logs').expect(403);
  await post(checker, inv + '/adjustments').expect(403);
  expect((await get(root, '/auth/me').expect(200)).body.data.advancedExperience).not.toBe(true);
  const buy = await buyer.login(),
    review = await reviewer.login(),
    make = await receiver.login(),
    inspect = await inspector.login(),
    other = await restricted.login();
  expect(() =>
    createApp({ ...options, environment: 'production', receiptStorageRehearsal: { db } }),
  ).toThrow();
  expect(() => createApp({ ...options, stockAssignment: () => 'all' })).toThrow();
  await request(createApp(options))
    .patch('/api/v1/users/' + clerk.account)
    .set('Authorization', root)
    .send({ roleIds: [manager.role] })
    .expect(403);
  await Role.updateOne(
    { _id: single.role },
    { $push: { permissions: 'inventory.valuation.read' } },
  );
  await get(limited, inv + '/balances/export').expect(403);
  await Role.updateOne({ _id: single.role }, { $set: { permissions: single.permissions } });
  for (const trust of [null, { reference: randomUUID(), secondFactor }]) {
    const untrusted = createApp({ ...options, operations: trust });
    await get(worker, inv + '/balances', untrusted).expect(403);
    await get(make, gr + '/orders', untrusted).expect(403);
    await get(buy, po, untrusted).expect(403);
  }
  expect(
    (await get(limited, inv + '/locations').expect(200)).body.data.map((x: { id: string }) => x.id),
  ).toEqual([a]);
  await get(limited, inv + '/locations/' + b).expect(404);
  await get(limited, inv + '/balances/export?locationId=' + b).expect(403);
  await get(worker, inv + '/balances/export').expect(403);
  const itemId = sheet.lines[0]!.itemId;
  const supplier = (
    await post(catalogue, '/suppliers', {
      name: 'Fictional fittings',
      supportedCurrencies: ['KES'],
    }).expect(201)
  ).body.data;
  const opening = inv + '/opening-stock';
  const openingTime = Date.now();
  const shifted = vi.isFakeTimers();
  if (!shifted) vi.useFakeTimers({ toFake: ['Date'] });
  const line = { itemId, locationId: a, quantity: '4', unitCost: 805 };
  const submit = () => post(worker, opening, { ...line, sourceDoc: source('OPEN') });
  const proof = async (evidence: typeof sheet, actionId?: string) =>
    db.client.withSession((session) =>
      verifyOpening(
        session,
        {
          type: 'OPENING',
          payload: { ...line, sourceDoc: source('OPEN') },
          ...(actionId && { actionId }),
        },
        [a],
        openingDigest(evidence),
        evidence,
      ),
    );
  await proof(sheet);
  for (const change of [
    { kes: '8.055' },
    { totalCents: 3221 },
    { unit: 'BOX' },
    { conversions: [] },
  ]) {
    await expect(proof({ ...sheet, lines: [{ ...sheet.lines[0]!, ...change }] })).rejects.toThrow(
      /approved opening sheet/,
    );
  }
  await post(root, opening, { ...line, sourceDoc: source('OPEN') }).expect(403);
  for (const patch of [
    { quantity: '5' },
    { unitCost: 80500 },
    { locationId: b },
    { sourceDoc: source('OTHER') },
    { receivedAt: '2020-01-01T00:00:00.000Z' },
  ])
    await post(worker, opening, { ...line, sourceDoc: source('OPEN'), ...patch }).expect(409);
  await post(worker, opening + '/batches', {
    sourceDoc: source('OPEN'),
    lines: ['1', '2'].map((lineId) => ({ ...line, lineId })),
  }).expect(409);
  const original = await Item.findById(itemId).lean().orFail();
  for (const patch of [
    { trackBatch: true },
    { trackSerial: true },
    { unitConversions: [{ unit: '1 BOX', baseQuantity: '10' }] },
  ]) {
    await Item.updateOne(
      { _id: itemId },
      { $set: { trackBatch: false, trackSerial: false, ...patch } },
      { timestamps: false },
    );
    await submit().expect(409);
  }
  await Item.updateOne(
    { _id: itemId },
    { $set: { trackSerial: false, trackBatch: false, unitConversions: original.unitConversions } },
    { timestamps: false },
  );
  expect(await Item.findById(itemId).lean()).toEqual(original);
  const unverified = createApp({
    ...options,
    operations: { ...options.operations!, openingSheet: { ...sheet, cutoff: iso(180000) } },
  });
  await request(unverified)
    .post('/api/v1' + opening)
    .set('Authorization', worker)
    .send({ ...line, sourceDoc: source('OPEN') })
    .expect(403);
  expect(await StockAction.countDocuments()).toBe(0);
  const results = await Promise.all([
    submit(),
    submit(),
    post(worker, opening + '/batches', {
      sourceDoc: source('OPEN'),
      lines: [{ ...line, lineId: '1' }],
    }),
    post(worker, opening + '/imports', {
      sourceDoc: source('OPEN'),
      lines: [{ sku: 'LATCH', locationCode: 'MAIN', quantity: '4', unitCost: 805, lineId: '1' }],
    }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
  const accepted = results.find((r) => r.status === 201)!.body.data;
  expect(await StockAction.countDocuments()).toBe(1);
  const controlled = async (id: string) => {
    const url = inv + '/requests/' + id;
    await post(worker, url + '/approve').expect(403);
    if (id === accepted.id) {
      const reviewLine = (await get(checker, url).expect(200)).body.data.payload;
      expect(reviewLine.sourceDoc.number).toBe(sheet.reference);
      expect(reviewLine.lines?.[0] ?? reviewLine).toMatchObject(line);
      const redacted = (await get(limited, url).expect(200)).body;
      expect(redacted.data.payload).not.toHaveProperty('unitCost');
      expect(JSON.stringify(redacted)).not.toContain('unitCost');
      await request(unverified)
        .post('/api/v1' + url + '/approve')
        .set('Authorization', checker)
        .send({})
        .expect(403);
      vi.setSystemTime(Date.parse(sheet.cutoff));
      await post(checker, url + '/approve').expect(409);
      vi.setSystemTime(openingTime);
    }
    await post(checker, url + '/approve').expect(200);
    await post(worker, url + '/post').expect(403);
    if (id === accepted.id) {
      try {
        vi.setSystemTime(Date.parse(sheet.cutoff));
        await post(checker, url + '/post').expect(409);
      } finally {
        vi.setSystemTime(openingTime);
      }
      for (const name of ['stock_movements', 'cost_layers', 'stock_balances', 'posting_requests'])
        expect(await db.collection(name).countDocuments()).toBe(0);
      expect(await AuditLog.countDocuments({ entityId: id, action: 'stock.action.post' })).toBe(0);
      expect((await StockAction.findById(id).orFail()).status).toBe('APPROVED');
    }
    const first = (await post(checker, url + '/post').expect(201)).body.data.posting;
    expect((await post(checker, url + '/post').expect(201)).body.data.posting).toMatchObject({
      movementIds: first.movementIds,
      replayed: true,
    });
    expect(await AuditLog.countDocuments({ entityId: id, action: 'stock.action.post' })).toBe(1);
    return url;
  };
  try {
    await controlled(accepted.id);
    await submit().expect(409);
    // Exclude the request itself to establish the independent prior-movement block.
    await expect(proof(sheet, accepted.id)).rejects.toThrow(/stock history/);
  } finally {
    if (!shifted) vi.useRealTimers();
  }
  await position(db, itemId, a)('4', 3220);
  const orderDraft = {
    warehouseId: a,
    warehouseUpdatedAt: (await get(catalogue, inv + '/locations/' + a).expect(200)).body.data
      .updatedAt,
    supplierId: supplier.id,
    supplierUpdatedAt: supplier.updatedAt,
    currency: 'KES',
    expectedDate: '2027-06-15',
    lines: [
      {
        itemId,
        itemUpdatedAt: (await get(catalogue, inv + '/items/' + itemId).expect(200)).body.data
          .updatedAt,
        quantity: '1',
        unit: 'BOX',
        unitPrice: '100',
        discount: '0',
        tax: '0',
      },
    ],
  };
  const saved = poOrder.parse(
    (
      await post(buy, po, { action: 'create', requestId: randomUUID(), draft: orderDraft }).expect(
        201,
      )
    ).body.data.order,
  );
  const action = (
    token: string,
    path: string,
    action: string,
    version: number,
    extra: object = {},
  ) => post(token, path + '/actions', { action, version, requestId: randomUUID(), ...extra });
  const order = po + '/' + saved.id;
  await action(buy, order, 'submit', 1).expect(200);
  await action(buy, order, 'approve', 2).expect(403);
  const approved = poOrder.parse(
    (await action(review, order, 'approve', 2).expect(200)).body.data.order,
  );
  await get(review, order + '/history').expect(200);
  await post(buy, order + '/export').expect(403);
  expect((await post(review, order + '/export').expect(200)).body.data).toEqual(approved);
  await get(other, gr + '/orders/' + saved.id).expect(404);
  const input = draft(approved, '0.4', 0, false);
  input.deliveryDate = iso(10800000).slice(0, 10);
  const n = (
    await post(make, gr, { action: 'create', requestId: randomUUID(), draft: input }).expect(201)
  ).body.data;
  expect(n).not.toHaveProperty('totalCents');
  const note = gr + '/' + n.id;
  await action(make, note, 'submit', 1).expect(200);
  const confirm = { confirmEligibleNet: true };
  await action(make, note, 'post', 2, confirm).expect(403);
  const posted = receipt.parse(
    (await action(inspect, note, 'post', 2, confirm).expect(200)).body.data,
  );
  expect(posted.totalCents).toBe(4000);
  await get(inspect, note + '/history').expect(200);
  await get(other, note).expect(404);
  await post(make, note + '/export').expect(403);
  expect((await post(inspect, note + '/export').expect(200)).body.data).toEqual(posted);
  expect((await post(inspect, note + '/reconcile').expect(200)).body.data.ok).toBe(true);
  const move = {
    itemId,
    fromLocationId: a,
    toLocationId: b,
    quantity: '5',
    sourceDoc: source('MOVE'),
  };
  const key = randomUUID();
  const send = (token: string, body = move) =>
    post(token, inv + '/transfers', body).set('Idempotency-Key', key);
  await send(limited).expect(403);
  await send(limited, { ...move, fromLocationId: b, toLocationId: a }).expect(403);
  expect((await send(worker).expect(201)).body.data.movements[0].totalCost).toBe(4 * 805 + 1000);
  expect((await send(worker).expect(201)).body.data.replayed).toBe(true);
  const adj = await controlled(
    (
      await post(worker, inv + '/adjustments', {
        itemId,
        locationId: b,
        direction: 'OUT',
        reason: 'Counted damaged pack',
        quantity: '1',
        sourceDoc: source('SHORT'),
      }).expect(201)
    ).body.data.id,
  );
  await get(limited, adj).expect(404);
  const count = (await post(worker, inv + '/counts', { locationId: b, itemId }).expect(201)).body
    .data;
  const path = inv + '/counts/' + count.id;
  await get(limited, path).expect(404);
  await request(createApp(options))
    .patch('/api/v1' + path + '/entry')
    .set('Authorization', worker)
    .send({ countedQuantity: '4', reason: 'Matched physical tally' })
    .expect(200);
  await post(checker, path + '/approve').expect(200);
  expect((await post(checker, path + '/post').expect(201)).body.data.movementIds).toEqual([]);
  const quantity = (await get(limited, inv + '/balances/export').expect(200)).body.data;
  expect(quantity).toHaveLength(1);
  expect(quantity[0]).not.toHaveProperty('value');
  const amounts = (await get(auditor, inv + '/balances/export').expect(200)).body.data;
  expect(amounts.map((x: { value: number }) => x.value).sort()).toEqual([3000, 3415]);
  const pages = [];
  for (const tail of ['', '&before=' + amounts[0]._id, '&before=' + amounts[1]._id]) {
    const page = (await get(auditor, inv + '/balances/export?limit=1' + tail).expect(200)).body
      .data;
    expect(page).toHaveLength(pages.length === 2 ? 0 : 1);
    pages.push(...page);
  }
  expect(pages).toEqual(amounts);
  expect((await get(auditor, inv + '/reconciliation').expect(200)).body.data).toEqual({
    checked: 2,
    differences: [],
  });
  const check = async () => {
    await position(db, itemId, a)('3', 3 * 1000);
    await position(db, itemId, b)('4', 3 * 805 + 1000);
  };
  await check();
  const future = Date.parse(proposal.expiresAt) + 1;
  if (!shifted) vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(future);
    await get(worker, inv + '/balances').expect(403);
    await get(make, gr + '/orders').expect(403);
    await get(buy, po).expect(403);
  } finally {
    if (shifted) vi.setSystemTime(openingTime);
    else vi.useRealTimers();
  }
  const renewal = { ...proposal, version: 3 };
  const live = await Session.findOne({ userId: clerk.account, revokedAt: null }).orFail();
  const context: AuthContext = {
    userId: clerk.account,
    sessionId: String(live._id),
    permissions: clerk.permissions,
    operations: options.operations!,
  };
  await assignStock(context);
  expect(context.stockGuard).toBeDefined();
  const previous = await StockAction.countDocuments();
  await post(coordinator, board, renewal).expect(200);
  // Even a request admitted before withdrawal must be denied in the write transaction.
  await expect(
    createStockAction(
      'ADJUSTMENT',
      {
        itemId,
        locationId: a,
        quantity: '1',
        direction: 'OUT',
        reason: 'Stale request',
        sourceDoc: source('STALE'),
      },
      clerk.account,
      clerk.permissions,
      context.stockGuard,
    ),
  ).rejects.toThrow('Sign in again');
  expect(await StockAction.countDocuments()).toBe(previous);
  const [approval, withdrawal] = await Promise.all([
    post(independent, board, { action: 'approve', version: 4 }),
    post(coordinator, board, { action: 'withdraw', version: 4 }),
  ]);
  expect([approval.status, withdrawal.status]).toEqual(
    approval.status === 200 ? [200, 409] : [403, 200],
  );
  if (approval.status === 200)
    await post(coordinator, board, { action: 'withdraw', version: 5 }).expect(200);
  expect((await installed())?.state).toBe('revoked');
  expect(await stores().grants.countDocuments({ active: true })).toBe(0);
  for (const [token, url] of [
    [worker, inv + '/balances'],
    [make, gr + '/orders'],
    [buy, po],
  ] as const)
    await get(token, url).expect(401);
  await get(await clerk.login(), inv + '/balances').expect(403);
  await get(await receiver.login(), gr + '/orders').expect(403);
  await check();
  expect(await AuditLog.countDocuments({ action: 'purchase.policy.withdraw' })).toBe(1);
  expect(await configuredStorageReady(db)).toBe(true);
  await recoverClose(db, {
    main: a,
    branch: b,
    itemId,
    orderId: approved.id,
    actionId: accepted.id,
    pages,
    manager: manager.account,
    clerk: clerk.account,
  });
}, 60000);
