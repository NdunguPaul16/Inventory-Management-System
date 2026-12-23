import { isDeepStrictEqual } from 'node:util';
import mongoose, { type Types, type mongo } from 'mongoose';
import type { CustomerSummary } from '@ims/shared';
import { AppError } from '../../lib/errors.js';

// Like order storage, use the existing connection without registering startup DDL.
export type CustomerRecord = Omit<CustomerSummary, 'id'> & {
  _id: Types.ObjectId;
  nameKey: string;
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
  { name: 'customer_status', key: { isActive: 1, _id: -1 } },
];
const properties = {
  _id: { bsonType: 'objectId' },
  customerNo: { bsonType: 'string', pattern: '^CUS-[0-9]{4}-[0-9]{5,}$' },
  name: { bsonType: 'string', minLength: 1, maxLength: 160 },
  nameKey: { bsonType: 'string' },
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
  const customers = customerCollection(db);
  const [info] = await db.listCollections({ name: customers.collectionName }).toArray();
  const unavailable = () =>
    new AppError(
      503,
      'SERVICE_UNAVAILABLE',
      'Customer storage is unavailable. Ask an administrator to check setup.',
    );
  if (
    !info ||
    info.type !== 'collection' ||
    !('options' in info) ||
    !isDeepStrictEqual(info.options, { validator: customerValidator })
  )
    throw unavailable();
  const indexes = await customers.listIndexes().toArray();
  const expected: mongo.IndexDescription[] = [
    { name: '_id_', key: { _id: 1 } },
    ...customerIndexes,
  ];
  if (
    indexes.length !== expected.length ||
    expected.some((spec) => {
      const actual = indexes.find((i) => i.name === spec.name);
      return (
        !actual ||
        !isDeepStrictEqual(Object.entries(actual.key), Object.entries(spec.key)) ||
        !!actual.unique !== !!spec.unique ||
        actual.sparse ||
        actual.hidden ||
        actual.prepareUnique ||
        actual.partialFilterExpression ||
        actual.collation ||
        actual.expireAfterSeconds !== undefined
      );
    })
  )
    throw unavailable();
  return customers;
}
