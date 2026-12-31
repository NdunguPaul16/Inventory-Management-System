// Local diagnostics only. Send no session headers, credentials or stop signals.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export function stamp() {
  try {
    const git = (...args) =>
      execFileSync('git', args, {
        cwd: new globalThis.URL('../../', import.meta.url),
        timeout: 5000,
        windowsHide: true,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    const revision = git('rev-parse', 'HEAD');
    if (!/^[a-f0-9]{40}$/.test(revision)) return;
    return {
      revision,
      checkout: createHash('sha256')
        .update(import.meta.url)
        .digest('hex')
        .slice(0, 20),
      state: git('status', '--porcelain') ? 'modified' : 'clean',
    };
  } catch {
    return undefined;
  }
}

export async function inspectRuntime(webPort = 5173, apiPort = 4000, expected = stamp()) {
  const read = async (port, path) => {
    try {
      if (!Number.isInteger(port) || port < 1 || port > 65535) return 'invalid port';
      const r = await globalThis.fetch('http://127.0.0.1:' + port + path, {
        redirect: 'error',
        signal: globalThis.AbortSignal.timeout(5000),
        cache: 'no-store',
      });
      if (!r.ok) return 'HTTP ' + r.status;
      if (path === '/')
        return (await r.text()).includes('src="/src/main.tsx"') ? 'ready' : 'wrong entry';
      const { data } = await r.json();
      if (
        data?.status !== 'ok' ||
        data.app?.environment !== 'development' ||
        data.db?.status !== 'up' ||
        data.authRateLimit?.status !== 'up'
      )
        return 'degraded';
      if (!expected || !r.headers.has('x-inventory-checkout')) return 'unverified launcher';
      if (r.headers.get('x-inventory-checkout') !== expected.checkout) return 'other worktree';
      if (r.headers.get('x-inventory-revision') !== expected.revision) return 'different revision';
      if (expected.state !== 'clean' || r.headers.get('x-inventory-state') !== 'clean')
        return 'modified checkout';
      return r.headers.get('x-inventory-serving') === 'yes' ? 'ready' : 'health only';
    } catch (error) {
      return error.cause?.code === 'ECONNREFUSED' ? 'closed' : 'unverified';
    }
  };
  const [entry, proxy, api] = await Promise.all([
    read(webPort, '/'),
    read(webPort, '/api/v1/health'),
    read(apiPort, '/api/v1/health'),
  ]);
  return { entry, proxy, api };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const expected = stamp();
  const result = await inspectRuntime(5173, 4000, expected);
  const ready = Object.values(result).every((state) => state === 'ready');
  process.stdout.write(
    (ready ? 'PASS ' : 'CHECK ') +
      (expected?.revision.slice(0, 7) ?? 'unknown') +
      ' ' +
      JSON.stringify(result) +
      '\n',
  );
  if (!ready) {
    process.exitCode = 2;
    process.stdout.write(
      'dev:check exits after probing. Keep dev:local open for normal use. For a mismatch, check the owning terminal before restarting. Demo ports are separate.\n',
    );
  }
}
