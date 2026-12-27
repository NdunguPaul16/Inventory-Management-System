import type { ClientSession, mongo } from 'mongoose';
import type { CorrectionInput, CorrectionRecord, PostedDelivery } from '@ims/shared';
import { ensure } from './delivery-plan.js';
import { SaleQuantity as Q } from './warehouses.js';

export type Witness = { actor: string; person: string; stamp: string; sessionId: string };
export interface Correction {
  _id: string;
  kind: 'delivery-correction';
  orderId: string;
  warehouseId: string;
  deliveryId: string;
  sequence: number;
  fingerprint: string;
  binding: string;
  input: CorrectionInput;
  requester: Witness;
  reviewer: Witness | null;
  writer: Witness;
  record: CorrectionRecord;
  allocations: { line: number; slice: number; cents: number; source: string }[];
}
export const corrections = (db: mongo.Db) => db.collection<Correction>('sales_review_events');
export const kind = 'delivery-correction';
export const inconsistent =
  'Delivery correction evidence is inconsistent. Reconcile the original issue before continuing.';

export function remainingFor(note: PostedDelivery, events: Correction[]) {
  return note.content.lines.map((l) => {
    let qty = new Q(l.planned),
      base = new Q(l.plannedBase);
    for (const { record } of events) {
      if (record.status !== 'Posted') continue;
      const entry = record.lines.find((x) => x.line === l.line);
      if (!entry) continue;
      ensure(
        entry.factor === l.factor &&
          new Q(entry.before).eq(base) &&
          entry.unit === l.unit &&
          entry.baseUnit === l.baseUnit,
        inconsistent,
      );
      qty = qty.minus(entry.quantity);
      base = base.minus(entry.restore);
      ensure(base.eq(entry.left), inconsistent);
    }
    ensure(qty.gte(0) && base.gte(0) && qty.times(l.factor).eq(base), inconsistent);
    return { line: l.line, quantity: qty.toFixed(), base: base.toFixed() };
  });
}

// The authenticated trial's existing append-only review store and writer fence
// keep decisions and corrections in the same transaction as the stock ledger.
export async function postedCorrections(
  db: mongo.Db,
  session: ClientSession,
  orderId: string,
  warehouseId: string,
  financial = false,
) {
  return corrections(db)
    .find(
      { kind, orderId, warehouseId, 'record.status': 'Posted' },
      {
        session,
        projection: {
          deliveryId: 1,
          'record.number': 1,
          'record.version': 1,
          'record.reference': 1,
          'record.lines.line': 1,
          'record.lines.restore': 1,
          ...(financial ? { allocations: 1 } : {}),
        },
      },
    )
    .sort({ sequence: 1 })
    .toArray();
}
