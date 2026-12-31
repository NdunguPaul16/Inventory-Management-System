import { randomUUID } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { beforeAll, it, expect, vi } from 'vitest';
import {
  pricingDay,
  settlementRead,
  settlementExcel,
  settlementPrint,
  settlementRights as grants,
  shiftRights,
  type ShiftDesk,
  type CustomerStatement,
  type ReceiptResult,
} from '@ims/shared';
import { createTestApp, fixtureAccessToken, snapshotStockState } from './helpers.js';
import { provisionSales } from './sales-storage.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import { createCustomer } from '../src/modules/customers/service.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { Session } from '../src/modules/auth/model.js';
import { Role } from '../src/modules/roles/model.js';
import { User } from '../src/modules/users/model.js';
beforeAll(provisionSales);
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

let warehouseId: string, customerId: string;
let time = Date.parse(pricingDay(new Date()) + 'T08:00:00+03:00');
async function trial(assignments: Map<string, unknown>, proofs: Map<string, unknown>) {
  time = Date.parse(pricingDay(new Date(time)) + 'T08:00:00+03:00') + 86400000;
  const key = randomUUID().slice(0, 8).toUpperCase();
  warehouseId = String(
    (await Location.create({ code: key, name: 'Training warehouse', type: 'WAREHOUSE' }))._id,
  );
  const actor = await person(settlementGrants);
  customerId = (
    await createCustomer(
      { type: 'business', name: 'Training ' + key, requestId: randomUUID() },
      actor.id,
    )
  ).data.id;
  const sites = new Map<string, string[]>(),
    verified = new Map<string, { person: string; revision: number }>(),
    vouchers = new Map<string, unknown>();
  const server = createTestApp(undefined, (id) => sites.get(id), {
    db: mongoose.connection.db!,
    identify: (id) => verified.get(id),
    policy: () => ({ version: 1, floorBps: 0 }),
    invoiceCustomers: () => [customerId],
    tax: () => undefined,
    paymentEvidence: (id) => vouchers.get(id),
    tills: { assignment: (id) => assignments.get(id), evidence: (id) => proofs.get(id) },
    now: () => new Date(time),
  });
  return {
    sites,
    verified,
    vouchers,
    enroll: (u: Actor, identity: string = randomUUID()) => {
      verified.set(u.id, { person: identity, revision: 1 });
      sites.set(u.id, [warehouseId]);
    },
    post: (u: Actor, url: string, body: object) =>
      request(server)
        .post('/api/v1/sales/reviews' + url)
        .set('Authorization', u.token)
        .send(body),
    advance: (ms: number) => {
      time += ms;
    },
  };
}
const settlementGrants = [
  ...new Set([...settlementRead, ...Object.values(grants), ...settlementExcel, ...settlementPrint]),
];
async function cashDesk(
  t: Pick<Awaited<ReturnType<typeof trial>>, 'enroll' | 'post' | 'vouchers'>,
  extra: string[] = [],
) {
  const clerk = await person([...settlementGrants, ...extra]),
    checker = await person([...settlementGrants, ...extra]);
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

async function cashierTrial() {
  const assignments = new Map<string, unknown>(),
    proofs = new Map<string, unknown>();
  const t = await trial(assignments, proofs);
  const d = await cashDesk(t, Object.values(shiftRights));
  const { clerk, checker } = d;
  const place = { site: warehouseId, till: 'DESK-' + warehouseId.toUpperCase() };
  const assign = (u: Actor, duty: string, till = place.till) =>
    assignments.set(u.id, {
      ...place,
      till,
      duty,
      version: 1,
      person: t.verified.get(u.id)!.person,
    });
  assign(clerk, 'cashier');
  assign(checker, 'reviewer');
  const call = (u: Actor, body: object) => t.post(u, '/shifts', body);
  const read = async (u = clerk, day?: string): Promise<ShiftDesk> =>
    (await call(u, { action: 'desk', day }).expect(200)).body;
  const cmd = async (u: Actor, action: string, extra: object) => {
    const { binding, day } = await read(u);
    return { action, binding, day, requestId: randomUUID(), ...extra };
  };
  const start = async (float = 0) => {
    const evidence = randomUUID().toUpperCase();
    const body = await cmd(clerk, 'open', { float, evidence });
    proofs.set(evidence, {
      ...place,
      kind: 'float',
      cashier: t.verified.get(clerk.id)!.person,
      verifiedBy: t.verified.get(checker.id)!.person,
      cents: float,
      day: body.day,
    });
    return body;
  };
  const open = async (float = 0): Promise<string> =>
    (await call(clerk, await start(float)).expect(201)).body.number;
  const count = async (number: string, cash: number) =>
    call(clerk, await cmd(clerk, 'count', { number, cash })).expect(201);
  const close = async (number: string, cash: number, mpesa = 0, bank = 0) => {
    const evidence = randomUUID().toUpperCase();
    proofs.set(evidence, {
      ...place,
      kind: 'match',
      verifiedBy: t.verified.get(checker.id)!.person,
      number,
      mpesa,
      bank,
    });
    return cmd(checker, 'review', { cash, evidence, number });
  };
  return { t, d, clerk, checker, assign, call, read, cmd, start, open, count, close };
}
it('cashier reconciles advances by original method, freezes the close, and reports late reversals separately', async () => {
  const { t, d, clerk, checker, call, open, count, close, read } = await cashierTrial();
  const before = await snapshotStockState();
  const number = await open(2000);
  const first = await d.post(d.voucher(1250));
  const cancelled = await d.post(d.voucher(345, 'Bank'));
  await d.post(d.voucher(300, 'M-Pesa'));
  await d.post(d.voucher(100, 'Bank'));
  await d.post({ kind: 'reverse', source: cancelled.number, reason: 'Duplicate evidence' });
  const blind = await read();
  expect(blind.rows[0]).toMatchObject({ methods: [], receipts: [], status: 'Open' });
  expect(blind.totals).toEqual([]);
  await count(number, 3250);
  const cmd = await close(number, 3250, 300, 100);
  const results = await Promise.all([call(checker, cmd), call(checker, cmd)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
  expect(results[0]!.body).toEqual(results[1]!.body);
  const report = await read(checker);
  expect(report.rows[0]).toMatchObject({
    status: 'Balanced',
    methods: [
      { expected: 3250, difference: 0 },
      { expected: 300, difference: 0 },
      { gross: 445, reversed: 345, expected: 100, difference: 0 },
    ],
  });
  expect(report.totals.map((x) => x.net)).toEqual([1250, 300, 100]);
  for (const action of ['print', 'excel'])
    expect(
      (await call(checker, { action, binding: report.binding, day: report.day }).expect(200)).body,
    ).toEqual(report);
  t.advance(86400000);
  await d.post({ kind: 'reverse', source: first.number, reason: 'Late correction' });
  expect((await read()).late).toMatchObject([{ number, receipt: first.number, cents: 1250 }]);
  expect((await read(checker, report.day)).rows).toEqual(report.rows);
  expect((await read(clerk)).totals.every((x) => !x.net)).toBe(true);
  const after = await snapshotStockState();
  expect(after.slice(1)).toEqual(before.slice(1));
  expect(after[0]!.length).toBeGreaterThan(before[0]!.length);
}, 90000);
it('cashier rejects netting, keeps count revisions and flags cash shortage and electronic excess', async () => {
  const { d, clerk, checker, call, open, count, close, read, cmd } = await cashierTrial();
  const number = await open();
  await d.post(d.voucher(500));
  await count(number, 499);
  expect((await read()).rows[0]).toMatchObject({ methods: [], receipts: [] });
  expect((await read(checker)).rows[0]?.methods[0]?.expected).toBe(500);
  const revision = await cmd(clerk, 'count', { cash: 450, number });
  await call(clerk, revision).expect(409);
  await call(clerk, { ...revision, reason: 'Second count' }).expect(201);
  const review = await close(number, 450, 50);
  await call(checker, review).expect(409);
  await call(checker, { ...review, reason: 'Both channels need investigation' }).expect(201);
  const row = (await read()).rows[0]!;
  expect(row.status).toBe('Flagged');
  expect(row.counts.map((x) => x.cash)).toEqual([499, 450]);
  expect(row.methods.map((x) => x.difference)).toEqual([-50, 50, 0]);
  expect((await d.view()).advances).toBe(500);
}, 60000);
it('cashier rejects competing openings, failed audits and changed retries, recovers only the owner command', async () => {
  const { clerk, checker, call, start, read } = await cashierTrial();
  const a = await start(500),
    b = await start();
  const spy = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(Error('interrupted'));
  try {
    await call(clerk, a).expect(500);
  } finally {
    spy.mockRestore();
  }
  expect((await read()).rows).toHaveLength(0);
  const res = await Promise.all([call(clerk, a), call(clerk, b)]);
  expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
  const ok = res.findIndex((r) => r.status === 201);
  const action = ok === 0 ? a : b;
  const recover = { action: 'recover', requestId: action.requestId };
  await call(checker, recover).expect(403);
  const saved = (await call(clerk, recover).expect(200)).body;
  expect(saved).toEqual(res[ok]!.body);
  expect(saved.number).toMatch(/^SIM-SH-\d{8}$/);
  await call(clerk, { ...action, float: 700 }).expect(409);
}, 60000);
it('cashier stops stale posts at 12 hours and Nairobi midnight and requires supervised close', async () => {
  const { t, d, checker, call, open, count, close, read } = await cashierTrial();
  for (const hours of [12, 4]) {
    const number = await open();
    // Keep the independent 15-minute approval current across each shift cutoff.
    t.advance(hours * 3600000 - 1000);
    const ready = await d.ready(d.voucher(100));
    t.advance(1000);
    await d.call(checker, ready).expect(409);
    expect((await d.view()).advances).toBe(0);
    await d.call(d.clerk, await d.cmd(d.clerk, 'prepare', { plan: d.voucher(100) })).expect(409);
    await count(number, 0);
    expect((await read()).rows.at(-1)?.overdue).toBe(true);
    await call(checker, await close(number, 0)).expect(201);
  }
}, 60000);
it('cashier excludes identity aliases, unauthorized sites, wildcard access and revoked sessions', async () => {
  const { t, assign, call, open, count, clerk, checker, read } = await cashierTrial();
  const number = await open();
  await count(number, 0);
  const twin = await person([...settlementGrants, ...Object.values(shiftRights)]);
  t.enroll(twin, t.verified.get(clerk.id)!.person);
  assign(twin, 'reviewer');
  expect((await read(twin)).rows).toHaveLength(0);
  assign(twin, 'cashier', 'OTHER');
  expect((await read(twin)).canOpen).toBe(false);
  const admin = await person(['*']);
  t.enroll(admin);
  assign(admin, 'reviewer');
  await call(admin, { action: 'desk' }).expect(403);
  t.sites.set(checker.id, [new Types.ObjectId().toHexString()]);
  await call(checker, { action: 'desk' }).expect(403);
  await Session.updateMany({ userId: clerk.id }, { revokedAt: new Date() });
  expect([401, 403]).toContain((await call(clerk, { action: 'desk' })).status);
}, 60000);
it('cashier serializes a last payment against a blind count and blocks reassignment at posting', async () => {
  const { d, clerk, checker, call, open, assign, cmd, read } = await cashierTrial();
  const number = await open();
  const post = await d.ready(d.voucher(275));
  assign(clerk, 'cashier', 'OTHER');
  await d.call(checker, post).expect(409);
  assign(clerk, 'cashier');
  const count = await cmd(clerk, 'count', { number, cash: 0 });
  const [a, b] = await Promise.all([call(clerk, count), d.call(checker, post)]);
  expect([a.status, b.status].sort()).toEqual([201, 409]);
  const desk = await read();
  expect(desk.rows[0]?.status).toBe(a.status === 201 ? 'Submitted' : 'Open');
  expect((await d.view()).advances).toBe(b.status === 201 ? 275 : 0);
}, 60000);
it('cashier recovers a committed close, blocks stale copies and rolls back lost review rights', async () => {
  const { d, clerk, checker, call, open, count, close, read } = await cashierTrial();
  const number = await open();
  await count(number, 0);
  const check = await close(number, 0);
  const insert = AuditLog.create.bind(AuditLog);
  const during = vi.spyOn(AuditLog, 'create').mockImplementation((async (
    ...args: Parameters<typeof insert>
  ) => {
    const result = await insert(...args);
    await Role.updateOne({ _id: checker.role }, { $pull: { permissions: shiftRights.review } });
    return result;
  }) as typeof insert);
  try {
    await call(checker, check).expect(403);
  } finally {
    during.mockRestore();
  }
  expect((await read()).rows[0]?.status).toBe('Submitted');
  await Role.updateOne({ _id: checker.role }, { $addToSet: { permissions: shiftRights.review } });
  const fresh = await close(number, 0);
  const ok = await call(checker, fresh).expect(201);
  expect(
    (await call(checker, { action: 'recover', requestId: fresh.requestId }).expect(200)).body,
  ).toEqual(ok.body);
  await call(checker, { action: 'excel', binding: fresh.binding, day: fresh.day }).expect(409);
  expect((await d.view(clerk)).advances).toBe(0);
}, 60000);
