import { randomUUID } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import { expect, it, vi } from 'vitest';
import { findDrafts, readDraft } from '../src/modules/sales/directory.js';
import { snapshotStockState } from './helpers.js';
import { AuditLog } from '../src/modules/audit/model.js';
import { serializeAuditDetail } from '../src/modules/audit/serialize.js';
import {
  draftCollection,
  draftIndexes,
  draftValidator,
  requireDraftStorage,
} from '../src/modules/sales/model.js';
import { appendRevision, replay } from '../src/modules/sales/revision.js';
import { type SaleSnapshot } from '@ims/shared';

const id = () => String(new Types.ObjectId());
const date = '2026-12-23T09:00:00.000Z';
const example: SaleSnapshot = {
  id: id(),
  version: 1,
  number: 'SD-2026-00001',
  status: 'Draft',
  currency: 'KES',
  priceSource: 'Manual',
  priceReason: null,
  createdAt: date,
  updatedAt: date,
  customer: {
    id: id(),
    customerNo: 'CUS-2026-00001',
    version: 1,
    name: 'Fictional Studio',
    type: 'business',
  },
  lines: [
    {
      itemId: id(),
      itemUpdatedAt: date,
      sku: 'TEST',
      name: 'Example',
      trackSerial: false,
      trackBatch: false,
      quantity: '2',
      baseQuantity: '20',
      factor: '10',
      unit: 'BOX',
      baseUnit: 'PCS',
      unitCents: 125,
      totalCents: 250,
    },
  ],
  totalCents: 250,
};
const actor = id();
const key = () => ({ actor, creator: actor, requestId: randomUUID(), requestDigest: randomUUID() });
it('checks the revision schema without creating it, protects history, retries, audit and the stock ledger', async () => {
  const db = mongoose.connection.db!;
  const name = draftCollection().collectionName;
  await expect(requireDraftStorage()).rejects.toMatchObject({ status: 503 });
  expect(await db.listCollections({ name }).hasNext()).toBe(false);
  await db.createCollection(name, { validator: draftValidator });
  await expect(requireDraftStorage()).rejects.toMatchObject({ status: 503 });
  await draftCollection().createIndexes(draftIndexes);
  const records = await requireDraftStorage();
  const previous = await snapshotStockState();
  const create = key();
  const append = (doc: SaleSnapshot, submission = key()) =>
    mongoose.connection.transaction((session) => appendRevision(doc, submission, session));
  expect(await append(example, create)).toEqual(example);
  const row = await records.findOne({ version: 1 });
  expect(replay(row!, create.requestDigest)).toEqual(example);
  expect(() => replay(row!, 'wrong')).toThrow();
  const next = {
    ...example,
    customer: { ...example.customer, name: 'Revised Example', version: 2 },
    version: 2,
  };
  await expect(append(next, create)).rejects.toMatchObject({ code: 11000 });
  const failure = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('fixture'));
  try {
    await expect(append(next)).rejects.toThrow('fixture');
  } finally {
    failure.mockRestore();
  }
  expect(await records.countDocuments()).toBe(1);
  const race = await Promise.allSettled([append(next), append(next)]);
  expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(await records.findOne({ version: 1 })).toEqual(row);
  expect(await records.countDocuments()).toBe(2);
  const authorized = { creator: actor };
  const other = { creator: id() };
  expect(await readDraft(authorized, example.id)).toEqual(next);
  expect(await readDraft(authorized, example.id, 1)).toEqual(example);
  await expect(readDraft(other, example.id)).rejects.toMatchObject({ status: 404 });
  expect((await findDrafts(other, { q: '', limit: 1 })).data).toEqual([]);
  for (const q of ['Fictional', '.*', 'unavailable'])
    expect((await findDrafts(authorized, { q, limit: 1 })).data).toEqual([]);
  expect(
    (await findDrafts(authorized, { q: 'rev', kind: 'business', limit: 1 })).data[0],
  ).toMatchObject({ id: example.id, version: 2 });
  expect((await findDrafts(authorized, { q: '', kind: 'individual', limit: 1 })).data).toHaveLength(
    0,
  );
  const audit = await AuditLog.find({ entityId: example.id }).sort({ _id: 1 });
  expect(audit.map((r) => r.action)).toEqual(['sale_draft.create', 'sale_draft.edit']);
  const safe = serializeAuditDetail({
    ...audit[1]!.toObject(),
    metadata: { amount: 33 },
    after: { version: 2, isActive: true, unitCents: 125 },
  });
  expect(safe).toMatchObject({
    entityType: 'sale_draft',
    action: 'sale_draft.edit',
    before: { version: 1 },
    after: { version: 2 },
    metadata: {},
  });
  expect(safe.after).toEqual({ version: 2 });
  expect(JSON.stringify(safe)).not.toMatch(/amount|unitCents|Fictional/);
  expect((await snapshotStockState()).slice(1)).toEqual(previous.slice(1));

  // Page stable identities once even after a revision.
  const doc = { ...example, id: id(), number: 'SD-2026-00002' };
  await mongoose.connection.transaction((session) => appendRevision(doc, key(), session));
  const first = await findDrafts({ creator: actor }, { q: 'sd-', limit: 1 });
  expect(first.data.map((d) => d.id)).toEqual([doc.id]);
  expect(Object.keys(first.data[0]!)).not.toContain('actor');
  expect(first.meta.next).toBe(doc.id);
  const second = await findDrafts(
    { creator: actor },
    { q: 'sd-', limit: 1, cursor: first.meta.next! },
  );
  expect(second.data.map((d) => d.id)).toEqual([example.id]);
  expect(second.meta.next).toBeNull();
});
