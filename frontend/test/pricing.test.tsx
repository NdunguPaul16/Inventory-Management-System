import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  healthBody,
  jsonResponse,
  lazyRouteWait,
  renderRoute,
  sessionBody,
  testUser,
} from './utils';
import { pricingRights, draftRights } from '@ims/shared';
import { example } from './sales-fixture';
const full = [
  'customers.read',
  'inventory.items.read',
  ...Object.values(draftRights),
  ...Object.values(pricingRights),
];
const { lines, priceSource, priceReason, ...summary } = example;
const item = {
  id: lines[0]!.itemId,
  sku: 'TEST',
  name: 'Example',
  baseUnit: 'PCS',
  isActive: true,
  trackSerial: false,
  trackBatch: false,
  updatedAt: example.updatedAt,
  unitConversions: [{ unit: 'BOX', baseQuantity: '10' }],
};
const button = (name: string) => screen.getByRole('button', { name });
function start(
  permissions: string[],
  respond: (url: string, body: Record<string, unknown>) => Response | Promise<Response>,
  path = '/sales/drafts',
) {
  const user = testUser(permissions);
  const mock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/v1/auth/refresh') return jsonResponse(200, sessionBody(user));
    if (url === '/api/v1/auth/me') return jsonResponse(200, { data: user, meta: {} });
    if (url === '/api/v1/health') return jsonResponse(200, healthBody());
    return respond(url.replace('/api/v1', ''), JSON.parse(String(options?.body ?? '{}')));
  });
  vi.stubGlobal('fetch', mock);
  renderRoute(path);
  return mock;
}

const list = () => jsonResponse(200, { data: [summary], meta: { next: null } });
const ok = () => jsonResponse(200, { data: { ...example, priceSource, priceReason }, meta: {} });

const proposal = {
  source: 'default',
  version: 1,
  currency: 'KES',
  date: '2026-12-23',
  definitionId: 'c'.repeat(24),
  start: '2026-01-01',
  end: null,
  listName: null,
  originalCents: 235,
  warnings: ['expired'],
  token: 'f'.repeat(64),
};
it('requires an explicit review for fallback and never changes a recorded manual price on opening', async () => {
  const saves: unknown[] = [];
  start(
    full.filter((r) => r !== pricingRights.override),
    (url, body) => {
      if (url.endsWith('/search')) return list();
      if (url.endsWith('/resolve')) return jsonResponse(200, { data: proposal, meta: {} });
      if (body.lines) saves.push(body);
      return ok();
    },
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'View ' + example.number }, lazyRouteWait),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Edit draft' }));
  await screen.findByText(/Skipped terms · expired/);
  expect(screen.getByLabelText('Price per BOX (KES)')).toHaveValue('1.25');
  expect(screen.queryByLabelText('Override reason')).toBeNull();
  await userEvent.click(button('Save draft'));
  expect(saves).toEqual([]);
  await userEvent.click(button('Use suggested price'));
  expect(screen.getByLabelText('Price per BOX (KES)')).toHaveValue('2.35');
  await userEvent.type(screen.getByLabelText('Reason for price change'), 'New price');
  await userEvent.click(button('Save draft'));
  expect(saves).toMatchObject([
    { lines: [{ unitPrice: '2.35', review: { token: proposal.token } }] },
  ]);
});
it('blocks conflict, then allows manual prices only after a missing outcome', async () => {
  let count = 0;
  const saves: unknown[] = [];
  start(full, (url, body) => {
    if (url === '/customers/search')
      return jsonResponse(200, {
        data: [{ ...example.customer, isActive: true }],
        meta: { nextCursor: null },
      });
    if (url.endsWith('/search')) return list();
    if (url.endsWith('/items')) return jsonResponse(200, { data: [item], meta: { next: null } });
    if (url.endsWith('/resolve'))
      return jsonResponse(200, {
        data: {
          ...proposal,
          source: count++ ? 'missing' : 'conflict',
          originalCents: null,
          definitionId: null,
          version: null,
          warnings: [],
        },
        meta: {},
      });
    if (body.lines) saves.push(body);
    return ok();
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'Create draft sale' }, lazyRouteWait),
  );
  await userEvent.click(await screen.findByRole('button', { name: /Fictional Studio/ }));
  await userEvent.click(button('Add item'));
  await userEvent.click(await screen.findByRole('button', { name: /TEST · Example/ }));
  await screen.findByText(/Conflicting prices/);
  await userEvent.click(button('Save draft'));
  expect(saves).toEqual([]);
  await userEvent.click(button('Refresh price'));
  await screen.findByText(/No valid price/);
  await userEvent.type(screen.getByLabelText('Price per PCS (KES)'), '11');
  await userEvent.click(button('Save draft'));
  expect(saves).toMatchObject([
    { lines: [{ unitPrice: '11', review: { token: proposal.token } }] },
  ]);
});
it('exposes pricing navigation to explicit readers without management or history controls', async () => {
  start(
    ['customers.read', 'inventory.items.read', pricingRights.read],
    () =>
      jsonResponse(200, {
        data: [
          {
            id: example.id,
            version: 1,
            definition: { kind: 'list', name: 'Example', channel: 'Retail', active: true },
            target: 'Retail',
            label: 'Example',
            factor: null,
            baseUnit: null,
            updatedAt: example.updatedAt,
          },
        ],
        meta: { more: false },
      }),
    '/sales/price-lists',
  );
  await screen.findByText('Example · Retail', {}, lazyRouteWait);
  expect(screen.getByRole('link', { name: 'Price lists' })).toBeVisible();
  for (const name of [
    'New selling price',
    'New price list',
    'Assign customer',
    'History',
    'Edit',
    'Retire',
  ])
    expect(screen.queryByRole('button', { name })).toBeNull();
});
it('reloads the directory after a list save even when the previous empty directory is fresh', async () => {
  const row = {
    id: example.id,
    version: 1,
    definition: { kind: 'list', name: 'Trade', channel: 'Wholesale', active: true },
    target: 'Wholesale',
    label: 'Trade',
    factor: null,
    baseUnit: null,
    updatedAt: example.updatedAt,
  };
  let saved = false;
  start(
    full,
    (url) => {
      if (url.endsWith('/search'))
        return jsonResponse(200, { data: saved ? [row] : [], meta: { more: false } });
      saved = true;
      return jsonResponse(200, { data: row, meta: {} });
    },
    '/sales/price-lists',
  );
  await screen.findByText(/No entries found/, {}, lazyRouteWait);
  await userEvent.click(button('New price list'));
  await userEvent.type(screen.getByLabelText('List name'), 'Trade');
  await userEvent.selectOptions(screen.getByLabelText('List type'), 'Wholesale');
  await userEvent.click(button('Save price list'));
  expect(await screen.findByText('Trade · Wholesale')).toBeVisible();
  expect(button('History')).toBeVisible();
});
