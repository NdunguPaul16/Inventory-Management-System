import { requireExactCollection } from '../../lib/collection-readiness.js';
import mongoose, { type Types, type mongo } from 'mongoose';
import type { CustomerSummary } from '@ims/shared';

// Like order storage, use the existing connection without registering startup DDL.
export type CustomerRecord = Omit<CustomerSummary, 'id'> & {
  _id: Types.ObjectId;
  nameKey: string;
  email: string | null;
  phone: string | null;
  phoneKey: string | null;
  createdBy: string;
  requestId: string;
  requestDigest: string;
  createdAt: Date;
  updatedAt: Date;
};
export const customerCollection = (db: mongo.Db = mongoose.connection.db!) =>
  db.collection<CustomerRecord>('customers');

export const customerIndexes: mongo.IndexDescription[] = [
  { name: 'customer_number', key: { customerNo: 1 }, unique: true },
  { name: 'customer_request', key: { createdBy: 1, requestId: 1 }, unique: true },
  { name: 'customer_name', key: { nameKey: 1, _id: -1 } },
  { name: 'customer_email', key: { email: 1, _id: -1 } },
  { name: 'customer_phone', key: { phoneKey: 1, _id: -1 } },
  { name: 'customer_status', key: { isActive: 1, _id: -1 } },
];
const properties = {
  _id: { bsonType: 'objectId' },
  customerNo: { bsonType: 'string', pattern: '^CUS-[0-9]{4}-[0-9]{5,}$' },
  name: { bsonType: 'string', minLength: 1, maxLength: 160 },
  nameKey: { bsonType: 'string' },
  email: { bsonType: ['string', 'null'], maxLength: 254 },
  phone: { bsonType: ['string', 'null'], maxLength: 40 },
  phoneKey: { bsonType: ['string', 'null'] },
  type: { enum: ['individual', 'business'] },
  isActive: { bsonType: 'bool' },
  version: { bsonType: 'int', minimum: 1 },
  createdBy: { bsonType: 'string' },
  requestId: { bsonType: 'string' },
  requestDigest: { bsonType: 'string' },
  createdAt: { bsonType: 'date' },
  updatedAt: { bsonType: 'date' },
};
export const customerValidator = {
  $jsonSchema: {
    bsonType: 'object',
    required: Object.keys(properties),
    properties,
    additionalProperties: false,
  },
};

export async function requireCustomerStorage(db: mongo.Db = mongoose.connection.db!) {
  return requireExactCollection(
    db,
    customerCollection(db),
    customerValidator,
    customerIndexes,
    'Customer storage is unavailable. Ask an administrator to check setup.',
  );
}
