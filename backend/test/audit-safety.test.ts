import mongoose, { mongo, Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { migrateLegacyAuditLog as migrate } from '../src/modules/audit/migrate.js';
import { auditReady } from '../src/modules/audit/readiness.js';
import { capturePair, checkConflict, snapshot } from './audit-evidence.js';
import { createTestApp } from './helpers.js';
import { disposable } from './receiving-fixture.js';

const db = () => mongoose.connection.db!;
const source = () => db().collection('audit_log');
const target = () => db().collection('audit_logs');
const evidence = () => db().collection('audit_migration_evidence');
const blocked = { code: 'AUDIT_CONFLICT', status: 'pending' };
const logger = { error: vi.fn() };
const ready = () => auditReady(db(), logger);
beforeEach(async () => {
  disposable(db());
  const hello = await db().command({ hello: 1 });
  expect(hello.isWritablePrimary).toBe(true);
  expect(hello.setName).toBeTruthy();
  logger.error.mockClear();
});
afterEach(async () => {
  vi.restoreAllMocks();
  disposable(db());
  for (const entry of await db().listCollections().toArray()) {
    if (
      ['audit_log', 'audit_logs', 'audit_migration_evidence'].includes(entry.name) ||
      entry.name.startsWith('audit_log_retired_')
    )
      await db().collection(entry.name).deleteMany({});
  }
});

function fixture() {
  const event = {
    _id: new Types.ObjectId(),
    actorId: new Types.ObjectId(),
    action: 'stock.post.in',
    entityType: 'stock_movement',
    entityId: new Types.ObjectId(),
    at: new Date('2026-01-11T10:11:12.345Z'),
    before: { active: false },
    after: { active: true },
    details: {
      document: 'TEST-42',
      quantity: '2',
      costCents: 10420,
      context: { tags: ['a', 'b'], value: null },
    },
  };
  const { _id, actorId, action, entityType, entityId, at, before, after, details } = event;
  const mapped = {
    _id,
    actorId,
    action,
    entityType,
    entityId: entityId.toHexString(),
    at,
    before,
    after,
    metadata: details,
  };
  return { event, mapped };
}

async function seed() {
  const { event, mapped } = fixture();
  await source().insertOne(event);
  const original = await snapshot('audit_log', event._id);
  return { event, mapped, original };
}
async function verifyMove({ event, mapped, original }: Awaited<ReturnType<typeof seed>>) {
  const id = event._id;
  expect(await source().findOne({ _id: id })).toBeNull();
  expect(await target().findOne({ _id: id })).toStrictEqual(mapped);
  const rows = await evidence().find({ eventId: id }).toArray();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ status: 'archived', sourceDigest: original.hash });
  const bytes = Buffer.from(rows[0]!.original.value());
  expect(bytes).toEqual(original.raw);
  expect(mongo.BSON.deserialize(bytes)).toStrictEqual(event);
  return { archive: rows[0], stored: await snapshot('audit_logs', id) };
}

it('starts normally without history and repeated empty transfers create no evidence', async () => {
  expect(await ready()).toBe(true);
  await migrate();
  await db().createCollection('audit_log');
  await migrate();
  await migrate();
  expect(await ready()).toBe(true);
  expect(await db().listCollections({ name: 'audit_log' }).hasNext()).toBe(false);
  expect(await evidence().countDocuments()).toBe(0);
});

it.each([false, true])(
  'archives original bytes once and retains the full verified destination, equivalent=%s',
  async (equivalent) => {
    const row = await seed();
    const { mapped } = row;
    if (equivalent)
      await target().insertOne({
        ...mapped,
        metadata: {
          context: { value: null, tags: ['a', 'b'] },
          costCents: 10420,
          quantity: '2',
          document: 'TEST-42',
        },
      });
    const prior = equivalent ? await snapshot('audit_logs', mapped._id) : null;
    await migrate();
    const after = await verifyMove(row);
    if (prior) expect(after.stored).toStrictEqual(prior);
    await migrate();
    expect(await verifyMove(row)).toStrictEqual(after);
  },
);

it('keeps absent optional context absent and retains typed amounts and references', async () => {
  const id = new Types.ObjectId();
  const base = {
    action: 'supplier.update',
    entityType: 'supplier',
    entityId: 'TEST-1',
    at: new Date(),
  };
  const details = {
    ref: new Types.ObjectId(),
    when: new Date(),
    total: mongo.Decimal128.fromString('2.00'),
    big: mongo.Long.fromString('9007199254740993'),
    binary: new mongo.Binary(Buffer.from('abc')),
    unit: new mongo.Double(1),
  };
  const missing = new Types.ObjectId();
  await source().insertMany([
    { _id: id, ...base, details },
    { _id: missing, ...base },
  ]);
  const prior = await snapshot('audit_log', id);
  await migrate();
  expect(await target().findOne({ _id: missing })).toStrictEqual({ _id: missing, ...base });
  const stored = await snapshot('audit_logs', id);
  expect(stored.raw).toEqual(
    Buffer.from(mongo.BSON.serialize({ _id: id, ...base, metadata: details })),
  );
  expect(Buffer.from((await evidence().findOne({ eventId: id }))!.original.value())).toEqual(
    prior.raw,
  );
});

it.each([
  ['multiple', ['action', 'entityType', 'after', 'metadata']],
  ['missing actor', ['actorId']],
  ['null instead of absent', ['before']],
  ['nested array order', ['metadata']],
  ['int versus double', ['metadata']],
  ['date versus string', ['at']],
  ['unknown destination', ['unknown destination field']],
  ['ambiguous details', ['unsupported source']],
  ['unknown source', ['unsupported source']],
  ['unsupported type', ['unsupported source']],
] as const)(
  'retains original bytes, one pending record and a visible stop for %s',
  async (kind, fields) => {
    const { event, mapped } = fixture();
    const left: mongo.Document = { ...event };
    const right: mongo.Document = { ...mapped };
    switch (kind) {
      case 'multiple':
        Object.assign(right, {
          action: 'stock.reverse',
          entityType: 'item',
          after: {},
          metadata: { document: 'TEST-43' },
        });
        break;
      case 'missing actor':
        delete right.actorId;
        break;
      case 'null instead of absent':
        delete left.before;
        right.before = null;
        break;
      case 'nested array order':
        right.metadata = { ...event.details, context: { value: null, tags: ['b', 'a'] } };
        break;
      case 'int versus double':
        right.metadata = { ...event.details, costCents: new mongo.Double(10420) };
        break;
      case 'date versus string':
        right.at = event.at.toISOString();
        break;
      case 'unknown destination':
        right.reference = 'TEST-42';
        break;
      case 'ambiguous details':
        left.metadata = event.details;
        break;
      case 'unknown source':
        left.reference = 'TEST-42';
        break;
      case 'unsupported type':
        left.details = { regexp: /abc/ };
        break;
    }
    await source().insertOne(left);
    await target().insertOne(right);
    const before = await capturePair(event._id);
    await expect(migrate()).rejects.toMatchObject(blocked);
    const first = await checkConflict(event._id, before);
    expect(first.fields).toStrictEqual(fields);
    await expect(migrate()).rejects.toMatchObject(blocked);
    expect(await checkConflict(event._id, before)).toStrictEqual(first);
  },
);

it('stops on unsupported legacy fields even without a destination', async () => {
  const { event } = fixture();
  await source().insertOne({ ...event, at: event.at.toISOString() });
  const prior = await snapshot('audit_log', event._id);
  await expect(migrate()).rejects.toMatchObject(blocked);
  expect(await snapshot('audit_log', event._id)).toStrictEqual(prior);
  expect(await target().findOne({ _id: event._id })).toBeNull();
  expect(await evidence().findOne({ eventId: event._id })).toMatchObject({
    status: 'pending',
    sourceDigest: prior.hash,
  });
});
it('resumes a partial batch after rolling back the second archive, insert and move', async () => {
  const first = await seed();
  const second = await seed();
  const original = mongo.Collection.prototype.deleteOne;
  const spy = vi
    .spyOn(mongo.Collection.prototype, 'deleteOne')
    .mockImplementationOnce(original)
    .mockRejectedValueOnce(new Error('Interrupted second move'));
  await expect(migrate()).rejects.toThrow('Interrupted second move');
  spy.mockRestore();
  const committed = await verifyMove(first);
  expect(await snapshot('audit_log', second.event._id)).toStrictEqual(second.original);
  expect(await target().findOne({ _id: second.event._id })).toBeNull();
  expect(await evidence().findOne({ eventId: second.event._id })).toBeNull();
  await migrate();
  expect(await verifyMove(first)).toStrictEqual(committed);
  await verifyMove(second);
});

it.each([false, true])(
  'survives lost acknowledgement after a real commit, conflict=%s',
  async (conflict) => {
    const row = await seed();
    const id = row.event._id;
    if (conflict) await target().insertOne({ ...row.mapped, action: 'stock.post.out' });
    const prior = conflict ? await capturePair(id) : null;
    const commit = mongo.ClientSession.prototype.commitTransaction;
    const spy = vi
      .spyOn(mongo.ClientSession.prototype, 'commitTransaction')
      .mockImplementationOnce(async function (this: mongo.ClientSession) {
        await commit.call(this);
        throw new mongo.MongoNetworkError('Acknowledgement lost');
      });
    await expect(migrate()).rejects.toThrow('Acknowledgement lost');
    spy.mockRestore();
    if (prior) {
      const pending = await checkConflict(id, prior);
      await expect(migrate()).rejects.toMatchObject(blocked);
      expect(await checkConflict(id, prior)).toStrictEqual(pending);
    } else {
      const committed = await verifyMove(row);
      await migrate();
      expect(await verifyMove(row)).toStrictEqual(committed);
    }
  },
);

it.each([false, true])(
  'concurrent runners converge on one durable outcome, conflict=%s',
  async (conflict) => {
    const row = await seed();
    const id = row.event._id;
    if (conflict) await target().insertOne({ ...row.mapped, action: 'stock.post.out' });
    const prior = conflict ? await capturePair(id) : null;
    const results = await Promise.allSettled([migrate(), migrate(), migrate()]);
    if (prior) {
      for (const result of results)
        expect(result).toMatchObject({ status: 'rejected', reason: blocked });
      await checkConflict(id, prior);
    } else {
      for (const result of results) expect(result).toMatchObject({ status: 'fulfilled' });
      await verifyMove(row);
    }
  },
);

it('withholds startup before transfer and for pending evidence without disclosing or changing events', async () => {
  const { event, mapped } = await seed();
  await target().insertOne({ ...mapped, action: 'stock.reverse' });
  const before = await capturePair(event._id);
  expect(await ready()).toBe(false);
  expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('AUDIT_MIGRATION_REQUIRED'));
  expect(await evidence().countDocuments()).toBe(0);
  expect(await capturePair(event._id)).toStrictEqual(before);
  await expect(migrate()).rejects.toMatchObject(blocked);
  const pending = await checkConflict(event._id, before);
  const prepared = await ready();
  expect(prepared).toBe(false);
  expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('AUDIT_CONFLICT'));
  const app = createTestApp(() => prepared);
  const health = await request(app).get('/api/v1/health').expect(503);
  expect(health.body.data.status).toBe('degraded');
  const business = await request(app).get('/api/v1/audit-logs').expect(503);
  const visible = JSON.stringify([health.body, business.body, logger.error.mock.calls]);
  for (const secret of [
    event._id,
    event.actorId,
    event.entityId,
    event.details.document,
    event.action,
    'stock.reverse',
  ])
    expect(visible).not.toContain(String(secret));
  expect(await checkConflict(event._id, before)).toStrictEqual(pending);
});

it('pending decisions still block startup and completion without a legacy namespace', async () => {
  await migrate();
  await evidence().insertOne({ status: 'pending', eventId: new Types.ObjectId() });
  expect(await ready()).toBe(false);
  await expect(migrate()).rejects.toMatchObject(blocked);
});

it('retains late writes during retirement and blocks readiness and further transfers', async () => {
  const row = await seed();
  const late = fixture().event;
  const rename = mongo.Collection.prototype.rename;
  vi.spyOn(mongo.Collection.prototype, 'rename').mockImplementationOnce(async function (
    this: mongo.Collection,
    name,
    options,
  ) {
    await source().insertOne(late);
    return rename.call(this, name, options);
  });
  await expect(migrate()).rejects.toMatchObject(blocked);
  await verifyMove(row);
  const retired = await db()
    .listCollections({ name: /^audit_log_retired_/ })
    .toArray();
  const preserved = await Promise.all(
    retired.map((entry) => db().collection(entry.name).findOne({ _id: late._id })),
  );
  expect(preserved.filter(Boolean)).toStrictEqual([late]);
  expect(await ready()).toBe(false);
  await expect(migrate()).rejects.toMatchObject(blocked);
});

it('reproduces the two fictional fingerprints in the Stage 2B evidence report', async () => {
  const oid = (n: number) => new Types.ObjectId(String(n).padStart(24, '0'));
  const left = {
    _id: oid(1),
    actorId: oid(2),
    action: 'stock.post.in',
    entityType: 'stock_movement',
    entityId: oid(3),
    at: new Date('2026-01-11T10:11:12.345Z'),
    details: { document: 'TEST-42', quantity: '2', costCents: 10420 },
  };
  const { details, ...rest } = left;
  const right = {
    ...rest,
    entityId: oid(3).toHexString(),
    metadata: { ...details, document: 'TEST-43', costCents: 10421 },
  };
  await source().insertOne(left);
  await target().insertOne(right);
  const before = await capturePair(left._id);
  expect(before.source.hash).toBe(
    '24fbf32e06fc60be0c0543c1a8a6ea93b155ba0c7e25758ca318c4a016ef85af',
  );
  expect(before.destination.hash).toBe(
    'cd40cf879be187d276d07b9e23951a9c7dee664ed55f5b8f94d712a415b0d363',
  );
  for (let i = 0; i < 2; i++) {
    await expect(migrate()).rejects.toMatchObject(blocked);
    const record = await checkConflict(left._id, before);
    expect(record.fields).toStrictEqual(['metadata']);
    expect(await source().findOne({ _id: left._id })).toStrictEqual(left);
    expect(await target().findOne({ _id: left._id })).toStrictEqual(right);
  }
});

it('preserves the entire original set across the 100-key cursor boundary and a second run', async () => {
  const batch = Array.from({ length: 101 }, fixture);
  const existing = fixture().mapped;
  await source().insertMany(batch.map((row) => row.event));
  await target().insertOne(existing);
  const originals = await Promise.all(
    batch.map(async (row) => ({ ...row, original: await snapshot('audit_log', row.event._id) })),
  );
  const unrelated = await snapshot('audit_logs', existing._id);
  const expected = batch.map((row) => row.mapped).concat(existing);
  let first;
  for (let i = 0; i < 2; i++) {
    await migrate();
    expect(await source().find().toArray()).toEqual([]);
    expect(await target().find().sort({ _id: 1 }).toArray()).toStrictEqual(expected);
    expect(await snapshot('audit_logs', existing._id)).toStrictEqual(unrelated);
    const records = await evidence().find().sort({ eventId: 1 }).toArray();
    expect(records).toHaveLength(originals.length);
    for (const [index, { event, original }] of originals.entries()) {
      const row = records[index]!;
      expect(row).toMatchObject({
        eventId: event._id,
        status: 'archived',
        sourceDigest: original.hash,
      });
      expect(Buffer.from(row.original.value())).toEqual(original.raw);
    }
    first ??= records;
    expect(records).toStrictEqual(first);
  }
});

it('does not replace an older archive if a legacy key is reused', async () => {
  const row = await seed();
  await migrate();
  const archived = await verifyMove(row);
  const { _id, details } = row.event;
  // Reordered metadata is equivalent to the destination but the original bytes differ.
  await source().insertOne({
    ...row.event,
    details: { quantity: details.quantity, ...Object.fromEntries(Object.entries(details)) },
  });
  const before = await capturePair(_id);
  expect(before.source.hash).not.toBe(row.original.hash);
  for (let i = 0; i < 2; i++) {
    await expect(migrate()).rejects.toMatchObject(blocked);
    expect(await capturePair(_id)).toStrictEqual(before);
    expect(await evidence().findOne({ eventId: _id, status: 'archived' })).toStrictEqual(
      archived.archive,
    );
    const pending = await evidence().find({ eventId: _id, status: 'pending' }).toArray();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      fields: ['archive'],
      sourceDigest: before.source.hash,
      destinationDigest: before.destination.hash,
    });
  }
});
