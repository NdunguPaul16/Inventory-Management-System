import { localTarget } from './local-target.mjs';
import { execFile } from 'node:child_process';
import { promisify, isDeepStrictEqual } from 'node:util';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile, writeFile, unlink, realpath, readdir, lstat } from 'node:fs/promises';
import { checkedRead, guard } from './local-diagnostics.mjs';
import { join, isAbsolute, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import mongoose from 'mongoose';

const exec = promisify(execFile);
const ps = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
const target = 'test_ims_preinit';
const hashes = {
  mongodump: '36c8db18a5572acc4b821b50105729689f9475d07f32409e8f26ad6fc1af8a0f',
  mongorestore: 'e60dd3a57207cd7b39ace67a08f8b2d07a034effc407f046853d4909c26c642f',
};
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
export function requireCheck(ok) {
  if (!ok) throw new Error('Local preparation check failed');
}

async function run(file, args, input) {
  const child = exec(file, args, {
    encoding: 'buffer',
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    timeout: 60000,
  });
  child.child.stdin.on('error', () => {});
  child.child.stdin.end(input);
  return (await child).stdout;
}

async function windows(command, input) {
  const source = "$ErrorActionPreference='Stop'; " + command;
  const encoded = Buffer.from(source, 'utf16le').toString('base64');
  return (await run(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], input))
    .toString()
    .trim();
}

async function tool(name) {
  const path = await windows(
    '[Console]::Write((Get-Command ' +
      name +
      '.exe -CommandType Application | Select-Object -First 1).Source)',
  );
  requireCheck(isAbsolute(path) && digest(await readFile(path)) === hashes[name]);
  return path;
}

// Encrypted archive only. The user-scoped DPAPI key never enters this process.
async function transform(bytes, operation) {
  const result = await windows(
    'Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); ' +
      '[Console]::Write([Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::' +
      operation +
      '($b,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)))',
    bytes.toString('base64'),
  );
  requireCheck(result.length > 0);
  return Buffer.from(result, 'base64');
}

async function privateFolder(populated, proofId) {
  const id = proofId ?? (populated ? 'Inventory-categories-' : 'Inventory-preinit-') + randomUUID();
  requireCheck(/^Inventory-(?:preinit|categories|category-proof|orders)-[a-f0-9-]{36}$/.test(id));
  const parent = await realpath(process.env.LOCALAPPDATA);
  requireCheck(!parent.toLowerCase().startsWith(resolve('.').toLowerCase()));
  const folder = join(parent, id);
  const output = await windows(
    '$p=Join-Path $env:LOCALAPPDATA "' +
      id +
      '"; if(Test-Path -LiteralPath $p){throw "exists"}; ' +
      '$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User; ' +
      '$a=New-Object Security.AccessControl.DirectorySecurity; $a.SetAccessRuleProtection($true,$false); ' +
      '$a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,"FullControl","ContainerInherit,ObjectInherit","None","Allow")); ' +
      '[void][IO.Directory]::CreateDirectory($p,$a); $r=Get-Acl -LiteralPath $p; ' +
      'if($r.AreAccessRulesProtected -and $r.Access.Count -eq 1 -and $r.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])[0].IdentityReference.Value -eq $sid.Value){[Console]::Write("private")}',
  );
  requireCheck(output === 'private' && (await realpath(folder)) === folder);
  return folder;
}

export async function verifyArchive(folder, expected) {
  const manifest = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'));
  const sealed = await readFile(join(folder, 'inventory.archive.gz.dpapi'));
  requireCheck(
    isDeepStrictEqual(manifest, expected) && digest(sealed) === manifest.encryptedSha256,
  );
  const archive = await transform(sealed, 'Unprotect');
  requireCheck(archive.length === manifest.bytes && digest(archive) === manifest.sha256);
  return archive;
}

// Only a newly created, authenticated, temporary replica can receive the archive.
async function recover(archive, folder, source, compare, restoreTool, populated) {
  const { MongoMemoryReplSet } = await import('mongodb-memory-server');
  const secret = () => randomBytes(32).toString('hex');
  const pwd = secret();
  const replica = 'test_preinit_restore';
  const user = 'test_restore';
  const repl = await MongoMemoryReplSet.create({
    // An expiring session must not disappear from the copy during comparison.
    instanceOpts: [{ launchTimeout: 60_000, args: ['--setParameter', 'ttlMonitorEnabled=false'] }],
    replSet: {
      name: replica,
      ip: '127.0.0.1',
      count: 1,
      auth: {
        enable: true,
        customRootPwd: secret(),
        keyfileContent: secret(),
        extraUsers: [
          { database: target, createUser: user, pwd, roles: [{ role: 'readWrite', db: target }] },
        ],
      },
    },
  });
  let client;
  try {
    if (populated) {
      const path = repl.servers[0]?.instanceInfo?.dbPath;
      requireCheck(path && dirname(await realpath(path)) === folder);
    }
    const uri = repl.getUri(target);
    const endpoint = new globalThis.URL(uri);
    requireCheck(
      endpoint.hostname === '127.0.0.1' &&
        Number(endpoint.port) > 0 &&
        !['27017', '27018'].includes(endpoint.port),
    );
    client = new mongoose.mongo.MongoClient(uri, {
      auth: { username: user, password: pwd },
      authSource: target,
      directConnection: true,
      replicaSet: replica,
      serverSelectionTimeoutMS: 5000,
    });
    const db = client.db(target);
    const hello = await db.command({ hello: 1 });
    requireCheck(
      db.databaseName === target &&
        hello.setName === replica &&
        hello.isWritablePrimary &&
        isDeepStrictEqual(hello.hosts, [endpoint.host]) &&
        !(await db.listCollections().hasNext()),
    );
    // stdin carries the archive. Only the disposable restore identity uses a temporary config.
    const config = join(folder, 'restore-' + randomUUID() + '.yml');
    await writeFile(config, 'password: "' + pwd + '"\n', { flag: 'wx' });
    try {
      await run(
        restoreTool,
        [
          '--host',
          '127.0.0.1',
          '--port',
          endpoint.port,
          '--username',
          user,
          '--authenticationDatabase',
          target,
          '--config',
          config,
          '--quiet',
          '--archive',
          '--gzip',
          '--stopOnError',
          '--nsInclude',
          source + '.*',
          '--nsFrom',
          source + '.*',
          '--nsTo',
          target + '.*',
        ],
        archive,
      );
    } finally {
      await unlink(config);
    }
    await compare(db);
  } finally {
    try {
      await client?.close();
    } finally {
      await repl.stop();
    }
  }
}

export async function backupAndRecover(db, password, original, readPrior, progress) {
  return sealAndRecover(db, password, progress, false, async (copy) => {
    requireCheck((await copy.listCollections().toArray()).length === 1);
    const restored = await readPrior(copy);
    requireCheck(isDeepStrictEqual(restored.content, original.content));
  });
}

// Only the freshly provisioned copy reaches the comparison callback. Keep its temporary
// data and key inside the same access-controlled directory as the encrypted archive.
export async function backupPopulated(db, password, progress, compare) {
  return sealAndRecover(db, password, progress, true, compare);
}

// This workflow uses only the fresh archive created in this process. No folder input or fallback.
export async function backupOrders(db, password, progress, compare) {
  return sealAndRecover(db, password, progress, true, compare, 'Inventory-orders-' + randomUUID());
}

export async function verifyOrderBackup(db, result) {
  const id = result.folder.split(/[\\/]/).at(-1);
  requireCheck(/^Inventory-orders-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id));
  const folder = await privateFiles(id, archiveFiles);
  requireCheck(folder === result.folder && result.manifest.database === db.databaseName);
  const bytes = await verifyArchive(folder, result.manifest);
  bytes.fill(0);
}

async function sealAndRecover(db, password, progress, populated, compare, folderId) {
  const source = db.databaseName;
  const port = String(mongoose.connection.port);
  const live = port === '27017' && source === localTarget().database;
  requireCheck(
    db === mongoose.connection.db &&
      mongoose.connection.host === '127.0.0.1' &&
      (live || (source === 'test_ims_preinit_source' && !['27017', '27018'].includes(port))),
  );
  requireCheck(password && !/[\r\n\0]/.test(password));
  progress('backup tools and private storage');
  const dump = await tool('mongodump');
  const restore = await tool('mongorestore');
  const folder = await privateFolder(populated, folderId);
  progress('Inventory-only dump');
  const archive = await run(
    dump,
    [
      '--host',
      '127.0.0.1',
      '--port',
      port,
      '--username',
      live ? localTarget().account : 'test_inventory',
      '--authenticationDatabase',
      source,
      '--db',
      source,
      '--quiet',
      '--gzip',
      '--archive',
    ],
    password + '\n',
  );
  requireCheck(archive.length > 0);
  progress('encrypted archive and checksum');
  const sealed = await transform(archive, 'Protect');
  const manifest = {
    database: source,
    created: new Date().toISOString(),
    tools: '100.18.0',
    bytes: archive.length,
    sha256: digest(archive),
    encryptedSha256: digest(sealed),
  };
  await writeFile(join(folder, 'inventory.archive.gz.dpapi'), sealed, { flag: 'wx' });
  await writeFile(join(folder, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
  const verified = await verifyArchive(folder, manifest);
  progress('isolated restore and raw document/index comparison');
  await privateRestore(verified, folder, source, compare, restore, populated);
  await verifyArchive(folder, manifest);
  return { folder, manifest };
}

async function privateRestore(verified, folder, source, compare, restore, populated) {
  const before = { TEMP: process.env.TEMP, TMP: process.env.TMP };
  try {
    if (populated) {
      requireCheck(process.platform === 'win32');
      process.env.TEMP = process.env.TMP = folder;
      requireCheck(tmpdir() === folder);
    }
    await recover(verified, folder, source, compare, restore, populated);
  } finally {
    if (populated) {
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await checkFolderContents(folder);
    }
  }
}

const archiveFiles = ['inventory.archive.gz.dpapi', 'manifest.json'];
const proofName = 'category-proof.dpapi';
async function checkFolderContents(folder) {
  const expected = /Inventory-category-proof-[a-f0-9-]{36}$/.test(folder) ? [] : archiveFiles;
  requireCheck(isDeepStrictEqual((await readdir(folder)).sort(), expected));
}

// Recheck the folder and each file. No caller-supplied shell fragments or arbitrary paths.
async function privateFiles(id, files) {
  requireCheck(/^Inventory-(?:categories|category-proof|orders)-[a-f0-9-]{36}$/.test(id));
  const folder = join(await realpath(process.env.LOCALAPPDATA), id);
  requireCheck((await realpath(folder)) === folder && (await lstat(folder)).isDirectory());
  requireCheck(isDeepStrictEqual((await readdir(folder)).sort(), files));
  for (const file of files) {
    const path = join(folder, file);
    const info = await lstat(path);
    requireCheck(info.isFile() && info.nlink === 1 && (await realpath(path)) === path);
  }
  const result = await windows(
    '$p=Join-Path $env:LOCALAPPDATA "' +
      id +
      '"; ' +
      '$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; ' +
      '$items=@(Get-Item -LiteralPath $p -Force)+@(Get-ChildItem -LiteralPath $p -Force); ' +
      'foreach($item in $items){$a=Get-Acl -LiteralPath $item.FullName; ' +
      '$rules=$a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]); ' +
      'if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or ' +
      '($item.PSIsContainer -and !$a.AreAccessRulesProtected) -or $rules.Count -ne 1 -or ' +
      '$rules[0].IdentityReference.Value -ne $sid -or $rules[0].AccessControlType -ne "Allow"){throw "acl"}}; ' +
      '[Console]::Write("private")',
  );
  requireCheck(result === 'private');
  return folder;
}

const categoryFolder = /^Inventory-categories-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export function proofFolderName(id) {
  guard(
    typeof id === 'string' && categoryFolder.test(id),
    'CATEGORY_ARCHIVE_NAME - unexpected private backup directory format. Review the backup locally.',
  );
  return id.replace('Inventory-categories-', 'Inventory-category-proof-');
}

// Never turn pasted text into a path. Use the backup tool's creation time, not
// directory modification time. A failed verification never falls back to an older copy.
export async function selectCategoryArchive(database, names, readManifest) {
  const matches = [];
  for (const id of names) {
    if (!categoryFolder.test(id)) continue;
    const manifest = await checkedRead(
      'CATEGORY_DISCOVERY - inspect private access and incomplete category backup folders.',
      () => readManifest(id),
    );
    if (manifest?.database !== database) continue;
    const time = Date.parse(manifest.created);
    guard(
      Number.isFinite(time) && new Date(time).toISOString() === manifest.created,
      'CATEGORY_DATE - invalid backup timestamp. Review the manifest privately.',
    );
    matches.push({ id, time, hash: digest(JSON.stringify(manifest)) });
  }
  matches.sort((a, b) => b.time - a.time);
  guard(
    matches.length,
    'CATEGORY_MISSING - no category backup found for this database and Windows user.',
  );
  guard(
    matches[0].time !== matches[1]?.time,
    'CATEGORY_AMBIGUOUS - multiple backups have the latest timestamp. Stop for review.',
  );
  return matches[0];
}

export async function latestCategoryArchive(database) {
  return checkedRead('CATEGORY_DISCOVERY - check the private Windows profile.', async () => {
    const names = await readdir(process.env.LOCALAPPDATA);
    return selectCategoryArchive(database, names, async (id) => {
      const folder = await privateFiles(id, archiveFiles);
      return JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'));
    });
  });
}

// Old manifests contain archive hashes only. Restore once into a separate private
// sandbox to bind a verified archive to the current source. Keep the archive untouched.
export async function verifyCategoryArchive(id, database, original, allowRestore, selectedHash) {
  const proofId = proofFolderName(id);
  const { archive, manifest } = await checkedRead(
    'CATEGORY_ARCHIVE - check the original folder, private access, Windows identity and both checksums.',
    async () => {
      const folder = await privateFiles(id, archiveFiles);
      const manifest = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'));
      requireCheck(manifest.database === database && manifest.tools === '100.18.0');
      guard(
        digest(JSON.stringify(manifest)) === selectedHash,
        'CATEGORY_REPLACED - the selected manifest changed during review. Keep Inventory closed.',
      );
      return { manifest, archive: await verifyArchive(folder, manifest) };
    },
  );
  const payload = Buffer.from(digest(JSON.stringify(['category-v1', id, manifest, original])));
  const folder = join(await realpath(process.env.LOCALAPPDATA), proofId);
  const exists = await lstat(folder).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
    return null;
  });
  try {
    if (!exists) {
      guard(
        allowRestore,
        'CATEGORY_PROOF_REQUIRED - run categories:review before an approved change.',
      );
      await checkedRead(
        'CATEGORY_FALLBACK - check isolated restore, tools and private temporary storage.',
        async () => {
          requireCheck((await privateFolder(true, proofId)) === folder);
          const { verifyOriginalCopy } = await import('./category-backup.mjs');
          const { checkOwner } = await import('./admin-local.mjs');
          await privateRestore(
            archive,
            folder,
            database,
            async (copy) => {
              await verifyOriginalCopy(copy, original);
              await checkOwner(copy);
            },
            await tool('mongorestore'),
            true,
          );
          await writeFile(join(folder, proofName), await transform(payload, 'Protect'), {
            flag: 'wx',
          });
        },
      );
    }
  } finally {
    archive.fill(0);
  }
  await checkedRead(
    'CATEGORY_PROOF - check the private proof folder and Windows account. Preserve incomplete evidence.',
    async () => {
      await privateFiles(proofId, [proofName]);
      const proof = await transform(await readFile(join(folder, proofName)), 'Unprotect');
      guard(
        proof.equals(payload),
        'CATEGORY_CHANGED - archive or original data, indexes or identities changed. Stop for review.',
      );
    },
  );
  return !exists;
}
