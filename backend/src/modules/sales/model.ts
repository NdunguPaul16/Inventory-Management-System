import { pricingInstalled } from '../pricing/model.js';
import mongoose, { type Types, type mongo } from 'mongoose';
import { saleSnapshot, type SaleSnapshot } from '@ims/shared';
import { requireExactCollection } from '../../lib/collection-readiness.js';

// An append-only record per revision. The stable draft id links successive rows.
// Never register this collection for automatic Mongoose initialization.
export interface DraftRevision extends SaleSnapshot {
  _id: Types.ObjectId;
  creator: string;
  actor: string;
  requestId: string;
  requestDigest: string;
}
export const draftCollection = (db: mongo.Db = mongoose.connection.db!) =>
  db.collection<DraftRevision>('sales_draft_revisions');
export const draftIndexes: mongo.IndexDescription[] = [
  { name: 'draft_version', key: { id: 1, version: -1 }, unique: true },
  { name: 'draft_number_version', key: { number: 1, version: 1 }, unique: true },
  { name: 'draft_request', key: { actor: 1, requestId: 1 }, unique: true },
  { name: 'draft_directory', key: { creator: 1, id: -1, version: -1 } },
];
const text = { bsonType: 'string', minLength: 1 };
const id = { bsonType: 'string', pattern: '^[a-f0-9]{24}$' };
const version = { bsonType: 'int', minimum: 1 };
const cents = {
  bsonType: ['int', 'long', 'double'],
  minimum: 0,
  maximum: Number.MAX_SAFE_INTEGER,
  multipleOf: 1,
};
const flag = { bsonType: 'bool' };
function closed(properties: Record<string, unknown>) {
  return {
    bsonType: 'object',
    required: Object.keys(properties),
    properties,
    additionalProperties: false,
  };
}
const customer = closed({
  id,
  version,
  name: text,
  customerNo: text,
  type: { enum: ['individual', 'business'] },
});
const line = closed({
  itemId: id,
  itemUpdatedAt: text,
  name: text,
  sku: text,
  baseUnit: text,
  unit: text,
  factor: text,
  trackSerial: flag,
  trackBatch: flag,
  quantity: text,
  baseQuantity: text,
  unitCents: cents,
  totalCents: cents,
});
export const draftValidator = {
  $jsonSchema: closed({
    _id: { bsonType: 'objectId' },
    id,
    creator: id,
    actor: id,
    version,
    requestId: text,
    requestDigest: text,
    number: text,
    createdAt: text,
    updatedAt: text,
    status: { enum: ['Draft'] },
    currency: { enum: ['KES'] },
    priceSource: { enum: ['Manual'] },
    priceReason: { bsonType: ['string', 'null'] },
    customer,
    lines: { bsonType: 'array', items: line, minItems: 1 },
    totalCents: cents,
  }),
};
// Pricing-enabled trials keep all old revisions readable. The two prospective
// validators are distinct so a missing pricing collection cannot enable manual bypass.
const optionalCents = { ...cents, bsonType: [...cents.bsonType, 'null'] };
export const pricedDraftValidator = {
  $jsonSchema: {
    ...draftValidator.$jsonSchema,
    properties: {
      ...draftValidator.$jsonSchema.properties,
      priceSource: { enum: ['Manual', 'Catalogue', 'Mixed', 'Override'] },
      pricing: {
        bsonType: 'array',
        minItems: 1,
        maxItems: 100,
        items: closed({
          date: text,
          source: text,
          currency: { enum: ['KES'] },
          originalCents: optionalCents,
          appliedCents: cents,
          definitionId: { bsonType: ['string', 'null'] },
          version: { bsonType: ['int', 'null'] },
          start: { bsonType: ['string', 'null'] },
          end: { bsonType: ['string', 'null'] },
          listName: { bsonType: ['string', 'null'] },
          warnings: { bsonType: 'array', items: text },
          token: text,
          overrideReason: { bsonType: ['string', 'null'] },
          approval: { enum: ['required', 'not_assessed'] },
        }),
      },
    },
  },
};
export async function requireDraftStorage(db: mongo.Db = mongoose.connection.db!) {
  return requireExactCollection(
    db,
    draftCollection(db),
    (await pricingInstalled(db)) ? pricedDraftValidator : draftValidator,
    draftIndexes,
    'Draft sales storage is unavailable. Ask an administrator to check setup.',
  );
}
export function snapshot(record: DraftRevision) {
  const safe = Object.fromEntries(
    Object.keys(saleSnapshot.shape).map((key) => [key, record[key as keyof SaleSnapshot]]),
  );
  // Project explicitly at the response boundary. Keep actors and retry data private.
  return saleSnapshot.parse(safe);
}
