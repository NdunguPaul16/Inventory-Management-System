import { createHash } from 'node:crypto';
import { Types, type mongo } from 'mongoose';
import type { CustomerQuery, CustomerSummary } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { requireCustomerStorage, type CustomerRecord } from './model.js';

export const nameKey = (value: string) =>
  value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
export const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function summary(row: CustomerRecord): CustomerSummary {
  return {
    id: String(row._id),
    name: row.name,
    customerNo: row.customerNo,
    type: row.type,
    isActive: row.isActive,
    version: row.version,
  };
}

export async function searchCustomers({ q, status, type, limit, cursor }: CustomerQuery) {
  const customers = await requireCustomerStorage();
  const search = nameKey(q);
  const scope = digest([search, status, type, limit]);
  const filter: mongo.Filter<CustomerRecord> = {};
  if (cursor) {
    if (cursor.slice(25) !== scope)
      throw AppError.badRequest('Start a new search after changing filters.');
    filter._id = { $lt: new Types.ObjectId(cursor.slice(0, 24)) };
  }
  if (status !== 'all') filter.isActive = status === 'active';
  if (type) filter.type = type;
  if (search) {
    const prefix = search.replace(/[$.*+?^{}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { nameKey: new RegExp('^' + prefix) },
      { customerNo: new RegExp('^' + prefix.toUpperCase()) },
    ];
  }
  const rows = await customers
    .find(filter, {
      projection: { _id: 1, name: 1, customerNo: 1, type: 1, isActive: 1, version: 1 },
    })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .toArray();
  const data = rows.slice(0, limit).map(summary);
  return {
    data,
    meta: { nextCursor: rows.length > limit ? data[limit - 1]!.id + '.' + scope : null },
  };
}

export async function readCustomer(id: string) {
  const customers = await requireCustomerStorage();
  const customer = await customers.findOne({ _id: new Types.ObjectId(id) });
  if (!customer) throw AppError.notFound('Customer not found.');
  return customer;
}

export async function selectCustomer(id: string) {
  const row = await readCustomer(id);
  if (!row.isActive)
    throw AppError.conflict('This customer is inactive. Choose an active customer.');
  return summary(row);
}
