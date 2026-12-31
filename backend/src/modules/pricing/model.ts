import mongoose, { type mongo, type Types, type ClientSession } from 'mongoose';
import { priceRecord, type PriceRecord } from '@ims/shared';
import { requireExactCollection } from '../../lib/collection-readiness.js';

export interface PricingRow extends PriceRecord {
  _id: Types.ObjectId;
  sequence: number;
  actor: string;
  requestId: string;
  requestDigest: string;
}
export const pricingCollection = (db: mongo.Db = mongoose.connection.db!) =>
  db.collection<PricingRow>('selling_price_revisions');
export const pricingIndexes: mongo.IndexDescription[] = [
  { name: 'pricing_sequence', key: { sequence: -1 }, unique: true },
  { name: 'pricing_identity', key: { id: 1, version: -1 }, unique: true },
  { name: 'pricing_retry', key: { actor: 1, requestId: 1 }, unique: true },
];
const id = { bsonType: 'string', pattern: '^[0-9a-f]{24}$' };
const string = { bsonType: 'string' };
const nullable = { bsonType: ['string', 'null'] };
const active = { bsonType: 'bool' };
const positive = { bsonType: 'int', minimum: 1 };
function closed(properties: Record<string, unknown>) {
  return {
    bsonType: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}
export const pricingValidator = {
  $jsonSchema: closed({
    _id: { bsonType: 'objectId' },
    sequence: positive,
    id,
    version: positive,
    actor: id,
    requestId: string,
    requestDigest: string,
    updatedAt: string,
    label: string,
    target: string,
    factor: nullable,
    baseUnit: nullable,
    definition: {
      oneOf: [
        closed({
          kind: { enum: ['list'] },
          channel: { enum: ['Retail', 'Wholesale'] },
          name: string,
          active,
        }),
        closed({ kind: { enum: ['assignment'] }, customerId: id, listId: id, active }),
        closed({
          kind: { enum: ['price'] },
          scope: { enum: ['default', 'list', 'customer'] },
          targetId: nullable,
          itemId: id,
          unit: string,
          currency: { enum: ['KES'] },
          amount: string,
          start: string,
          end: nullable,
          active,
        }),
      ],
    },
  }),
};
export async function pricingInstalled(db: mongo.Db = mongoose.connection.db!) {
  return db.listCollections({ name: pricingCollection(db).collectionName }).hasNext();
}
export const requirePricing = (db: mongo.Db = mongoose.connection.db!) =>
  requireExactCollection(
    db,
    pricingCollection(db),
    pricingValidator,
    pricingIndexes,
    'Pricing storage is unavailable.',
  );
export function publicPrice(row: PricingRow): PriceRecord {
  return priceRecord.parse(
    Object.fromEntries(Object.keys(priceRecord.shape).map((k) => [k, row[k as keyof PriceRecord]])),
  );
}
// One catalogue for this small-business trial. Only the newest revision of each
// definition participates. Filtering before grouping could resurrect retired terms.
export async function currentBook(session?: ClientSession) {
  const rows = await pricingCollection()
    .aggregate<PricingRow>(
      [
        { $sort: { id: 1, version: -1 } },
        { $group: { _id: '$id', row: { $first: '$$ROOT' } } },
        { $replaceWith: '$row' },
        { $sort: { sequence: -1 } },
      ],
      session ? { session } : {},
    )
    .toArray();
  return { entries: rows.map(publicPrice), next: (rows[0]?.sequence ?? 0) + 1 };
}
