import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import mongoose from 'mongoose';
import request from 'supertest';
import { expect, it } from 'vitest';
import { receipt } from '@ims/shared';
import { createApp } from '../src/app.js';
import { configuredStorageReady } from '../src/config/runtime-storage.js';
import { loginRateLimiter, MemoryRateLimitStore } from '../src/modules/auth/rate-limit.js';
import { seedDefaultRoles } from '../src/modules/roles/service.js';
import { Category } from '../src/modules/inventory/categories/model.js';
import { orderStorage, layout as orderLayout } from '../src/modules/purchases/storage.js';
import {
  inspectProcurement,
  inspectReceiving,
  layout,
  stores,
  storeKeys,
  validator,
} from '../src/modules/receiving/storage.js';
import { fulfillmentReady } from '../src/modules/receiving/reconcile.js';
import { reconcileBalances } from '../src/modules/inventory/engine/service.js';
import { silentLogger } from './helpers.js';
import { rehearseOrderStorage } from './order-storage.js';
import { disposable, draft, receivingFixture, rehearseReceipts } from './receiving-fixture.js';

it('rejects receiving without purchasing, incomplete validators and a changed purchase index at equal counts', async () => {
  const db = mongoose.connection.db!;
  disposable(db);
  const temporary = () => db.client.db('test_' + randomUUID().slice(0, 8));
  const copy = temporary();
  await rehearseReceipts(copy);
  expect(await inspectProcurement(copy)).toEqual({
    purchaseState: 'absent',
    receivingState: 'drift',
  });
  for (const k of storeKeys) {
    // Alter only the validator. collMod also persists validationAction and
    // validationLevel, so a modified collection would test multiple differences.
    const altered = temporary();
    disposable(altered);
    for (const name of storeKeys) {
      const definition = validator(name);
      if (name === k) definition.$jsonSchema.required = definition.$jsonSchema.required.slice(1);
      const target = await altered.createCollection(stores(altered)[name].collectionName, {
        validator: definition,
      });
      if (layout[name].indexes.length) await target.createIndexes(layout[name].indexes);
    }
    expect(await inspectReceiving(altered)).toBe('drift');
    await expect(rehearseReceipts(altered)).rejects.toThrow('Unexpected receiving storage');
  }
  for (const k of Object.keys(orderLayout) as (keyof typeof orderLayout)[]) {
    const c = orderStorage(copy)[k];
    await copy.createCollection(c.collectionName);
    await c.createIndexes(orderLayout[k]);
  }
  expect((await inspectProcurement(copy)).receivingState).toBe('ready');
  const { orders } = orderStorage(copy);
  await orders.dropIndex('po_number');
  await orders.createIndex({ 'order.number': 1 }, { name: 'po_number', unique: true });
  expect(await inspectProcurement(copy)).toEqual({
    purchaseState: 'drift',
    receivingState: 'drift',
  });
});

it('keeps purchasing usable on interruption and enforces real sessions in development with fictional grants', async () => {
  const db = mongoose.connection.db!;
  disposable(db);
  await Category.createCollection();
  await Category.createIndexes();
  await seedDefaultRoles({ initialOnly: true });
  await rehearseOrderStorage(db);
  expect(await configuredStorageReady(db)).toBe(true);
  for (const stop of [1, 2, 3, 4]) {
    let step = 0;
    await expect(
      rehearseReceipts(db, () => {
        if (++step === stop) throw Error('Interrupted');
      }),
    ).rejects.toThrow('Interrupted');
    expect(step).toBe(stop);
    expect(await inspectProcurement(db)).toEqual({
      purchaseState: 'ready',
      receivingState: 'absent',
    });
    expect(await configuredStorageReady(db)).toBe(true);
  }
  const f = await receivingFixture();
  const po = await f.approve();
  const { orders } = orderStorage(db);
  const { notes, history, progress, grants } = stores(db);
  const original = await orders.findOne({ _id: po.id });
  expect(original?.order).toEqual(po);
  expect(await orders.countDocuments()).toBe(1);
  expect(await configuredStorageReady(db)).toBe(true);
  const api = createApp({
    environment: 'development',
    receiptStorageRehearsal: { db },
    logger: silentLogger,
    corsOrigins: [],
    trustedProxyCidrs: [],
    auth: {
      accessTokenSecret: randomUUID(),
      refreshTokenSecret: randomUUID(),
      secureCookies: false,
    },
    databaseReady: () => mongoose.connection.readyState === 1,
    rateLimitReady: () => true,
    loginLimiter: loginRateLimiter({
      store: new MemoryRateLimitStore(),
      keySecret: randomUUID(),
      policy: { perIpMinute: 10, perIpHour: 100, perAccountFifteenMinutes: 5 },
    }),
  });
  async function login(who: typeof f.maker) {
    const result = await request(api).post('/api/v1/auth/login').send(who.credentials).expect(200);
    return 'Bearer ' + result.body.data.accessToken;
  }
  const path = '/api/v1/goods-received-notes';
  const maker = await login(f.maker),
    reviewer = await login(f.poster),
    controller = await login(f.controller);
  const send = (token: string, body: object, id?: string) =>
    request(api)
      .post(path + (id ? '/' + id + '/actions' : ''))
      .set('Authorization', token)
      .send(body);
  const create = { action: 'create', requestId: randomUUID(), draft: draft(po) };
  const n = receipt.parse((await send(maker, create).expect(201)).body.data);
  await send(maker, { ...create, requestId: randomUUID() }).expect(409);
  const submitted = receipt.parse(
    (
      await send(
        maker,
        { action: 'submit', requestId: randomUUID(), version: n.version },
        n.id,
      ).expect(200)
    ).body.data,
  );
  const post = {
    action: 'post',
    requestId: randomUUID(),
    confirmEligibleNet: true,
    version: submitted.version,
  };
  await send(maker, post, n.id).expect(403);
  const posted = receipt.parse((await send(reviewer, post, n.id).expect(200)).body.data);
  expect(posted.totalCents).toBe(10000);
  expect((await send(reviewer, post, n.id).expect(200)).body.data).toEqual(posted);
  const linked = async () => {
    const current = await orders.findOne({ _id: po.id });
    expect(isDeepStrictEqual(current?.order, original?.order)).toBe(true);
    expect(await configuredStorageReady(db)).toBe(true);
    expect((await reconcileBalances()).differences).toEqual([]);
    const check = await request(api)
      .post(path + '/' + n.id + '/reconcile')
      .set('Authorization', controller)
      .send({})
      .expect(200);
    expect(check.body.data.ok).toBe(true);
  };
  await linked();
  expect(await history.countDocuments({ 'note.id': n.id, action: 'post' })).toBe(1);
  expect(await notes.countDocuments()).toBe(1);
  expect((await progress.findOne({ _id: po.id }))?.lines).toEqual([
    { quantity: '24', cents: 10000 },
  ]);
  expect(await fulfillmentReady(db, false)).toBe(false);
  await progress.updateOne({ _id: po.id }, { $inc: { 'lines.0.cents': 1 } });
  expect(await configuredStorageReady(db)).toBe(false);
  await progress.updateOne({ _id: po.id }, { $inc: { 'lines.0.cents': -1 } });
  const movements = db.collection('stock_movements');
  const link = { 'sourceDoc.id': n.id };
  await movements.updateOne(link, { $set: { 'sourceDoc.lineId': '9' } });
  expect(await configuredStorageReady(db)).toBe(false);
  await movements.updateOne(link, { $set: { 'sourceDoc.lineId': '0' } });
  await history.updateOne({ 'note.id': n.id, action: 'post' }, { $inc: { 'note.totalCents': 1 } });
  expect(await configuredStorageReady(db)).toBe(false);
  await history.updateOne({ 'note.id': n.id, action: 'post' }, { $inc: { 'note.totalCents': -1 } });
  expect(await configuredStorageReady(db)).toBe(true);
  await send(
    controller,
    {
      action: 'reverse',
      requestId: randomUUID(),
      reason: 'Fixture correction',
      version: posted.version,
    },
    n.id,
  ).expect(200);
  await linked();
  expect((await progress.findOne({ _id: po.id }))?.lines).toEqual([{ quantity: '0', cents: 0 }]);
  await grants.updateOne({ _id: f.maker.id }, { $set: { active: false } });
  await request(api)
    .get(path + '/orders')
    .set('Authorization', maker)
    .expect(403);
  await request(api)
    .get(path + '/orders')
    .expect(401);
  expect(await configuredStorageReady(db)).toBe(true);
  await f.cancel(po).expect(200);
  expect(await configuredStorageReady(db)).toBe(true);
});
