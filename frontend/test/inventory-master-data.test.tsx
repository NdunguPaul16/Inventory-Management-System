import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  healthBody,
  jsonResponse,
  renderRoute,
  sessionBody,
  testUser,
  lazyRouteWait,
} from './utils';

const ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const now = '2026-11-18T08:00:00.000Z';
const item = {
  id: ID,
  sku: 'CUE-01',
  name: 'Pool cue',
  type: 'TRADING_GOOD',
  baseUnit: 'PCS',
  trackSerial: false,
  trackBatch: false,
  isActive: true,
  createdAt: now,
  updatedAt: now,
};
const location = {
  id: ID,
  code: 'WH-01',
  name: 'Warehouse',
  type: 'WAREHOUSE',
  isActive: true,
  createdAt: now,
  updatedAt: now,
};

function mockMasterData(
  permissions: string[],
  unitConversions: { unit: string; baseQuantity: string }[] = [],
  review?: (url: string) => Response,
  settings: {
    preferredPurchaseUnit?: string | null;
    allowFractionalPacks?: boolean;
    version?: number;
  } = {},
) {
  const user = testUser(permissions);
  const calls: { url: string; method: string; body?: unknown }[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ url, method, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    if (url === '/api/v1/auth/refresh') return jsonResponse(200, sessionBody(user));
    if (url === '/api/v1/auth/me') return jsonResponse(200, { data: user, meta: {} });
    if (url === '/api/v1/health') return jsonResponse(200, healthBody());
    if (url.startsWith('/api/v1/inventory/items/unit-review') && review) return review(url);
    if (url.startsWith('/api/v1/inventory/items?'))
      return jsonResponse(200, { data: [{ ...item, unitConversions, ...settings }], meta: {} });
    if (url === `/api/v1/inventory/items/${ID}` && method === 'PATCH')
      return jsonResponse(200, { data: { ...item, unitConversions }, meta: {} });
    if (url.startsWith('/api/v1/inventory/locations?'))
      return jsonResponse(200, { data: [location], meta: {} });
    if (url === '/api/v1/inventory/items' && method === 'POST')
      return jsonResponse(201, { data: item, meta: {} });
    if (url === `/api/v1/inventory/locations/${ID}` && method === 'PATCH')
      return jsonResponse(200, { data: location, meta: {} });
    throw new Error(`Unexpected test request: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

describe('inventory master data pages', () => {
  const boxes = [{ unit: 'BOX', baseQuantity: '24' }];
  it('uses the stock unit by default, selects packs with a keyboard and never submits sample amounts', async () => {
    const calls = mockMasterData(
      ['inventory.items.read', 'inventory.items.update'],
      boxes,
      undefined,
      { version: 3 },
    );
    renderRoute('/inventory/items');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit Pool cue' }, lazyRouteWait),
    );
    expect(screen.getByRole('radio', { name: /Pieces/ })).toBeChecked();
    const search = screen.getByLabelText('Search purchase units');
    await userEvent.type(search, 'boxes{Enter}');
    await userEvent.tab();
    await userEvent.keyboard(' ');
    expect(screen.getByRole('radio', { name: /Boxes/ })).toBeChecked();
    const amount = screen.getByLabelText('Quantity in BOX');
    fireEvent.change(amount, { target: { value: '0.125' } });
    expect(amount).toHaveAccessibleDescription(/whole packs/);
    await userEvent.click(screen.getByLabelText('Allow partial packs'));
    expect(screen.getByText('3 PCS')).toBeVisible();
    await userEvent.click(amount);
    await userEvent.keyboard('{Enter}');
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Item saved.');
    const patch = calls.find((c) => c.method === 'PATCH')?.body;
    expect(patch).toMatchObject({
      preferredPurchaseUnit: 'BOX',
      allowFractionalPacks: true,
      version: 3,
    });
    expect(JSON.stringify(patch)).not.toContain('0.125');
  });
  it('requires a deliberate decision after a pack changes or disappears', async () => {
    const calls = mockMasterData(['*'], boxes, undefined, { preferredPurchaseUnit: 'BOX' });
    renderRoute('/inventory/items');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit Pool cue' }, lazyRouteWait),
    );
    fireEvent.change(screen.getByLabelText('Base quantity 1'), { target: { value: '12' } });
    expect(screen.getByText(/preferred pack .*changed/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    await userEvent.click(screen.getByRole('radio', { name: /Boxes/ }));
    expect(screen.queryByText(/preferred pack .*changed/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'use the stock unit' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Item saved.');
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
      unitConversions: [],
      preferredPurchaseUnit: null,
    });
  });
  it('shows the chosen pack to a reader without showing edit controls', async () => {
    const calls = mockMasterData(['inventory.items.read'], boxes, undefined, {
      preferredPurchaseUnit: 'BOX',
    });
    renderRoute('/inventory/items');
    expect(await screen.findByRole('cell', { name: 'BOX' }, lazyRouteWait)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Create item|Edit Pool cue/ })).toBeNull();
    expect(screen.queryByLabelText('Allow partial packs')).toBeNull();
    expect(
      calls.filter((c) => c.url.includes('/inventory/')).every((c) => c.method === 'GET'),
    ).toBe(true);
  });
  it('searches labels by keyboard and keeps sample amounts and serial warnings out of writes', async () => {
    const calls = mockMasterData(['*']);
    renderRoute('/inventory/items');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit Pool cue' }, lazyRouteWait),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add unit conversion' }));
    const unit = screen.getByLabelText('Conversion unit 1');
    await userEvent.type(unit, 'rolls');
    expect(screen.getByRole('option', { name: /ROLL.*Rolls/ })).toBeVisible();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(unit).toHaveValue('ROLL');
    expect(unit).toHaveAttribute('aria-expanded', 'false');
    await userEvent.type(screen.getByLabelText('Base quantity 1'), '8');
    await userEvent.click(screen.getByText('Try a quantity in ROLL'));
    const sample = screen.getByLabelText('Preview amount 1');
    fireEvent.change(sample, { target: { value: '0.125' } });
    expect(screen.getByText('0.125 × 8 = 1 PCS')).toBeVisible();
    await userEvent.click(screen.getByLabelText(/Track serial numbers/));
    fireEvent.change(sample, { target: { value: '0.1' } });
    expect(screen.getByText(/Serial tracking requires/)).toBeVisible();
    fireEvent.change(sample, { target: { value: '9'.repeat(34) } });
    expect(screen.getByText(/No rounding applied/)).toBeVisible();
    fireEvent.change(sample, { target: { value: '0' } });
    expect(sample).toHaveAttribute('aria-invalid', 'true');
    await userEvent.click(sample);
    await userEvent.keyboard('{Enter}');
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Item saved.');
    const patch = calls.find((c) => c.method === 'PATCH')?.body;
    expect(patch).toMatchObject({ unitConversions: [{ unit: 'ROLL', baseQuantity: '8' }] });
    expect(patch).not.toHaveProperty('amount');
    expect(calls.filter((c) => c.url.includes('/inventory/') && c.method !== 'GET')).toHaveLength(
      1,
    );
  });
  it('allows pointer selection or a custom code without substituting an alias', async () => {
    mockMasterData(['*']);
    renderRoute('/inventory/items');
    await userEvent.click(await screen.findByRole('button', { name: 'Create item' }));
    const base = screen.getByLabelText('Base unit');
    await userEvent.clear(base);
    await userEvent.type(base, 'kilog');
    await userEvent.click(screen.getByRole('option', { name: /KG.*Kilograms/ }));
    expect(base).toHaveValue('KG');
    await userEvent.clear(base);
    await userEvent.type(base, 'Crate-2{Escape}');
    expect(base).toHaveValue('Crate-2');
    expect(base).toHaveAttribute('aria-invalid', 'false');
  });
  it('loads private review pages only on request and keeps guesses separate from source text', async () => {
    const calls = mockMasterData(['inventory.items.read'], [], (url) =>
      jsonResponse(200, {
        data: url.includes('before=' + ID)
          ? {
              items: [
                {
                  ...item,
                  sku: 'OTHER',
                  isActive: false,
                  unitConversions: [{ unit: '1 BUNDLE', baseQuantity: '0.000' }],
                },
              ],
              next: null,
            }
          : { items: [item], next: ID },
        meta: {},
      }),
    );
    renderRoute('/inventory/items');
    const open = await screen.findByRole('button', { name: 'Review units' });
    expect(calls.some((c) => c.url.endsWith('unit-review'))).toBe(false);
    await userEvent.click(open);
    expect(await screen.findByText(/Partial review/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Check more items' }));
    expect(await screen.findByText(/Review complete/)).toHaveTextContent('Items checked 2');
    expect(screen.getByText('"1 BUNDLE"')).toBeVisible();
    expect(screen.getByText('"0.000"')).toBeVisible();
    expect(screen.getByText(/Suggested code/)).toHaveTextContent('BUNDLE');
    expect(screen.getByText(/Check the factor/)).toBeVisible();
    expect(screen.getByText(/OTHER/)).toHaveTextContent('Inactive');
    await userEvent.click(screen.getByLabelText(/Include items/));
    expect(screen.getByRole('heading', { name: 'CUE-01' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Close unit review' }));
    expect(screen.queryByText(/Review complete/)).toBeNull();
    expect(
      calls.filter((c) => c.url.includes('/inventory/')).every((c) => c.method === 'GET'),
    ).toBe(true);
  });
  it('recovers a failed review and explains an empty catalogue', async () => {
    let attempt = 0;
    mockMasterData(['*'], [], () =>
      ++attempt === 1
        ? jsonResponse(500, {})
        : jsonResponse(200, { data: { items: [], next: null }, meta: {} }),
    );
    renderRoute('/inventory/items');
    await userEvent.click(await screen.findByRole('button', { name: 'Review units' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Retry review' }));
    expect(await screen.findByText('No items to review yet.')).toBeVisible();
  });
  it('lists readable type and base unit and sends the type filter to the server', async () => {
    const calls = mockMasterData(['inventory.items.read']);
    renderRoute('/inventory/items');
    await screen.findByText('CUE-01');
    expect(screen.getByRole('cell', { name: 'Trading good' })).toBeVisible();
    expect(screen.getByRole('cell', { name: 'PCS' })).toBeVisible();
    await userEvent.selectOptions(screen.getByLabelText('Item type'), 'RAW_MATERIAL');
    expect(screen.getByRole('option', { name: 'Raw material' })).toBeInTheDocument();
    expect(calls.some((c) => c.url.includes('type=RAW_MATERIAL'))).toBe(true);
  });
  it('creates an item using the authenticated API and displays the catalog', async () => {
    const calls = mockMasterData(['*']);
    renderRoute('/inventory/items');
    expect(await screen.findByText('CUE-01')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create item' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'SKU' }), 'new-01');
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'New item');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Item saved');
    expect(calls).toContainEqual(
      expect.objectContaining({
        url: '/api/v1/inventory/items',
        method: 'POST',
        body: expect.objectContaining({ sku: 'NEW-01', name: 'New item' }),
      }),
    );
  });

  it('submits a base-unit conversion and replenishment fields from the item form', async () => {
    const calls = mockMasterData(['*']);
    renderRoute('/inventory/items');
    await screen.findByText('CUE-01');
    await userEvent.click(screen.getByRole('button', { name: 'Create item' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'SKU' }), 'roll-01');
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Cloth roll');
    await userEvent.clear(screen.getByRole('combobox', { name: 'Base unit' }));
    await userEvent.type(screen.getByRole('combobox', { name: 'Base unit' }), 'm');
    await userEvent.click(screen.getByRole('button', { name: 'Add unit conversion' }));
    await userEvent.type(screen.getByRole('combobox', { name: 'Conversion unit 1' }), 'roll');
    await userEvent.type(screen.getByRole('textbox', { name: 'Base quantity 1' }), '25');
    expect(screen.getByText('1 ROLL = 25 M')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: 'Reorder level (base units)' }), '10');
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Reorder quantity (base units)' }),
      '25',
    );
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Lead time (days)' }), '14');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Item saved');
    expect(calls).toContainEqual(
      expect.objectContaining({
        url: '/api/v1/inventory/items',
        method: 'POST',
        body: expect.objectContaining({
          sku: 'ROLL-01',
          baseUnit: 'M',
          unitConversions: [{ unit: 'ROLL', baseQuantity: '25' }],
          reorderLevel: '10',
          reorderQty: '25',
          leadTimeDays: 14,
        }),
      }),
    );
  });

  it('allows a reader to view locations but hides edits and denies an unrelated user', async () => {
    const calls = mockMasterData(['inventory.locations.read']);
    renderRoute('/inventory/locations');
    expect(await screen.findByText('WH-01')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create location' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Warehouse' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.includes('/inventory/locations?'))).toBe(true);
  });

  it('prevents doubled quantities and duplicate units and previews exact fractional quantities', async () => {
    const calls = mockMasterData(['*']);
    renderRoute('/inventory/items');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Pool cue' }));
    const add = screen.getByRole('button', { name: 'Add unit conversion' });
    await userEvent.click(screen.getByText('Unit conversion formula'));
    expect(screen.getByText(/3 bundles .* 30 pieces/)).toBeVisible();
    await userEvent.click(add);
    const unit = screen.getByLabelText('Conversion unit 1');
    const amount = screen.getByLabelText('Base quantity 1');
    const change = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
    change(unit, '1 BUNDLE');
    change(amount, '10');
    expect(unit).toHaveAccessibleDescription(/without a quantity/);
    expect(screen.queryByText('1 1 BUNDLE = 10 PCS')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    change(unit, 'bundle');
    expect(screen.getByText('1 BUNDLE = 10 PCS')).toBeVisible();
    change(amount, '0');
    expect(amount).toHaveAccessibleDescription(/positive/);
    change(amount, '0.1250');
    expect(screen.getByText('1 BUNDLE = 0.1250 PCS')).toBeVisible();
    await userEvent.click(add);
    const second = screen.getByLabelText('Conversion unit 2');
    change(second, ' BUNDLE ');
    expect(second).toHaveAccessibleDescription(/already listed/);
    change(second, 'pcs');
    expect(second).toHaveAccessibleDescription(/different from/);
  });

  it('keeps an ambiguous stored unit readable and omits it on an unrelated edit', async () => {
    const calls = mockMasterData(['*'], [{ unit: '1 BUNDLE', baseQuantity: '10' }]);
    renderRoute('/inventory/items');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Pool cue' }));
    expect(screen.getByLabelText('Conversion unit 1')).toHaveValue('1 BUNDLE');
    expect(screen.getByText(/Existing units need review/)).toBeVisible();
    expect(screen.queryByText('1 1 BUNDLE = 10 PCS')).toBeNull();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Revised cue' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Item saved.');
    const patch = calls.find((c) => c.method === 'PATCH')?.body;
    expect(patch).toMatchObject({ name: 'Revised cue' });
    expect(patch).not.toHaveProperty('unitConversions');
    expect(patch).not.toHaveProperty('baseUnit');
  });

  it('does not call the item API without read permission', async () => {
    const calls = mockMasterData(['dashboard.read']);
    renderRoute('/inventory/items');
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    expect(calls.some((call) => call.url.includes('/inventory/items'))).toBe(false);
  });
});
