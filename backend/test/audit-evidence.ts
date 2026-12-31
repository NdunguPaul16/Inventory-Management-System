import { createHash } from 'node:crypto';
import mongoose, { type mongo } from 'mongoose';
import { expect } from 'vitest';
import { disposable } from './receiving-fixture.js';

export const fingerprint = (raw: Buffer) => createHash('sha256').update(raw).digest('hex');

// Independent oracle. Read actual BSON without the production decoder, mapper or comparator.
export async function snapshot(name: string, id: mongo.ObjectId) {
  const db = mongoose.connection.db!;
  disposable(db);
  const raw = await db.collection(name).findOne({ _id: id }, { raw: true });
  if (!Buffer.isBuffer(raw)) throw new Error('Missing fixture bytes');
  return { raw, hash: fingerprint(raw) };
}

export async function checkConflict(
  id: mongo.ObjectId,
  before: Awaited<ReturnType<typeof capturePair>>,
) {
  expect(await capturePair(id)).toStrictEqual(before);
  const rows = await mongoose.connection
    .db!.collection('audit_migration_evidence')
    .find({ eventId: id })
    .toArray();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    eventId: id,
    source: 'audit_log',
    destination: 'audit_logs',
    status: 'pending',
    attempt: expect.any(String),
    detectedAt: expect.any(Date),
    sourceDigest: before.source.hash,
    destinationDigest: before.destination.hash,
  });
  expect(rows[0]?.fields.length).toBeGreaterThan(0);
  return rows[0]!;
}

export async function capturePair(id: mongo.ObjectId) {
  return { source: await snapshot('audit_log', id), destination: await snapshot('audit_logs', id) };
}
