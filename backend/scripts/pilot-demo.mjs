import assert from 'node:assert/strict';
import process from 'node:process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { snapshot } from './pilot-local.mjs';
import { launch } from './dev-local.mjs';
import { inspectRuntime, stamp } from './runtime-status.mjs';
import { fictionalDatabase } from './demo-database.mjs';
import { prepareDemo } from './demo-directory.mjs';
import { rehearse } from './demo-day.mjs';

const show = (text) => process.stdout.write(text + '\n');
let step = 'isolated environment and existing browser tools';
const stage = (label) => {
  step = label;
};
const interactive = process.env.npm_lifecycle_event === 'demo:local';
const stop = Promise.withResolvers();
process.once('SIGINT', () => stop.resolve());
process.once('SIGTERM', () => stop.resolve());
async function port() {
  const s = createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  await new Promise((resolve) => s.close(resolve));
  return port;
}
async function showDuty(origin, duty, context) {
  stage('fictional ' + duty + ' overview');
  const page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(18000);
  if (page.url() === 'about:blank') {
    await context.route('**/*', (route) =>
      new globalThis.URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort(),
    );
    await page.addInitScript(
      (label) =>
        globalThis.addEventListener('DOMContentLoaded', () => {
          const warning = globalThis.document.createElement('div');
          warning.setAttribute('role', 'status');
          warning.textContent = 'FICTIONAL training only · ' + label + ' · never enter real data';
          warning.style.cssText =
            'position:fixed;bottom:0;left:0;right:0;text-align:center;pointer-events:none;background:#623414;color:white;font-size:12px;z-index:10000';
          globalThis.document.body.append(warning);
        }),
      duty,
    );
    await page.goto(origin);
    await page.getByText('Choose a task to get started.').waitFor();
  }
  await page.bringToFront();
  return page;
}
async function walk(origin, sessions) {
  if (interactive) {
    const input = createInterface({ input: process.stdin, output: process.stdout });
    const limit = new globalThis.AbortController();
    try {
      const list = [...sessions.keys()];
      show(
        'FICTIONAL TRAINING ONLY. Never enter real information. Close with q or Ctrl+C. Automatic shutdown after 40 minutes.',
      );
      await showDuty(origin, 'clerk', sessions.get('clerk').context);
      show(list.map((name, i) => i + 1 + ' ' + name).join(' | '));
      show(
        'Type a number and Enter to open that isolated sign-in. Keep windows open. Type q and Enter to finish.',
      );
      input.on('line', (answer) => {
        if (answer.trim() === 'q') return stop.resolve();
        const duty = list[Number(answer.trim()) - 1];
        if (duty)
          showDuty(origin, duty, sessions.get(duty).context).catch(() =>
            show('Window unavailable. End the session and restart the exercise.'),
          );
      });
      input.on('SIGINT', () => stop.resolve());
      await Promise.race([
        stop.promise,
        once(input, 'close'),
        wait(2400000, undefined, { signal: limit.signal }),
      ]);
    } finally {
      limit.abort();
      input.close();
    }
    return;
  }
  for (const [duty, label, heading] of [
    ['catalogue', 'Find suppliers', 'Suppliers'],
    ['buyer', 'Check purchase orders', 'Purchase orders'],
    ['receiver', 'Check goods received', 'Goods received'],
    ['clerk', 'View stock balances', 'Stock balances'],
  ]) {
    const page = await showDuty(origin, duty, sessions.get(duty).context);
    stage(duty + ' desktop and mobile');
    const link = page.getByRole('link', { name: new RegExp(label, 'i') }).first();
    await link.focus();
    await page.keyboard.press('Enter');
    const title = page.getByRole('heading', { name: heading, exact: true }).first();
    await title.waitFor();
    if (duty === 'clerk')
      await page
        .getByText(/Fictional latch/)
        .first()
        .waitFor();
    if (duty !== 'catalogue') {
      const toggle = (name) => page.getByRole('radio', { name });
      assert.ok(await toggle('Simple').isChecked());
      await toggle('Simple').focus();
      await page.keyboard.press('ArrowRight');
      assert.ok(await toggle('Advanced').isChecked());
    }
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForLoadState('networkidle');
      assert.ok(
        await page.evaluate(
          () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
        ),
      );
      await title.waitFor();
    }
    if (duty !== 'catalogue') {
      await page.getByText('Simple', { exact: true }).first().click();
      assert.ok(await page.getByRole('radio', { name: 'Simple' }).isChecked());
      await title.waitFor();
    }
  }
  for (const duty of [
    'admin',
    'coordinator',
    'accessReviewer',
    'orderReviewer',
    'inspector',
    'stockReviewer',
  ]) {
    await showDuty(origin, duty, sessions.get(duty).context);
  }
}
async function main() {
  assert.ok(process.platform === 'win32' && process.argv.length === 2);
  assert.ok(interactive ? process.stdin.isTTY : process.env.npm_lifecycle_event === 'demo:check');
  assert.ok(!process.env.NODE_ENV || process.env.NODE_ENV === 'development');
  stage('remove debug logging or use a fresh terminal without operational environment variables');
  assert.ok(
    !Object.keys(process.env).some((k) =>
      /^(INVENTORY_|MONGODB_|MONGO_URI|DEBUG$|PWDEBUG|NODE_DEBUG|REDIS_URL)/i.test(k),
    ),
  );
  process.env.NODE_ENV = 'development';
  process.env.MONGOMS_RUNTIME_DOWNLOAD = 'false';
  stage('existing Playwright Core installation via NODE_PATH');
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  stage('private disposable database and storage transaction');
  await fictionalDatabase(async (db, owner) => {
    show('PASS Fictional storage only. Abort preserved 21/58. Verified empty extension to 25/69.');
    stage('signed training directory');
    await prepareDemo(db, owner, async (actors) => {
      stage('guarded launcher');
      const before = await snapshot(db);
      const webPort = await port();
      const runtime = await launch(db, { webPort, apiPort: 0 });
      let browser;
      try {
        assert.deepEqual(await snapshot(db), before);
        assert.ok(!runtime.preview);
        runtime.enableServing();
        const result = await inspectRuntime(webPort, runtime.apiPort);
        assert.equal(result.entry, 'ready');
        assert.equal(result.api, stamp()?.state === 'clean' ? 'ready' : 'modified checkout');
        assert.equal(result.proxy, result.api);
        show('PASS Guarded launcher, frontend, API and proxy. Status: ' + result.api + '.');
        stage('private Edge browser');
        browser = await chromium.launch({
          channel: 'msedge',
          headless: !interactive,
          handleSIGINT: false,
          handleSIGTERM: false,
        });
        const { sessions, suspend } = await rehearse(browser, runtime.origin, actors, stage);
        assert.equal(sessions.size, 10);
        const balances = await db.collection('stock_balances').find({}).toArray();
        assert.equal(balances.length, 2);
        for (const [site, qty, cents] of [
          [actors.a, '3', 3000],
          [actors.b, '5', 4220],
        ]) {
          const row = balances.find((r) => String(r.locationId) === site);
          assert.equal(row.onHand.toString(), qty);
          assert.equal(row.value, cents);
        }
        show(
          'PASS Four fictional people, ten isolated duty accounts, reviewed opening, purchase, partial receipt, transfer replay and reconciliation. Main 3 PCS / KES 30.00. Branch 5 PCS / KES 42.20.',
        );
        await walk(runtime.origin, sessions);
        if (!interactive) {
          show('PASS Connected desktop, mobile, keyboard and presentation checks.');
          await suspend();
          show('PASS Suspension denied earlier sessions.');
        }
      } finally {
        try {
          await browser?.close();
        } finally {
          await runtime.close();
        }
      }
    });
  });
  show('Fictional training closed. No operational changes.');
}
try {
  await main();
} catch (error) {
  process.exitCode = 1;
  const at = error.stack?.match(/(?:demo-[a-z]+|pilot-demo)\.mjs:\d+:\d+/)?.[0] ?? '';
  process.stderr.write(
    'STOP ' + step + ' ' + at + '. Check demo prerequisites. No real credentials needed.\n',
  );
}
