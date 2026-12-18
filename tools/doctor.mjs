import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function runDoctor({
  base = root,
  env = process.env,
  output = (line) => process.stdout.write(`${line}\n`),
  git = true,
  execute = execFileSync,
  nodeVersion = process.versions.node,
  resolve = (name, dir) => createRequire(path.join(base, dir, 'package.json')).resolve(name),
} = {}) {
  let failed = false;
  let devWarnings = false;
  const show = (level, message) => {
    if (level === 'FAIL') failed = true;
    output(`${level} ${message}`);
  };
  const pkg = JSON.parse(readFileSync(path.join(base, 'package.json'), 'utf8'));
  const actual = nodeVersion.split('.').map(Number);
  const minimum = (pkg.engines?.node?.match(/(\d+)\.(\d+)\.(\d+)/) ?? []).slice(1).map(Number);
  const supported =
    minimum.length !== 3 ||
    actual[0] > minimum[0] ||
    (actual[0] === minimum[0] &&
      (actual[1] > minimum[1] || (actual[1] === minimum[1] && actual[2] >= minimum[2])));
  show(
    supported ? 'PASS' : 'FAIL',
    `Node.js: ${nodeVersion} (required ${pkg.engines?.node ?? 'unspecified'})${supported ? '' : ' — install a supported Node.js release'}`,
  );
  const npmVersion = (() => {
    try {
      return process.platform === 'win32'
        ? execute('cmd.exe', ['/d', '/s', '/c', 'npm.cmd --version'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
          }).trim()
        : execute('npm', ['--version'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
          }).trim();
    } catch {
      return null;
    }
  })();
  show(
    npmVersion ? 'PASS' : 'WARN',
    `npm: ${npmVersion ?? 'not available'}${npmVersion ? '' : ' — install npm with Node.js'}`,
  );
  for (const item of [
    'package-lock.json',
    '.env.example',
    'shared/package.json',
    'backend/package.json',
    'frontend/package.json',
    'node_modules',
  ]) {
    const present = existsSync(path.join(base, item));
    const level = present ? 'PASS' : item === 'node_modules' ? 'WARN' : 'FAIL';
    if (level === 'WARN') devWarnings = true;
    show(
      level,
      `${item}: ${present ? 'present' : 'missing'}${present ? '' : item === 'node_modules' ? ' — run npm ci in this worktree' : ' — restore the required repository file'}`,
    );
  }
  if (
    !Array.isArray(pkg.workspaces) ||
    !['shared', 'backend', 'frontend'].every((w) => pkg.workspaces.includes(w))
  )
    show(
      'FAIL',
      'Workspaces: expected shared, backend and frontend — restore the workspace entries',
    );
  else show('PASS', 'Workspaces: shared, backend and frontend configured');
  try {
    const lock = JSON.parse(readFileSync(path.join(base, 'package-lock.json'), 'utf8'));
    const lockDeps = lock.packages?.['']?.dependencies ?? {};
    const lockDev = lock.packages?.['']?.devDependencies ?? {};
    const consistent =
      lock.lockfileVersion >= 2 &&
      lockDeps.zod === pkg.dependencies?.zod &&
      lockDev.typescript === pkg.devDependencies?.typescript;
    if (!consistent) devWarnings = true;
    show(
      consistent ? 'PASS' : 'WARN',
      `Package lock: ${consistent ? 'root dependencies match package.json' : 'lockfile may be stale — review with npm install --package-lock-only'}`,
    );
  } catch {
    show('FAIL', 'Package lock: unreadable or invalid — regenerate it from the reviewed manifests');
  }

  for (const name of ['read-excel-file/browser', 'fflate', 'typescript']) {
    try {
      resolve(name, name === 'typescript' ? '' : 'frontend');
      show('PASS', `Dependency ${name}: resolves in this worktree`);
    } catch {
      devWarnings = true;
      show('FAIL', `Dependency ${name}: missing or unresolved — run npm ci in this worktree`);
    }
  }
  try {
    const resolved = resolve('@ims/shared', 'backend');
    const real = path.resolve(realpathSync(resolved));
    const expected = path.resolve(realpathSync(path.join(base, 'shared')));
    if (!real.startsWith(expected)) devWarnings = true;
    show(
      real.startsWith(expected) ? 'PASS' : 'FAIL',
      `@ims/shared: ${real.startsWith(expected) ? 'resolves to this worktree' : 'resolves outside this worktree'}${real.startsWith(expected) ? '' : ' — fix the workspace link and rebuild shared'}`,
    );
    if (!existsSync(path.join(base, 'shared/dist/index.d.ts'))) devWarnings = true;
    show(
      existsSync(path.join(base, 'shared/dist/index.d.ts')) ? 'PASS' : 'WARN',
      `shared build: ${existsSync(path.join(base, 'shared/dist/index.d.ts')) ? 'artifacts present' : 'artifacts absent — run npm run build:shared'}`,
    );
  } catch {
    show(
      'FAIL',
      '@ims/shared: package cannot be resolved — install worktree dependencies and build shared',
    );
  }
  const envFile = path.join(base, '.env');
  const envPresent = existsSync(envFile);
  const fileEntries = envPresent
    ? readFileSync(envFile, 'utf8')
        .split(/\r?\n/)
        .map((line) => line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/))
        .filter(Boolean)
    : [];
  const safeFileValue = (key) =>
    fileEntries.find((entry) => entry[1] === key)?.[2]?.replace(/^['"]|['"]$/g, '');
  const hasValue = (key) => Boolean(env[key]?.trim() || safeFileValue(key)?.trim());
  if (!envPresent) devWarnings = true;
  show(
    envPresent ? 'PASS' : 'WARN',
    `.env: ${envPresent ? 'present (key names only are inspected)' : 'not present; offline build/test readiness may still be available'}`,
  );
  const dbName = env.MONGODB_DB_NAME ?? safeFileValue('MONGODB_DB_NAME');
  const target = !dbName
    ? 'not configured'
    : dbName === 'ims_staging'
      ? 'staging by database name'
      : dbName === 'ims'
        ? 'production-named database'
        : 'nonstandard database name';
  const unsafeDb = dbName === 'ims';
  if (unsafeDb) devWarnings = true;
  show(
    unsafeDb ? 'WARN' : 'PASS',
    `Database target: ${target}; connection strings are never displayed`,
  );
  if (pkg.scripts?.['categories:check']) {
    const present =
      existsSync(path.join(base, 'backend/scripts/category-local.mjs')) &&
      existsSync(path.join(base, 'backend/src/modules/inventory/categories/readiness.ts'));
    show(
      present ? 'PASS' : 'FAIL',
      present
        ? 'Category preflight present. Database state is unverified offline. Use npm run categories:check privately before upgrade.'
        : 'Category preflight files missing.',
    );
  }
  const runtimeMissing = [
    'AUTH_ACCESS_TOKEN_SECRET',
    'AUTH_REFRESH_TOKEN_SECRET',
    'MONGODB_URI',
    'MONGODB_DB_NAME',
  ].filter((key) => !hasValue(key));
  const runtimeReady = runtimeMissing.length === 0 && !unsafeDb;
  show(
    runtimeReady ? 'PASS' : 'WARN',
    runtimeReady
      ? 'API runtime configuration: required key names present; values were not validated and no service was started'
      : `API runtime configuration: not verified; ${runtimeMissing.length ? `missing ${runtimeMissing.join(', ')}` : 'database target/URI is not configured safely'}. For the guarded Windows runtime use npm run dev:check without a .env file.`,
  );
  if (git) {
    try {
      const branch = execute('git', ['-C', base, 'branch', '--show-current'], {
        encoding: 'utf8',
      }).trim();
      const worktree = execute('git', ['-C', base, 'rev-parse', '--show-toplevel'], {
        encoding: 'utf8',
      }).trim();
      const dirty = execute('git', ['-C', base, 'status', '--porcelain'], {
        encoding: 'utf8',
      }).trim();
      show('PASS', `Git: branch ${branch || '(detached)'}; worktree ${worktree}`);
      show(
        dirty ? 'WARN' : 'PASS',
        `Git status: ${dirty ? 'local changes present (informational)' : 'clean'}`,
      );
      try {
        const upstream = execute(
          'git',
          ['-C', base, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
        ).trim();
        show('PASS', `Upstream: ${upstream}`);
      } catch {
        show('SKIP', 'Upstream: no tracking branch configured');
      }
    } catch {
      show('SKIP', 'Git: repository state unavailable');
    }
  }
  const productionMode = (env.NODE_ENV ?? safeFileValue('NODE_ENV')) === 'production';
  show(
    productionMode ? 'WARN' : 'PASS',
    `NODE_ENV: ${productionMode ? 'production mode configured; verify this is intentional for this local task' : 'not set to production'}`,
  );
  show(
    failed ? 'FAIL' : devWarnings ? 'WARN' : 'PASS',
    `Development readiness: ${failed ? 'blocking issues remain' : devWarnings ? 'offline checks can run; review warnings before starting the API' : 'dependency and workspace checks passed'}`,
  );
  return failed ? 1 : 0;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
)
  process.exitCode = runDoctor();
