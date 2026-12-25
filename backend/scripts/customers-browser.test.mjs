// Run separately with the built frontend and the operator's existing Playwright Core runner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createTestApp } from '../test/helpers.ts';
import { User } from '../src/modules/users/model.ts';
import { Role } from '../src/modules/roles/model.ts';
import { hashPassword } from '../src/modules/users/service.ts';
import {
  customerCollection,
  customerIndexes,
  customerValidator,
} from '../src/modules/customers/model.ts';

test('customer handoff through the built application on an authenticated fixture', async (t) => {
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  const key = () => randomBytes(32).toString('hex');
  const dbName = 'test_customers_' + randomUUID();
  const user = 'fixture_customer';
  const pass = key();
  const repl = await MongoMemoryReplSet.create({
    replSet: {
      count: 1,
      ip: '127.0.0.1',
      auth: {
        enable: true,
        customRootPwd: key(),
        keyfileContent: key(),
        extraUsers: [
          {
            database: dbName,
            createUser: user,
            pwd: pass,
            roles: [{ role: 'readWrite', db: dbName }],
          },
        ],
      },
    },
  });
  let server, browser;
  try {
    const endpoint = new globalThis.URL(repl.getUri());
    assert.equal(endpoint.hostname, '127.0.0.1');
    assert.ok(Number(endpoint.port) > 0 && !['27017', '27018'].includes(endpoint.port));
    await mongoose.connect(endpoint.href, { dbName, user, pass, authSource: dbName });
    const db = mongoose.connection.db;
    assert.equal(db.databaseName, dbName);
    assert.deepEqual((await db.command({ connectionStatus: 1 })).authInfo.authenticatedUsers, [
      { user, db: dbName },
    ]);
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
    await db.createCollection('customers', { validator: customerValidator });
    await customerCollection().createIndexes(customerIndexes);
    const role = await Role.create({
      name: 'Example directory operator',
      permissions: [
        'customers.read',
        'customers.create',
        'customers.update',
        'customers.deactivate',
      ],
    });
    const email = randomUUID() + '@example.test',
      password = key();
    await User.create({
      name: 'Fictional operator',
      email,
      passwordHash: await hashPassword(password),
      roleIds: [role._id],
    });
    const host = express();
    const dist = fileURLToPath(new globalThis.URL('../../frontend/dist/', import.meta.url));
    host.use(express.static(dist));
    host.get(['/sales/customers', '/login'], (_req, res) =>
      res.sendFile('index.html', { root: dist }),
    );
    host.use(createTestApp());
    server = host.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    for (const width of [1366, 390, 320]) {
      const page = await browser.newPage({
        viewport: { width, height: 800 },
        isMobile: width < 600,
        hasTouch: width < 600,
      });
      await page.route('**/*', (route) =>
        new globalThis.URL(route.request().url()).origin === origin
          ? route.continue()
          : route.abort(),
      );
      const fits = async () =>
        assert.ok(
          await page.evaluate(
            () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
          ),
          'overflow at ' + width,
        );
      const button = (name) => page.getByRole('button', { name, exact: true });
      const activate = async (name) => {
        if (width < 600) await button(name).tap();
        else {
          await button(name).focus();
          await page.keyboard.press('Enter');
        }
      };
      const errors = [];
      page.on('pageerror', () => errors.push('exception'));
      await page.goto(origin + '/sales/customers');
      await page.locator('input[type=email]').fill(email);
      await page.locator('input[type=password]').fill(password);
      await activate('Sign in');
      await button('Create customer').waitFor();
      await fits();
      const name = 'Fictional Market ' + width;
      await activate('Create customer');
      await page.getByLabel('Customer name', { exact: true }).fill(name);
      await page.getByRole('combobox', { name: 'Customer type' }).selectOption('business');
      const contact = page.getByText('Contact details (optional)', { exact: true });
      if (width < 600) await contact.tap();
      else await contact.press('Enter');
      await page.getByLabel('Email', { exact: true }).fill('market' + width + '@example.test');
      await fits();
      await activate('Save customer');
      await page.getByText('Customer saved.', { exact: true }).waitFor();
      await button('Select customer').waitFor();
      await fits();
      await activate('Edit customer');
      await page.getByLabel('Phone', { exact: true }).fill('555010' + width);
      await activate('Save changes');
      await page.getByText('Phone · 555010' + width).waitFor();
      await activate('Deactivate');
      await activate('Confirm deactivation');
      await button('Reactivate').waitFor();
      assert.equal(await button('Select customer').count(), 0);
      await fits();
      await activate('Reactivate');
      await activate('Confirm reactivation');
      await button('Select customer').waitFor();
      await activate('Select customer');
      await page.getByText('Selected customer', { exact: true }).waitFor();
      await fits();
      await activate('Clear selection');
      const search = page.getByLabel('Search customers', { exact: true });
      await search.fill(name);
      await search.press('Enter');
      await button('View ' + name).waitFor();
      await activate('View ' + name);
      await button('Select customer').waitFor();
      await activate('Back to customers');
      await activate('Create customer');
      await page.getByLabel('Customer name', { exact: true }).fill(name);
      await page.getByRole('combobox', { name: 'Customer type' }).selectOption('business');
      await activate('Save customer');
      await page.getByText(/Possible match/).waitFor();
      await fits();
      assert.equal(await button('Save customer').isEnabled(), false);
      const reviewed = page.getByRole('checkbox');
      if (width < 600) await reviewed.tap();
      else await reviewed.press('Space');
      assert.equal(await button('Save customer').isEnabled(), true);
      await activate('Cancel');
      assert.equal(await customerCollection().countDocuments({ name }), 1);
      assert.deepEqual(errors, []);
      await page.close();
      t.diagnostic(
        'Passed create, edit, deactivate, reactivate, review, select, find and duplicate warning at ' +
          width,
      );
    }
    assert.equal(
      await db.collection('audit_logs').countDocuments({ action: 'customer.create' }),
      3,
    );
    for (const action of ['customer.update', 'customer.deactivate', 'customer.activate'])
      assert.equal(await db.collection('audit_logs').countDocuments({ action }), 3);
    for (const name of [
      'stock_movements',
      'cost_layers',
      'stock_balances',
      'invoices',
      'sales_orders',
      'journal_entries',
    ])
      assert.equal(await db.collection(name).countDocuments(), 0);
  } finally {
    await browser?.close();
    server?.close();
    await mongoose.disconnect();
    await repl.stop();
  }
});
