import mongoose, { Types } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import { previewPurchaseEvidence, requiresConversionRevision } from '@ims/shared';
import { Counter } from '../src/modules/counters/model.js';
import { nextDocumentNumber } from '../src/modules/counters/service.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { writeAuditLog } from '../src/modules/audit/service.js';

// Only an idempotency fixture. No production model or purchasing number prefix.
const claims = () =>
  mongoose.connection.db!.collection<{ _id: string; number: string; source: string }>(
    'test_number_claims',
  );
const actor = new Types.ObjectId();
const beforeMidnight = new Date('2026-12-31T20:59:59.999Z');
const midnight = new Date('2026-12-31T21:00:00.000Z');
beforeAll(async () => {
  await Counter.createCollection();
  await AuditLog.createCollection();
  await claims().createIndex({ number: 1 }, { unique: true });
});

async function reserve(key: string, source: string, date = beforeMidnight, abort = false) {
  const session = await mongoose.startSession();
  try {
    // A competing first upsert can end the transaction with duplicate key.
    // Start a fresh transaction, then compare the winning claim before replay.
    for (let attempt = 0; ; attempt++) {
      try {
        return await session.withTransaction(async () => {
          const prior = await claims().findOne({ _id: key }, { session });
          if (prior) {
            if (prior.source !== source) throw new Error('Request changed');
            return prior.number;
          }
          const number = await nextDocumentNumber('TST', { date, session });
          await claims().insertOne({ _id: key, number, source }, { session });
          await writeAuditLog({
            action: 'fixture.reserved',
            entityType: 'fixture',
            entityId: key,
            actorId: actor,
            after: { number },
            session,
          });
          if (abort) throw new Error('Abort fixture');
          return number;
        });
      } catch (error) {
        if (
          !(error instanceof mongoose.mongo.MongoServerError) ||
          error.code !== 11000 ||
          attempt >= 2
        )
          throw error;
      }
    }
  } finally {
    await session.endSession();
  }
}

describe('disposable reservation and revision evidence', () => {
  it('reserves once across concurrent retries and rejects changed content across midnight', async () => {
    const numbers = await Promise.all(Array.from({ length: 5 }, () => reserve('same', 'A')));
    expect(new Set(numbers).size).toBe(1);
    expect(await reserve('same', 'A', midnight)).toBe(numbers[0]);
    await expect(reserve('same', 'B', midnight)).rejects.toThrow('Request changed');
    expect(await AuditLog.countDocuments({ entityId: 'same' })).toBe(1);
    expect(await Counter.findById('TST-2026').lean()).toMatchObject({
      seq: await claims().countDocuments({ number: /^TST-2026-/ }),
    });
  });
  it('reserves distinct numbers for competing keys and follows Nairobi midnight', async () => {
    const numbers = await Promise.all(
      Array.from({ length: 6 }, (_, i) => reserve('unique' + i, 'A', midnight)),
    );
    expect(new Set(numbers).size).toBe(6);
    expect(numbers.every((n) => /^TST-2027-\d{5}$/.test(n))).toBe(true);
    const previous = await reserve('previous', 'A');
    expect(previous).toMatch(/^TST-2026-/);
    expect(await Counter.findById('TST-2027').lean()).toMatchObject({
      seq: await claims().countDocuments({ number: /^TST-2027-/ }),
    });
  });
  it('aborts the claim, counter and audit together without consuming a number', async () => {
    const old = await Counter.findById('TST-2026').lean();
    await expect(reserve('aborted', 'C', beforeMidnight, true)).rejects.toThrow('Abort fixture');
    expect(await Counter.findById('TST-2026').lean()).toEqual(old);
    expect(await claims().findOne({ _id: 'aborted' })).toBeNull();
    expect(await AuditLog.countDocuments({ entityId: 'aborted' })).toBe(0);
  });
  it('retains cancelled numbers and records a linked reason without recycling', async () => {
    const number = await reserve('cancelled', 'D');
    await writeAuditLog({
      action: 'fixture.cancelled',
      entityType: 'fixture',
      entityId: 'cancelled',
      actorId: actor,
      metadata: { number, reason: 'Fictional withdrawal' },
    });
    expect(await reserve('cancelled', 'D')).toBe(number);
    expect(await reserve('other', 'E')).not.toBe(number);
    expect(await AuditLog.countDocuments({ entityId: 'cancelled' })).toBe(2);
    expect(
      await AuditLog.exists({ action: 'fixture.cancelled', 'metadata.number': number }),
    ).toBeTruthy();
  });
  it('keeps approved terms unchanged and links fresh approval to a new revision', async () => {
    const item = {
      id: new Types.ObjectId().toString(),
      sku: 'SAMPLE',
      isActive: true,
      baseUnit: 'PCS',
      trackSerial: false,
      updatedAt: beforeMidnight.toISOString(),
      unitConversions: [{ unit: 'BOX', baseQuantity: '24' }],
    };
    const evidence = () => {
      const r = previewPurchaseEvidence(item, '2', 'BOX', { unitPrice: '120.00', currency: 'KES' });
      if (!r.ok) throw new Error('Invalid fixture');
      return r.evidence;
    };
    const approved = Object.freeze({ revision: 1, terms: evidence() });
    const checker = new Types.ObjectId();
    const record = async (
      revision: number,
      action: string,
      by: Types.ObjectId,
      metadata: Record<string, unknown>,
    ) =>
      writeAuditLog({
        action,
        actorId: by,
        entityType: 'fixture',
        entityId: 'history',
        metadata: { revision, ...metadata },
      });
    await record(1, 'fixture.approved', checker, { ...approved.terms });
    item.unitConversions[0]!.baseQuantity = '12';
    item.updatedAt = midnight.toISOString();
    expect(requiresConversionRevision(approved.terms, item)).toBe(true);
    const revised = Object.freeze({ revision: 2, previous: approved.revision, terms: evidence() });
    await record(2, 'fixture.revised', actor, {
      previous: revised.previous,
      reason: 'Fictional pack change',
      ...revised.terms,
    });
    const accepted = (revision: number) =>
      AuditLog.exists({
        entityId: 'history',
        action: 'fixture.approved',
        'metadata.revision': revision,
      });
    expect(await accepted(2)).toBeNull();
    expect(await accepted(1)).toBeTruthy();
    await record(2, 'fixture.approved', checker, { ...revised.terms });
    expect(await accepted(2)).toBeTruthy();
    expect(
      await AuditLog.findOne({ entityId: 'history', 'metadata.revision': 1 }).lean(),
    ).toMatchObject({ metadata: { baseQuantity: '48', factor: '24' } });
    expect(await AuditLog.findOne({ action: 'fixture.revised' }).lean()).toMatchObject({
      metadata: { previous: 1, baseQuantity: '24', factor: '12' },
    });
    for (const name of ['stock_movements', 'cost_layers', 'stock_balances', 'posting_requests']) {
      expect(await mongoose.connection.db!.collection(name).countDocuments()).toBe(0);
    }
  });
});
