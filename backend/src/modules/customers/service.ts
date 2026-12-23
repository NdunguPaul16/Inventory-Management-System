import mongoose, { Types, type ClientSession } from 'mongoose';
import type { CustomerCreate, CustomerProfile } from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../audit/service.js';
import { nextDocumentNumber } from '../counters/service.js';
import { customerCollection, requireCustomerStorage, type CustomerRecord } from './model.js';
import { digest, nameKey, summary } from './directory.js';

export function profile(row: CustomerRecord): CustomerProfile {
  return {
    ...summary(row),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function checkMatches(input: CustomerCreate, session: ClientSession) {
  const matches = await customerCollection()
    .find({ nameKey: nameKey(input.name) }, { session })
    .sort({ _id: -1 })
    .limit(5)
    .toArray();
  if (matches.length)
    throw AppError.conflict('Review possible matches before saving.', {
      matches: matches.map(summary),
    });
}

export async function createCustomer(input: CustomerCreate, actor: string) {
  const customers = await requireCustomerStorage();
  const request = { createdBy: actor, requestId: input.requestId };
  const requestDigest = digest([input.type, input.name]);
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
        name: input.name,
        nameKey: nameKey(input.name),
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
