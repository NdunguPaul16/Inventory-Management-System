// Run separately with the built frontend and the operator's existing Playwright Core runner.
import { readFile } from 'node:fs/promises';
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
import {
  pricingCollection,
  pricingIndexes,
  pricingValidator,
} from '../src/modules/pricing/model.ts';
import { pricedDraftValidator } from '../src/modules/sales/model.ts';
import { pricingRights, draftRights } from '@ims/shared';
import { Location } from '../src/modules/inventory/locations/model.ts';
import { StockBalance } from '../src/modules/inventory/engine/models.ts';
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

for (const priced of [false, true])
  test(
    (priced ? 'Selling prices and overrides' : 'Manual draft sales') +
      ' through the built application on an authenticated fixture',
    async (t) => {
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
        if (priced) {
          await db.createCollection(pricingCollection().collectionName, {
            validator: pricingValidator,
          });
          await pricingCollection().createIndexes(pricingIndexes);
        }
        await db.createCollection(draftCollection().collectionName, {
          validator: priced ? pricedDraftValidator : draftValidator,
        });
        await draftCollection().createIndexes(draftIndexes);
        const item = await Item.create({
          sku: 'EX-01',
          name: 'Training item',
          baseUnit: 'PCS',
          type: 'TRADING_GOOD',
          unitConversions: [{ unit: 'BOX', baseQuantity: '10' }],
        });
        const role = await Role.create({
          name: 'Example directory operator',
          permissions: [
            'customers.read',
            'inventory.items.read',
            ...Object.values(draftRights),
            ...(priced ? [...Object.values(pricingRights), 'inventory.balances.read'] : []),
          ],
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
        host.get(
          ['/sales/drafts', '/sales/price-lists', '/login', '/inventory/balances'],
          (_req, res) => res.sendFile('index.html', { root: dist }),
        );
        const sites = [];
        if (priced)
          for (const code of ['NORTH', 'SOUTH']) {
            const site = await Location.create({
              code,
              name: code + ' sample store',
              type: 'WAREHOUSE',
            });
            sites.push(String(site._id));
          }
        host.use(
          createTestApp(undefined, (id) => (id === String(operator._id) ? sites : undefined)),
        );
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
          if (priced) {
            await page.goto(origin + '/sales/price-lists');
            await activate('New price list');
            await page.getByLabel('List name').fill('Retail ' + width);
            await activate('Save price list');
            await page.getByText(/Saved a new version/).waitFor();
            await fits();
            if (width === 1366) {
              await activate('Edit');
              await page.getByLabel('List type').selectOption('Wholesale');
              await page.getByLabel('List name').fill('Trade rates');
              await activate('Save price list');
              await page.getByText('Trade rates · Wholesale', { exact: true }).waitFor();
              await activate('Retire');
              await activate('Confirm retire');
              await activate('Activate');
              await activate('Confirm activate');
              await page.getByText(/Active · Version 4/).waitFor();
              await activate('History');
              await page.getByText(/Retired · Version 3/).waitFor();
              await activate('Back to prices');
              await activate('Assign customer');
              await activate('Choose customer');
              await activate(customer.name + ' · ' + customer.customerNo);
              await activate('Choose price list');
              await activate('Trade rates · Wholesale');
              await activate('Save customer assignment');
              await page.getByText(/Customer assignment · Active/).waitFor();
              await activate('New selling price');
              await activate('Choose item');
              await activate('EX-01 · Training item · PCS');
              await page.getByLabel('Selling unit').selectOption('BOX');
              await page.getByLabel('Applies to').selectOption('list');
              await activate('Choose price list');
              await activate('Trade rates · Wholesale');
              await page.getByLabel('Price in KES').fill('35.25');
              await activate('Save selling price');
              await page.getByText(/KES 35.25 per BOX/).waitFor();
            } else {
              await activate('New selling price');
              await activate('Choose item');
              await activate('EX-01 · Training item · PCS');
              await fits();
              await activate('Cancel');
            }
            await page.goto(origin + '/sales/drafts');
          }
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
          if (priced) await page.getByText(/Suggested KES 35.25/).waitFor();
          else await page.getByLabel('Price per BOX (KES)').fill('35.25');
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
          if (priced) assert.equal(record.pricing[0].source, 'list');
          assert.equal(record.totalCents, 7050);
          assert.equal(record.lines[0].baseQuantity, '20');
          await fits();
          await activate('Edit draft');
          if (priced) await page.getByText(/Suggested KES 35.25/).waitFor();
          await page.getByLabel('Price per BOX (KES)').fill('36');
          if (priced) await page.getByLabel('Override reason').fill('Fictional override');
          await page.getByLabel('Reason for price change').fill('Fictional price correction');
          await activate('Save draft');
          await button('View version 1').waitFor();
          if (priced) {
            const select = page.getByLabel('Fulfillment warehouse');
            await select.waitFor();
            assert.equal(await select.inputValue(), '');
            if (width === 1366) {
              await select.focus();
              await page.keyboard.press('ArrowDown');
              await page.keyboard.press('Enter');
            } else await select.selectOption(sites[0]);
            assert.equal(await select.inputValue(), sites[0]);
            await activate('Check available stock');
            await page.getByText(/Need 20 PCS · Available 0 PCS/).waitFor();
            await fits();
            await select.selectOption(sites[1]);
            assert.equal(await page.getByText(/Need 20 PCS/).count(), 0);
            t.diagnostic('Warehouse selection, short stock and changing site passed at ' + width);
            await activate('Check readiness');
            await page.getByText('Pricing · approval required').waitFor();
            await fits();
          }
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
          const { unzipSync, strFromU8 } = createRequire(
            new globalThis.URL('../../frontend/package.json', import.meta.url),
          )('fflate');
          const files = unzipSync(await readFile(await file.path()));
          assert.deepEqual(
            Object.keys(files).filter((name) => name.startsWith('xl/worksheets/')),
            ['xl/worksheets/sheet1.xml'],
          );
          const xml = strFromU8(files['xl/worksheets/sheet1.xml']);
          assert.deepEqual(xml.match(/<f>[^<]*<\/f>/g), [
            '<f>D7*E7</f>',
            '<f>D7*H7</f>',
            '<f>SUM(I7:I7)</f>',
          ]);
          assert.ok(
            xml.includes('DRAFT SALE') &&
              xml.includes('Tax unassessed') &&
              xml.includes('r="M8" s="3"><v>72.00</v>'),
          );
          // The Excel pageMargins tag controls print layout. Scan its attributes and all cell content.
          assert.doesNotMatch(
            xml.replaceAll('<pageMargins ', '<'),
            /fifo|cost|margin|override|profit|Trade rates|Fictional|requestDigest|originalCents/i,
          );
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
          ...(priced ? ['pricing.override'] : []),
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
        if (priced) {
          // After proving drafts had no side effects, seed a synthetic read-only balance.
          const location = await Location.create({
            code: 'FICTIONAL',
            name: 'Sample store',
            type: 'WAREHOUSE',
          });
          sites.push(String(location._id));
          const record = await StockBalance.create({
            itemId: item._id,
            locationId: location._id,
            onHand: '2',
            value: 10420,
          });
          for (const width of [1366, 390, 320]) {
            await Role.updateOne(
              { _id: role._id },
              {
                $set: {
                  permissions: [
                    'inventory.balances.read',
                    'inventory.balances.export',
                    'inventory.valuation.read',
                  ],
                },
              },
            );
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
            page.setDefaultTimeout(12000);
            await page.goto(origin + '/inventory/balances');
            await page.locator('input[type=email]').fill(email);
            await page.locator('input[type=password]').fill(password);
            await page.getByRole('button', { name: 'Sign in' }).press('Enter');
            await page.getByRole('cell', { name: /104\.20/ }).waitFor();
            await Role.updateOne(
              { _id: role._id },
              { $pull: { permissions: 'inventory.valuation.read' } },
            );
            const download = page.waitForEvent('download');
            await page.getByRole('button', { name: 'Export this page to Excel' }).press('Enter');
            const file = await download;
            const { unzipSync, strFromU8 } = createRequire(
              new globalThis.URL('../../frontend/package.json', import.meta.url),
            )('fflate');
            const files = unzipSync(await readFile(await file.path()));
            const all = Object.values(files)
              .map((b) => strFromU8(b))
              .join('');
            assert.match(all, /<f>F7-G7<\/f>/);
            assert.doesNotMatch(all, /10420|FIFO|KES|cents|SUM\(/);
            await page.getByRole('cell', { name: /104\.20/ }).waitFor({ state: 'detached' });
            await Role.updateOne(
              { _id: role._id },
              { $pull: { permissions: 'inventory.balances.export' } },
            );
            await page.reload();
            await page.getByText('2 PCS', { exact: true }).waitFor();
            assert.equal(await page.getByRole('button', { name: /Export this page/ }).count(), 0);
            assert.doesNotMatch(await page.locator('main').innerText(), /104\.20|FIFO value/);
            assert.ok(
              await page.evaluate(
                () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
              ),
            );
            await page.close();
            t.diagnostic('Balance visibility, withdrawal and quantity workbook passed at ' + width);
          }
          assert.deepEqual(await StockBalance.findById(record._id).lean(), record.toObject());
        }
      } finally {
        await browser?.close();
        server?.close();
        await mongoose.disconnect();
        await repl.stop();
      }
    },
  );
