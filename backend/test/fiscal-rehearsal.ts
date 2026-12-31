// Disposable design exercise only. No application routes, official series or network.
import mongoose, { type ClientSession } from 'mongoose';
import { disposable } from './receiving-fixture.js';
import { digest } from '../src/modules/customers/directory.js';

type Packet = {
  preparation: string;
  fingerprint: string;
  approved: { record: { totals: { grossCents: number } } };
};
type Event = {
  _id: string;
  payload: string;
  identity: string;
  state: 'pending' | 'failed' | 'uncertain' | 'successful' | 'cancelled';
  attempts: number;
  receipt?: string;
};
type Outcome =
  'interrupt' | 'confirmed-unsent' | 'unknown' | 'refused' | 'cancel' | 'retry' | 'ack';
export function rehearsal() {
  const db = mongoose.connection.db!;
  disposable(db);
  const actions = db.collection<Event>('sales_review_events');
  const change = <T>(fn: (session: ClientSession) => Promise<T>) =>
    mongoose.connection.transaction(
      async (session) => {
        disposable(db);
        const fence = await db
          .collection<{ _id: string; sequence: number }>('sales_review_events')
          .updateOne({ _id: 'trial' }, { $inc: { sequence: 1 } }, { session });
        if (fence.modifiedCount !== 1) throw Error('Missing trial fence');
        return fn(session);
      },
      { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
    );
  const key = (p: Packet) => 'mock-job:' + p.preparation;
  const payload = (p: Packet) =>
    JSON.stringify({
      mode: 'fictional',
      preparation: p.preparation,
      proof: p.fingerprint,
      total: p.approved.record.totals.grossCents,
    });
  const jobs = (session?: ClientSession) =>
    actions
      .find({ _id: /^mock-job:/ }, { session })
      .sort({ identity: 1 })
      .toArray();
  const prepare = (packet: Packet, fail = false) =>
    change(async (session) => {
      const _id = key(packet),
        existing = await actions.findOne({ _id }, { session });
      if (existing) {
        if (existing.payload !== payload(packet)) throw Error('Conflicting replay');
        return existing;
      }
      // Under a serialized test fence, every committed slot is retained including cancellations.
      const identity = 'MOCK-ONLY-' + String((await jobs(session)).length + 1).padStart(8, '0');
      const event: Event = {
        _id,
        identity,
        payload: payload(packet),
        attempts: 0,
        state: 'pending',
      };
      await actions.insertOne(event, { session });
      if (fail) throw Error('Interrupted before commit');
      return event;
    });
  const record = (
    packet: Packet,
    outcome: Outcome,
    response?: { proof: string; receipt: string },
  ) =>
    change(async (session) => {
      const _id = key(packet),
        e = await actions.findOne({ _id }, { session });
      if (!e || e.payload !== payload(packet)) throw Error('Unknown payload');
      if (outcome === 'ack') {
        if (
          !response ||
          response.proof !== digest(e.payload) ||
          !/^MOCK-ACK-[0-9]+$/.test(response.receipt)
        )
          throw Error('Unmatched response');
        if (e.state === 'successful' && response.receipt === e.receipt) return e;
        if (
          !['pending', 'uncertain'].includes(e.state) ||
          (await actions.findOne({ receipt: response.receipt }, { session }))
        )
          throw Error('Unreconciled receipt');
        e.state = 'successful';
        e.receipt = response.receipt;
      } else if (outcome === 'confirmed-unsent' && e.state === 'uncertain' && e.attempts < 2) {
        e.state = 'pending';
        e.attempts++;
      } else if (
        e.state === 'pending' &&
        ['interrupt', 'unknown', 'refused', 'cancel'].includes(outcome)
      ) {
        e.state =
          outcome === 'cancel' ? 'cancelled' : outcome === 'refused' ? 'failed' : 'uncertain';
      } else throw Error('Reconciliation required');
      await actions.updateOne(
        { _id },
        {
          $set: { state: e.state, attempts: e.attempts, ...(e.receipt && { receipt: e.receipt }) },
        },
        { session },
      );
      return e;
    });
  return {
    prepare,
    record,
    jobs,
    ack: (e: Event, id: number) => ({ proof: digest(e.payload), receipt: 'MOCK-ACK-' + id }),
  };
}
