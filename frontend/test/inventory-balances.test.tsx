import { screen, waitFor } from '@testing-library/react';
import { strFromU8, unzipSync } from 'fflate';
import { balanceWorkbook } from '../src/modules/inventory/balance-export';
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
    if (
      url.startsWith('/api/v1/inventory/balances?') ||
      url.startsWith('/api/v1/inventory/balances/export?')
    ) {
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
    expect(screen.queryByRole('button', { name: /Export this page/ })).toBeNull();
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
    const fetchMock = mockBalancesApi(['inventory.balances.read', 'inventory.valuation.read']);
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
    expect(screen.queryByRole('button', { name: /Export this page/ })).toBeNull();
    expect(
      fetchMock.mock.calls.some(([url]) => url.startsWith('/api/v1/inventory/balances?')),
    ).toBe(false);
  });

  it('offers a retry when the balance request fails', async () => {
    mockBalancesApi(['inventory.balances.read'], 503);
    renderRoute('/inventory/balances');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load stock balances');
    expect(screen.queryByRole('button', { name: /Export this page/ })).toBeNull();
  });

  it('rechecks only the filtered export page without mutating any records', async () => {
    const requests = mockBalancesApi([
      'inventory.balances.read',
      'inventory.valuation.read',
      'inventory.balances.export',
    ]);
    renderRoute('/inventory/balances');
    await screen.findByText('CUE-001');
    await userEvent.type(screen.getByRole('searchbox'), 'ball');
    await userEvent.click(screen.getByRole('button', { name: 'Search all balances' }));
    await waitFor(() => expect(screen.queryByText('CUE-001')).toBeNull());
    await screen.findByText('BALL-002');
    const before = requests.mock.calls.length;
    const create = vi.fn((_file: Blob) => 'blob:fixture');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const original = URL.createObjectURL;
    URL.createObjectURL = create;
    try {
      await userEvent.click(screen.getByRole('button', { name: 'Export this page to Excel' }));
      await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
      expect(requests.mock.calls).toHaveLength(before + 1);
      expect(requests.mock.calls[before]?.[0]).toBe(
        '/api/v1/inventory/balances/export?limit=20&q=ball',
      );
      const file = create.mock.calls[0]![0];
      const bytes = await new Promise<Uint8Array>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(file);
      });
      const sheet = strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']!);
      expect(sheet).toContain('BALL-002');
      expect(sheet).not.toContain('CUE-001');
      expect(sheet).toContain('<f>SUM(J7:J7)</f>');
    } finally {
      URL.createObjectURL = original;
      click.mockRestore();
    }
  });

  it('uses only internal Excel formulas, exact quantities and literal catalogue text', () => {
    const first = records[0]!;
    const hostile = '=1+1</t><f>9</f> & "quoted"';
    const files = unzipSync(
      balanceWorkbook(
        [{ ...first, itemId: { ...first.itemId, sku: '0001', name: hostile } }, records[1]!],
        2,
      ),
    );
    for (const bytes of Object.values(files))
      expect(
        new DOMParser()
          .parseFromString(strFromU8(bytes), 'application/xml')
          .querySelector('parsererror'),
      ).toBeNull();
    const xml = strFromU8(files['xl/worksheets/sheet1.xml']!);
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const cell = (ref: string) => doc.querySelector('c[r="' + ref + '"]')!;
    expect(cell('B7').textContent).toBe('0001');
    expect(cell('C7').getAttribute('t')).toBe('inlineStr');
    expect(cell('C7').textContent).toBe(hostile);
    expect(cell('F7').textContent).toBe('2.5');
    expect(cell('G7').textContent).toBe('0');
    expect(cell('I7').textContent).toBe('12550');
    expect(Array.from(doc.querySelectorAll('f'), (c) => c.textContent)).toEqual([
      'F7-G7',
      'I7/100',
      'F8-G8',
      'I8/100',
      'SUM(J7:J8)',
    ]);
    expect(xml).not.toContain(first._id);
    expect(xml).not.toContain(ITEM_A);
    expect(xml).not.toContain(LOCATION_A);
  });

  it('rejects empty, overlong, malformed or unsafe numeric exports', () => {
    const first = records[0]!;
    expect(() => balanceWorkbook([], 1)).toThrow();
    expect(() =>
      balanceWorkbook(
        Array.from({ length: 21 }, () => first),
        1,
      ),
    ).toThrow();
    for (const raw of ['1.000000000000001', '1e-400', '-1', '1</v><f>2</f>', 'NaN']) {
      expect(() => balanceWorkbook([{ ...first, reserved: { $numberDecimal: raw } }], 1)).toThrow();
    }
    expect(() => balanceWorkbook([{ ...first, value: 999999999999999 }, first], 1)).toThrow();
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

it('S03 an authorized financial exporter sees and can copy the same page cost in KES', async () => {
  const rows = [{ ...records[0]!, value: 10420 }];
  mockBalancesApi(
    ['inventory.balances.read', 'inventory.valuation.read', 'inventory.balances.export'],
    200,
    [rows],
  );
  renderRoute('/inventory/balances');
  expect((await screen.findAllByText(/Ksh\s*104\.20/)).length).toBeGreaterThan(0);
  expect(screen.getByRole('button', { name: /Export this page to Excel/ })).toBeEnabled();
  const sheet = unzipSync(balanceWorkbook(rows, 1))['xl/worksheets/sheet1.xml']!;
  const xml = new DOMParser().parseFromString(strFromU8(sheet), 'application/xml');
  expect(xml.querySelector('c[r="I7"] v')?.textContent).toBe('10420');
  expect(xml.querySelector('c[r="J7"] f')?.textContent).toBe('I7/100');
});

it('excludes monetary cells, totals and formula inputs from every quantity-only workbook part', () => {
  const quantityOnly = records.map(({ value: _withheld, ...record }) => record);
  const files = unzipSync(balanceWorkbook(quantityOnly, 1));
  const contents = Object.values(files)
    .map((bytes) => strFromU8(bytes))
    .join('');
  expect(contents).not.toMatch(/FIFO|cents|KES|12550|4800|SUM\(|r="[IJ]\d+"/);
  const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!);
  expect(sheet).toContain('<f>F7-G7</f>');
  expect(sheet).toContain('CUE-001');
  expect(() => balanceWorkbook([quantityOnly[0]!, records[1]!], 1)).toThrow();
  const zero = balanceWorkbook([{ ...records[0]!, value: 0 }], 1);
  expect(strFromU8(unzipSync(zero)['xl/worksheets/sheet1.xml']!)).toMatch(/r="I7"[^>]*><v>0<\/v>/);
});
it('never displays or offers to copy a cached monetary value without the matching rights', async () => {
  mockBalancesApi(['inventory.balances.read']);
  renderRoute('/inventory/balances');
  expect(await screen.findByText('2.5 PCS')).toBeVisible();
  expect(screen.queryByText(/FIFO|Ksh|KES/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Export this page/ })).toBeNull();
});

it('explains missing location authority without showing empty balances or a value', async () => {
  mockBalancesApi(['inventory.balances.read'], 403);
  renderRoute('/inventory/balances');
  expect(await screen.findByRole('alert')).toHaveTextContent(/location assignment/);
  expect(screen.queryByText(/No stock balances|Ksh|KES/)).toBeNull();
});
