import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, unlink } from 'node:fs/promises';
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

export async function registerStop(request) {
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
  server.listen(pipe(id));
  await once(server, 'listening');
  try {
    await writeFile(marker(), id, { flag: 'wx' });
  } catch (error) {
    server.close();
    throw error;
  }
  return async () => {
    server.close();
    if ((await readFile(marker(), 'utf8')) === id) await unlink(marker());
  };
}

export async function requestStop() {
  const id = await readFile(marker(), 'utf8');
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid session');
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
