import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import mongoose, { Types } from 'mongoose';
import { afterEach, expect, it, vi } from 'vitest';
import { migrateLegacyAuditLog } from '../src/modules/audit/migrate.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { disposable } from './receiving-fixture.js';
import { capturePair, checkConflict } from './audit-evidence.js';

function source() {
  const db = mongoose.connection.db!;
  disposable(db);
  return db.collection('audit_log');
}
const legacyEvent = () => ({
  _id: new Types.ObjectId(),
  actorId: new Types.ObjectId(),
  action: 'stock.post.in',
  entityType: 'stock_movement',
  entityId: new Types.ObjectId(),
  at: new Date('2026-01-11T10:11:12.345Z'),
  details: { document: randomUUID(), quantity: '2', costCents: 10420 },
});
type Legacy = ReturnType<typeof legacyEvent>;
function mapped({ details, entityId, ...rest }: Legacy) {
  return { ...rest, entityId: String(entityId), metadata: details };
}
const destination = (event: Legacy) => AuditLog.collection.findOne({ _id: event._id });

// Isolate retries even when a later, corrected migrator leaves a conflict pending.
let owned: Types.ObjectId | undefined;
async function put() {
  const event = legacyEvent();
  owned = event._id;
  await source().insertOne(event);
  return event;
}
afterEach(async () => {
  if (owned) {
    await source().deleteOne({ _id: owned });
    await mongoose.connection
      .db!.collection('audit_migration_evidence')
      .deleteMany({ eventId: owned });
  }
  owned = undefined;
});

it.each([false, true])(
  '[C] O02.1/2/5 canonical content survives a retry, equivalent destination present=%s',
  async (equivalent) => {
    const event = await put();
    const expected = mapped(event);
    if (equivalent) await AuditLog.collection.insertOne(expected);
    for (let attempt = 0; attempt < 2; attempt++) {
      await migrateLegacyAuditLog();
      expect(await destination(event)).toEqual(expected);
      expect(await source().findOne({ _id: event._id })).toBeNull();
      expect(await AuditLog.countDocuments({ _id: event._id })).toBe(1);
    }
  },
);

it.each(['actor', 'action', 'timestamp', 'target', 'metadata', 'business reference'] as const)(
  '[B] O02.3–5 preserve both histories and signal a same-ID %s conflict on every attempt',
  async (field) => {
    const event = await put();
    const existing = mapped(event);
    switch (field) {
      case 'actor':
        existing.actorId = new Types.ObjectId();
        break;
      case 'action':
        existing.action = 'stock.post.out';
        break;
      case 'timestamp':
        existing.at = new Date(existing.at.valueOf() + 1);
        break;
      case 'target':
        existing.entityId = String(new Types.ObjectId());
        break;
      case 'metadata':
        existing.metadata = { ...event.details, costCents: 10421 };
        break;
      case 'business reference':
        existing.metadata = { ...event.details, document: randomUUID() };
        break;
    }
    await AuditLog.collection.insertOne(existing);
    expect(existing).not.toEqual(mapped(event));
    expect(await destination(event)).toEqual(existing);
    expect(await source().findOne({ _id: event._id })).toEqual(event);
    const before = await capturePair(event._id);
    let initial;
    const observations = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const stopped = await migrateLegacyAuditLog().then(
        () => false,
        () => true,
      );
      const pending = await checkConflict(event._id, before);
      initial ??= pending;
      expect(pending).toStrictEqual(initial);
      observations.push({
        stopped,
        legacyIntact: isDeepStrictEqual(await source().findOne({ _id: event._id }), event),
        priorIntact: isDeepStrictEqual(await destination(event), existing),
      });
    }
    const required = { stopped: true, legacyIntact: true, priorIntact: true };
    expect(observations).toEqual([required, required]);
  },
);

it('[C] O02.6–8 an interruption after destination write rolls back and leaves a retryable source', async () => {
  const event = await put();
  const interrupted = vi
    .spyOn(mongoose.mongo.Collection.prototype, 'deleteOne')
    .mockRejectedValueOnce(new Error('Fixture interruption'));
  try {
    await expect(migrateLegacyAuditLog()).rejects.toThrow('Fixture interruption');
    expect(interrupted).toHaveBeenCalledOnce();
  } finally {
    interrupted.mockRestore();
  }
  expect(await source().findOne({ _id: event._id })).toEqual(event);
  expect(await destination(event)).toBeNull();
  await migrateLegacyAuditLog();
  expect(await destination(event)).toEqual(mapped(event));
  expect(await source().findOne({ _id: event._id })).toBeNull();
});
