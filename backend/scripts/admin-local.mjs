import { localTarget } from './local-target.mjs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { bootstrapAdminSchema } from '@ims/shared';
import { terminalPrompt } from './check-local.mjs';
import { connectLocal, inspect } from './diagnose-local.mjs';
import { checkRuntimeDatabase, launch } from './dev-local.mjs';
import { guard, safeReason } from './local-diagnostics.mjs';

const cancelled = 'ADMIN_CANCEL — no account attempted.';

export async function ownerInput(ask, databasePassword, report) {
  async function read(label, visible = false) {
    const answer = await ask(label, { visible });
    guard(typeof answer === 'string', cancelled);
    return answer;
  }

  async function identity(field, label, guidance) {
    for (;;) {
      const raw = await read(label, true);
      // The shared email validator checks format before applying its transform.
      const trimmed = raw.trim();
      const result = bootstrapAdminSchema.shape[field].safeParse(trimmed);
      if (result.success) {
        if (field === 'email' && raw !== trimmed)
          report('ADMIN_EMAIL_TRIMMED — removed surrounding whitespace. Email accepted.');
        return { raw, value: result.data };
      }
      report(guidance);
    }
  }

  const name = await identity(
    'name',
    'Owner full name (visible): ',
    'ADMIN_NAME — enter 2–120 characters after removing outer spaces.',
  );
  const email = await identity(
    'email',
    'Owner email (visible): ',
    'ADMIN_EMAIL — enter one valid address, such as owner@example.com, without internal spaces.',
  );

  for (;;) {
    const password = await read('Unique Inventory passphrase, 16–1,024 characters (hidden): ');
    // Only measure the trimmed length. Preserve the exact input for confirmation and hashing.
    if (/\p{Cc}/u.test(password)) {
      report('ADMIN_PASSWORD_CONTROL — remove tabs, line breaks and other control characters.');
    } else if (password.trim().length < 16) {
      report('ADMIN_PASSWORD_SHORT — use at least 16 characters excluding outer spaces.');
    } else if (password.length > 1024) {
      report('ADMIN_PASSWORD_LONG — use at most 1,024 characters including spaces.');
    } else if (!bootstrapAdminSchema.shape.password.safeParse(password).success) {
      report('ADMIN_PASSWORD_POLICY — choose a passphrase that meets the shared password policy.');
    } else if (
      [databasePassword, name.raw, name.value, email.raw, email.value].includes(password)
    ) {
      report(
        'ADMIN_REUSE — choose an independent passphrase unrelated to your database password, name or email.',
      );
    } else if (password !== (await read('Repeat Inventory passphrase (hidden): '))) {
      report('ADMIN_CONFIRM — passphrases differ. Enter both again.');
    } else {
      guard(
        (await read(
          'Create the first persistent Inventory administrator? Type CREATE ADMIN (hidden): ',
        )) === 'CREATE ADMIN',
        cancelled,
      );
      return { name: name.value, email: email.value, password };
    }
  }
}

async function emptyBaseline(db) {
  guard(
    (await inspect(db, { categoryPlan: true })).state === 'complete',
    'ADMIN_BASELINE — expected the initialized, unused database. Do not rerun setup.',
  );
}

export async function checkOwner(db, input) {
  const failure =
    'ADMIN_RECORD — verify the existing account, role, lock and audit privately. Do not repeat creation.';
  const users = db.collection('users');
  const logs = db.collection('audit_logs');
  const user = await users.findOne({});
  const role = await db
    .collection('roles')
    .findOne({ name: 'Admin', isSystem: true, permissions: ['*'] });
  const event = await logs.findOne({ action: 'user.bootstrap' });
  guard(
    user &&
      role &&
      user.isActive &&
      user.roleIds?.length === 1 &&
      String(user.roleIds[0]) === String(role._id) &&
      user.passwordHash?.startsWith('$argon2id$') &&
      (await users.countDocuments()) === 1 &&
      (await db.collection('bootstrap_locks').countDocuments({ _id: 'initial-administrator' })) ===
        1 &&
      (await logs.countDocuments({ action: 'user.bootstrap' })) === 1 &&
      event?.entityId === String(user._id) &&
      event.entityType === 'user' &&
      event.metadata?.source === 'cli' &&
      event.after?.id === String(user._id) &&
      event.after?.roleIds?.[0] === String(role._id) &&
      !/"(?:password|passwordHash|token|secret)"\s*:/i.test(JSON.stringify(event)),
    failure,
  );
  if (input) {
    const { verifyPassword } = await import('../src/modules/users/service.ts');
    guard(
      user.name === input.name &&
        user.email === input.email &&
        (await verifyPassword(user.passwordHash, input.password)),
      failure,
    );
  }
  return user._id;
}

// The live command uses the same preflight as dev:check and never enables business routes.
export async function createOwner(db, databasePassword, ask, report, ports) {
  const runtime = await launch(db, ports);
  try {
    guard(runtime.preview, 'ADMIN_EXISTS — a user already exists. Sign in or use recovery.');
  } finally {
    await runtime.close();
  }
  await emptyBaseline(db);
  report('PASS Live runtime, empty users, unused lock and initialized catalog. Listeners closed.');
  const input = await ownerInput(ask, databasePassword, report);
  const { bootstrapAdministrator } = await import('../src/modules/users/service.ts');
  await emptyBaseline(db);
  report(
    'Starting the single-use administrator transaction. If interrupted, inspect before retrying.',
  );
  guard(
    await bootstrapAdministrator(input, { preparedSchema: true }),
    'ADMIN_USED — another user or lock exists. No second account was created.',
  );
  report('COMMITTED Administrator transaction. Do not rerun creation.');
  await checkOwner(db, input);
  report(
    'PASS One active administrator, Argon2id verification, Admin grant, lock and linked audit.',
  );
}

// Read only. Follow rotated session IDs so a browser reload between login and logout is valid.
export async function verifyOwnerSession(db) {
  await checkRuntimeDatabase(db);
  const id = await checkOwner(db);
  const logs = db.collection('audit_logs');
  const login = await logs.findOne(
    { actorId: id, action: 'auth.login', entityId: String(id) },
    { sort: { at: -1, _id: -1 } },
  );
  let sid = login?.metadata?.sessionId;
  const seen = new Set();
  while (mongoose.isObjectIdOrHexString(sid) && !seen.has(sid)) {
    seen.add(sid);
    const revoked = await db.collection('sessions').findOne(
      {
        _id: new mongoose.Types.ObjectId(sid),
        userId: id,
        revokedAt: { $type: 'date' },
      },
      { projection: { _id: 1 } },
    );
    if (!revoked) break;
    const event = await logs.findOne({
      actorId: id,
      entityType: 'session',
      entityId: sid,
      action: { $in: ['auth.refresh', 'auth.logout'] },
      at: { $gte: login.at },
    });
    if (event?.action === 'auth.logout') return;
    sid = event?.metadata?.replacementSessionId;
  }
  guard(
    false,
    'ADMIN_SESSION — sign in once, sign out explicitly and verify promptly before session expiry.',
  );
}

async function main() {
  const verify = process.env.npm_lifecycle_event === 'admin:verify';
  guard(
    (verify || process.env.npm_lifecycle_event === 'admin:local') &&
      !Object.keys(process.env).some((key) => /^(BOOTSTRAP_ADMIN_|MONGODB_LOG_|DEBUG$)/i.test(key)),
    'ADMIN_ENV — use a private terminal without inherited bootstrap inputs or debugging.',
  );
  try {
    const password = await connectLocal();
    const db = mongoose.connection.db;
    guard(db.databaseName === localTarget().database, 'ADMIN_TARGET — unexpected database. Stop.');
    if (verify) {
      await verifyOwnerSession(db);
      process.stdout.write(
        'PASS Administrator, sign-in, session revocation and logout audit verified.\n',
      );
    } else {
      await createOwner(db, password, terminalPrompt, (line) => process.stdout.write(line + '\n'));
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write('STOP ' + safeReason(error) + ' Inspect privately before any retry.\n');
    process.exitCode = 1;
  });
}
