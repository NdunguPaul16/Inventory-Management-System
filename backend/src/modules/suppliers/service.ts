import mongoose, { Types } from 'mongoose';
import type {
  SupplierCreateInput,
  SupplierUpdateInput,
  SupplierListQuery,
  SupplierActivityQuery,
  SupplierDuplicateQuery,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { AuditLog } from '../audit/model.js';
import { serializeAuditDetail } from '../audit/serialize.js';
import type { AuditLogDoc } from '../audit/model.js';
import { writeAuditLog } from '../audit/service.js';
import { Supplier, type SupplierDoc } from './model.js';

type SupplierCursor = { nameKey: string; id: string; q: string; status: string };
type ActivityCursor = { at: string; id: string };

function encode(value: object) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}
function decode<T>(value: string | undefined): T | undefined {
  if (!value) return undefined;
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error();
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as T;
    return parsed;
  } catch {
    throw AppError.badRequest('Invalid pagination cursor');
  }
}
function escapeRegex(value: string) {
  return new RegExp(`^${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
}
function normalized(value?: string) {
  return value?.trim().normalize('NFKC').toLowerCase();
}
function normalizePhone(value?: string) {
  return value?.replace(/[^+\d]/g, '');
}
function supplierCode(id: Types.ObjectId) {
  return `SUP-${id.toHexString().toUpperCase()}`;
}
function publicSupplier(supplier: SupplierDoc) {
  return {
    id: String(supplier._id),
    supplierNo: supplierCode(supplier._id),
    name: supplier.name,
    legalName: supplier.legalName ?? null,
    contactName: supplier.contactName ?? null,
    email: supplier.email ?? null,
    phone: supplier.phone ?? null,
    address: supplier.address ?? null,
    kraPin: supplier.kraPin ?? null,
    supportedCurrencies: [...supplier.supportedCurrencies],
    paymentTermsDays: supplier.paymentTermsDays,
    notes: supplier.notes ?? null,
    isActive: supplier.isActive,
    createdAt: supplier.createdAt.toISOString(),
    updatedAt: supplier.updatedAt.toISOString(),
  };
}
function auditSnapshot(supplier: SupplierDoc) {
  return {
    supplierNo: supplierCode(supplier._id),
    supplierName: supplier.name,
    isActive: supplier.isActive,
    supportedCurrencies: [...supplier.supportedCurrencies],
    paymentTermsDays: supplier.paymentTermsDays,
    kraPinLast4: supplier.kraPinNormalized?.slice(-4) ?? null,
    hasContactDetails: Boolean(
      supplier.email || supplier.phone || supplier.address || supplier.contactName,
    ),
  };
}
function assignNormalized(input: SupplierCreateInput | SupplierUpdateInput) {
  const fields: Record<string, unknown> = { ...input };
  if (input.name !== undefined) fields.nameKey = normalized(input.name);
  if (Object.hasOwn(input, 'email'))
    fields.emailKey = input.email ? normalized(input.email) : undefined;
  if (Object.hasOwn(input, 'phone'))
    fields.phoneKey = input.phone ? normalizePhone(input.phone) : undefined;
  if (Object.hasOwn(input, 'kraPin')) {
    if (!input.kraPin) {
      fields.kraPin = undefined;
      fields.kraPinNormalized = undefined;
    } else fields.kraPinNormalized = input.kraPin;
  }
  return fields;
}

export async function listSuppliers(query: SupplierListQuery) {
  const cursor = decode<SupplierCursor>(query.cursor);
  if (
    cursor &&
    (!cursor.nameKey ||
      !Types.ObjectId.isValid(cursor.id) ||
      cursor.q !== query.q ||
      cursor.status !== query.status)
  )
    throw AppError.badRequest('Invalid pagination cursor');
  const conditions: Record<string, unknown>[] = [];
  if (query.status !== 'all') conditions.push({ isActive: query.status === 'active' });
  if (query.q) {
    const regex = escapeRegex(normalized(query.q)!);
    const phoneQuery = normalizePhone(query.q);
    const pinQuery = query.q.toUpperCase().replace(/[\s-]/g, '');
    const fields: Record<string, unknown>[] = [{ nameKey: regex }, { emailKey: regex }];
    if (pinQuery) fields.push({ kraPinNormalized: escapeRegex(pinQuery) });
    if (phoneQuery) fields.push({ phoneKey: escapeRegex(phoneQuery) });
    if (Types.ObjectId.isValid(query.q)) fields.push({ _id: new Types.ObjectId(query.q) });
    conditions.push({ $or: fields });
  }
  if (cursor)
    conditions.push({
      $or: [
        { nameKey: { $gt: cursor.nameKey } },
        { nameKey: cursor.nameKey, _id: { $gt: new Types.ObjectId(cursor.id) } },
      ],
    });
  const rows = await Supplier.find(conditions.length ? { $and: conditions } : {})
    .sort({ nameKey: 1, _id: 1 })
    .limit(query.limit + 1)
    .lean();
  const hasMore = rows.length > query.limit;
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    data: page.map((row) => publicSupplier(row as SupplierDoc)),
    meta: {
      hasMore,
      nextCursor:
        hasMore && last
          ? encode({
              nameKey: last.nameKey,
              id: String(last._id),
              q: query.q,
              status: query.status,
            })
          : null,
    },
  };
}

export async function getSupplier(id: string) {
  if (!Types.ObjectId.isValid(id)) throw AppError.notFound('Supplier not found');
  const supplier = await Supplier.findById(id).lean();
  if (!supplier) throw AppError.notFound('Supplier not found');
  return publicSupplier(supplier as SupplierDoc);
}

export async function findPotentialDuplicates(query: SupplierDuplicateQuery) {
  const clauses: Record<string, unknown>[] = [];
  if (query.name) clauses.push({ nameKey: escapeRegex(normalized(query.name)!) });
  if (query.email) clauses.push({ emailKey: normalized(query.email) });
  if (query.phone) clauses.push({ phoneKey: normalizePhone(query.phone) });
  if (query.kraPin) clauses.push({ kraPinNormalized: query.kraPin });
  const rows = await Supplier.find({
    $and: [
      { $or: clauses },
      ...(query.excludeId ? [{ _id: { $ne: new Types.ObjectId(query.excludeId) } }] : []),
    ],
  })
    .select('_id name email phone kraPinNormalized isActive')
    .sort({ nameKey: 1, _id: 1 })
    .limit(10)
    .lean();
  return rows.map((row) => ({
    id: String(row._id),
    supplierNo: supplierCode(row._id),
    name: row.name,
    email: row.email ?? null,
    phone: row.phone ?? null,
    kraPinLast4: row.kraPinNormalized?.slice(-4) ?? null,
    isActive: row.isActive,
  }));
}

import type { StockGuard } from '../inventory/visibility.js';
export async function createSupplier(
  input: SupplierCreateInput,
  actorId: string,
  recheck?: StockGuard,
) {
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(async () => {
      await recheck?.(session);
      const [supplier] = await Supplier.create([assignNormalized(input)], { session });
      if (!supplier) throw new Error('Supplier was not created');
      const created = publicSupplier(supplier);
      await writeAuditLog({
        actorId,
        action: 'supplier.create',
        entityType: 'supplier',
        entityId: supplier._id,
        after: auditSnapshot(supplier),
        session,
      });
      return created;
    });
    if (!result) throw new Error('Supplier transaction completed without a result');
    return result;
  } catch (error) {
    if ((error as { code?: number }).code === 11000 && input.kraPin)
      throw AppError.conflict('A supplier with this KRA PIN already exists');
    throw error;
  } finally {
    await session.endSession();
  }
}

export async function updateSupplier(id: string, input: SupplierUpdateInput, actorId: string) {
  if (!Types.ObjectId.isValid(id)) throw AppError.notFound('Supplier not found');
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(async () => {
      const supplier = await Supplier.findById(id).session(session);
      if (!supplier) throw AppError.notFound('Supplier not found');
      const before = auditSnapshot(supplier);
      supplier.set(assignNormalized(input));
      await supplier.save({ session });
      const updated = publicSupplier(supplier);
      await writeAuditLog({
        actorId,
        action: 'supplier.update',
        entityType: 'supplier',
        entityId: supplier._id,
        before,
        after: auditSnapshot(supplier),
        session,
      });
      return updated;
    });
    if (!result) throw new Error('Supplier transaction completed without a result');
    return result;
  } catch (error) {
    if ((error as { code?: number }).code === 11000 && input.kraPin)
      throw AppError.conflict('A supplier with this KRA PIN already exists');
    throw error;
  } finally {
    await session.endSession();
  }
}

export async function listSupplierActivity(id: string, query: SupplierActivityQuery) {
  if (!Types.ObjectId.isValid(id)) throw AppError.notFound('Supplier not found');
  if (!(await Supplier.exists({ _id: id }))) throw AppError.notFound('Supplier not found');
  const cursor = decode<ActivityCursor>(query.cursor);
  if (cursor && (!Types.ObjectId.isValid(cursor.id) || !Number.isFinite(Date.parse(cursor.at))))
    throw AppError.badRequest('Invalid pagination cursor');
  const filter: Record<string, unknown> = { entityType: 'supplier', entityId: id };
  if (cursor)
    filter.$or = [
      { at: { $lt: new Date(cursor.at) } },
      { at: new Date(cursor.at), _id: { $lt: new Types.ObjectId(cursor.id) } },
    ];
  const rows = await AuditLog.find(filter)
    .select('_id at action entityType entityId actorId before after metadata')
    .sort({ at: -1, _id: -1 })
    .limit(query.limit + 1)
    .lean();
  const hasMore = rows.length > query.limit;
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    data: page.map((row) => serializeAuditDetail(row as AuditLogDoc)),
    meta: {
      hasMore,
      nextCursor:
        hasMore && last ? encode({ at: last.at.toISOString(), id: String(last._id) }) : null,
    },
  };
}
