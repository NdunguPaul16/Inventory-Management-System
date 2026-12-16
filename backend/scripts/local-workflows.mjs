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
export async function rehearseBrowser(origin, owner, report) {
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
      if (width < 600) await page.keyboard.press('Escape');
      await fits();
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
