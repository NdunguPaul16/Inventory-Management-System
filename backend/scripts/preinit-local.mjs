import { localTarget } from './local-target.mjs';
// One approved Windows maintenance operation. No environment-supplied target or migration mode.
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { basename } from 'node:path';
import process from 'node:process';
import mongoose from 'mongoose';
import { hiddenPrompt } from './check-local.mjs';
import { backupAndRecover, requireCheck } from './local-preinit-backup.mjs';
import {
  connectLocal,
  connectionProblem,
  inspect,
  readPrior,
  validate,
} from './diagnose-local.mjs';
import { guard, safeReason } from './local-diagnostics.mjs';

export function quietConnections(output, pid) {
  return connectionProblem(output, pid) === null;
}

async function execute(db, password, confirm, progress) {
  progress('target, client isolation, private collection and approved definitions');
  const initial = await inspect(db);
  if (initial.state === 'complete') return { repeat: true };
  guard(
    initial.state === 'before',
    'SCHEMA_UNSEEDED — inspect the existing schema before any further setup.',
  );
  progress('private ownership and maintenance confirmation');
  requireCheck(await confirm(initial.prior.content.name));
  await validate(db);
  const backup = await backupAndRecover(db, password, initial.prior, readPrior, progress);
  progress('fresh pre-write inspection after verified restore');
  requireCheck(isDeepStrictEqual(await inspect(db), initial));
  await validate(db);
  progress('creating only the approved application schema');
  for (const model of Object.values(mongoose.models)) {
    // Native create fails on a conflicting namespace. Never sync/drop indexes.
    await db.createCollection(model.collection.name);
    await model.createIndexes();
  }
  progress('verifying empty schema and original collection');
  const schema = await inspect(db);
  requireCheck(schema.state === 'schema' && isDeepStrictEqual(schema.prior, initial.prior));
  const { seedDefaultRoles } = await import('../src/modules/roles/service.ts');
  await validate(db);
  progress('transactional initial roles and audit');
  await seedDefaultRoles({ initialOnly: true });
  progress('final comparison and repeat check');
  const after = await inspect(db);
  requireCheck(after.state === 'complete' && isDeepStrictEqual(after.prior, initial.prior));
  requireCheck(isDeepStrictEqual(await inspect(db), after));
  return { repeat: false, backup };
}

// This test entry cannot run against the persistent database.
export async function rehearse(password, confirm, progress) {
  const db = mongoose.connection.db;
  requireCheck(db.databaseName === 'test_ims_preinit_source');
  return execute(db, password, confirm, progress);
}

async function main() {
  let stage = 'Windows interactive environment';
  let writing = false;
  const progress = (label) => {
    stage = label;
    if (label === 'creating only the approved application schema') writing = true;
    process.stdout.write('Checking ' + label + '...\n');
  };
  try {
    process.env.MONGOMS_SYSTEM_BINARY = localTarget().binary;
    process.env.MONGOMS_VERSION = localTarget().version;
    process.env.MONGOMS_RUNTIME_DOWNLOAD = 'false';
    stage = 'private login';
    const password = await connectLocal();
    const result = await execute(
      mongoose.connection.db,
      password,
      async (name) => {
        process.stdout.write(
          'PRIVATE - keep this line local. Prior collection: ' +
            name +
            '\n' +
            'One document and one index will be preserved. Proceed ONLY if this is your original permission test and all Inventory writers are stopped.\n' +
            'After a verified backup and restore, add 16 collections, 46 indexes, 8 roles and 8 audit events. No app users or stock data.\n',
        );
        return (
          (await hiddenPrompt(
            'Retype that collection name privately to confirm both conditions, or press Enter to cancel: ',
          )) === name
        );
      },
      progress,
    );
    process.stdout.write(
      'SAFE SUMMARY\n' +
        (result.repeat
          ? 'Verified existing initialized state. No writes.'
          : 'Verified private confirmation, encrypted backup, checksums, isolated restore and unchanged prior record/index.\n' +
            'Backup in LocalAppData / ' +
            basename(result.backup.folder) +
            '\n' +
            'Added 16 collections, 30 secondary and 16 identity indexes, 8 roles and 8 linked audit events. Repeat inspection matched.') +
        '\nTotal 17 collections, 47 indexes, zero application users and zero stock keys.\n',
    );
  } catch (error) {
    process.exitCode = 1;
    process.stderr.write(
      'STOP at ' +
        stage +
        '. ' +
        safeReason(error) +
        ' ' +
        (writing
          ? 'Keep writers off. Inspect partial state before retry.'
          : 'No persistent initialization attempted.') +
        '\n',
    );
  } finally {
    await mongoose.disconnect();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
