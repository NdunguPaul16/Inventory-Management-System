// Run separately with the built frontend and the operator's existing Playwright Core runner.
import { orderIndexes, orderValidator, orderTable } from '../src/modules/sales/order-store.ts';
import { noteTable, noteIndexes, noteValidator } from '../src/modules/sales/delivery-store.ts';
import { issueTable, issueIndexes, issueValidator } from '../src/modules/sales/issue-store.ts';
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
import { attestHandover } from '../test/return-handover.ts';
import {
  pricingCollection,
  pricingIndexes,
  pricingValidator,
} from '../src/modules/pricing/model.ts';
import { pricedDraftValidator } from '../src/modules/sales/model.ts';
import { commercialRights, pricingRights, draftRights } from '@ims/shared';
import { Location } from '../src/modules/inventory/locations/model.ts';
import { StockBalance, StockMovement, CostLayer } from '../src/modules/inventory/engine/models.ts';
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

for (const priced of [false, true, 'orders'])
  test(
    (priced === 'orders'
      ? 'Confirmed sales and history'
      : priced
        ? 'Selling prices and overrides'
        : 'Manual draft sales') + ' through the built application on an authenticated fixture',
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
        if (priced === 'orders') {
          await db.createCollection('sales_orders', { validator: orderValidator });
          await orderTable(db).createIndexes(orderIndexes);
          await db.createCollection('delivery_draft_revisions', { validator: noteValidator });
          await noteTable(db).createIndexes(noteIndexes);
          await db.createCollection('posted_deliveries', { validator: issueValidator });
          await issueTable(db).createIndexes(issueIndexes);
        }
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
          [
            '/sales/drafts',
            '/sales/picking',
            '/reports/trading',
            '/sales/price-lists',
            '/login',
            '/inventory/balances',
          ],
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
        const reviewerEmail = randomUUID() + '@example.test',
          reviewerPassword = key();
        const identities = new Map([[String(operator._id), { person: randomUUID(), revision: 1 }]]);
        if (priced) {
          const reviewRole = await Role.create({
            name: 'Sample reviewer',
            permissions: [
              'customers.read',
              'inventory.items.read',
              'inventory.balances.read',
              'inventory.costs.read',
              draftRights.read,
              commercialRights.review,
              commercialRights.evidence,
              commercialRights.price,
              commercialRights.margin,
              commercialRights.belowCost,
              ...(priced === 'orders'
                ? [
                    commercialRights.picking,
                    commercialRights.deliveryRead,
                    commercialRights.deliveryCheck,
                    commercialRights.issued,
                    commercialRights.release,
                    commercialRights.issue,
                    commercialRights.issuePrint,
                    commercialRights.issueExport,
                    commercialRights.issueCosts,
                    commercialRights.reversalRead,
                    commercialRights.reversalRequest,
                    commercialRights.returnRead,
                    commercialRights.returnRequest,
                    commercialRights.returnReceive,
                    commercialRights.returnInspect,
                    commercialRights.returnCosts,
                    'reports.read',
                    'inventory.movements.read',
                    'inventory.layers.read',
                    'inventory.balances.export',
                    'inventory.valuation.read',
                    'inventory.reconciliation.read',
                  ]
                : []),
            ],
          });
          const reviewer = await User.create({
            name: 'Example reviewer',
            email: reviewerEmail,
            passwordHash: await hashPassword(reviewerPassword),
            roleIds: [reviewRole._id],
          });
          identities.set(String(reviewer._id), { person: randomUUID(), revision: 1 });
          await db.collection('sales_review_events').insertOne({ _id: 'trial', sequence: 0 });
        }
        host.use(
          createTestApp(
            undefined,
            (id) => (identities.has(id) ? sites : undefined),
            priced
              ? {
                  db,
                  identify: (id) => identities.get(id),
                  clearForCorrection: () => true,
                  policy: () => ({ version: 1, floorBps: 0 }),
                  ...(priced === 'orders' && {
                    tax: () => ({
                      version: 1,
                      pricing: 'exclusive',
                      currency: 'KES',
                      domestic: true,
                      sellerVatVerified: true,
                      buyerEvidence: 'verified',
                      buyerId: customer.id,
                      rules: [
                        {
                          itemId: String(item._id),
                          start: '2020-01-01',
                          end: null,
                          basis: 'Training item policy',
                          treatment: { classification: 'standard', rateBps: 1600 },
                        },
                      ],
                    }),
                  }),
                }
              : undefined,
            priced === 'orders' ? new Set(identities.keys()) : undefined,
          ),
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
          // Independent, fictional history after verifying the draft-only and withdrawal paths.
          const sourceDoc = { type: 'fixture', id: randomUUID(), number: 'F1' };
          const stock = { itemId: item._id, locationId: sites[0] };
          const layer = await CostLayer.create({
            ...stock,
            sourceDoc,
            receivedAt: new Date(),
            originalQty: '50',
            remainingQty: '50',
            originalValue: 20000,
            remainingValue: 20000,
            unitCost: 400,
          });
          await StockMovement.create({
            ...stock,
            movementNo: randomUUID(),
            direction: 'IN',
            quantity: '50',
            movementType: 'OPENING',
            unitCost: 400,
            totalCost: 20000,
            sourceDoc,
            layerCreated: layer._id,
            idempotencyKey: randomUUID(),
            postedAt: layer.receivedAt,
            postedBy: operator._id,
          });
          await StockBalance.create({ ...stock, onHand: '50', value: 20000 });
          await Role.updateOne(
            { _id: role._id },
            {
              $set: {
                permissions: [
                  'customers.read',
                  'inventory.items.read',
                  'inventory.balances.read',
                  ...Object.values(draftRights),
                  ...Object.values(pricingRights),
                  commercialRights.request,
                  commercialRights.confirm,
                  ...(priced === 'orders'
                    ? [
                        commercialRights.orders,
                        commercialRights.print,
                        commercialRights.export,
                        commercialRights.picking,
                        commercialRights.deliveryRead,
                        commercialRights.deliveryCreate,
                        commercialRights.deliveryEdit,
                        commercialRights.deliveryPrint,
                        commercialRights.deliveryExport,
                        commercialRights.issued,
                        commercialRights.reversalRead,
                        commercialRights.reversalReview,
                        commercialRights.reversalPost,
                        commercialRights.reversalPrint,
                        commercialRights.reversalExport,
                        commercialRights.returnRead,
                        commercialRights.returnReview,
                        commercialRights.returnPost,
                        commercialRights.returnPrint,
                        commercialRights.returnExport,
                      ]
                    : []),
                ],
              },
            },
          );
          const drafts = await draftCollection().find({ version: 2 }).toArray();
          assert.equal(drafts.length, 3);
          const protectedData = () =>
            Promise.all(
              [
                'cost_layers',
                'stock_balances',
                'stock_movements',
                'stock_reservations',
                ...(priced === 'orders' ? [] : ['sales_orders']),
                'customer_balances',
                'invoices',
                'payments',
                'journal_entries',
                draftCollection().collectionName,
              ].map((name) => db.collection(name).find().sort({ _id: 1 }).toArray()),
            );
          const before = await protectedData();
          const issuePages = [];
          for (const [i, width] of [1366, 390, 320].entries()) {
            const draft = drafts[i];
            const activate = async (control) =>
              width < 600 ? control.tap() : control.press('Enter');
            const login = async (account, secret) => {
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
              await page.goto(origin + '/sales/drafts');
              await page.locator('input[type=email]').fill(account);
              await page.locator('input[type=password]').fill(secret);
              await activate(page.getByRole('button', { name: 'Sign in', exact: true }));
              return page;
            };
            const fits = async (page) =>
              assert.ok(
                await page.evaluate(
                  () =>
                    globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
                ),
                'review overflow at ' + width,
              );
            const seller = await login(email, password);
            const switchView = async (page, advanced) => {
              const group = page.getByRole('group', { name: 'Experience', exact: true });
              const from = group.getByRole('radio', { name: advanced ? 'Simple' : 'Advanced' });
              const to = group.getByRole('radio', { name: advanced ? 'Advanced' : 'Simple' });
              assert.ok(await from.isChecked());
              const calls = [];
              const count = (request) => {
                if (/\/api\/v1\/(sales|reports|inventory)\//.test(request.url()))
                  calls.push(request.method());
              };
              page.on('request', count);
              try {
                if (width < 600) await to.locator('..').tap();
                else {
                  await page.getByRole('button', { name: /^Profile menu for / }).press('Tab');
                  assert.ok(
                    await from.evaluate((input) => globalThis.document.activeElement === input),
                  );
                  await page.keyboard.press(advanced ? 'ArrowRight' : 'ArrowLeft');
                }
                assert.ok(await to.isChecked());
                const style = await to.evaluate((input) => {
                  const target = input.nextElementSibling;
                  const css = globalThis.getComputedStyle(target);
                  return {
                    height: target.getBoundingClientRect().height,
                    focused: globalThis.document.activeElement === input,
                    outline: css.outlineStyle,
                    color: css.color,
                    background: css.backgroundColor,
                  };
                });
                assert.ok(style.height >= 44);
                assert.equal(style.background, 'rgb(33, 58, 107)');
                assert.equal(style.color, 'rgb(255, 255, 255)');
                if (width >= 600) {
                  assert.ok(style.focused);
                  assert.notEqual(style.outline, 'none');
                }
                await fits(page);
                assert.deepEqual(calls, []);
              } finally {
                page.off('request', count);
              }
            };
            await activate(
              seller.getByRole('button', { name: 'View ' + draft.number, exact: true }),
            );
            await seller.getByLabel('Fulfillment warehouse').selectOption(sites[0]);
            await activate(seller.getByRole('button', { name: 'Request commercial review' }));
            await seller.getByText('Review · Pending', { exact: true }).waitFor();
            assert.equal(
              await seller
                .getByText(/Estimated cost|Minimum gross margin|Below-cost approval required/i)
                .count(),
              0,
            );
            await fits(seller);
            const reviewer = await login(reviewerEmail, reviewerPassword);
            await activate(reviewer.getByRole('button', { name: 'Commercial reviews' }));
            await activate(reviewer.getByRole('button', { name: new RegExp(draft.number) }));
            await reviewer.getByText('Below-cost approval required').waitFor();
            await reviewer.getByText(/Net KES 72.00 · Estimated cost KES 80.00/).waitFor();
            await activate(reviewer.getByText('Price and FIFO evidence'));
            await reviewer.getByText(/20 PCS · KES 80.00 · Layer/).waitFor();
            await fits(reviewer);
            await activate(reviewer.getByRole('button', { name: 'Approve commercial review' }));
            await reviewer.getByText(/Review · Approved/).waitFor();
            await activate(seller.getByRole('button', { name: 'Refresh review' }));
            await seller.getByText(/Review · Approved/).waitFor();
            await activate(seller.getByRole('button', { name: 'Check order readiness' }));
            if (priced === 'orders') {
              await seller.getByText('Review your order').waitFor();
              await seller.getByText('Total KES 83.52', { exact: true }).first().waitFor();
              await fits(seller);
              await activate(seller.getByRole('button', { name: 'Confirm sales order' }));
              await seller.getByText(/Confirmed SO-.*This saved draft is read only/).waitFor();
              assert.equal(await seller.getByRole('button', { name: 'Edit draft' }).count(), 0);
              await activate(seller.getByRole('button', { name: 'Sales orders', exact: true }));
              await seller.getByLabel('Order, draft or customer').fill(draft.number);
              const filtered = seller.waitForResponse(
                (res) =>
                  res.url().endsWith('/orders/search') &&
                  res.request().postDataJSON()?.q === draft.number,
              );
              await activate(seller.getByRole('button', { name: 'Search orders' }));
              const response = await filtered;
              assert.equal(response.status(), 200);
              const hits = (await response.json()).data;
              assert.equal(hits.length, 1);
              const match = seller.getByRole('button', { name: /^SO-/ });
              await seller.waitForFunction((expected) => {
                const rows = [...globalThis.document.querySelectorAll('button')].filter((b) =>
                  b.textContent.startsWith('SO-'),
                );
                return rows.length === 1 && rows[0].textContent.startsWith(expected);
              }, hits[0].number);
              await seller.getByText('Loading orders…').waitFor({ state: 'hidden' });
              await match.first().waitFor();
              await activate(match);
              await seller.getByText(/Confirmed sales order · SO-/).waitFor();
              await fits(seller);
              await seller.evaluate(() => {
                globalThis.window.print = () => {
                  const content = globalThis.document
                    .querySelector('#draft-sale-print')
                    .cloneNode(true);
                  content.querySelectorAll('style').forEach((s) => s.remove());
                  globalThis.document.body.dataset.printed = content.textContent;
                };
              });
              await activate(seller.getByRole('button', { name: 'Print order' }));
              await seller.waitForFunction(() =>
                globalThis.document.body.dataset.printed?.includes('Confirmed sales order'),
              );
              const copy = await seller.evaluate(() => globalThis.document.body.dataset.printed);
              assert.match(copy, /Tax KES 11.52.*Total KES 83.52/);
              assert.doesNotMatch(copy, /fifo|margin|cost|profit|override/i);
              const pending = seller.waitForEvent('download');
              await activate(seller.getByRole('button', { name: 'Export order Excel' }));
              const download = await pending;
              const { unzipSync, strFromU8 } = createRequire(
                new globalThis.URL('../../frontend/package.json', import.meta.url),
              )('fflate');
              const xml = strFromU8(
                unzipSync(await readFile(await download.path()))['xl/worksheets/sheet1.xml'],
              );
              assert.match(download.suggestedFilename(), /^SO-\d{4}-\d{5}\.xlsx$/);
              assert.ok(
                xml.includes('<f>ROUND(K7*J7/100,2)</f>') &&
                  xml.includes('<f>K7+L7</f>') &&
                  xml.includes('<v>83.52</v>'),
              );
              assert.doesNotMatch(
                xml.replaceAll('<pageMargins ', '<'),
                /fifo|margin|cost|profit|override|token|binding/i,
              );
              t.diagnostic(
                'Confirmation, directory, print and editable tax formulas passed at ' + width,
              );
              const order = await orderTable(db).findOne({ draftId: draft.id });
              assert.ok(order);
              await seller.goto(origin + '/sales/picking');
              await seller.getByLabel('Order number').fill(order.number);
              const warehouse = seller.getByRole('combobox', { name: 'Warehouse', exact: true });
              await warehouse.selectOption(sites[0]);
              await switchView(seller, true);
              assert.equal(await seller.getByLabel('Order number').inputValue(), order.number);
              await switchView(seller, false);
              assert.equal(await warehouse.inputValue(), sites[0]);
              const searched = seller.waitForResponse(
                (response) =>
                  response.url().endsWith('/picking/search') &&
                  response.request().postDataJSON()?.order === order.number &&
                  response.request().postDataJSON()?.warehouseId === sites[0],
              );
              await activate(seller.getByRole('button', { name: 'Search deliveries' }));
              assert.equal((await searched).status(), 200);
              const pick = seller.getByRole('button', {
                name: 'Preview picking for ' + order.number,
              });
              await pick.waitFor();
              await fits(seller);
              await activate(pick);
              await seller.getByText('Outstanding 20 PCS').waitFor();
              await seller.getByText(/Warehouse available 50 PCS/).waitFor();
              await seller.getByText(/does not reserve stock/).waitFor();
              await activate(seller.getByText('Stock and conversion details'));
              await seller.getByText('1 BOX = 10 PCS at confirmation').waitFor();
              await seller.getByText(/On hand 50 PCS/).waitFor();
              await activate(seller.getByText('Order references'));
              await seller.getByText(new RegExp(draft.number)).waitFor();
              assert.doesNotMatch(
                await seller.locator('main').innerText(),
                /KES|margin|cost|profit|layer/i,
              );
              await fits(seller);
              await activate(seller.getByRole('button', { name: 'Back to deliveries' }));
              await pick.waitFor();
              assert.equal(await seller.getByLabel('Order number').inputValue(), order.number);
              t.diagnostic(
                'Delivery filters, quantity-only preview, references and return passed at ' + width,
              );
              await activate(pick);
              const action = (name) => seller.getByRole('button', { name, exact: true });
              await activate(action('Prepare delivery'));
              const amount = seller.getByLabel('Plan line 1 (BOX)');
              await amount.fill('1');
              await seller.getByText('Planned base quantity 10 PCS').waitFor();
              await switchView(seller, true);
              await seller.getByText('At confirmation, 1 BOX = 10 PCS').waitFor();
              await seller.getByText('1 BOX = 10 PCS at confirmation').waitFor();
              assert.equal(await amount.inputValue(), '1');
              assert.doesNotMatch(
                await seller.locator('main').innerText(),
                /KES|margin|cost|profit|layer/i,
              );
              if (width === 390) await switchView(seller, false);
              await seller.getByText('Planned base quantity 10 PCS').waitFor();
              await fits(seller);
              await activate(action('Review quantities'));
              await seller.getByText(/Left if issued 10 PCS/).waitFor();
              await activate(action('Save delivery draft'));
              await seller.getByText(/Saved DN-.*Revision 1/).waitFor();
              await activate(action('Edit delivery draft'));
              await amount.fill('2');
              await activate(action('Review quantities'));
              await seller.getByText(/Left if issued 0 PCS/).waitFor();
              await activate(action('Save delivery draft'));
              await seller.getByText(/Saved DN-.*Revision 2/).waitFor();
              await activate(action('Previous revision'));
              await seller.getByText(/Historical revision/).waitFor();
              await switchView(seller, width === 390);
              await seller.getByText(/Historical revision/).waitFor();
              if (width === 390) await switchView(seller, false);
              await seller.getByText(/Left if issued 10 PCS/).waitFor();
              await activate(action('Latest revision'));
              await seller.getByText(/Left if issued 0 PCS/).waitFor();
              await seller.evaluate(() => {
                globalThis.window.print = () => {
                  globalThis.document.body.dataset.copy = globalThis.document.querySelector(
                    '#draft-sale-print article',
                  ).textContent;
                };
              });
              await activate(action('Print draft'));
              await seller.waitForFunction(() =>
                globalThis.document.body.dataset.copy?.includes('Draft delivery note'),
              );
              const printed = await seller.evaluate(() => globalThis.document.body.dataset.copy);
              assert.match(printed, /Revision 2.*Do not dispatch.*Planned 2 BOX/);
              assert.doesNotMatch(printed, /KES|margin|profit|cost/i);
              const exportReady = seller.waitForEvent('download');
              await activate(action('Export draft Excel'));
              const draftFile = await exportReady;
              const sheet = strFromU8(
                unzipSync(await readFile(await draftFile.path()))['xl/worksheets/sheet1.xml'],
              );
              assert.match(draftFile.suggestedFilename(), /^DN-\d{4}-\d{5}-draft-v2\.xlsx$/);
              assert.ok(
                sheet.includes('<f>D7*E7</f>') &&
                  sheet.includes('<f>H7-F7</f>') &&
                  sheet.includes('<v>20</v>'),
              );
              assert.doesNotMatch(
                sheet.replaceAll('<pageMargins ', '<'),
                /KES|margin|profit|cost|fingerprint/i,
              );
              await seller.getByText('Outstanding 20 PCS').waitFor();
              await fits(seller);
              await reviewer.goto(origin + '/sales/picking');
              await activate(
                reviewer.getByRole('button', { name: 'Preview picking for ' + order.number }),
              );
              await activate(
                reviewer.getByRole('button', { name: 'Check readiness independently' }),
              );
              await reviewer
                .getByText(/Independent check passed for revision 2.*Posting remains disabled/)
                .waitFor();
              assert.equal(
                await reviewer.getByRole('button', { name: 'Edit delivery draft' }).count(),
                0,
              );
              await fits(reviewer);
              t.diagnostic(
                'Partial and full delivery drafts, revisions, print, editable formulas and independent validation passed at ' +
                  width,
              );
            } else {
              await seller
                .getByText(/Commercial checks passed.*Order confirmation is blocked/)
                .waitFor();
              assert.equal(await seller.getByRole('button', { name: /confirm order/i }).count(), 0);
            }
            assert.equal(
              await seller
                .getByText(/Estimated cost|Minimum gross margin|Below-cost approval required/i)
                .count(),
              0,
            );
            await fits(seller);
            if (priced === 'orders')
              issuePages.push({ reviewer, seller, width, activate, fits, switchView });
            else {
              await reviewer.close();
              await seller.close();
            }
            t.diagnostic(
              'Separate commercial decisions, protected outcome and estimated FIFO passed at ' +
                width,
            );
          }
          assert.deepEqual(await protectedData(), before);
          if (priced === 'orders') assert.equal(await orderTable(db).countDocuments(), 3);
          // Preserve the preceding no-stock assertions. Exercise the same checked
          // note at three widths, committing only once after all cancellations.
          if (priced === 'orders') {
            const { unzipSync, strFromU8 } = createRequire(
              new globalThis.URL('../../frontend/package.json', import.meta.url),
            )('fflate');
            const selected = await noteTable(db).findOne({ 'note.version': 2 });
            const number = selected.note.number;
            const open = async (page, activate) => {
              await page.goto(origin + '/sales/picking');
              await page.getByLabel('Order number').fill(selected.note.content.number);
              await page.getByLabel('Delivery status').selectOption('All');
              await activate(page.getByRole('button', { name: 'Search deliveries' }));
              await activate(
                page.getByRole('button', {
                  name: 'Preview picking for ' + selected.note.content.number,
                }),
              );
            };
            for (const { reviewer, activate, fits } of issuePages) {
              await open(reviewer, activate);
              const choose = (name) =>
                activate(reviewer.getByRole('button', { name, exact: true }));
              await choose('Check for stock issue');
              await reviewer.getByText(/Checked for issue until/).waitFor();
              await choose('Review stock issue');
              await fits(reviewer);
              await choose('Cancel issue');
            }
            assert.deepEqual(await protectedData(), before);
            const last = issuePages.at(-1);
            for (const name of ['Review stock issue', 'Confirm stock issue'])
              await last.activate(last.reviewer.getByRole('button', { name, exact: true }));
            await last.reviewer.getByText(/Stock issued · DN-.*Fully delivered/).waitFor();
            await last.reviewer.getByText('Outstanding 0 PCS').waitFor();
            for (const { reviewer, activate, fits, width } of issuePages) {
              await open(reviewer, activate);
              await activate(reviewer.getByText('Posted ' + number, { exact: false }).first());
              const choose = (name) =>
                activate(reviewer.getByRole('button', { name, exact: true }));
              await choose('Verify FIFO costs');
              await reviewer.getByText(/Actual FIFO cost KES 80.00/).waitFor();
              await fits(reviewer);
              await reviewer.evaluate(() => {
                globalThis.window.print = () => {
                  globalThis.document.body.dataset.copy = globalThis.document.querySelector(
                    '#draft-sale-print article',
                  ).textContent;
                };
              });
              await choose('Print posted note');
              await reviewer.waitForFunction(() =>
                globalThis.document.body.dataset.copy?.includes('Posted delivery note'),
              );
              const printed = await reviewer.evaluate(() => globalThis.document.body.dataset.copy);
              assert.match(printed, /Issued 2 BOX.*20 PCS/);
              assert.doesNotMatch(printed, /KES|margin|cost|profit/i);
              const ready = reviewer.waitForEvent('download');
              await choose('Export posted Excel');
              const file = await ready;
              const sheet = strFromU8(
                unzipSync(await readFile(await file.path()))['xl/worksheets/sheet1.xml'],
              );
              assert.ok(
                sheet.includes('POSTED DELIVERY NOTE') &&
                  sheet.includes('<f>D7*E7</f>') &&
                  sheet.includes('<f>H7-F7</f>') &&
                  sheet.includes('STK-'),
              );
              assert.doesNotMatch(
                sheet.replaceAll('<pageMargins ', '<'),
                /KES|margin|cost|profit/i,
              );
              t.diagnostic(
                'Issue review, cancellation, posted evidence, restricted FIFO and copies passed at ' +
                  width,
              );
            }
            assert.equal(await issueTable(db).countDocuments(), 1);
            assert.equal(await StockMovement.countDocuments({ movementType: 'SALE' }), 1);
            assert.equal((await StockBalance.findOne(stock)).onHand.toString(), '30');
            assert.deepEqual((await protectedData()).slice(3), before.slice(3));
            const showCorrections = async (page, activate) => {
              await open(page, activate);
              await activate(page.getByText('Posted ' + number, { exact: false }).first());
              await activate(
                page.getByRole('button', { name: 'Delivery corrections', exact: true }),
              );
            };
            const choose = (page, activate, name) =>
              activate(page.getByRole('button', { name, exact: true }));
            for (const { reviewer, activate, fits } of issuePages) {
              await showCorrections(reviewer, activate);
              await reviewer.getByLabel('Correct line 1 (BOX)').fill('1');
              await reviewer.getByLabel(/Correction reason/).fill('One box scanned twice');
              await reviewer.getByRole('checkbox', { name: /not been dispatched/ }).check();
              await choose(reviewer, activate, 'Review correction');
              await reviewer.getByText(/Stock increase · 10 PCS/).waitFor();
              await reviewer.getByRole('button', { name: 'Request reversal' }).waitFor();
              await fits(reviewer);
            }
            await choose(last.reviewer, last.activate, 'Request reversal');
            await last.reviewer.getByText(/DR-.*Pending.*No stock moved/).waitFor();
            const first = issuePages[0];
            await showCorrections(first.seller, first.activate);
            await first.seller.getByLabel(/Review reason/).fill('Verified unused pack on shelf');
            await choose(first.seller, first.activate, 'Approve reversal');
            await first.seller.getByText(/DR-.*Approved.*No stock moved/).waitFor();
            for (const { seller, activate, fits } of issuePages) {
              // A full navigation rotates the login session. Keep the approving
              // browser on its original session through final confirmation.
              if (seller !== first.seller) await showCorrections(seller, activate);
              await choose(seller, activate, 'Review restoration');
              await fits(seller);
              await choose(seller, activate, 'Cancel restoration');
            }
            assert.equal((await StockBalance.findOne(stock)).onHand.toString(), '30');
            const posting = first.seller.waitForResponse(
              (response) =>
                response.url().endsWith('/corrections') &&
                response.request().postDataJSON()?.action === 'post',
            );
            for (const name of ['Review restoration', 'Confirm stock restoration'])
              await choose(first.seller, first.activate, name);
            assert.equal((await posting).status(), 201);
            await first.seller.getByText(/DR-.*Posted.*Stock restored/).waitFor();
            await first.seller.getByText('Outstanding 10 PCS').waitFor();
            for (const { seller, reviewer, activate, fits, width } of issuePages) {
              await showCorrections(seller, activate);
              await activate(seller.getByText('Correction history (3)'));
              await seller.getByLabel('Revision status').selectOption('Posted');
              await seller.getByLabel('Reversal or movement reference').fill('DR-');
              await seller.getByText(/Posted delivery reversal/).waitFor();
              assert.equal(
                await seller.getByRole('button', { name: 'Check restored FIFO value' }).count(),
                0,
              );
              await fits(seller);
              await seller.evaluate(() => {
                globalThis.window.print = () => {
                  globalThis.document.body.dataset.copy = globalThis.document.querySelector(
                    '#draft-sale-print article',
                  ).textContent;
                };
              });
              await choose(seller, activate, 'Print reversal');
              await seller.waitForFunction(() =>
                globalThis.document.body.dataset.copy?.includes('Posted delivery reversal'),
              );
              const printed = await seller.evaluate(() => globalThis.document.body.dataset.copy);
              assert.match(printed, /Stock increase · 10 PCS/);
              assert.doesNotMatch(printed, /KES|profit|cost|margin/i);
              const ready = seller.waitForEvent('download');
              await choose(seller, activate, 'Export reversal Excel');
              const file = await ready;
              const xml = strFromU8(
                unzipSync(await readFile(await file.path()))['xl/worksheets/sheet1.xml'],
              );
              for (const value of [
                'POSTED DELIVERY REVERSAL',
                '<f>D7*E7</f>',
                '<f>H7-F7</f>',
                'r="K7" s="3"><v>10</v>',
                'STK-',
              ])
                assert.ok(xml.includes(value));
              assert.doesNotMatch(xml.replaceAll('<pageMargins ', '<'), /KES|profit|cost|margin/i);
              await showCorrections(reviewer, activate);
              await activate(reviewer.getByText('Correction history (3)'));
              await choose(reviewer, activate, 'Check restored FIFO value');
              await reviewer.getByText(/Restored here KES 40.00/).waitFor();
              assert.equal(await reviewer.getByText(/Restored here KES 40.00/).count(), 1);
              await fits(reviewer);
              t.diagnostic(
                'Correction preview, independent approval, cancellation, restored cost, print and editable Excel passed at ' +
                  width,
              );
            }
            assert.equal(await StockMovement.countDocuments({ movementType: 'SALE_REVERSAL' }), 1);
            assert.equal((await StockBalance.findOne(stock)).onHand.toString(), '40');
            assert.deepEqual((await protectedData()).slice(3), before.slice(3));
            await attestHandover(number);
            for (const { reviewer, activate, fits } of issuePages) {
              await choose(reviewer, activate, 'Customer returns');
              await reviewer.getByText(/Eligible 10 PCS/).waitFor();
              await reviewer.getByLabel('Return quantity 1 (PCS)').fill('10');
              await reviewer.getByLabel(/Return reason/).fill('Box returned intact');
              await fits(reviewer);
            }
            const clerk = last.reviewer,
              judge = first.seller;
            await clerk.getByLabel('Receiving warehouse').selectOption(sites[0]);
            await choose(clerk, last.activate, 'Request return');
            await clerk.getByLabel('Received quantity 1 (PCS)').fill('10');
            await choose(clerk, last.activate, 'Record custody');
            await clerk.getByLabel('Saleable 1 (PCS)').fill('10');
            await clerk.getByLabel('Quarantine 1 (PCS)').fill('0');
            await clerk.getByLabel('Damaged 1 (PCS)').fill('0');
            await clerk.getByLabel(/Inspection findings/).fill('Box and seals inspected');
            await last.fits(clerk);
            await choose(clerk, last.activate, 'Save inspection');
            await clerk.getByText(/RT-.*Inspected.*No stock moved/).waitFor();
            await choose(judge, first.activate, 'Customer returns');
            await judge.getByLabel(/Independent review reason/).fill('Independently verified');
            await choose(judge, first.activate, 'Approve return');
            await choose(judge, first.activate, 'Review return posting');
            await choose(judge, first.activate, 'Cancel posting');
            assert.equal((await StockBalance.findOne(stock)).onHand.toString(), '40');
            await choose(judge, first.activate, 'Review return posting');
            await choose(judge, first.activate, 'Confirm return posting');
            await judge.getByText(/RT-.*Posted.*Saleable stock restored/).waitFor();
            for (const { seller, reviewer, activate, fits, width, switchView } of issuePages) {
              if (seller !== judge) await choose(seller, activate, 'Customer returns');
              await activate(seller.getByText('Return history (5)'));
              await seller.getByLabel('Find return or movement').fill('STK-');
              await seller.getByText(/Restocked 10 PCS/).waitFor();
              assert.equal(
                await seller.getByRole('button', { name: 'Check return value' }).count(),
                0,
              );
              await fits(seller);
              await choose(seller, activate, 'Print return');
              await seller.waitForFunction(() =>
                globalThis.document.body.dataset.copy?.includes('Posted customer return'),
              );
              const printed = await seller.evaluate(() => globalThis.document.body.dataset.copy);
              assert.match(printed, /Restocked 10 PCS/);
              assert.doesNotMatch(printed, /KES|profit|cost|margin/i);
              const ready = seller.waitForEvent('download');
              await choose(seller, activate, 'Export return Excel');
              const xml = strFromU8(
                unzipSync(await readFile(await (await ready).path()))['xl/worksheets/sheet1.xml'],
              );
              for (const v of [
                'POSTED CUSTOMER RETURN',
                '<f>D7-SUM(E7:G7)</f>',
                '<f>SUM(F7:G7)</f>',
                'r="K7" s="3"><v>10</v>',
                'STK-',
              ])
                assert.ok(xml.includes(v));
              assert.doesNotMatch(xml.replaceAll('<pageMargins ', '<'), /KES|profit|cost|margin/i);
              await choose(reviewer, activate, 'Reload returns');
              await activate(reviewer.getByText('Return history (5)'));
              await choose(reviewer, activate, 'Check return value');
              await reviewer.getByText(/Restored saleable value KES 40.00/).waitFor();
              await fits(reviewer);
              const ledger = await protectedData();
              const options = reviewer.waitForResponse(
                (response) => response.url() === origin + '/api/v1/reports/options',
              );
              await reviewer.goto(origin + '/reports/trading');
              assert.equal((await options).status(), 200);
              const list = reviewer.getByRole('combobox', { name: 'Choose report', exact: true });
              const reportWarehouse = reviewer.getByRole('combobox', {
                name: 'Warehouse',
                exact: true,
              });
              await reportWarehouse.selectOption(sites[0]);
              await list.selectOption('stock');
              await reviewer.getByText('50 PCS', { exact: true }).first().waitFor();
              await activate(reviewer.getByText('More filters'));
              await reviewer.getByLabel('SKU or item').fill(item.sku);
              await switchView(reviewer, true);
              await switchView(reviewer, false);
              assert.equal(await reviewer.getByLabel('SKU or item').inputValue(), item.sku);
              assert.ok(await reviewer.getByLabel('SKU or item').isVisible());
              assert.equal(await reportWarehouse.inputValue(), sites[0]);
              await choose(reviewer, activate, 'Run report');
              await reviewer.getByText('Item ' + item.sku, { exact: true }).waitFor();
              await activate(reviewer.getByText(/Details and tracking/).first());
              await switchView(reviewer, true);
              assert.ok(
                await reviewer
                  .getByRole('button', { name: 'Filter to ' + item.sku })
                  .first()
                  .isVisible(),
              );
              assert.doesNotMatch(
                await reviewer.getByRole('article').innerText(),
                /KES|margin|cost|profit/i,
              );
              if (width === 390) await switchView(reviewer, false);
              await fits(reviewer);
              await reviewer.evaluate(() => {
                globalThis.window.print = () => {
                  globalThis.document.body.dataset.copy = globalThis.document.querySelector(
                    '#draft-sale-print article',
                  ).textContent;
                };
              });
              await choose(reviewer, activate, 'Print page');
              await reviewer.waitForFunction(() =>
                globalThis.document.body.dataset.copy?.includes('Stock availability'),
              );
              const copy = await reviewer.evaluate(() => globalThis.document.body.dataset.copy);
              assert.match(copy, /50 PCS/);
              assert.doesNotMatch(copy, /KES|profit|cost|margin/i);
              const file = reviewer.waitForEvent('download');
              await choose(reviewer, activate, 'Excel · full filtered report');
              const sheet = strFromU8(
                unzipSync(await readFile(await (await file).path()))['xl/worksheets/sheet1.xml'],
              );
              assert.match(sheet, /Full filtered report/);
              assert.ok(sheet.includes('<f>J7-K7</f>') && sheet.includes('SUMPRODUCT('));
              assert.doesNotMatch(
                sheet.replaceAll('<pageMargins ', '<'),
                /KES|profit|cost|margin/i,
              );
              await list.selectOption('valuation');
              await reviewer.getByText('KES 200.00', { exact: true }).first().waitFor();
              await switchView(reviewer, width === 390);
              await reviewer.getByText('KES 200.00', { exact: true }).first().waitFor();
              t.diagnostic(
                'Shared experience, unchanged drafts, history, filters, financial visibility and selector interaction passed at ' +
                  width,
              );
              await fits(reviewer);
              assert.deepEqual(await protectedData(), ledger);
              t.diagnostic(
                'Trading reports, stock, value, item filter, evidence, print markup and workbook passed at ' +
                  width,
              );
              await seller.close();
              await reviewer.close();
              t.diagnostic(
                'Customer custody, return history, restricted value and copies passed at ' + width,
              );
            }
            assert.equal(await StockMovement.countDocuments({ movementType: 'SALE_RETURN' }), 1);
            assert.equal((await StockBalance.findOne(stock)).onHand.toString(), '50');
            assert.deepEqual((await protectedData()).slice(3), before.slice(3));
          }
        }
      } finally {
        await browser?.close();
        server?.close();
        await mongoose.disconnect();
        await repl.stop();
      }
    },
  );
