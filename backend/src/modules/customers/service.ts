import mongoose, { Types, type ClientSession } from 'mongoose';
import type { CustomerCreate, CustomerProfile, CustomerStatus, CustomerEdit } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { nextDocumentNumber } from '../counters/service.js';
import { customerCollection, requireCustomerStorage, type CustomerRecord } from './model.js';
import { digest, nameKey, summary } from './directory.js';

export function profile(row: CustomerRecord): CustomerProfile {
  return {
    ...summary(row),
    email: row.email,
    phone: row.phone,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function fields(input: CustomerCreate | CustomerEdit) {
  return {
    name: input.name,
    nameKey: nameKey(input.name),
    phone: input.phone || null,
    phoneKey: input.phone?.replace(/\D/g, '') || null,
    email: input.email || null,
  };
}

async function checkMatches(
  input: CustomerCreate | CustomerEdit,
  session: ClientSession,
  exclude?: Types.ObjectId,
) {
  const { nameKey: key, email, phoneKey } = fields(input);
  const rows = await customerCollection()
    .find(
      {
        ...(exclude && { _id: { $ne: exclude } }),
        $or: [{ nameKey: key }, ...(email ? [{ email }] : []), ...(phoneKey ? [{ phoneKey }] : [])],
      },
      { session },
    )
    .sort({ _id: -1 })
    .limit(5)
    .toArray();
  if (!rows.length) return;
  const reviewed = input.reviewed;
  if (
    !reviewed ||
    reviewed.length !== rows.length ||
    rows.some(
      (row, i) => reviewed[i]?.id !== String(row._id) || reviewed[i]?.version !== row.version,
    )
  )
    throw AppError.conflict('Review possible matches before saving.', {
      matches: rows.map(summary),
    });
}

export async function createCustomer(input: CustomerCreate, actor: string) {
  const customers = await requireCustomerStorage();
  const request = { createdBy: actor, requestId: input.requestId };
  const requestDigest = digest([input.type, fields(input)]);
  const replay = (row: CustomerRecord) => {
    if (row.requestDigest !== requestDigest)
      throw AppError.conflict(
        'This submission already saved different details. Check the directory first.',
      );
    return { data: profile(row), created: false };
  };
  // The shared CUS sequence serializes simultaneous creates before duplicate review.
  // A failed review rolls back the number along with the entire transaction.
  const date = new Date();
  const save = () =>
    mongoose.connection.transaction(async (session) => {
      const previous = await customers.findOne(request, { session });
      if (previous) return replay(previous);
      const customerNo = await nextDocumentNumber('CUS', { session, date });
      await checkMatches(input, session);
      const row: CustomerRecord = {
        _id: new Types.ObjectId(),
        ...request,
        requestDigest,
        customerNo,
        type: input.type,
        ...fields(input),
        isActive: true,
        version: 1,
        createdAt: date,
        updatedAt: date,
      };
      await customers.insertOne(row, { session });
      await writeAuditLog({
        actorId: actor,
        action: 'customer.create',
        entityType: 'customer',
        entityId: row._id,
        after: { isActive: true, version: 1 },
        session,
      });
      return { data: profile(row), created: true };
    });
  try {
    return await save();
  } catch (error) {
    if (!(error instanceof mongoose.mongo.MongoServerError) || error.code !== 11000) throw error;
    const previous = await customers.findOne(request);
    if (previous) return replay(previous);
    // The first two upserts on a new year's counter can race. Retry in a new transaction.
    if (error.keyPattern?._id && error.keyValue?._id?.startsWith?.('CUS-')) return save();
    throw AppError.conflict(
      'Customer reference unavailable. Ask an administrator to check numbering.',
    );
  }
}

// Editing replaces only the editable values. A stale or repeated command cannot
// erase a later change, switch type, retire a record or create a second audit event.
export async function changeCustomer(
  id: string,
  input: CustomerEdit | CustomerStatus,
  actor: string,
) {
  const customers = await requireCustomerStorage();
  return mongoose.connection.transaction(async (session) => {
    const _id = new Types.ObjectId(id);
    const current = await customers.findOne({ _id }, { session });
    if (!current) throw AppError.notFound('Customer not found.');
    if (input.version !== current.version)
      throw AppError.conflict('This profile changed. Reload it before continuing.');
    const status = 'isActive' in input;
    if (status && input.isActive === current.isActive) return profile(current);
    if (!status) {
      if (
        input.name === current.name &&
        (input.email || null) === current.email &&
        (input.phone || null) === current.phone
      )
        return profile(current);
      await checkMatches(input, session, _id);
    }
    const change = status ? { isActive: input.isActive } : fields(input);
    const updated = await customers.findOneAndUpdate(
      { _id, version: input.version },
      { $set: { ...change, updatedAt: new Date() }, $inc: { version: 1 } },
      { session, returnDocument: 'after' },
    );
    if (!updated) throw AppError.conflict('This profile changed. Reload before continuing.');
    await writeAuditLog({
      actorId: actor,
      action: status
        ? updated.isActive
          ? 'customer.activate'
          : 'customer.deactivate'
        : 'customer.update',
      entityType: 'customer',
      entityId: _id,
      before: { version: current.version, isActive: current.isActive },
      after: { version: updated.version, isActive: updated.isActive },
      session,
    });
    return profile(updated);
  });
}
