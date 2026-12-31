import { isDeepStrictEqual } from 'node:util';
import type { mongo } from 'mongoose';
import { AppError } from './errors.js';

// Read-only readiness for typed collections. Never create or repair from a request.
export async function requireExactCollection<T extends mongo.Document>(
  db: mongo.Db,
  collection: mongo.Collection<T>,
  validator: object,
  indexesWanted: mongo.IndexDescription[],
  message: string,
) {
  const [info] = await db.listCollections({ name: collection.collectionName }).toArray();
  const unavailable = () => new AppError(503, 'SERVICE_UNAVAILABLE', message);
  if (
    !info ||
    info.type !== 'collection' ||
    !('options' in info) ||
    !isDeepStrictEqual(info.options, { validator: validator })
  )
    throw unavailable();
  const indexes = await collection.listIndexes().toArray();
  const expected: mongo.IndexDescription[] = [{ name: '_id_', key: { _id: 1 } }, ...indexesWanted];
  if (
    indexes.length !== expected.length ||
    expected.some((spec) => {
      const actual = indexes.find((i) => i.name === spec.name);
      return (
        !actual ||
        !isDeepStrictEqual(Object.entries(actual.key), Object.entries(spec.key)) ||
        !!actual.unique !== !!spec.unique ||
        actual.sparse ||
        actual.hidden ||
        actual.prepareUnique ||
        actual.partialFilterExpression ||
        actual.collation ||
        actual.expireAfterSeconds !== undefined
      );
    })
  )
    throw unavailable();
  return collection;
}
