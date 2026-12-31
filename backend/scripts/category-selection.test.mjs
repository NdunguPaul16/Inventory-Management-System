import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { safeReason } from './local-diagnostics.mjs';
import { digest, proofFolderName, selectCategoryArchive } from './local-preinit-backup.mjs';

const folder = () => 'Inventory-categories-' + randomUUID();
const database = 'fixture';
const older = folder();
const newer = folder();
const other = folder();
const manifest = (day) => ({ database, created: new Date(Date.UTC(2026, 0, day)).toISOString() });
const entries = new Map([
  [older, manifest(1)],
  [newer, manifest(2)],
  [other, { ...manifest(3), database: 'unrelated' }],
]);

test('the previous hidden field rejected pasted padding and paths without disclosing them', () => {
  assert.equal(newer.length, 57);
  assert.ok(proofFolderName(newer));
  for (const text of [
    undefined,
    '',
    newer + ' ',
    '"' + newer + '"',
    'parent\\' + newer,
    newer + '\r\n',
  ]) {
    assert.throws(
      () => proofFolderName(text),
      (error) =>
        safeReason(error).startsWith('CATEGORY_ARCHIVE_NAME') && !safeReason(error).includes(newer),
    );
  }
});

test('selects the newest matching manifest regardless of directory order and ignores unrelated names', async () => {
  for (const names of [
    [newer, other, older],
    [older, other, newer],
  ]) {
    const seen = [];
    const result = await selectCategoryArchive(
      database,
      [...names, proofFolderName(newer), '../' + newer, 'other'],
      async (id) => {
        seen.push(id);
        return entries.get(id);
      },
    );
    assert.deepEqual(seen, names);
    assert.equal(result.id, newer);
    assert.equal(result.hash, digest(JSON.stringify(manifest(2))));
  }
});

test('missing, ambiguous or malformed backups fail closed', async () => {
  await assert.rejects(
    selectCategoryArchive(database, [other], (id) => entries.get(id)),
    /CATEGORY_MISSING/,
  );
  await assert.rejects(
    selectCategoryArchive(database, [newer, older], () => manifest(1)),
    /CATEGORY_AMBIGUOUS/,
  );
  await assert.rejects(
    selectCategoryArchive(database, [older, newer], (id) =>
      id === older ? manifest(1) : { database, created: 'invalid' },
    ),
    /CATEGORY_DATE/,
  );
});

test('a private folder failure never leaks a path or silently selects an older copy', async () => {
  await assert.rejects(
    selectCategoryArchive(database, [older, newer], (id) => {
      if (id === newer) throw new Error(newer);
      return manifest(1);
    }),
    (error) =>
      safeReason(error).startsWith('CATEGORY_DISCOVERY') && !safeReason(error).includes(newer),
  );
});
