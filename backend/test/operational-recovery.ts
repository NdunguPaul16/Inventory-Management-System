import { type mongo, Types } from 'mongoose';
import { MessageChannel } from 'node:worker_threads';
import { once } from 'node:events';
import { expect } from 'vitest';
import { configuredStorageReady } from '../src/config/runtime-storage.js';
import { watchdogOutcome } from '../src/jobs/reconciliation-watchdog.js';
import { stores } from '../src/modules/receiving/storage.js';
import { orderStorage } from '../src/modules/purchases/storage.js';
import { policyKey } from '../src/modules/purchases/policy.js';
import { position, restoreSnapshot } from './outbound-reconciliation.js';
import { disposable } from './receiving-fixture.js';

type Register = {
  main: string;
  branch: string;
  itemId: string;
  orderId: string;
  actionId: string;
  pages: unknown[];
  manager: string;
  clerk: string;
};

async function compare(db: mongo.Db, day: Register) {
  disposable(db);
  expect(await configuredStorageReady(db)).toBe(true);
  const { orders, authority } = orderStorage(db);
  const { progress, grants } = stores(db);
  const order = await orders.findOne({ _id: day.orderId });
  expect(order?.order.lines).toMatchObject([{ baseQuantity: '10', unit: 'BOX' }]);
  const tally = await progress.findOne({ _id: day.orderId });
  expect(tally?.lines).toEqual([{ quantity: '4', cents: 4000 }]);
  expect(BigInt(order!.order.lines[0]!.baseQuantity) - BigInt(tally!.lines[0]!.quantity)).toBe(6n);
  expect(await authority.countDocuments({ active: true })).toBe(0);
  expect(await grants.countDocuments({ active: true })).toBe(0);
  expect(
    await db.collection<{ _id: string }>('purchase_authorities').findOne({ _id: policyKey }),
  ).toMatchObject({ state: 'revoked' });
  const audit = db.collection('audit_logs');
  expect(await audit.countDocuments({ action: 'purchase.policy.withdraw' })).toBe(1);
  const movement = await db.collection('stock_movements').findOne({ movementType: 'OPENING' });
  expect(await db.collection('stock_movements').countDocuments({ movementType: 'OPENING' })).toBe(
    1,
  );
  expect(movement?.sourceDoc.id).toBe(day.actionId);
  expect(movement?.totalCost).toBe(3220);
  const posted = await db
    .collection<{ _id: string; movementIds: Types.ObjectId[] }>('posting_requests')
    .findOne({ _id: 'stock-action:' + day.actionId });
  expect(posted?.movementIds).toEqual([movement?._id]);
  for (const [event, person] of [
    ['request', day.clerk],
    ['approve', day.manager],
    ['post', day.manager],
  ] as const) {
    const where = { entityId: day.actionId, action: 'stock.action.' + event };
    expect(await audit.countDocuments(where)).toBe(1);
    expect(String((await audit.findOne(where))?.actorId)).toBe(person);
  }
  await position(db, day.itemId, day.main)('3', 3000);
  await position(db, day.itemId, day.branch)('4', 3415);
  const balances = await db.collection('stock_balances').find().sort({ _id: -1 }).toArray();
  expect(balances).toHaveLength(2);
  expect(day.pages).toMatchObject(
    balances.map((row) => ({
      _id: String(row._id),
      itemId: { _id: day.itemId, baseUnit: 'PCS' },
      locationId: { _id: String(row.locationId) },
      onHand: { $numberDecimal: row.onHand.toString() },
      reserved: { $numberDecimal: '0' },
      value: row.value,
    })),
  );
}

export async function recoverClose(source: mongo.Db, day: Register) {
  await compare(source, day);
  const liveSessions = await source.collection('sessions').countDocuments({ revokedAt: null });
  expect(liveSessions).toBeGreaterThan(0);
  const start = performance.now();
  await restoreSnapshot(
    source,
    async (target) => {
      const restored = performance.now();
      await compare(target, day);
      const sessions = target.collection('sessions');
      expect(await sessions.countDocuments({ revokedAt: null })).toBe(liveSessions);
      // Fence every restored login before any re-entry. Test only the disposable copy.
      expect(
        (await sessions.updateMany({ revokedAt: null }, { $set: { revokedAt: new Date() } }))
          .modifiedCount,
      ).toBe(liveSessions);
      const limit = { warningMs: 100, criticalMs: 200 };
      // Exercise delivery and acknowledgement through a local-only channel.
      // Never send workbook, stock, credential or customer data to an alert transport.
      const channels = [new MessageChannel(), new MessageChannel()];
      const alerts: string[] = [];
      const scheduledAtMs = 0;
      const signal = async (now: number, run: Parameters<typeof watchdogOutcome>[1]) => {
        const alert = watchdogOutcome(now, run, limit);
        if (alert) {
          for (const { port1: sender, port2: receiver } of channels) {
            const received = once(receiver, 'message');
            sender.postMessage(alert);
            const [delivered] = await received;
            expect(delivered).toBe(alert);
            const acknowledged = once(sender, 'message');
            receiver.postMessage({ ack: delivered });
            expect(await acknowledged).toEqual([{ ack: alert }]);
          }
          alerts.push(alert);
        }
      };
      // Force a real client interruption inside an uncommitted transaction.
      const session = target.client.startSession();
      try {
        session.startTransaction();
        const result = await target
          .collection('stock_balances')
          .updateOne(
            { locationId: new Types.ObjectId(day.main) },
            { $inc: { value: 1 } },
            { session },
          );
        expect(result.modifiedCount).toBe(1);
        await target.client.close();
        await expect(target.command({ ping: 1 })).rejects.toThrow();
        await signal(100, { scheduledAtMs });
        await signal(120, { scheduledAtMs, lastAlert: 'warning' });
        await signal(200, { scheduledAtMs, lastAlert: 'warning' });
        await signal(210, { scheduledAtMs, lastAlert: 'failure' });
      } finally {
        await session.endSession();
        await target.client.connect();
      }
      expect(
        (await target.command({ connectionStatus: 1 })).authInfo.authenticatedUsers,
      ).toHaveLength(1);
      expect(await sessions.countDocuments({ revokedAt: null })).toBe(0);
      await compare(target, day);
      await signal(220, {
        scheduledAtMs,
        lastAlert: 'failure',
        finishedAtMs: 220,
        outcome: 'clean',
      });
      for (const { port1, port2 } of channels) {
        port1.close();
        port2.close();
      }
      expect(alerts).toEqual(['warning', 'failure', 'recovery']);
      process.stdout.write(
        'Disposable capture through verified restore ' +
          Math.round(restored - start) +
          ' ms, through reconnect and checks ' +
          Math.round(performance.now() - start) +
          ' ms.\n',
      );
    },
    'alternate',
  );
  expect(await source.collection('sessions').countDocuments({ revokedAt: null })).toBe(
    liveSessions,
  );
  await compare(source, day);
}
