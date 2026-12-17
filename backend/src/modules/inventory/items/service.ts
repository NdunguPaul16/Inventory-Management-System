import mongoose, { Types } from 'mongoose';
import type { CreateItemInput, ItemQuery, UpdateItemInput } from '@ims/shared';
import { AppError } from '../../../lib/errors.js';
import { writeAuditLog } from '../../audit/service.js';
import { Category } from '../categories/model.js';
import { reserveActiveCategory } from '../categories/service.js';
import { StockMovement } from '../engine/models.js';
import { Item, type ItemDoc } from './model.js';

type ItemRow = ItemDoc & { _id: Types.ObjectId };
function publicItem(item: ItemRow, readCategories: boolean) {
  return {
    id: String(item._id),
    ...(readCategories ? { categoryId: item.categoryId ? String(item.categoryId) : null } : {}),
    sku: item.sku,
    name: item.name,
    type: item.type,
    baseUnit: item.baseUnit,
    description: item.description ?? '',
    unitConversions: (item.unitConversions ?? []).map((conversion) => ({
      unit: conversion.unit,
      baseQuantity: conversion.baseQuantity,
    })),
    reorderLevel: item.reorderLevel ?? null,
    reorderQty: item.reorderQty ?? null,
    leadTimeDays: item.leadTimeDays ?? null,
    trackSerial: item.trackSerial,
    trackBatch: item.trackBatch,
    isActive: item.isActive,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

function safeRegex(value: string) {
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}

async function withCategories(rows: ItemRow[], readCategories: boolean) {
  const ids = readCategories ? rows.flatMap((row) => (row.categoryId ? [row.categoryId] : [])) : [];
  const matches = ids.length
    ? await Category.find({ _id: { $in: ids } })
        .select('name isActive')
        .lean()
    : [];
  const summaries = new Map(
    matches.map((c) => [String(c._id), { id: String(c._id), name: c.name, isActive: c.isActive }]),
  );
  return rows.map((row) => ({
    ...publicItem(row, readCategories),
    ...(readCategories ? { category: summaries.get(String(row.categoryId)) ?? null } : {}),
  }));
}

export async function listItems(query: ItemQuery, readCategories: boolean) {
  if (query.categoryId && !readCategories) throw AppError.forbidden();
  const search = query.q ? safeRegex(query.q) : undefined;
  const items = await Item.find({
    ...(query.categoryId
      ? { categoryId: query.categoryId === 'uncategorized' ? null : query.categoryId }
      : {}),
    ...(query.type ? { type: query.type } : {}),
    ...(query.before ? { _id: { $lt: new Types.ObjectId(query.before) } } : {}),
    ...(query.status !== 'all' ? { isActive: query.status === 'active' } : {}),
    ...(search ? { $or: [{ sku: search }, { name: search }] } : {}),
  })
    .sort({ _id: -1 })
    .limit(query.limit)
    .lean();
  return withCategories(items, readCategories);
}

export async function getItem(itemId: string, readCategories: boolean) {
  const item = await Item.findById(itemId).lean();
  if (!item) throw AppError.notFound('Item not found');
  return (await withCategories([item], readCategories))[0];
}

export async function createItem(input: CreateItemInput, actorId: string, readCategories: boolean) {
  if (input.categoryId !== undefined && !readCategories) throw AppError.forbidden();
  const session = await mongoose.startSession();
  try {
    const created = await session.withTransaction(async () => {
      if (input.categoryId) await reserveActiveCategory(input.categoryId, session);
      const [item] = await Item.create([input], { session });
      if (!item) throw new Error('Item was not created');
      const result = publicItem(item, true);
      await writeAuditLog({
        actorId,
        action: 'item.create',
        entityType: 'item',
        entityId: item._id,
        after: result,
        session,
      });
      return publicItem(item, readCategories);
    });
    if (!created) throw new Error('Item transaction completed without a result');
    return created;
  } finally {
    await session.endSession();
  }
}

export async function updateItem(
  itemId: string,
  input: UpdateItemInput,
  actorId: string,
  readCategories: boolean,
) {
  if (input.categoryId !== undefined && !readCategories) throw AppError.forbidden();
  const session = await mongoose.startSession();
  try {
    const updated = await session.withTransaction(async () => {
      const item = await Item.findById(itemId).session(session);
      if (!item) throw AppError.notFound('Item not found');
      const before = publicItem(item, true);
      if (
        (input.unitConversions ?? before.unitConversions).some(
          (conversion) => conversion.unit === (input.baseUnit ?? item.baseUnit),
        )
      ) {
        throw AppError.badRequest('Conversion unit must differ from the base unit');
      }
      const identityChanged =
        (input.sku !== undefined && input.sku !== item.sku) ||
        (input.type !== undefined && input.type !== item.type) ||
        (input.baseUnit !== undefined && input.baseUnit !== item.baseUnit) ||
        (input.trackSerial !== undefined && input.trackSerial !== item.trackSerial) ||
        (input.trackBatch !== undefined && input.trackBatch !== item.trackBatch) ||
        (input.unitConversions !== undefined &&
          JSON.stringify(input.unitConversions) !== JSON.stringify(before.unitConversions));
      if (
        (identityChanged || input.isActive === false) &&
        (await StockMovement.exists({ itemId: item._id }).session(session))
      ) {
        throw AppError.conflict('Stocked item identity and status cannot be changed');
      }
      if (input.categoryId && !item.categoryId?.equals(input.categoryId)) {
        await reserveActiveCategory(input.categoryId, session);
      }
      Object.assign(item, input);
      await item.save({ session });
      const after = publicItem(item, true);
      await writeAuditLog({
        actorId,
        action: 'item.update',
        entityType: 'item',
        entityId: item._id,
        before,
        after,
        session,
      });
      return publicItem(item, readCategories);
    });
    if (!updated) throw new Error('Item transaction completed without a result');
    return updated;
  } finally {
    await session.endSession();
  }
}
