import mongoose, { type ClientSession, Types } from 'mongoose';
import {
  categoryNameKey,
  type CategoryRecord,
  type CreateCategoryInput,
  type UpdateCategoryInput,
  type MasterDataQuery,
} from '@ims/shared';
import { AppError } from '../../../lib/errors.js';
import { writeAuditLog } from '../../audit/service.js';
import { Category, type CategoryDoc } from './model.js';

type Row = CategoryDoc & { _id: Types.ObjectId };
function record(row: Row): CategoryRecord {
  return {
    id: String(row._id),
    name: row.name,
    description: row.description,
    isActive: row.isActive,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listCategories(query: MasterDataQuery) {
  const key = categoryNameKey(query.q);
  const rows = await Category.find({
    ...(key ? { nameKey: new RegExp(key.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')) } : {}),
    ...(query.before ? { _id: { $lt: new Types.ObjectId(query.before) } } : {}),
    ...(query.status === 'all' ? {} : { isActive: query.status === 'active' }),
  })
    .sort({ _id: -1 })
    .limit(query.limit)
    .lean();
  return rows.map(record);
}

export async function getCategory(id: string) {
  const row = await Category.findById(id).lean();
  if (!row) throw AppError.notFound('Category not found');
  return record(row);
}

async function mutate(work: (session: ClientSession) => Promise<CategoryRecord>) {
  try {
    return await mongoose.connection.transaction(work);
  } catch (error) {
    if (
      error instanceof mongoose.mongo.MongoServerError &&
      error.code === 11000 &&
      error.keyPattern?.nameKey
    )
      throw AppError.conflict(
        'That category name is already in use. Check inactive categories before creating another.',
      );
    throw error;
  }
}

export function createCategory(input: CreateCategoryInput, actorId: string) {
  return mutate(async (session) => {
    const category = new Category({ ...input, nameKey: categoryNameKey(input.name) });
    await category.save({ session });
    await writeAuditLog({
      actorId,
      action: 'category.create',
      entityType: 'category',
      entityId: category._id,
      after: { isActive: category.isActive, version: category.version },
      session,
    });
    return record(category);
  });
}

export function updateCategory(id: string, input: UpdateCategoryInput, actorId: string) {
  return mutate(async (session) => {
    const before = await Category.findById(id).session(session).lean();
    if (!before) throw AppError.notFound('Category not found');
    const { version, ...fields } = input;
    const after = await Category.findOneAndUpdate(
      { _id: id, version },
      {
        $set: { ...fields, ...(fields.name ? { nameKey: categoryNameKey(fields.name) } : {}) },
        $inc: { version: 1 },
      },
      { session, returnDocument: 'after', runValidators: true },
    ).lean();
    if (!after)
      throw AppError.conflict(
        'This category changed. Reload the list and review the latest version before saving.',
      );
    const action =
      before.isActive === after.isActive
        ? 'category.update'
        : after.isActive
          ? 'category.activate'
          : 'category.deactivate';
    await writeAuditLog({
      actorId,
      action,
      entityType: 'category',
      entityId: id,
      before: { isActive: before.isActive, version: before.version },
      after: { isActive: after.isActive, version: after.version },
      metadata: {
        nameChanged: before.name !== after.name,
        descriptionChanged: before.description !== after.description,
      },
      session,
    });
    return record(after);
  });
}

// A snapshot read alone could commit an assignment after retirement. Both writers
// touch the category, so MongoDB retries a loser against the new active flag.
export async function reserveActiveCategory(id: string, session: ClientSession) {
  const result = await Category.updateOne(
    { _id: id, isActive: true },
    { $inc: { assignmentRevision: 1 } },
    { session, timestamps: false },
  );
  if (result.modifiedCount !== 1)
    throw AppError.conflict('Choose an active category or leave the item uncategorized.');
}
