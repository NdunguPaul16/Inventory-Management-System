// This is never imported by startup. Requires a separate owner-approved window.
import process from 'node:process';
import mongoose from 'mongoose';
import { terminalPrompt } from './check-local.mjs';
import { connectLocal, validate } from './diagnose-local.mjs';
import { guard } from './local-diagnostics.mjs';
import { pilotAssessment, snapshot } from './pilot-local.mjs';
import { readMandate } from '../src/modules/purchases/operating-proof.ts';
import { prepareSigned, currentVersion } from '../src/modules/purchases/commissioning.ts';
import { installed } from '../src/modules/purchases/policy.ts';

let stage = 'private terminal';
try {
  const apply = process.env.npm_lifecycle_event === 'operations:prepare';
  guard(
    (apply || process.env.npm_lifecycle_event === 'operations:plan') &&
      process.argv.length === 2 &&
      process.stdin.isTTY &&
      process.stdout.isTTY &&
      !process.env.DEBUG &&
      !process.env.MONGODB_LOG_PATH &&
      !process.env.MONGOMS_DEBUG,
    'Private terminal required.',
  );
  stage = 'signed authority';
  const handoff = await readMandate();
  guard(handoff, 'No signed authority.');
  stage = 'exclusive local target and storage';
  await connectLocal();
  const db = mongoose.connection.db;
  const before = await snapshot(db);
  const plan = await pilotAssessment(db);
  guard(plan.receiving === 'ready', 'Receiving required.');
  await handoff.target(db);
  const p = await installed();
  const { reference, version, mode, sites } = handoff.input;
  currentVersion(p?.version ?? 0, version);
  process.stdout.write(
    'Verified signed ' +
      mode +
      ' package for ' +
      sites.length +
      ' warehouses at policy version ' +
      version +
      '.\n',
  );
  if (apply) {
    stage = 'owner confirmation';
    const phrase = 'PREPARE ' + handoff.kind.toUpperCase() + ' ' + reference;
    guard(
      (await terminalPrompt(
        'Only after separate approval, compare the private reference and type ' + phrase + ': ',
        { visible: true },
      )) === phrase,
      'Cancelled.',
    );
    stage = 'source stability';
    guard((await snapshot(db)).digest === before.digest, 'Source changed.');
    await validate(db);
    stage = 'transaction or outcome verification';
    const result = await prepareSigned(reference);
    const after = await installed();
    guard(
      after?.charter.reference === reference &&
        after.state === 'prepared' &&
        after.version === result.version,
      'Check outcome.',
    );
    process.stdout.write(
      'PASS Prepared responsibilities. Independent activation and enrollment still required.\n',
    );
  } else {
    process.stdout.write(
      'PLAN Verified signatures, target and version only. No writes. Directory review and separate approval required.\n',
    );
    process.exitCode = 2;
  }
} catch {
  process.stderr.write(
    'STOP at ' +
      stage +
      '. Keep clients closed. Inspect policy and audit history before any retry.\n',
  );
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
