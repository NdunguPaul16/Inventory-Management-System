import type { ClientSession, mongo } from 'mongoose';
import type { OrderDocument } from '@ims/shared';
import { requireExactCollection } from '../../lib/collection-readiness.js';
import { AppError } from '../../lib/errors.js';
import type { Decision, Submission } from './review-trial.js';

export interface StoredOrder {
  _id: string;
  creator: string;
  person: string;
  draftId: string;
  number: string;
  requestId: string;
  fingerprint: string;
  document: OrderDocument;
  review: Submission;
  decision: Decision;
}
export const orderTable = (db: mongo.Db) => db.collection<StoredOrder>('sales_orders');
export const orderIndexes: mongo.IndexDescription[] = [
  { name: 'so_number', key: { number: 1 }, unique: true },
  { name: 'so_draft', key: { draftId: 1 }, unique: true },
  { name: 'so_retry', key: { creator: 1, requestId: 1 }, unique: true },
  { name: 'so_history', key: { creator: 1, 'document.warehouseId': 1, _id: -1 } },
];
const identifier = { bsonType: 'string', pattern: '^[a-f0-9]{24}$' };
const text = { bsonType: 'string', minLength: 1 };
const properties = {
  _id: identifier,
  creator: identifier,
  person: text,
  draftId: identifier,
  number: { bsonType: 'string', pattern: '^SO-[0-9]{4}-[0-9]{5}$' },
  requestId: text,
  fingerprint: text,
  document: {
    bsonType: 'object',
    required: ['status', 'number', 'lines', 'assessment', 'confirmedAt', 'reviewId'],
  },
  review: { bsonType: 'object', required: ['draft', 'basis'] },
  decision: { bsonType: 'object', required: ['reviewer', 'binding'] },
};
export const orderValidator = {
  $jsonSchema: {
    bsonType: 'object',
    required: Object.keys(properties),
    properties,
    additionalProperties: false,
  },
};
export const requireOrders = (db: mongo.Db) =>
  requireExactCollection(
    db,
    orderTable(db),
    orderValidator,
    orderIndexes,
    'Order history unavailable.',
  );

export async function requireOpenDraft(db: mongo.Db, draftId: string, session: ClientSession) {
  if (await orderTable(db).findOne({ draftId }, { session, projection: { _id: 1 } }))
    throw AppError.conflict('This draft has already been confirmed. Open sales orders.');
}
