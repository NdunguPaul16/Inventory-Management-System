import { createHash, randomUUID } from 'node:crypto';
import mongoose, { mongo, type ClientSession } from 'mongoose';
import { differences, mapLegacy } from './event-content.js';
import { evidenceName, inspectHistory, legacyName, retiredPrefix } from './readiness.js';

const destination = 'audit_logs';
const digest = (raw: Buffer) => createHash('sha256').update(raw).digest('hex');

export class AuditMigrationConflict extends Error {
  readonly code = 'AUDIT_CONFLICT';
  readonly status = 'pending';
  constructor() {
    super('Historical audit evidence requires private operator review.');
  }
}

async function rawEvent(db: mongo.Db, name: string, id: mongo.ObjectId, session: ClientSession) {
  const raw = await db.collection(name).findOne({ _id: id }, { session, raw: true });
  if (raw === null || Buffer.isBuffer(raw)) return raw;
  throw new Error('Raw audit evidence unavailable');
}

async function transfer(db: mongo.Db, session: ClientSession, key: Buffer, attempt: string) {
  const evidence = db.collection<mongo.Document & { _id: string }>(evidenceName);
  const id: unknown = mongo.BSON.deserialize(key, { promoteValues: false })._id;
  const identity = {
    eventId: id,
    source: legacyName,
    destination,
    attempt,
    detectedAt: new Date(),
  };
  const eventKey = digest(key);
  const pending = 'pending:' + eventKey;
  const archive = 'archive:' + eventKey;

  async function conflict(fields: string[], source?: Buffer, stored?: Buffer | null) {
    await evidence.updateOne(
      { _id: pending },
      {
        $setOnInsert: {
          ...identity,
          status: 'pending',
          fields,
          sourceDigest: source && digest(source),
          destinationDigest: stored && digest(stored),
        },
      },
      { upsert: true, session },
    );
    return false;
  }

  if (!(id instanceof mongo.ObjectId)) return conflict(['_id']);
  const source = await rawEvent(db, legacyName, id, session);
  if (!source) return true; // A concurrent transaction already moved this key.
  if (await evidence.findOne({ _id: pending }, { session })) return false;
  const stored = await rawEvent(db, destination, id, session);
  const expected = mapLegacy(source);
  if (!expected || !expected._id.equals(id))
    return conflict(['unsupported source'], source, stored);
  if (stored) {
    const fields = differences(expected, stored);
    if (fields.length) return conflict(fields, source, stored);
  }

  // An existing archive must never be replaced, even if this ID was reused.
  await evidence.updateOne(
    { _id: archive },
    {
      $setOnInsert: {
        ...identity,
        status: 'archived',
        original: new mongo.Binary(source),
        sourceDigest: digest(source),
      },
    },
    { upsert: true, session },
  );
  const copy = await evidence.findOne({ _id: archive }, { session });
  if (
    copy?.status !== 'archived' ||
    !(copy.original instanceof mongo.Binary) ||
    !source.equals(copy.original.value()) ||
    copy.sourceDigest !== digest(source)
  )
    return conflict(['archive'], source, stored);

  if (!stored) await db.collection(destination).insertOne(expected, { session });
  const verified = await rawEvent(db, destination, id, session);
  if (!verified || differences(expected, verified).length)
    throw new Error('Audit destination verification failed');
  const moved = await db.collection(legacyName).deleteOne({ _id: id }, { session });
  if (moved.deletedCount !== 1) throw new Error('Audit source changed');
  return true;
}

async function historyState(db: mongo.Db) {
  const history = await inspectHistory(db);
  if (history.state !== 'clear') throw new AuditMigrationConflict();
  return history.source;
}

async function retireEmpty(db: mongo.Db, uuid: string) {
  const legacy = db.collection(legacyName);
  if (await legacy.findOne({}, { projection: { _id: 1 } }))
    throw new Error('Legacy audit work remains');
  // Rename instead of dropping. A late insert stays recoverable under either name.
  const name = retiredPrefix + uuid;
  try {
    await legacy.rename(name, { dropTarget: false });
  } catch (error) {
    // Another runner can retire this same namespace first. Verify its identity below.
    if (!(error instanceof mongo.MongoServerError && (error.code === 26 || error.code === 48)))
      throw error;
  }
  const retired = await db.listCollections({ name }, { nameOnly: false }).next();
  if (retired?.info?.uuid?.toString('hex') !== uuid || (await historyState(db)))
    throw new Error('Review audit namespace changes');
}

/** Explicit operator-controlled transfer only. Never called by application startup. */
export async function migrateLegacyAuditLog(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) throw new Error('Audit database unavailable');
  const info = await historyState(db);
  if (!info) return;
  const uuid = info.info?.uuid?.toString('hex');
  if (!uuid) throw new Error('Legacy audit collection identity unavailable');
  const attempt = randomUUID();
  const session = await mongoose.startSession();
  try {
    const keys = db
      .collection(legacyName)
      .find({}, { projection: { _id: 1 }, raw: true })
      .sort({ _id: 1 })
      .batchSize(100);
    for await (const key of keys) {
      if (!Buffer.isBuffer(key)) throw new Error('Raw event identity unavailable');
      for (let retry = 0; ; retry++) {
        try {
          const ok = await session.withTransaction(() => transfer(db, session, key, attempt), {
            readConcern: { level: 'snapshot' },
            writeConcern: { w: 'majority' },
            readPreference: 'primary',
          });
          // Report only after commit so a conflict remains reviewable on every retry.
          if (!ok) throw new AuditMigrationConflict();
          break;
        } catch (error) {
          if (!(
            error instanceof mongo.MongoServerError &&
            error.code === 11000 &&
            error.keyPattern?._id &&
            retry < 2
          ))
            throw error;
        }
      }
    }
  } finally {
    await session.endSession();
  }
  await retireEmpty(db, uuid);
}
