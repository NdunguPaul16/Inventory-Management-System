import type { mongo } from 'mongoose';
import type { DeliveryNote } from '@ims/shared';
import { requireExactCollection } from '../../lib/collection-readiness.js';

export interface Revision {
  _id: string;
  orderId: string;
  warehouseId: string;
  actor: string;
  person: string;
  requestId: string;
  fingerprint: string;
  note: DeliveryNote;
}
export const noteTable = (db: mongo.Db) => db.collection<Revision>('delivery_draft_revisions');
export const noteIndexes: mongo.IndexDescription[] = [
  { name: 'dn_order_revision', key: { orderId: 1, 'note.version': -1 }, unique: true },
  { name: 'dn_number_revision', key: { 'note.number': 1, 'note.version': 1 }, unique: true },
  { name: 'dn_replay', key: { actor: 1, requestId: 1 }, unique: true },
];
const id = { bsonType: 'string', pattern: '^[a-f0-9]{24}$' };
const text = { bsonType: 'string', minLength: 1 };
const properties = {
  _id: id,
  orderId: id,
  warehouseId: id,
  actor: id,
  person: text,
  requestId: text,
  fingerprint: text,
  note: {
    bsonType: 'object',
    required: ['number', 'version', 'status', 'content', 'savedAt'],
    properties: {
      status: { enum: ['Draft'] },
      number: { bsonType: 'string', pattern: '^DN-[0-9]{4}-[0-9]{5,}$' },
      version: { bsonType: 'int', minimum: 1 },
      savedAt: text,
      content: { bsonType: 'object', required: ['id', 'lines', 'number', 'warehouse'] },
    },
    additionalProperties: false,
  },
};
export const noteValidator = {
  $jsonSchema: {
    bsonType: 'object',
    required: Object.keys(properties),
    properties,
    additionalProperties: false,
  },
};
export const requireNotes = (db: mongo.Db) =>
  requireExactCollection(
    db,
    noteTable(db),
    noteValidator,
    noteIndexes,
    'Delivery history unavailable.',
  );
