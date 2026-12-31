import { generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { openingDigest } from '../src/modules/inventory/opening-sheet.js';
import { commission } from '../src/modules/purchases/commissioning.js';
import { type Assignment, checkStructure, installed } from '../src/modules/purchases/policy.js';
import { fixture } from './operational-fixture.js';
import { position } from './outbound-reconciliation.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { StockMovement } from '../src/modules/inventory/engine/models.js';
import { disposable } from './receiving-fixture.js';

it('opens the same SKU at two sites only under distinct signed mandates and independently reviewed requests', async ({
  onTestFinished,
}) => {
  onTestFinished(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });
  const businessDay = (offset: number) =>
    new Date(Date.now() + 10800000 + offset).toISOString().slice(0, 10);
  if (businessDay(0) !== businessDay(120000)) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() - 180000);
  }
  const {
    db,
    options,
    clerk,
    manager,
    observer,
    buyer,
    reviewer,
    receiver,
    inspector,
    get,
    author,
    control,
    data,
    sheet,
    verifier,
    a,
    b,
    proposal,
  } = await fixture('compact');
  disposable(db);
  const policy = (await installed())!;
  expect(new Set(policy.bindings.map((x) => x.person)).size).toBe(4);
  const extra: Assignment = {
    duty: 'observer',
    account: observer.account,
    person: observer.person,
    role: observer.role,
    sites: [a, b],
    permissions: observer.permissions,
  };
  const withObserver = {
    ...policy,
    bindings: [...policy.bindings, extra],
    charter: { ...policy.charter, operations: [...policy.charter.operations!, extra] },
  };
  expect(checkStructure(withObserver)).toBeDefined();
  extra.person = data.members.find((m) => m.duty === 'buyer')!.person;
  expect(() => checkStructure(withObserver)).toThrow();
  const itemId = sheet.lines[0]!.itemId;
  const board = '/purchase-orders/responsibilities';
  const open = '/inventory/opening-stock';
  const route = '/api/v1';
  const first = createApp(options);
  const restricted = createApp({ ...options, operations: null });
  const submit = (server: typeof first, token: string, path: string, input: object = {}) =>
    request(server)
      .post(route + path)
      .set('Authorization', token)
      .send(input);
  const line = (site: string, number: string, quantity: string, unitCost: number) => ({
    itemId,
    locationId: site,
    quantity,
    unitCost,
    sourceDoc: { type: 'PILOT', number, id: randomUUID() },
  });
  const main = line(a, 'OPEN', '4', 805);
  const branch = line(b, 'BRANCH-OPEN', '2', 925);
  const run = async (server: typeof first, version: number, input: typeof main) => {
    expect(process.env.NODE_ENV).toBe('development');
    const coordinator = await author.login(server);
    const controlToken = await control.login(server);
    await submit(server, coordinator, board, { ...proposal, version }).expect(200);
    await submit(server, coordinator, board, { action: 'approve', version: version + 1 }).expect(
      403,
    );
    await submit(server, controlToken, board, { action: 'approve', version: version + 1 }).expect(
      200,
    );
    const worker = await clerk.login(server);
    const checker = await manager.login(server);
    await submit(server, worker, open, input.locationId === a ? branch : main).expect(409);
    await submit(server, worker, open, {
      ...input,
      locationId: input.locationId === a ? b : a,
    }).expect(409);
    const id = (await submit(server, worker, open, input).expect(201)).body.data.id;
    const path = '/inventory/requests/' + id;
    await submit(server, worker, path + '/approve').expect(403);
    await submit(server, checker, path + '/approve').expect(200);
    await submit(server, checker, path + '/post').expect(201);
    await submit(server, worker, open, {
      ...input,
      sourceDoc: { ...input.sourceDoc, id: randomUUID() },
    }).expect(409);
    expect(
      await AuditLog.countDocuments({
        action: 'stock.action.post',
        entityId: id,
        actorId: manager.account,
      }),
    ).toBe(1);
    return { coordinator, worker, controlToken };
  };
  vi.stubEnv('NODE_ENV', 'development');
  const old = await run(first, 1, main);
  await position(db, itemId, a)('4', 3220);
  expect(await StockMovement.countDocuments({ locationId: b })).toBe(0);
  await submit(restricted, old.worker, open, branch).expect(403);
  await submit(first, old.coordinator, board, { action: 'withdraw', version: 3 }).expect(200);
  await submit(first, old.worker, open, branch).expect(401);
  const secondSheet = {
    ...sheet,
    site: b,
    reference: branch.sourceDoc.number,
    lines: [{ ...sheet.lines[0]!, quantity: '2', kes: '9.25', totalCents: 1850 }],
  };
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const digest = openingDigest(secondSheet);
  const signature = sign(null, Buffer.from(digest), privateKey);
  const renewed = {
    ...data,
    reference: randomUUID(),
    version: 4,
    openingDigest: digest,
    verifiedAt: new Date().toISOString(),
  };
  const review = {
    ...verifier,
    attest: async () => {
      expect(verify(null, Buffer.from(openingDigest(secondSheet)), publicKey, signature)).toBe(
        true,
      );
      return renewed;
    },
  };
  // A shipped process must never be able to commission itself.
  await expect(commission(review, 'recover', 4)).rejects.toThrow(/independent authorization/);
  vi.unstubAllEnvs();
  disposable(db);
  expect(await commission(review, 'recover', 4)).toEqual({ state: 'prepared', version: 5 });
  vi.stubEnv('NODE_ENV', 'development');
  const second = createApp({
    ...options,
    operations: {
      reference: renewed.reference,
      secondFactor: review.secondFactor,
      openingSheet: secondSheet,
    },
  });
  const current = await run(second, 5, branch);
  await submit(first, current.worker, open, main).expect(403);
  expect((await installed())?.state).toBe('active');
  await position(db, itemId, a)('4', 3220);
  await position(db, itemId, b)('2', 1850);
  const auditor = await manager.login(second);
  // Cross-check valuation independently even though the reviewer's aggregate
  // reconciliation deliberately excludes value differences.
  for (const [site, actual] of [
    [a, 3220],
    [b, 1850],
  ] as const) {
    const detail = '/inventory/items/' + itemId + '/';
    const layers = await get(auditor, detail + 'layers?locationId=' + site, second).expect(200);
    expect(layers.body.data).toMatchObject([{ remainingValue: actual }]);
    const moves = await get(auditor, detail + 'movements?locationId=' + site, second).expect(200);
    expect(moves.body.data).toMatchObject([{ totalCost: actual }]);
    await get(current.worker, detail + 'layers?locationId=' + site, second).expect(403);
  }
  const values = (
    await request(second)
      .get(route + '/inventory/balances/export')
      .set('Authorization', current.worker)
      .expect(200)
  ).body.data;
  expect(values.map((x: { value: number }) => x.value).sort()).toEqual([1850, 3220]);
  await request(second)
    .get(route + '/inventory/balances/export')
    .set('Authorization', auditor)
    .expect(403);
  const reconciliation = await request(second)
    .get(route + '/inventory/reconciliation')
    .set('Authorization', auditor)
    .expect(200);
  expect(reconciliation.body.data).toEqual({ checked: 2, differences: [], quantityOnly: true });
  const valued = await request(second)
    .get(route + '/inventory/reconciliation')
    .set('Authorization', current.worker)
    .expect(200);
  expect(valued.body.data).toEqual({ checked: 2, differences: [] });
  // Procurement remains at Main, even when the second opening was at Branch.
  const po = '/purchase-orders';
  for (const who of [buyer, reviewer]) {
    const target = { userId: who.account, policyVersion: 7 };
    const proposal = {
      ...target,
      action: 'request',
      duty: who === buyer ? 'Buyer' : 'Independent Reviewer',
      version: 0,
    };
    await submit(second, current.coordinator, po + '/enrollment', {
      ...proposal,
      warehouseId: b,
    }).expect(403);
    await submit(second, current.coordinator, po + '/enrollment', {
      ...proposal,
      warehouseId: a,
    }).expect(200);
    await submit(second, current.controlToken, po + '/enrollment', {
      ...target,
      action: 'approve',
      version: 1,
    }).expect(200);
    const rights = await get(await who.login(second), po + '/access', second).expect(200);
    expect(rights.body.data).toEqual(
      who === buyer
        ? ['read', 'create', 'edit', 'submit']
        : ['read', 'approve', 'reject', 'audit', 'export'],
    );
  }
  for (const who of [receiver, inspector]) {
    const rights = await get(
      await who.login(second),
      '/goods-received-notes/access',
      second,
    ).expect(200);
    expect(rights.body.data.sort()).toEqual(
      (who === receiver
        ? ['read', 'prepare', 'submit']
        : ['read', 'review', 'post', 'costs.read', 'export', 'audit', 'reconcile']
      ).sort(),
    );
  }
  expect(await StockMovement.countDocuments()).toBe(2);
  await submit(second, current.coordinator, board, { action: 'withdraw', version: 7 }).expect(200);
  await submit(second, current.worker, open, branch).expect(401);
}, 60000);
