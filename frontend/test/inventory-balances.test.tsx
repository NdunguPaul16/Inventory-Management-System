import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { healthBody, jsonResponse, renderRoute, sessionBody, testUser } from './utils';

const ITEM_A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const ITEM_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const LOCATION_A = 'cccccccccccccccccccccccc';
const LOCATION_B = 'dddddddddddddddddddddddd';

const records = [
  {
    _id: '111111111111111111111111',
    itemId: {
      _id: ITEM_A,
      sku: 'CUE-001',
      name: 'Pool cue',
      type: 'TRADING_GOOD',
      baseUnit: 'PCS',
    },
    locationId: { _id: LOCATION_A, code: 'WH', name: 'Warehouse', type: 'WAREHOUSE' },
    onHand: { $numberDecimal: '2.5' },
    reserved: { $numberDecimal: '0' },
    value: 12550,
    version: 1,
    lastMovementAt: '2026-11-18T08:00:00.000Z',
  },
  {
    _id: '222222222222222222222222',
    itemId: {
      _id: ITEM_B,
      sku: 'BALL-002',
      name: 'Pool ball',
      type: 'TRADING_GOOD',
      baseUnit: 'PCS',
    },
    locationId: { _id: LOCATION_B, code: 'SHOP', name: 'Showroom', type: 'SHOWROOM' },
    onHand: { $numberDecimal: '3' },
    reserved: { $numberDecimal: '1' },
    value: 4800,
    version: 2,
  },
];

function mockBalancesApi(
  permissions = ['inventory.balances.read'],
  balanceStatus = 200,
  pages?: (typeof records)[],
) {
  const user = testUser(permissions);
  const fetchMock = vi.fn(async (url: string) => {
    if (url === '/api/v1/auth/refresh') return jsonResponse(200, sessionBody(user));
    if (url === '/api/v1/auth/me') return jsonResponse(200, { data: user, meta: {} });
    if (url === '/api/v1/health') return jsonResponse(200, healthBody());
    if (url.startsWith('/api/v1/inventory/balances?')) {
      const params = new URL(url, 'https://local.test').searchParams;
      const term = params.get('q')?.toLowerCase() ?? '';
      const locationCode = params.get('locationCode');
      const pageRecords = locationCode
        ? records
        : pages
          ? (pages[params.has('before') ? 1 : 0] ?? [])
          : records;
      const filtered = pageRecords.filter(
        (record) =>
          (!term ||
            `${record.itemId.sku} ${record.itemId.name} ${record.locationId.code} ${record.locationId.name}`
              .toLowerCase()
              .includes(term)) &&
          (!locationCode || record.locationId.code === locationCode),
      );
      return balanceStatus === 200
        ? jsonResponse(200, { data: filtered, meta: {} })
        : jsonResponse(balanceStatus, {
            error: { code: 'SERVICE_UNAVAILABLE', message: 'Unavailable' },
          });
    }
    throw new Error(`Unexpected test request: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('stock balances page', () => {
  it('explains why a new item has no balance and hides opening stock from a reader', async () => {
    mockBalancesApi(undefined, 200, [[]]);
    renderRoute('/inventory/balances');
    expect(await screen.findByText(/Creating an item adds it to the catalogue/)).toBeVisible();
    expect(screen.queryByRole('link', { name: 'review opening stock' })).toBeNull();
  });
  it('offers an authorized opening stock review and clears a failed search without posting', async () => {
    const calls = mockBalancesApi(['inventory.balances.read', 'inventory.opening.request'], 200, [
      [],
    ]);
    renderRoute('/inventory/balances');
    expect(await screen.findByRole('link', { name: 'review opening stock' })).toHaveAttribute(
      'href',
      '/inventory/opening-stock',
    );
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search stock' }), 'missing');
    await userEvent.click(screen.getByRole('button', { name: 'Search all balances' }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Clear filters and show all' }),
    );
    expect(await screen.findByText('No stock balances yet.')).toBeVisible();
    expect(screen.getByRole('searchbox', { name: 'Search stock' })).toHaveValue('');
    expect(calls.mock.calls.some(([url]) => url.includes('/opening'))).toBe(false);
  });
  it('shows quantities and FIFO values and filters by item and location', async () => {
    const fetchMock = mockBalancesApi();
    renderRoute('/inventory/balances');
    expect(await screen.findByText('CUE-001')).toBeInTheDocument();
    expect(screen.getByText('BALL-002')).toBeInTheDocument();
    expect(screen.getByText('2.5 PCS')).toBeInTheDocument();
    expect(screen.getByText(/Ksh\s*125\.50/)).toBeInTheDocument();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search stock' }), 'cue');
    await userEvent.click(screen.getByRole('button', { name: 'Search all balances' }));
    expect(screen.queryByText('BALL-002')).not.toBeInTheDocument();
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Search stock' }));
    await userEvent.click(screen.getByRole('button', { name: 'Search all balances' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Location code' }), 'shop');
    await userEvent.click(screen.getByRole('button', { name: 'Search all balances' }));
    expect(screen.queryByText('CUE-001')).not.toBeInTheDocument();
    expect(screen.getByText('BALL-002')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => url.includes('locationCode=SHOP'))).toBe(true);
  });

  it('does not request balances for a user without permission', async () => {
    const fetchMock = mockBalancesApi(['dashboard.read']);
    renderRoute('/inventory/balances');
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url]) => url.startsWith('/api/v1/inventory/balances?')),
    ).toBe(false);
  });

  it('offers a retry when the balance request fails', async () => {
    mockBalancesApi(['inventory.balances.read'], 503);
    renderRoute('/inventory/balances');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load stock balances');
  });

  it('requests the next balance page using the last balance id', async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) => ({
      ...records[0]!,
      _id: String(100 + index).padStart(24, '0'),
      itemId: { ...records[0]!.itemId, sku: `CUE-${index}` },
    }));
    const fetchMock = mockBalancesApi(['inventory.balances.read'], 200, [firstPage, [records[1]!]]);
    renderRoute('/inventory/balances');
    expect(await screen.findByText('CUE-0')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('BALL-002')).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url]) => url.includes(`before=${firstPage.at(-1)!._id}`)),
    ).toBe(true);
  });

  it('filters by a location absent from the initial balance page', async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) => ({
      ...records[0]!,
      _id: String(100 + index).padStart(24, '0'),
      itemId: { ...records[0]!.itemId, sku: `CUE-${index}` },
    }));
    const fetchMock = mockBalancesApi(['inventory.balances.read'], 200, [firstPage, [records[1]!]]);
    renderRoute('/inventory/balances');
    expect(await screen.findByText('CUE-0')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: 'Location code' }), 'shop');
    await userEvent.click(screen.getByRole('button', { name: 'Search all balances' }));
    expect(await screen.findByText('BALL-002')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => url.includes('locationCode=SHOP'))).toBe(true);
    expect(fetchMock.mock.calls.some(([url]) => url.includes('&before='))).toBe(false);
  });
});
