import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as wait } from 'node:timers/promises';
import { createClient } from '@redis/client';
import { guard, checkedRead } from './local-diagnostics.mjs';

const host = '127.0.0.1';
const files = {
  'cyggcc_s-seh-1.dll': 'af178c2cb5d4756ff5c2523433812c43f1ad91c6eea9c381caa5e8396bfdc134',
  'cygiconv-2.dll': 'ddb34b3a5538495775c4e1333acf0d5f5b1cf228e38f3b4a7e6438cfc5290e9c',
  'cygcrypto-3.dll': 'ed42fbc055d74ce378f7042b17faf55592135d472ecf8700b92ac520fa527d3f',
  'cygwin1.dll': 'ed9d5379061e5de79c3375cc62246c2142ea1c97d94f4d16bfbea6fb1b7fc889',
  'cygssl-3.dll': '6ceead2528bafb55723583f380308e44cd8ff52c9cf059c090bfbe26e1a6c0c3',
  'cygintl-8.dll': '939676d488b8bc637a49c48c951ca0c443b25784eaca965a441682837976fc27',
  'cygstdc++-6.dll': '5cdd91fb88ea184d959aa8fcbd53db043231a0945968bb8ccb57799f8e36fdcb',
  'cygz.dll': '02561b4b4b473c40e9bed9c5df59334b5d79efae568b6e212a7c9d775ba8e647',
  'redis-server.exe': 'ca3fa1e13c666a223654121b842802eb229c666b11b71da1d4807de465438ec1',
};

async function verifiedDirectory() {
  guard(
    process.platform === 'win32' && process.env.LOCALAPPDATA,
    'REDIS_PLATFORM — use the prepared Windows profile.',
  );
  const folder = join(process.env.LOCALAPPDATA, 'InventoryInc', 'redis-8.12.2');
  const entries = await readdir(folder, { withFileTypes: true });
  guard(
    entries.length === Object.keys(files).length &&
      entries.every((f) => f.isFile() && Object.hasOwn(files, f.name)),
    'REDIS_CONTENTS — unexpected portable runtime files. Verify the original archive.',
  );
  for (const [name, expected] of Object.entries(files)) {
    const hash = createHash('sha256')
      .update(await readFile(join(folder, name)))
      .digest('hex');
    guard(hash === expected, 'REDIS_DIGEST — binary verification failed. Do not run this copy.');
  }
  return folder;
}

async function freePort() {
  const socket = createServer();
  socket.listen(0, host);
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

async function probe(port, password) {
  const socket = { host, port, reconnectStrategy: false, connectTimeout: 2000 };
  const anonymous = createClient({ socket });
  const client = createClient({ socket, password });
  anonymous.on('error', () => {});
  client.on('error', () => {});
  try {
    let denied = false;
    try {
      await anonymous.connect();
      await anonymous.ping();
    } catch (error) {
      denied = String(error.message).includes('NOAUTH');
    }
    guard(denied, 'REDIS_ANONYMOUS — expected authentication enforcement.');
    await client.connect();
    guard((await client.ping()) === 'PONG', 'REDIS_PING — authenticated ping failed.');
    const config = await client.configGet(['bind', 'protected-mode', 'save', 'appendonly']);
    guard(
      config.bind === host &&
        config['protected-mode'] === 'yes' &&
        config.save === '' &&
        config.appendonly === 'no',
      'REDIS_CONFIG — loopback, protection or persistence mismatch.',
    );
    guard(
      /^redis_version:8\.12\.2\r?$/m.test(await client.info('server')),
      'REDIS_VERSION — unexpected server version.',
    );
  } finally {
    if (client.isOpen) client.destroy();
    if (anonymous.isOpen) anonymous.destroy();
  }
}

export async function startRedis() {
  const folder = await checkedRead(
    'REDIS_FILES — prepare the verified portable runtime first.',
    verifiedDirectory,
  );
  const port = await freePort();
  const password = randomBytes(32).toString('hex');
  const child = spawn(join(folder, 'redis-server.exe'), ['-'], {
    cwd: folder,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      SystemRoot: process.env.SystemRoot,
      PATH: join(process.env.SystemRoot, 'System32'),
      TEMP: process.env.TEMP,
      TMP: process.env.TEMP,
    },
  });
  let listening = false;
  let failed = false;
  child.on('error', () => {
    failed = true;
  });
  const ended = new Promise((resolve) => child.once('close', resolve));
  const close = async () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
    await ended;
  };
  child.stdout.on('data', (data) => {
    if (String(data).includes('Ready to accept connections')) listening = true;
  });
  child.stderr.resume();
  child.stdin.on('error', () => {
    failed = true;
  });
  child.stdin.end(
    [
      'bind ' + host,
      'port ' + port,
      'requirepass ' + password,
      'protected-mode yes',
      'save ""',
      'appendonly no',
      '',
    ].join('\n'),
  );
  try {
    for (let i = 0; i < 100 && !listening && !failed && child.exitCode === null; i++)
      await wait(100);
    guard(
      listening && !failed && child.exitCode === null,
      'REDIS_START — local child failed to bind. Check runtime files and loopback availability.',
    );
    await checkedRead('REDIS_PROBE — failed to verify the authenticated child.', () =>
      probe(port, password),
    );
    return { url: 'redis://:' + password + '@' + host + ':' + port, close, ended };
  } catch (error) {
    await close();
    throw error;
  }
}
