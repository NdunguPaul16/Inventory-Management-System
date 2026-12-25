// Called only by the isolated Windows runtime rehearsal, never by the persistent launcher.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { validateTarget } from './diagnose-local.mjs';

export async function rehearseWorkflows(db, origin, authorization) {
  assert.equal(db.databaseName, 'test_ims_preinit_source');
  await validateTarget(db);
  async function request(path, expected, method = 'GET', body, bearer = authorization) {
    const response = await globalThis.fetch(origin + '/api/v1/' + path, {
      method,
      redirect: 'error',
      headers: { 'content-type': 'application/json', ...(bearer ? { authorization: bearer } : {}) },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, expected, method + ' ' + path);
    return (await response.json()).data;
  }
  const roles = await request('roles', 200);
  const viewer = roles.find((role) => role.name === 'Viewer / Auditor');
  const account = { email: 'viewer@example.test', password: randomBytes(32).toString('hex') };
  const user = await request('users', 201, 'POST', {
    ...account,
    name: 'Fixture Reader',
    roleIds: [viewer.id],
  });
  const login = await request('auth/login', 200, 'POST', account, null);
  const reader = 'Bearer ' + login.accessToken;
  await request('users', 403, 'GET', undefined, reader);
  await request('suppliers', 403, 'GET', undefined, reader);
  await request('users/' + user.id, 200, 'PATCH', { isActive: false });
  await request('auth/me', 401, 'GET', undefined, reader);
  await request('users/' + user.id, 200, 'PATCH', { name: 'Fixture Clerk', isActive: true });

  const input = {
    name: 'Fictional Parts',
    supportedCurrencies: ['KES'],
    kraPin: 'A123456789Z',
    email: 'parts@example.test',
  };
  const supplier = await request('suppliers', 201, 'POST', input);
  await request('suppliers', 409, 'POST', {
    ...input,
    name: 'Another Vendor',
    kraPin: input.kraPin.toLowerCase(),
  });
  const path = 'suppliers/' + supplier.id;
  const edited = await request(path, 200, 'PATCH', { name: 'Fictional Supplies' });
  assert.equal(edited.name, 'Fictional Supplies');
  assert.equal((await request('suppliers?q=Fictional', 200))[0].id, supplier.id);
  for (const isActive of [false, true]) {
    const changed = await request(path, 200, 'PATCH', { isActive });
    assert.equal(changed.isActive, isActive);
  }
  const activity = await request(path + '/activity', 200);
  assert.equal(activity.length, 4);
  const history = await request('audit-logs', 200);
  assert.ok(history.some((row) => row.entityId === supplier.id));
  const output = JSON.stringify([activity, history]);
  for (const sensitive of [
    input.email,
    input.kraPin,
    account.password,
    'passwordHash',
    'tokenHash',
  ])
    assert.ok(!output.includes(sensitive));
}

// Optional browser dependency resolved from a separately provisioned test runner.
export async function rehearseBrowser(db, origin, owner, report) {
  assert.equal(db.databaseName, 'test_ims_preinit_source');
  await validateTarget(db);
  assert.equal(new globalThis.URL(origin).hostname, '127.0.0.1');
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const [width, height] of [
      [1366, 768],
      [390, 844],
    ]) {
      const page = await browser.newPage({
        viewport: { width, height },
        isMobile: width < 600,
        hasTouch: width < 600,
      });
      const errors = [];
      page.on('pageerror', () => errors.push('page error'));
      await page.route('**/*', (route) =>
        new globalThis.URL(route.request().url()).origin === origin
          ? route.continue()
          : route.abort(),
      );
      page.setDefaultTimeout(12000);
      report('Browser ' + width + ' sign-in');
      await page.goto(origin + '/login');
      const fits = async () =>
        assert.ok(
          await page.evaluate(
            () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
          ),
          'viewport ' + width,
        );
      await page.locator('input[type=email]').fill(owner.email);
      await page.locator('input[type=password]').fill(owner.password);
      await fits();
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      const profile = page.getByRole('button', { name: /Profile menu for/ });
      await profile.waitFor();
      await page.getByRole('heading', { name: 'Overview', exact: true }).waitFor();
      if (width < 600) await page.getByRole('button', { name: 'Open menu' }).click();
      const group = page.getByRole('button', { name: 'Inventory', exact: true });
      await group.click();
      assert.equal(await group.getAttribute('aria-expanded'), 'false');
      await group.click();
      await page.getByRole('link', { name: 'Categories', exact: true }).click();
      report('Browser ' + width + ' category creation and keyboard editing');
      const name = 'Demo group ' + width;
      const edit = page.getByRole('button', { name: 'Edit ' + name, exact: true });
      await page.getByRole('button', { name: 'Create category' }).click();
      await page.getByLabel('Category name', { exact: true }).fill(name);
      await page.getByRole('button', { name: 'Save category' }).click();
      await edit.waitFor();
      await edit.press('Enter');
      await page.getByLabel('Description (optional)').fill('For test panels');
      await page.getByRole('button', { name: 'Save category' }).click();
      await page.getByText('For test panels', { exact: true }).first().waitFor();
      await fits();
      await page.goto(origin + '/');
      if (width < 600) {
        await page.getByRole('button', { name: 'Open menu' }).click();
        await page.keyboard.press('Escape');
      }
      await fits();
      report('Browser ' + width + ' disposable item and conversion');
      await page.getByRole('link', { name: /Browse items/ }).click();
      await page.getByRole('button', { name: 'Create item', exact: true }).click();
      const sku = 'TEST-PANEL-' + width;
      await page.getByLabel('SKU', { exact: true }).fill(sku.toLowerCase());
      await page.getByLabel('Name', { exact: true }).fill('Fixture board');
      report('Browser ' + width + ' search for an active assignment');
      await page.getByRole('button', { name: /Category .optional./ }).press('Enter');
      await page.getByLabel('Find a category').fill(name);
      await page.getByRole('button', { name, exact: true }).press('Enter');
      report('Browser ' + width + ' assigned category and adding conversion');
      await page.getByRole('button', { name: 'Add unit conversion' }).click();
      const unit = page.getByRole('combobox', { name: 'Conversion unit 1', exact: true });
      assert.equal(await unit.count(), 1);
      await unit.fill('1 BUNDLE');
      await page.getByLabel('Base quantity 1', { exact: true }).fill('10');
      report('Browser ' + width + ' validating the invalid unit warning');
      await page.getByText(/without a quantity or spaces/).waitFor();
      assert.equal(await page.getByText('1 1 BUNDLE = 10 PCS').count(), 0);
      await unit.fill('BUNDLE');
      report('Browser ' + width + ' checking the corrected preview');
      await page.getByText('1 BUNDLE = 10 PCS', { exact: true }).waitFor();
      report('Browser ' + width + ' purchase unit, partial pack and exact sample');
      await page.getByRole('radio', { name: /Pieces/ }).waitFor();
      const searchUnits = page.getByLabel('Search purchase units');
      await searchUnits.fill('bundles');
      const bundle = page.getByRole('radio', { name: /Bundles/ });
      await bundle.waitFor();
      if (width < 600) await bundle.tap();
      else {
        await searchUnits.press('Tab');
        await page.keyboard.press('Space');
      }
      assert.ok(await bundle.isChecked());
      const example = page.getByLabel('Quantity in BUNDLE');
      await example.fill('0.5');
      await page.getByText(/This item uses whole packs/).waitFor();
      await page.getByLabel('Allow partial packs').check();
      await page.getByText('5 PCS', { exact: true }).waitFor();
      report('Browser ' + width + ' saving fictional item preferences');
      await fits();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      const row = page.getByRole('row').filter({ hasText: sku });
      await row.getByText('Raw material', { exact: true }).waitFor();
      await row.getByText('PCS', { exact: true }).waitFor();
      await fits();
      report('Browser ' + width + ' stored item and checking the assigned label');
      await row.getByText(name, { exact: true }).waitFor();
      await row.getByText('Partial packs allowed', { exact: true }).waitFor();
      await row.getByRole('button', { name: 'Edit Fixture board' }).click();
      assert.ok(await bundle.isChecked());
      assert.ok(await page.getByLabel('Allow partial packs').isChecked());
      assert.equal(await example.inputValue(), '1');
      await page.getByRole('button', { name: 'Remove', exact: true }).click();
      await page.getByText(/The preferred pack .*changed/).waitFor();
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await fits();
      report('Browser ' + width + ' verified saved preference and unsaved sample isolation');
      report('Browser ' + width + ' deactivating the linked category');
      await page.goto(origin + '/inventory/categories');
      await edit.click();
      await page.getByLabel('Active', { exact: true }).uncheck();
      await page.getByRole('button', { name: 'Deactivate category' }).click();
      await page.getByText(/Category deactivated/).waitFor();
      await fits();
      await page.goto(origin + '/inventory/items');
      await page.getByRole('button', { name: /Filter by category/ }).click();
      await page.getByRole('button', { name: name + ' (inactive)', exact: true }).click();
      await row.getByText(name + ' (inactive)', { exact: true }).waitFor();
      await page.goto(origin + '/inventory/categories');
      await edit.click();
      await page.getByLabel('Active', { exact: true }).check();
      await page.getByRole('button', { name: 'Activate category' }).click();
      await page.getByText('Category activated.', { exact: true }).waitFor();
      report('Browser ' + width + ' checking the category audit row');
      await page.goto(origin + '/audit?action=category.deactivate');
      const event = page.getByRole('row').filter({ hasText: 'category.deactivate' }).first();
      await event.getByText('Category deactivated', { exact: true }).waitFor();
      await event.getByRole('cell', { name: /^Category\s+\u00b7\s+[a-f0-9]{24}$/i }).waitFor();
      report(
        'Browser ' +
          width +
          ' verified category assignment, retirement, filter, reactivation and audit',
      );
      await page.goto(origin + '/audit?action=item.create');
      const historyRow = page.getByRole('row').filter({ hasText: 'item.create' }).first();
      await historyRow.getByText('Item created', { exact: true }).waitFor();
      assert.equal(await historyRow.getByText('[redacted]', { exact: false }).count(), 0);
      await page.goto(origin + '/inventory/balances');
      await page.getByText('No stock balances yet.', { exact: true }).waitFor();
      await page.goto(origin + '/');
      await page.getByRole('button', { name: 'Check stock setup' }).click();
      await page.getByText('Active item found', { exact: true }).waitFor();
      await fits();
      report('Browser ' + width + ' verified item, audit label, setup and empty balances');
      report('Browser ' + width + ' refresh and supplier search');
      await page.getByRole('link', { name: /Find suppliers/ }).click();
      await page.waitForURL('**/purchasing/suppliers');
      await page.reload();
      await page.getByLabel('Search suppliers').fill('Fictional');
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await page.getByText('Fictional Supplies', { exact: true }).first().waitFor();
      await fits();
      await profile.click();
      await page.getByRole('menuitem', { name: 'Sign out' }).click();
      await page.waitForURL('**/login');
      assert.equal(errors.length, 0);
      await page.close();
      report('Browser ' + width + ' signed out');
    }
  } finally {
    await browser.close();
  }
}
