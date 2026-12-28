import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { issueTable } from '../src/modules/sales/issue-store.js';
import { orderTable } from '../src/modules/sales/order-store.js';
import { corrections, kind, remainingFor } from '../src/modules/sales/correction-store.js';
import { handovers, handoverProof } from '../src/modules/sales/return-ledger.js';
import { isolated } from '../src/modules/sales/review-access.js';

// A stand-in for a trusted handover feed. No HTTP writer or user-supplied attestation.
export async function attestHandover(number: string) {
  const db = mongoose.connection.db!;
  isolated({ db, identify: () => undefined, policy: () => ({ version: 1, floorBps: 0 }) });
  if (!['fixture_runner', 'fixture_sales'].includes(db.client.options.credentials?.username ?? ''))
    throw Error('Fixture only');
  return mongoose.connection.transaction(async (session) => {
    const fence = await db
      .collection<{ _id: string; sequence: number }>('sales_review_events')
      .findOneAndUpdate(
        { _id: 'trial' },
        { $inc: { sequence: 1 } },
        { returnDocument: 'after', session },
      );
    const row = await issueTable(db).findOne({ 'note.number': number }, { session });
    if (!row || !fence) throw Error('Delivery unavailable');
    const order = await orderTable(db).findOne(
      { _id: row.orderId, 'document.status': 'Confirmed' },
      { session },
    );
    const prior = await corrections(db)
      .find({ kind, deliveryId: row._id }, { session })
      .sort({ sequence: 1 })
      .toArray();
    if (
      !order ||
      ['Pending', 'Approved'].includes(prior.at(-1)?.record.status ?? '') ||
      !remainingFor(row.note, prior).some((x) => x.base !== '0')
    )
      throw Error('Handover unavailable');
    const proof = handoverProof(order, row, prior);
    await handovers(db).insertOne(
      {
        _id: 'handover:' + row._id,
        kind: 'customer-handover',
        sequence: fence.sequence,
        deliveryId: row._id,
        proof,
        reference: 'HO-' + randomUUID().slice(0, 12),
        at: prior.at(-1)?.record.at ?? row.note.postedAt,
      },
      { session },
    );
  });
}
