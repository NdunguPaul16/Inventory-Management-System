import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, writeFile, unlink } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { once } from 'node:events';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

// A stop request goes to the foreground owner of this worktree. No process lookup or PID signals.
const scope = createHash('sha256')
  .update(import.meta.url)
  .digest('hex')
  .slice(0, 20);
const marker = () => join(process.env.LOCALAPPDATA, 'InventoryInc', 'session-' + scope);
const pipe = (id) => '\\\\.\\pipe\\inventory-' + scope + '-' + id;

async function owner(path) {
  const file = await lstat(path);
  if (!file.isFile() || file.size !== 36 || file.nlink !== 1)
    throw new Error('Invalid session marker');
  const id = await readFile(path, 'utf8');
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))
    throw new Error('Invalid session');
  return id;
}

// Called only while holding the exclusive worktree pipe. A legacy launcher may
// still own a UUID pipe. Probe without sending any stop token.
async function recover(path) {
  let prior;
  try {
    prior = await owner(path);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  const probe = createConnection(pipe(prior));
  try {
    probe.setTimeout(3000, () => probe.destroy(new Error('Uncertain session')));
    await once(probe, 'connect');
    throw new Error('Existing session');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  } finally {
    probe.destroy();
  }
  if ((await owner(path)) !== prior) throw new Error('Session changed');
  await unlink(path);
}

export async function registerStop(request) {
  const path = marker();
  const lock = createServer((socket) => socket.destroy());
  lock.listen(
    pipe('owner-' + createHash('sha256').update(path.toLowerCase()).digest('hex').slice(0, 20)),
  );
  await once(lock, 'listening');
  const id = randomUUID();
  const server = createServer((socket) => {
    socket.on('error', () => socket.destroy());
    socket.setTimeout(3000, () => socket.destroy());
    socket.once('data', (data) => {
      if (data.toString() !== id) return socket.destroy();
      socket.end('accepted');
      request();
    });
  });
  try {
    await recover(path);
    server.listen(pipe(id));
    await once(server, 'listening');
    await writeFile(path, id, { flag: 'wx' });
  } catch (error) {
    if (server.listening) server.close();
    lock.close();
    throw error;
  }
  let closed = false;
  return async () => {
    if (closed) return;
    closed = true;
    try {
      if ((await owner(path)) === id) await unlink(path);
    } finally {
      server.close();
      lock.close();
    }
  };
}

export async function requestStop() {
  const id = await owner(marker());
  const socket = createConnection(pipe(id));
  try {
    socket.setTimeout(3000, () => socket.destroy(new Error('timeout')));
    await once(socket, 'connect');
    socket.write(id);
    const [reply] = await Promise.race([once(socket, 'data'), once(socket, 'end')]);
    if (reply?.toString() !== 'accepted') throw new Error('Unrecognized session');
  } finally {
    socket.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await requestStop();
    process.stdout.write(
      'Inventory accepted shutdown. Check the foreground terminal for completion.\n',
    );
  } catch {
    process.stderr.write(
      'No responding Inventory session for this worktree. No process was targeted by PID.\n',
    );
    process.exitCode = 1;
  }
}
