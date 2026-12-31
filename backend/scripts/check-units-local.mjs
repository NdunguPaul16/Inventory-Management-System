import process from 'node:process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { summarizeUnits } from '@ims/shared';
import { readUnitPage } from '../src/modules/inventory/items/unit-review.ts';
import { connectLocal, validateTarget } from './diagnose-local.mjs';
import { guard, safeReason } from './local-diagnostics.mjs';

// Read original BSON in a stable order. Do not print or persist hashes, codes or identifiers.
const collections = [
  'items',
  'locations',
  'categories',
  'suppliers',
  'stock_movements',
  'stock_balances',
  'cost_layers',
  'stock_counts',
  'posting_requests',
  'stock_action_requests',
  'serial_numbers',
  'counters',
];

async function fingerprint(db) {
  const names = new Set(
    (await db.listCollections({ type: 'collection' }, { nameOnly: true }).toArray()).map(
      (c) => c.name,
    ),
  );
  const hash = createHash('sha256');
  for (const name of collections) {
    guard(
      names.has(name),
      'UNIT_SCHEMA - expected business storage missing. Check the selected profile.',
    );
    hash.update(name);
    for await (const raw of db.collection(name).find({}, { raw: true }).sort({ _id: 1 })) {
      guard(globalThis.Buffer.isBuffer(raw), 'UNIT_RAW - check BSON reader support.');
      hash.update(raw);
    }
  }
  return hash.digest('hex');
}

export async function inspectUnits(db) {
  const before = await fingerprint(db);
  const codes = new Set();
  const result = { reviewed: 0, flagged: 0, conversions: 0, issues: {} };
  let cursor;
  do {
    const page = await readUnitPage(db, cursor);
    const summary = summarizeUnits(page.items);
    for (const code of summary.codes) codes.add(code);
    for (const [issue, count] of Object.entries(summary.issues))
      result.issues[issue] = (result.issues[issue] ?? 0) + count;
    result.reviewed += summary.reviewed;
    result.flagged += summary.flagged;
    result.conversions += summary.conversions;
    cursor = page.next;
  } while (cursor);
  guard(
    (await fingerprint(db)) === before,
    'UNIT_CHANGE - business data changed during the read. Review concurrent activity.',
  );
  return { ...result, distinct: codes.size };
}

async function main() {
  try {
    await connectLocal();
    const db = mongoose.connection.db;
    await validateTarget(db);
    const summary = await inspectUnits(db);
    await validateTarget(db);
    process.stdout.write(
      'PASS Read-only unit assessment. Business records and ledger unchanged. ' +
        JSON.stringify(summary) +
        '\n',
    );
  } catch (error) {
    process.stderr.write('STOP ' + safeReason(error) + ' No writes.\n');
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
