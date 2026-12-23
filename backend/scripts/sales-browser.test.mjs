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
import { draftRights } from '@ims/shared';
import { Item } from '../src/modules/inventory/items/model.ts';
import { draftCollection, draftValidator, draftIndexes } from '../src/modules/sales/model.ts';
import { createCustomer } from '../src/modules/customers/service.ts';
import { User } from '../src/modules/users/model.ts';
import { Role } from '../src/modules/roles/model.ts';
import { hashPassword } from '../src/modules/users/service.ts';
import {
  customerCollection,
  customerIndexes,
  customerValidator,
} from '../src/modules/customers/model.ts';

test('draft sales through the built application on an authenticated fixture', async (t) => {
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  const key = () => randomBytes(32).toString('hex');
  const dbName = 'test_sales_' + randomUUID();
  const user = 'fixture_sales';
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
    await db.createCollection(draftCollection().collectionName, { validator: draftValidator });
    await draftCollection().createIndexes(draftIndexes);
    await Item.create({
      sku: 'EX-01',
      name: 'Training item',
      baseUnit: 'PCS',
      type: 'TRADING_GOOD',
      unitConversions: [{ unit: 'BOX', baseQuantity: '10' }],
    });
    const role = await Role.create({
      name: 'Example directory operator',
      permissions: ['customers.read', 'inventory.items.read', ...Object.values(draftRights)],
    });
    const email = randomUUID() + '@example.test',
      password = key();
    const operator = await User.create({
      name: 'Fictional operator',
      email,
      passwordHash: await hashPassword(password),
      roleIds: [role._id],
    });
    const { data: customer } = await createCustomer(
      { name: 'Training business', type: 'business', requestId: randomUUID() },
      String(operator._id),
    );
    const host = express();
    const dist = fileURLToPath(new globalThis.URL('../../frontend/dist/', import.meta.url));
    host.use(express.static(dist));
    host.get(['/sales/drafts', '/login'], (_req, res) =>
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
      page.setDefaultTimeout(12000);
      await page.addInitScript(() => {
        globalThis.print = () => {
          globalThis.document.body.dataset.printed = globalThis.document
            .getElementById('draft-sale-print')
            ?.textContent?.includes('DRAFT SALE')
            ? 'yes'
            : 'no';
        };
      });
      const errors = [];
      page.on('pageerror', () => errors.push('exception'));
      await page.goto(origin + '/sales/drafts');
      await page.locator('input[type=email]').fill(email);
      await page.locator('input[type=password]').fill(password);
      await activate('Sign in');

      await button('Create draft sale').waitFor();
      await fits();
      await activate('Create draft sale');
      const find = async (label, term) => {
        const search = page.getByLabel(label, { exact: true });
        await search.fill(term);
        await search.press('Enter');
      };
      await find('Search customers', 'Training');
      await activate(customer.name + ' · ' + customer.customerNo);
      await activate('Add item');
      await find('Search items', 'EX-01');
      await activate('EX-01 · Training item · PCS');
      await page.getByLabel('Selling unit').selectOption('BOX');
      await page.getByLabel('Quantity', { exact: true }).fill('2');
      await page.getByLabel('Price per BOX (KES)').fill('35.25');
      await page.getByText('Line total · KES 70.50', { exact: true }).waitFor();
      await fits();
      await activate('Add item');
      await activate('EX-01 · Training item · PCS');
      const remove = button('Remove line').last();
      if (width < 600) await remove.tap();
      else await remove.press('Enter');
      await activate('Save draft');
      await button('Edit draft').waitFor();
      const record = await draftCollection().findOne({ version: 1 }, { sort: { _id: -1 } });
      assert.equal(record.totalCents, 7050);
      assert.equal(record.lines[0].baseQuantity, '20');
      await fits();
      await activate('Edit draft');
      await page.getByLabel('Price per BOX (KES)').fill('36');
      await page.getByLabel('Reason for price change').fill('Fictional price correction');
      await activate('Save draft');
      await button('View version 1').waitFor();
      await activate('View version 1');
      await button('Latest version').waitFor();
      assert.equal(await button('Edit draft').count(), 0);
      await activate('Latest version');
      await button('Edit draft').waitFor();
      await activate('Print draft');
      await page.waitForFunction(() => globalThis.document.body.dataset.printed === 'yes');
      const download = page.waitForEvent('download');
      await activate('Export Excel');
      const file = await download;
      assert.equal(file.suggestedFilename(), record.number + '-draft-v2.xlsx');
      assert.equal(await file.failure(), null);
      await activate('Back to drafts');
      await find('Search drafts', record.number);
      await activate('View ' + record.number);
      await button('View version 1').waitFor();
      await fits();
      assert.deepEqual(errors, []);
      await page.close();
      t.diagnostic('Draft sales, history, print and spreadsheet passed at ' + width);
    }
    assert.equal(await draftCollection().countDocuments(), 6);
    for (const action of [
      'sale_draft.create',
      'sale_draft.edit',
      'sale_draft.print',
      'sale_draft.export',
    ])
      assert.equal(await db.collection('audit_logs').countDocuments({ action }), 3);
    for (const name of [
      'stock_movements',
      'cost_layers',
      'stock_balances',
      'stock_reservations',
      'sales_orders',
      'invoices',
      'payments',
      'customer_balances',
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
