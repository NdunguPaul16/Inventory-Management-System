import { type ClientSession, type mongo } from 'mongoose';
import { saleSummary, type SaleQuery } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { nameKey } from '../customers/directory.js';
import { draftCollection, snapshot } from './model.js';

// Derive access scope from the authenticated operator in the route, never the query.
export type DraftScope = { creator: string };
export async function readDraft(
  scope: DraftScope,
  id: string,
  version?: number,
  session?: ClientSession,
) {
  const found = await draftCollection().findOne(
    { ...scope, id, ...(version !== undefined && { version }) },
    { sort: { version: -1 }, ...(session && { session }) },
  );
  if (!found) throw AppError.notFound('Draft unavailable.');
  return snapshot(found);
}
export async function findDrafts(scope: DraftScope, { q, kind, cursor, limit }: SaleQuery) {
  const prefix = nameKey(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match: mongo.Document = {};
  if (kind) match['customer.type'] = kind;
  if (prefix) {
    const pattern = new RegExp('^' + prefix, 'i');
    match.$or = [
      { number: pattern },
      { 'customer.customerNo': pattern },
      { 'customer.name': pattern },
    ];
  }
  // Collapse versions inside the authorized scope first. Filtering an old
  // version before grouping could make a replaced customer look current.
  const rows = await draftCollection()
    .aggregate([
      { $match: { ...scope, ...(cursor && { id: { $lt: cursor } }) } },
      { $sort: { id: -1, version: -1 } },
      {
        $group: {
          _id: '$id',
          latest: {
            $first: {
              id: '$id',
              number: '$number',
              version: '$version',
              createdAt: '$createdAt',
              updatedAt: '$updatedAt',
              status: '$status',
              currency: '$currency',
              customer: '$customer',
              totalCents: '$totalCents',
            },
          },
        },
      },
      { $replaceWith: '$latest' },
      { $match: match },
      { $sort: { id: -1 } },
      { $limit: limit + 1 },
    ])
    .toArray();
  const data = rows.slice(0, limit).map((row) => saleSummary.parse(row));
  return { data, meta: { next: rows.length > limit ? data.at(-1)!.id : null } };
}
