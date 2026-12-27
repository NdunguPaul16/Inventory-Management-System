import type { ClientSession, mongo } from 'mongoose';
import { type PostedDelivery, type issueCheck, type z } from '@ims/shared';
import { requireExactCollection } from '../../lib/collection-readiness.js';
import { AppError } from '../../lib/errors.js';
import { SaleQuantity } from './warehouses.js';
import { postedCorrections } from './correction-store.js';

export interface Release {
  _id: string;
  kind: 'issue-check';
  sequence: number;
  orderId: string;
  revisionId: string;
  actor: string;
  person: string;
  sessionId: string;
  stamp: string;
  proof: string;
  check: z.infer<typeof issueCheck>;
}
export const releases = (db: mongo.Db) => db.collection<Release>('sales_review_events');
export interface Posted {
  _id: string;
  orderId: string;
  warehouseId: string;
  requestId: string;
  fingerprint: string;
  actor: string;
  person: string;
  checkId: string;
  note: PostedDelivery;
  costs: number[];
}
export const issueTable = (db: mongo.Db) => db.collection<Posted>('posted_deliveries');
export const issueIndexes: mongo.IndexDescription[] = [
  { name: 'issued_number', key: { 'note.number': 1 }, unique: true },
  { name: 'issued_version', key: { orderId: 1, 'note.version': -1 }, unique: true },
  { name: 'issued_retry', key: { actor: 1, requestId: 1 }, unique: true },
  { name: 'issued_site', key: { warehouseId: 1, 'note.number': 1 } },
];
const id = { bsonType: 'string', pattern: '^[a-f0-9]{24}$' };
const text = { bsonType: 'string', minLength: 1 };
const properties = {
  _id: id,
  orderId: id,
  warehouseId: id,
  requestId: text,
  fingerprint: text,
  actor: id,
  person: text,
  checkId: text,
  costs: {
    bsonType: 'array',
    minItems: 1,
    items: { bsonType: ['int', 'long', 'double'], minimum: 0 },
  },
  note: {
    bsonType: 'object',
    required: [
      'number',
      'version',
      'status',
      'content',
      'postedAt',
      'checkedAt',
      'movements',
      'progress',
    ],
    properties: {
      status: { enum: ['Posted'] },
      number: { bsonType: 'string', pattern: '^DN-[0-9]{4}-[0-9]{5,}$' },
      version: { bsonType: 'int', minimum: 1 },
      movements: { bsonType: 'array', minItems: 1 },
    },
  },
};
export const issueValidator = {
  $jsonSchema: {
    bsonType: 'object',
    required: Object.keys(properties),
    properties,
    additionalProperties: false,
  },
};
export const requireIssues = (db: mongo.Db) =>
  requireExactCollection(
    db,
    issueTable(db),
    issueValidator,
    issueIndexes,
    'Posted delivery records unavailable.',
  );

// Project only quantities, never layer values or actors, into the picking directory.
export async function issuedQuantities(
  db: mongo.Db,
  table: mongo.Collection<Posted>,
  session: ClientSession,
  orderId: string,
  warehouseId: string,
  count: number,
  search?: string,
) {
  const rows = table
    .find(
      { orderId, warehouseId },
      {
        session,
        projection: {
          'note.number': 1,
          'note.version': 1,
          'note.content.lines.plannedBase': 1,
          'note.content.lines.line': 1,
        },
      },
    )
    .sort({ 'note.version': 1 });
  let found = !search,
    posted = false;
  const totals = Array.from({ length: count }, () => new SaleQuantity(0));
  const reversals = await postedCorrections(db, session, orderId, warehouseId);
  let linked = 0;
  for await (const row of rows) {
    posted = true;
    if (search && row.note.number.startsWith(search.toUpperCase())) found = true;
    const lines = row.note.content.lines;
    if (lines.length !== count) throw AppError.conflict('Check posted delivery records.');
    lines.forEach((l, i) => {
      let amount = new SaleQuantity(l.plannedBase);
      for (const event of reversals) {
        if (event.deliveryId !== row._id) continue;
        if (event.record.number !== row.note.number || event.record.version !== row.note.version)
          throw AppError.conflict('Check the corrected delivery reference.');
        const correction = event.record.lines.find((c) => c.line === l.line);
        if (!correction) continue;
        const restored = new SaleQuantity(correction.restore);
        if (!restored.isFinite() || !restored.gt(0))
          throw AppError.conflict('Check the corrected delivery amount.');
        amount = amount.minus(restored);
        linked++;
      }
      if (l.line !== i + 1 || !amount.isFinite() || amount.lt(0))
        throw AppError.conflict('Check delivery line history.');
      totals[i] = totals[i]!.plus(amount);
    });
  }
  if (linked !== reversals.reduce((n, r) => n + r.record.lines.length, 0))
    throw AppError.conflict('Check delivery correction history.');
  return { found, net: posted ? totals.map((q) => q.toFixed()) : null };
}
