import { createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { generateKeyPairSync, publicEncrypt, privateDecrypt } from 'node:crypto';
import { Decimal } from 'decimal.js';
import mongoose, { type mongo, Types } from 'mongoose';
import { expect } from 'vitest';
import { issueTable } from '../src/modules/sales/issue-store.js';
import { corrections, kind } from '../src/modules/sales/correction-store.js';
import { orderTable } from '../src/modules/sales/order-store.js';
import { isolatedReplica } from './setup/global-setup.js';
import { disposable } from './receiving-fixture.js';

// Read the raw ledger separately from the production reconciliation and valuation services.
export function position(db: mongo.Db, itemId: string, locationId: string) {
  const where = { itemId: new Types.ObjectId(itemId), locationId: new Types.ObjectId(locationId) };
  return async (quantity: string, cents: number) => {
    const [balance, layers, movements] = await Promise.all([
      db.collection('stock_balances').findOne(where),
      db.collection('cost_layers').find(where).toArray(),
      db.collection('stock_movements').find(where).toArray(),
    ]);
    expect(balance?.onHand.toString()).toBe(quantity);
    expect(balance?.value).toBe(cents);
    expect(balance?.reserved.toString()).toBe('0');
    expect(
      layers.reduce((s, l) => s.plus(l.remainingQty.toString()), new Decimal(0)).toFixed(),
    ).toBe(quantity);
    expect(layers.reduce((s, l) => s + l.remainingValue, 0)).toBe(cents);
    expect(
      movements
        .reduce(
          (s, m) => s.plus(new Decimal(m.quantity.toString()).times(m.direction === 'IN' ? 1 : -1)),
          new Decimal(0),
        )
        .toFixed(),
    ).toBe(quantity);
    expect(movements.reduce((s, m) => s + (m.direction === 'IN' ? 1 : -1) * m.totalCost, 0)).toBe(
      cents,
    );
  };
}

export async function verifyClosing(db: mongo.Db, itemId: string, locations: string[]) {
  disposable(db);
  for (const [i, site] of locations.entries())
    await position(db, itemId, site)(i === 2 ? '1' : '0', i === 2 ? 801 : 0);
  const orders = await orderTable(db).find().toArray();
  expect(orders).toHaveLength(2);
  const issues = await issueTable(db).find().toArray();
  const restorations = await corrections(db)
    .find({ kind, 'record.status': 'Posted' })
    .sort({ sequence: 1 })
    .toArray();
  expect(issues).toHaveLength(4);
  for (const { document, _id } of orders) {
    const bulk = document.warehouseId === locations[0];
    expect(document).toMatchObject({
      status: 'Confirmed',
      lines: [
        bulk
          ? { quantity: '1', unit: 'BOX', factor: '12', baseQuantity: '12', totalCents: 18000 }
          : { quantity: '2', unit: 'PCS', factor: '1', baseQuantity: '2', totalCents: 2800 },
      ],
      assessment: bulk
        ? { netCents: 18000, taxCents: 2880, grossCents: 20880 }
        : { netCents: 2800, taxCents: 448, grossCents: 3248 },
    });
    const sold = issues.filter((i) => i.orderId === _id);
    const recovered = restorations.filter((c) => c.orderId === _id);
    const shipped = sold.reduce(
      (n, i) => n.plus(i.note.content.lines[0]!.plannedBase),
      new Decimal(0),
    );
    const returned = recovered.reduce((n, c) => n.plus(c.record.lines[0]!.restore), new Decimal(0));
    expect(shipped.minus(returned).toFixed()).toBe(document.lines[0]!.baseQuantity);
    expect(
      sold.reduce((n, i) => n + i.costs[0]!, 0) -
        recovered.flatMap((c) => c.allocations).reduce((n, a) => n + a.cents, 0),
    ).toBe(bulk ? 11602 : 1602);
  }
  expect(issues.map((d) => d.costs[0]).sort((a, b) => a! - b!)).toEqual([801, 1602, 11602, 11602]);
  expect(restorations.map((d) => d.allocations.reduce((s, l) => s + l.cents, 0))).toEqual([
    11602, 401, 400,
  ]);
  for (const row of [...issues, ...restorations]) {
    const original = 'note' in row;
    const movements = await db
      .collection('stock_movements')
      .find({ 'sourceDoc.id': row._id })
      .toArray();
    expect(movements.length).toBeGreaterThan(0);
    const source = original ? row : issues.find((i) => i._id === row.deliveryId)!;
    expect(source.orderId).toBe(row.orderId);
    expect(source.warehouseId).toBe(row.warehouseId);
    expect(
      await orderTable(db).countDocuments({
        _id: row.orderId,
        'document.warehouseId': row.warehouseId,
      }),
    ).toBe(1);
    for (const m of movements) {
      expect(String(m.locationId)).toBe(row.warehouseId);
      expect(m.movementType).toBe(original ? 'SALE' : 'SALE_REVERSAL');
    }
    expect(movements.reduce((s, m) => s + m.totalCost, 0)).toBe(
      original ? row.costs[0] : row.allocations.reduce((s, l) => s + l.cents, 0),
    );
    expect(
      await db
        .collection('posting_requests')
        .countDocuments({ movementIds: { $all: movements.map((m) => m._id) } }),
    ).toBe(1);
    expect(
      await db.collection('audit_logs').countDocuments({
        entityId: row._id,
        action: original ? 'sales_delivery.post' : 'delivery_reversal.posted',
      }),
    ).toBe(1);
  }
  for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) {
    if (/invoice|payment|refund|journal|general_ledger|financial_event|credit_note/.test(name))
      expect(await db.collection(name).countDocuments()).toBe(0);
  }
}

const bson = mongoose.mongo.BSON;
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
// A quiescent fictional database only. No files, credentials or backup keys leave the process.
async function snapshot(db: mongo.Db) {
  disposable(db);
  const collections = await db.listCollections({}, { nameOnly: false }).toArray();
  const records = await Promise.all(
    collections
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(async ({ name, options }) => {
        const c = db.collection(name);
        const indexes = (await c.listIndexes().toArray())
          .filter((i) => i.name !== '_id_')
          .map((index) => {
            const {
              key,
              name,
              unique,
              sparse,
              partialFilterExpression,
              expireAfterSeconds,
              collation,
            } = index;
            return {
              key,
              name,
              unique,
              sparse,
              partialFilterExpression,
              expireAfterSeconds,
              collation,
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name));
        return {
          name,
          validator: options?.validator,
          indexes,
          documents: await c.find().sort({ _id: 1 }).toArray(),
        };
      }),
  );
  return { records };
}

export async function restoreTradingDay(db: mongo.Db, itemId: string, locations: string[]) {
  return restoreSnapshot(db, (target) => verifyClosing(target, itemId, locations));
}
// Optional fictional loss-of-device drill. No key, archive or transport is installed.
function independentRecovery(original: Buffer) {
  const generate = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
  const first = generate();
  const second = generate();
  const envelope = (key: typeof first.publicKey) =>
    publicEncrypt({ key, oaepHash: 'sha256' }, original);
  const unwrap = (key: typeof first.privateKey, ciphertext: Buffer) =>
    privateDecrypt({ key, oaepHash: 'sha256' }, ciphertext);
  const primary = envelope(first.publicKey);
  const alternate = envelope(second.publicKey);
  const check = hash(original);
  original.fill(0);
  const copy = unwrap(first.privateKey, primary);
  expect(hash(copy)).toBe(check);
  copy.fill(0);
  expect(() => unwrap(first.privateKey, alternate)).toThrow();
  const recovered = unwrap(second.privateKey, alternate);
  expect(hash(recovered)).toBe(check);
  return recovered;
}
export async function restoreSnapshot(
  db: mongo.Db,
  verify: (target: mongo.Db) => Promise<void>,
  recovery?: 'alternate',
) {
  const raw = bson.serialize(await snapshot(db));
  const original = randomBytes(32),
    iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', original, iv);
  const encrypted = Buffer.concat([cipher.update(raw), cipher.final()]);
  const key = recovery === 'alternate' ? independentRecovery(original) : original;
  const checksum = hash(encrypted);
  const open = (buffer: Buffer) => {
    const reader = createDecipheriv('aes-256-gcm', key, iv);
    reader.setAuthTag(cipher.getAuthTag());
    return Buffer.concat([reader.update(buffer), reader.final()]);
  };
  const corrupt = Buffer.from(encrypted);
  corrupt[0] = corrupt[0]! ^ 1;
  expect(hash(corrupt)).not.toBe(checksum);
  expect(() => open(corrupt)).toThrow();
  const bytes = open(encrypted);
  expect(hash(bytes)).toBe(hash(raw));
  const { records } = bson.deserialize(bytes) as Awaited<ReturnType<typeof snapshot>>;
  const { endpoint, stop } = await isolatedReplica();
  const client = new mongoose.mongo.MongoClient(endpoint.href);
  try {
    const target = client.db('test_' + randomUUID().slice(0, 8));
    disposable(target);
    expect(target.client.options.hosts[0]!.port).not.toBe(db.client.options.hosts[0]!.port);
    expect(
      (await target.command({ connectionStatus: 1 })).authInfo.authenticatedUsers,
    ).toHaveLength(1);
    expect(await target.listCollections().hasNext()).toBe(false);
    for (const { name, validator, indexes, documents } of records) {
      const c = await target.createCollection(name, validator ? { validator } : {});
      if (documents.length) await c.insertMany(documents);
      if (indexes.length) await c.createIndexes(indexes);
    }
    expect(hash(bson.serialize(await snapshot(target)))).toBe(hash(raw));
    await verify(target);
    expect(hash(bson.serialize(await snapshot(db)))).toBe(hash(raw));
  } finally {
    key.fill(0);
    try {
      await client.close();
    } finally {
      await stop();
    }
  }
}
