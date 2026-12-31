import { isDeepStrictEqual } from 'node:util';
import mongoose, { type IndexDefinition, type IndexOptions, type mongo } from 'mongoose';
import { DEFAULT_ROLES } from '../modules/roles/service.js';
import { inspectProcurement } from '../modules/receiving/storage.js';
import { fulfillmentReady } from '../modules/receiving/reconcile.js';

export function matchesIndex(
  index: mongo.IndexDescriptionInfo,
  [key, options]: [IndexDefinition, IndexOptions],
) {
  const name = options.name ?? Object.entries(key).flat().join('_');
  return (
    index.name === name &&
    isDeepStrictEqual(Object.entries(index.key), Object.entries(key)) &&
    Boolean(index.unique) === Boolean(options.unique) &&
    Boolean(index.sparse) === Boolean(options.sparse) &&
    index.expireAfterSeconds === options.expireAfterSeconds &&
    isDeepStrictEqual(index.partialFilterExpression, options.partialFilterExpression) &&
    !index.hidden &&
    !index.collation &&
    !index.prepareUnique
  );
}

export function missingSystemRoles(roles: mongo.Document[]) {
  return DEFAULT_ROLES.filter(
    (def) =>
      !roles.some(
        (role) =>
          role.name === def.name &&
          role.isSystem === true &&
          Array.isArray(role.permissions) &&
          isDeepStrictEqual([...role.permissions].sort(), [...def.permissions].sort()),
      ),
  ).length;
}

// The API can share a database with archived audit evidence. Inspect only registered
// models and the explicit procurement extension. Local startup also pins its private namespace.
export async function configuredStorageReady(db: mongo.Db) {
  const { purchaseState, receivingState } = await inspectProcurement(db);
  if (purchaseState === 'drift' || receivingState === 'drift') return false;
  const entries = await db.listCollections({}, { nameOnly: false }).toArray();
  for (const model of Object.values(mongoose.models)) {
    const name = model.collection.name;
    const entry = entries.find((c) => c.name === name);
    if (entry?.type !== 'collection' || Object.keys(entry.options ?? {}).length) return false;
    const indexes = await db.collection(name).listIndexes().toArray();
    const specs = model.schema.indexes();
    specs.push([{ _id: 1 }, { name: '_id_' }]);
    if (
      indexes.length !== specs.length ||
      !specs.every((spec) => indexes.some((index) => matchesIndex(index, spec)))
    )
      return false;
  }
  const roles = await db
    .collection('roles')
    .find({ isSystem: true }, { projection: { name: 1, isSystem: 1, permissions: 1 } })
    .toArray();
  return (
    roles.length === DEFAULT_ROLES.length &&
    missingSystemRoles(roles) === 0 &&
    (await fulfillmentReady(db, receivingState === 'ready'))
  );
}
