import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runDoctor } from './doctor.mjs';

function fixture() {
  const base = mkdtempSync(path.join(os.tmpdir(), 'ims-doctor-'));
  writeFileSync(
    path.join(base, 'package.json'),
    JSON.stringify({
      engines: { node: '>=22.12.0' },
      workspaces: ['shared', 'backend', 'frontend'],
    }),
  );
  for (const file of [
    'package-lock.json',
    'shared/package.json',
    'backend/package.json',
    'frontend/package.json',
    '.env.example',
  ]) {
    const target = path.join(base, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, '{}');
  }
  mkdirSync(path.join(base, 'shared/dist'), { recursive: true });
  writeFileSync(path.join(base, 'shared/dist/index.js'), '');
  mkdirSync(path.join(base, 'node_modules'), { recursive: true });
  return base;
}
function run(base, options = {}) {
  const lines = [];
  const code = runDoctor({
    base,
    output: (line) => lines.push(line),
    git: false,
    execute: () => '11.0.0',
    resolve: (name) => {
      if (options.missing?.includes(name)) throw new Error('missing');
      if (name === '@ims/shared')
        return options.wrong
          ? 'C:/other/shared/dist/index.js'
          : path.join(base, 'shared/dist/index.js');
      return path.join(base, 'node_modules', name, 'index.js');
    },
    ...options,
  });
  return { code, text: lines.join('\n') };
}
test('healthy fixture passes despite informational local worktree status', () => {
  const base = fixture();
  try {
    const r = run(base);
    assert.equal(r.code, 0);
    assert.match(r.text, /PASS @ims\/shared/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
test('missing dependencies fail with corrective command', () => {
  const base = fixture();
  try {
    const r = run(base, { missing: ['fflate'] });
    assert.equal(r.code, 1);
    assert.match(r.text, /npm ci in this worktree/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
test('cross-worktree shared resolution fails', () => {
  const base = fixture();
  const other = path.join(base, 'other/shared/dist');
  mkdirSync(other, { recursive: true });
  writeFileSync(path.join(other, 'index.js'), '');
  try {
    const r = run(base, {
      wrong: true,
      resolve: (name) =>
        name === '@ims/shared'
          ? path.join(other, 'index.js')
          : path.join(base, 'node_modules', name, 'index.js'),
    });
    assert.equal(r.code, 1);
    assert.match(r.text, /resolves outside this worktree/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
test('missing local configuration warns and secrets are never printed', () => {
  const base = fixture();
  try {
    const secret = 'mongodb://user:private-secret@prod.example/ims';
    const r = run(base, { env: { MONGODB_URI: secret, MONGODB_DB_NAME: 'ims' } });
    assert.equal(r.code, 0);
    assert.match(r.text, /WARN \.env/);
    assert.doesNotMatch(r.text, /private-secret|mongodb:\/\//);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
