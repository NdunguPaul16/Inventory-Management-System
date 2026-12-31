import { screen, fireEvent, act } from '@testing-library/react';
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
  renderRoute(path, path === '/sales/price-lists' ? 30_000 : 0);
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
it('reloads the directory after a list save even when the previous empty directory is fresh', async () => {
  let saved = false;
  const writes: unknown[] = [];
  const flow: string[] = [];
  start(
    full,
    (url, body) => {
      if (url === '/sales/pricing/search') {
        flow.push(saved ? 'saved row' : 'empty');
        return jsonResponse(200, { data: saved ? [row] : [], meta: { more: false } });
      }
      if (url !== '/sales/pricing') throw Error('Unexpected request');
      flow.push('save');
      writes.push(body.definition);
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
  expect(writes).toEqual([row.definition]);
  expect(await screen.findByText('Trade · Wholesale')).toBeVisible();
  expect(button('History')).toBeVisible();
  expect(flow).toEqual(['empty', 'save', 'saved row']);
});
it('keeps focus on the list name if typing starts during the opening frame', async () => {
  start(full, () => jsonResponse(200, { data: [], meta: { more: false } }), '/sales/price-lists');
  const create = await screen.findByRole('button', { name: 'New price list' }, lazyRouteWait);
  fireEvent.click(create);
  const field = screen.getByLabelText('List name');
  field.focus();
  expect(field).toHaveFocus();
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  expect(field).toHaveFocus();
});
function pendingResponse() {
  let deliver!: (value: Response) => void;
  const result = new Promise<Response>((resolve) => {
    deliver = resolve;
  });
  return { result, deliver };
}
it('waits for the write and the new directory, then ignores a late empty response', async () => {
  const initial = pendingResponse(),
    write = pendingResponse(),
    fresh = pendingResponse();
  let reads = 0,
    writes = 0;
  start(
    full,
    (url) => {
      if (url === '/sales/pricing/search') return ++reads === 1 ? initial.result : fresh.result;
      if (url !== '/sales/pricing') throw Error('Unexpected request');
      writes++;
      return write.result;
    },
    '/sales/price-lists',
  );
  await screen.findByText('Loading prices…', {}, lazyRouteWait);
  await userEvent.click(button('New price list'));
  await userEvent.type(screen.getByLabelText('List name'), 'Trade');
  await userEvent.selectOptions(screen.getByLabelText('List type'), 'Wholesale');
  await userEvent.click(button('Save price list'));
  expect(button('Saving…')).toBeDisabled();
  expect(writes).toBe(1);
  expect(reads).toBe(1);
  expect(screen.queryByText(/Saved a new version/)).toBeNull();
  await act(async () => write.deliver(jsonResponse(200, { data: row, meta: {} })));
  await screen.findByText(/Saved a new version/);
  expect(reads).toBe(2);
  expect(screen.getByText('Loading prices…')).toBeVisible();
  expect(screen.queryByText('Trade · Wholesale')).toBeNull();
  await act(async () => fresh.deliver(jsonResponse(200, { data: [row], meta: { more: false } })));
  expect(await screen.findByText('Trade · Wholesale')).toBeVisible();
  await act(async () => initial.deliver(jsonResponse(200, { data: [], meta: { more: false } })));
  expect(screen.getByText('Trade · Wholesale')).toBeVisible();
  expect(screen.queryByText(/No entries found/)).toBeNull();
  expect(button('History')).toBeVisible();
});
it('preserves the editor on rejection, then shows the revised list and both historical versions', async () => {
  const changed = {
    ...row,
    label: 'New terms',
    definition: { ...row.definition, name: 'New terms' },
    version: 2,
  };
  let writes = 0,
    reads = 0;
  const submissions: unknown[] = [];
  start(
    full,
    (url, body) => {
      if (url.endsWith('/history'))
        return jsonResponse(200, { data: [changed, row], meta: { more: false } });
      if (url.endsWith('/search')) {
        reads++;
        return jsonResponse(200, { data: [writes === 2 ? changed : row], meta: { more: false } });
      }
      if (url !== '/sales/pricing') throw Error('Unexpected request');
      submissions.push(body);
      if (++writes === 1)
        return jsonResponse(409, {
          error: { code: 'CONFLICT', message: 'A list with this name already exists.' },
        });
      return jsonResponse(200, { data: changed, meta: {} });
    },
    '/sales/price-lists',
  );
  await screen.findByText('Trade · Wholesale', {}, lazyRouteWait);
  await userEvent.click(button('Edit'));
  const input = screen.getByLabelText('List name');
  await userEvent.clear(input);
  await userEvent.type(input, 'Duplicate');
  await userEvent.click(button('Save price list'));
  expect(await screen.findByRole('alert')).toHaveTextContent('already exists');
  expect(input).toHaveValue('Duplicate');
  expect(screen.queryByText(/Saved a new version/)).toBeNull();
  expect(reads).toBe(1);
  await userEvent.clear(input);
  await userEvent.type(input, 'New terms');
  await userEvent.click(button('Save price list'));
  expect(await screen.findByText('New terms · Wholesale')).toBeVisible();
  expect(submissions[1]).toMatchObject({
    previous: { id: row.id, version: 1 },
    definition: changed.definition,
  });
  expect(reads).toBe(2);
  expect(screen.queryByText('Trade · Wholesale')).toBeNull();
  await userEvent.click(button('History'));
  expect(await screen.findByText('Trade · Wholesale')).toBeVisible();
  expect(screen.getByText('New terms · Wholesale')).toBeVisible();
});
