// Optional operator acceptance with an existing external Playwright installation.
// The API and built UI share a fresh loopback port. Never attach to an owner session.
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { expect } from 'vitest';
import mongoose from 'mongoose';
import type { fixture } from './operational-fixture.js';
import { disposable } from './receiving-fixture.js';

export async function walk(api: express.Express, actors: Awaited<ReturnType<typeof fixture>>) {
  disposable(actors.db);
  expect(mongoose.connection.db?.databaseName).toBe(actors.db.databaseName);
  expect(mongoose.connection.db?.client.options.credentials?.username).toBe('trial_operator');
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  const web = express();
  const dist = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
  web.use('/api', (req, res, next) => {
    req.url = '/api' + req.url;
    api(req, res, next);
  });
  web.use(express.static(dist));
  web.use((_req, res) => res.sendFile('index.html', { root: dist }));
  const server = web.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Local listener required');
    const base = 'http://127.0.0.1:' + address.port;
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
      for (const width of [1366, 360]) {
        for (const [who, items] of [
          [
            'registrar',
            [
              ['Browse items', 'Items'],
              ['Find suppliers', 'Suppliers'],
              ['Find locations', 'Locations'],
            ],
          ],
          ['buyer', [['Check purchase orders', 'Purchase orders']]],
          ['receiver', [['Check goods received', 'Goods received']]],
          [
            'clerk',
            [
              ['View stock balances', 'Stock balances'],
              ['Check opening stock', 'Opening stock'],
              ['Transfer stock', 'Stock transfers'],
              ['Check adjustments', 'Stock adjustments'],
              ['Review stock counts', 'Stock counts'],
              ['Reconcile stock', 'Stock reconciliation'],
            ],
          ],
        ] as const) {
          const context = await browser.newContext({ viewport: { width, height: 820 } });
          const page = await context.newPage();
          const errors: string[] = [];
          page.setDefaultTimeout(10000);
          page.on('pageerror', () => errors.push('script'));
          page.on('response', (r: { url: () => string; status: () => number }) => {
            const path = new URL(r.url()).pathname;
            if (
              path.startsWith('/api/') &&
              r.status() >= 400 &&
              !(path.endsWith('/auth/refresh') && r.status() === 401)
            )
              errors.push(path + ' ' + r.status());
          });
          await page.goto(base);
          const privateLogin = actors[who].credentials;
          await page.locator('input[type=email]').fill(privateLogin.email);
          await page.locator('input[type=password]').fill(privateLogin.password);
          await page.locator('input[type=password]').press('Enter');
          await page.getByText('Choose a task to get started.').waitFor();
          if (who !== 'registrar') {
            const simple = page.getByRole('radio', { name: 'Simple' });
            expect(await simple.isChecked()).toBe(true);
            await simple.focus();
            await page.keyboard.press('ArrowRight');
            expect(await page.getByRole('radio', { name: 'Advanced' }).isChecked()).toBe(true);
          }
          for (const [label, heading] of items) {
            const link = page.getByRole('link', { name: new RegExp(label, 'i') }).first();
            await link.focus();
            await page.keyboard.press('Enter');
            await page.getByRole('heading', { name: heading, exact: true }).first().waitFor();
            if (heading === 'Stock balances')
              await page
                .getByText(/Fictional latch/)
                .first()
                .waitFor();
            if (heading === 'Stock reconciliation') {
              await page.getByRole('button', { name: 'Run reconciliation' }).click();
              await page.getByText('No differences found.', { exact: true }).waitFor();
            }
            await page.waitForLoadState('networkidle');
            expect(
              await page.evaluate('document.documentElement.scrollWidth<=window.innerWidth'),
            ).toBe(true);
            expect(errors, who + ' ' + heading).toEqual([]);
            if (who !== 'registrar') {
              await page.getByText('Simple', { exact: true }).first().click();
              expect(await page.getByRole('radio', { name: 'Simple' }).isChecked()).toBe(true);
              await page.getByRole('heading', { name: heading, exact: true }).first().waitFor();
            }
            await page.goBack();
            await page.getByText('Choose a task to get started.').waitFor();
          }
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
