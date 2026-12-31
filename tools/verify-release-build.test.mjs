// Run after npm run build. Inspect only existing outputs and never import or run them.
import assert from 'node:assert/strict';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const marker =
  /client-ip-diagnostic|staging-login-identity|reconcile-stock-staging|Brass cabinet handles|PurchaseUnitDesign|PurchasingWalkthrough|Sample Hardware Co|test_number_claims|fixture\.reserved|rehearseOrderStorage|fixture_runner|\/decision\/:action/i;

function check(path, contents) {
  if (
    /(^|\/)(staging|tests?|__tests__|fixtures?|\.env(?:\.[^/]*)?)(\/|$)|\.(test|spec)\./i.test(
      path,
    ) ||
    marker.test(path) ||
    marker.test(contents)
  ) {
    throw new Error('Unexpected test, staging or local-only content in build');
  }
}

function inspect(workspace, entries) {
  const output = join(root, workspace, 'dist');
  assert.ok(lstatSync(output).isDirectory());
  const files = new Set();
  function walk(dir, base) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const path = base + item.name;
      const file = join(dir, item.name);
      assert.ok(!item.isSymbolicLink(), 'Build links are not allowed');
      check(path, '');
      if (item.isDirectory()) walk(file, path + '/');
      else {
        assert.ok(item.isFile(), 'Unexpected build artifact type');
        if (/\.(?:[cm]?js|map|json|html|css|svg|ts)$/i.test(path))
          check(path, readFileSync(file, 'utf8'));
        files.add(path);
      }
    }
  }
  walk(output, '');
  for (const entry of entries) assert.ok(files.has(entry), 'Missing required build entry ' + entry);
  return files.size;
}

test('rejects stale diagnostics and test fixtures even when embedded in a bundle', () => {
  for (const path of [
    'staging/old.js',
    'jobs/reconcile-stock-staging.js',
    'modules/sample.test.js',
    'test/design/units.html',
    '.env.local',
  ]) {
    assert.throws(() => check(path, ''), /Unexpected test/);
  }
  for (const text of [
    'client-ip-diagnostic',
    'Brass cabinet handles',
    'Sample Hardware Co',
    'PurchasingWalkthrough',
    'test_number_claims',
    'rehearseOrderStorage',
    'fixture_runner',
    '/decision/:action',
  ]) {
    assert.throws(() => check('assets/main.js', text), /Unexpected test/);
  }
  check('purchase-preview.js', 'previewPurchaseQuantity');
});

for (const [workspace, entries] of Object.entries({
  backend: ['index.js', 'app.js', 'jobs/reconcile-stock.js'],
  shared: ['index.js', 'index.d.ts'],
  frontend: ['index.html'],
})) {
  test(
    workspace + ' contains its required entries and no known staging or fixture markers',
    (t) => {
      t.diagnostic(String(inspect(workspace, entries)) + ' files examined');
    },
  );
}
