import { mongo } from 'mongoose';

const { BSON } = mongo;
const fields = [
  '_id',
  'actorId',
  'action',
  'entityType',
  'entityId',
  'at',
  'before',
  'after',
  'metadata',
];
type Event = Record<string, unknown>;

// Sorting only document keys preserves array order, nulls, scalar types and exact values.
function canonical(value: unknown): unknown {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    value instanceof BSON.ObjectId ||
    value instanceof BSON.Binary ||
    value instanceof BSON.Int32 ||
    value instanceof BSON.Double ||
    (value instanceof BSON.Long && !(value instanceof BSON.Timestamp)) ||
    value instanceof BSON.Decimal128 ||
    (value instanceof Date && Number.isFinite(value.getTime()))
  )
    return value;
  if (Array.isArray(value)) return value.map(canonical);
  if (
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype &&
    !Object.hasOwn(value, '_bsontype')
  ) {
    const doc = value as Event;
    return Object.fromEntries(
      Object.keys(doc)
        .sort()
        .map((key) => [key, canonical(doc[key])]),
    );
  }
  throw new Error('Unsupported audit value');
}

export function decodeEvent(raw: Buffer): Event | undefined {
  try {
    const event: Event = BSON.deserialize(raw, { promoteValues: false, bsonRegExp: true });
    canonical(event);
    // Reject any lossy decode, including duplicate BSON keys or an unsupported representation.
    if (raw.equals(BSON.serialize(event))) return event;
  } catch {
    // An uncertain event must stay in place for private review.
  }
  return undefined;
}

const nonempty = (value: unknown) => typeof value === 'string' && value.length > 0;

export function mapLegacy(raw: Buffer): (Event & { _id: mongo.ObjectId }) | undefined {
  const source = decodeEvent(raw);
  if (
    !source ||
    !(source._id instanceof BSON.ObjectId) ||
    (Object.hasOwn(source, 'actorId') && !(source.actorId instanceof BSON.ObjectId)) ||
    !nonempty(source.action) ||
    !nonempty(source.entityType) ||
    !(source.at instanceof Date) ||
    Object.keys(source).some((key) => !fields.includes(key) && key !== 'details') ||
    (Object.hasOwn(source, 'details') && Object.hasOwn(source, 'metadata'))
  )
    return undefined;
  const { details, ...rest } = source;
  const { entityId } = rest;
  const target = entityId instanceof BSON.ObjectId ? entityId.toHexString() : entityId;
  if (!nonempty(target)) return undefined;
  return {
    ...rest,
    _id: source._id,
    entityId: target,
    ...(Object.hasOwn(source, 'details') ? { metadata: details } : {}),
  };
}

export function differences(expected: Event, raw: Buffer): string[] {
  const stored = decodeEvent(raw);
  if (!stored) return ['unsupported destination'];
  const mismatches = fields.filter((key) => {
    if (Object.hasOwn(expected, key) !== Object.hasOwn(stored, key)) return true;
    return (
      Object.hasOwn(expected, key) &&
      !Buffer.from(BSON.serialize({ value: canonical(expected[key]) })).equals(
        BSON.serialize({ value: canonical(stored[key]) }),
      )
    );
  });
  if (Object.keys(stored).some((key) => !fields.includes(key)))
    mismatches.push('unknown destination field');
  return mismatches;
}
