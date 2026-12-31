import { isDeepStrictEqual } from 'node:util';
import { type mongo } from 'mongoose';
import { categoryNameKey, createCategorySchema } from '@ims/shared';

// Inspect raw documents rather than hydrated models, which can supply missing defaults.
export async function inspectCategories(db: mongo.Db) {
  const [entry] = await db.listCollections({ name: 'categories' }, { nameOnly: false }).toArray();
  const items = db.collection('items');
  if (!entry) {
    if (
      await items.findOne(
        { categoryId: { $exists: true }, $expr: { $ne: [{ $type: '$categoryId' }, 'null'] } },
        { projection: { _id: 1 } },
      )
    )
      throw new Error('Category references need review.');
    return 'absent';
  }
  if (entry.type !== 'collection' || Object.keys(entry.options ?? {}).length)
    throw new Error('Unexpected category namespace.');
  const categories = db.collection('categories');
  const indexes = await categories.listIndexes().toArray();
  const unique = indexes.find((i) => i.name === 'category_name_key');
  if (
    indexes.length !== 2 ||
    !indexes.some((i) => i.name === '_id_' && isDeepStrictEqual(i.key, { _id: 1 })) ||
    !unique?.unique ||
    !isDeepStrictEqual(unique.key, { nameKey: 1 }) ||
    unique.partialFilterExpression ||
    unique.sparse ||
    unique.collation ||
    unique.hidden ||
    unique.prepareUnique ||
    unique.expireAfterSeconds !== undefined
  )
    throw new Error('Review category indexes.');
  for await (const row of categories.find({})) {
    const parsed = createCategorySchema.safeParse({ name: row.name, description: row.description });
    if (
      !parsed.success ||
      parsed.data.name !== row.name ||
      typeof row.description !== 'string' ||
      parsed.data.description !== row.description ||
      row.nameKey !== categoryNameKey(row.name) ||
      typeof row.isActive !== 'boolean' ||
      row._id?._bsontype !== 'ObjectId' ||
      !(row.createdAt instanceof Date) ||
      !(row.updatedAt instanceof Date) ||
      !Number.isSafeInteger(row.version) ||
      row.version < 0 ||
      !Number.isSafeInteger(row.assignmentRevision) ||
      row.assignmentRevision < 0
    )
      throw new Error('Review category data.');
  }
  const invalid = await items
    .aggregate([
      { $match: { categoryId: { $exists: true } } },
      { $match: { $expr: { $ne: [{ $type: '$categoryId' }, 'null'] } } },
      {
        $lookup: {
          from: 'categories',
          localField: 'categoryId',
          foreignField: '_id',
          as: 'linked',
        },
      },
      {
        $match: {
          $or: [
            { $expr: { $ne: [{ $type: '$categoryId' }, 'objectId'] } },
            { 'linked.0': { $exists: false } },
          ],
        },
      },
      { $limit: 1 },
      { $project: { _id: 1 } },
    ])
    .toArray();
  if (invalid.length) throw new Error('Review item category references.');
  return 'ready';
}
