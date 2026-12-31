import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import {
  poPermissions,
  priceOrderLine,
  sumOrder,
  type POAction,
  type PurchaseOrder,
} from '@ims/shared';
import {
  renderRoute,
  testUser,
  jsonResponse,
  sessionBody,
  healthBody,
  lazyRouteWait,
} from './utils';
import { orderWorkbook } from '../src/modules/purchases/workbook';

const id = '1'.repeat(24),
  at = '2026-12-20T07:00:00.000Z';
const item = {
  id,
  sku: 'HANDLE',
  name: 'Cabinet handle',
  baseUnit: 'PCS',
  preferredPurchaseUnit: 'BOX',
  updatedAt: at,
  isActive: true,
  trackBatch: false,
  trackSerial: false,
  allowFractionalPacks: false,
  unitConversions: [{ unit: 'BOX', baseQuantity: '24' }],
};
const supplier = { id, name: 'Sample Hardware', updatedAt: at, paymentTermsDays: 30 };
const site = { id, code: 'WH', name: 'Main store', updatedAt: at };
const line = priceOrderLine(item, {
  itemId: id,
  itemUpdatedAt: at,
  quantity: '2',
  unit: 'BOX',
  unitPrice: '100',
  discount: '3',
  tax: '4',
});
const stamp = { by: id, at };
const order: PurchaseOrder = {
  id,
  version: 2,
  revision: 1,
  number: 'PO-2026-00001',
  status: 'Submitted',
  expectedDate: '2027-02-10',
  currency: 'KES',
  lines: [line],
  ...sumOrder([line]),
  supplier,
  warehouse: site,
  created: stamp,
  submitted: stamp,
  approved: null,
  changed: stamp,
  reason: null,
  auditId: id,
};
function fixture(
  actions: POAction[],
  rows: PurchaseOrder[] = [],
  enrolled = true,
  copy?: PurchaseOrder,
) {
  const user = testUser(actions.length ? actions.map((a) => poPermissions[a]) : ['*']);
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/refresh')) return jsonResponse(200, sessionBody(user));
    if (url.endsWith('/auth/me')) return jsonResponse(200, { data: user, meta: {} });
    if (url.endsWith('/health')) return jsonResponse(200, healthBody());
    if (url.endsWith('/access')) return jsonResponse(200, { data: enrolled ? actions : [] });
    if (url.includes('/choices?'))
      return jsonResponse(200, {
        data: [url.includes('kind=item') ? item : url.includes('kind=warehouse') ? site : supplier],
      });
    if (url.includes('/purchase-orders?'))
      return jsonResponse(200, { data: rows, meta: { before: null } });
    if (url.endsWith('/export') && init?.method === 'POST' && copy)
      return jsonResponse(200, { data: copy });
    if (init?.method === 'POST')
      return jsonResponse(409, {
        error: { code: 'CONFLICT', message: 'Terms changed. Reopen the order.' },
      });
    if (url.endsWith(id))
      return jsonResponse(200, {
        data: {
          order: rows.find((r) => r.id === id) ?? order,
          actions: actions.filter((a) => a !== 'read'),
        },
      });
    throw new Error('Unexpected request');
  });
  vi.stubGlobal('fetch', fetcher);
  renderRoute('/purchasing/orders');
  return fetcher;
}
it('keeps the administrator wildcard out of order navigation and order data', async () => {
  const calls = fixture([]);
  await screen.findByRole('button', { name: /Profile menu/ }, lazyRouteWait);
  expect(screen.queryByRole('link', { name: 'Purchase orders' })).toBeNull();
  expect(calls.mock.calls.some(([url]) => url.includes('purchase-orders'))).toBe(false);
});
it('hides orders and skips the list when literal read lacks enrollment', async () => {
  const calls = fixture(['read'], [], false);
  expect(
    await screen.findByText('Purchasing access unavailable.', {}, lazyRouteWait),
  ).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Purchase orders' })).toBeNull();
  expect(calls.mock.calls.some(([url]) => url.includes('/purchase-orders?'))).toBe(false);
});
it('uses scoped choices, respects whole packs and preserves a rejected draft for review', async () => {
  const calls = fixture(['read', 'create']);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'New order' }, lazyRouteWait));
  expect(screen.getByRole('link', { name: 'Purchase orders' })).toHaveAttribute(
    'href',
    '/purchasing/orders',
  );
  for (const [label, name] of [
    ['Supplier', 'Sample Hardware'],
    ['Receiving warehouse', 'WH Main store'],
    ['Add item', 'HANDLE Cabinet handle'],
  ] as const) {
    await user.click(screen.getByRole('searchbox', { name: label }));
    await user.click(await screen.findByRole('button', { name }));
  }
  expect(screen.getByLabelText('Purchase unit')).toHaveValue('BOX');
  const fill = (field: string, value: string) =>
    fireEvent.change(screen.getByLabelText(field), { target: { value } });
  fill('Expected delivery', '2027-02-10');
  fill('Unit price', '100');
  fill('Quantity', '0.5');
  expect(screen.getByText(/requires whole packs/)).toBeVisible();
  fill('Quantity', '2');
  fill('Discount', '3');
  fill('Tax', '4');
  expect(screen.getByText('48 PCS')).toBeVisible();
  expect(screen.getByText('Total KES 201.00')).toBeVisible();
  const save = screen.getByRole('button', { name: 'Save draft' });
  await user.click(save);
  expect(await screen.findByRole('alert')).toHaveTextContent('Terms changed');
  await user.click(save);
  const bodies = calls.mock.calls
    .filter(([url, i]) => url.endsWith('/purchase-orders') && i?.method === 'POST')
    .map(([, i]) => JSON.parse(String(i?.body)));
  expect(bodies).toHaveLength(2);
  expect(bodies[0]).toEqual(bodies[1]);
  expect(bodies[0].draft.lines[0].factor).toBeUndefined();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
});
it('requests a reason and sends the exact version only after confirmation', async () => {
  const calls = fixture(['read', 'reject', 'approve'], [order]);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: /PO-2026/ }, lazyRouteWait));
  await user.click(await screen.findByRole('button', { name: 'Return for correction' }));
  expect(screen.queryByText('Export Excel')).toBeNull();
  expect(screen.getByLabelText('Reason')).toBeRequired();
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Confirm price' } });
  await user.click(screen.getByRole('button', { name: 'Confirm reject' }));
  await waitFor(() => expect(calls.mock.calls.some(([s]) => s.endsWith('/actions'))).toBe(true));
  expect(
    JSON.parse(String(calls.mock.calls.find(([s]) => s.endsWith('/actions'))![1]?.body)),
  ).toMatchObject({ version: 2, reason: 'Confirm price', action: 'reject' });
});
const approved: PurchaseOrder = {
  ...order,
  version: 3,
  status: 'Approved',
  approved: { at, by: '2'.repeat(24) },
};
it.each([order, approved])(
  'prints the authorized $status snapshot and removes the temporary print view',
  async (saved) => {
    const calls = fixture(['read', 'export'], [saved], true, saved);
    const user = userEvent.setup();
    let printed = '';
    const print = vi.spyOn(window, 'print').mockImplementation(() => {
      printed = document.querySelector('#po-print')?.textContent ?? '';
    });
    try {
      await user.click(await screen.findByRole('button', { name: /PO-2026/ }, lazyRouteWait));
      await user.click(await screen.findByRole('button', { name: 'Print / Save PDF' }));
      await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
      for (const expected of [
        'Inventory inc',
        'PO-2026-00001',
        saved.status,
        'Sample Hardware',
        'Main store',
        'Cabinet handle',
        '2 BOX × 24 = 48 PCS',
        '201.00',
      ])
        expect(printed).toContain(expected);
      expect(printed.includes('Not valid for supply')).toBe(saved.status !== 'Approved');
      expect(printed).not.toContain(saved.auditId);
      expect(
        calls.mock.calls.filter(
          ([path, init]) => path.endsWith('/export') && init?.method === 'POST',
        ),
      ).toHaveLength(1);
      await waitFor(() => expect(document.querySelector('#po-print')).toBeNull());
    } finally {
      print.mockRestore();
    }
  },
);
it('blocks both document copies on a changed version', async () => {
  fixture(['read', 'export'], [order], true, approved);
  const user = userEvent.setup();
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    await user.click(await screen.findByRole('button', { name: /PO-2026/ }, lazyRouteWait));
    for (const name of ['Print / Save PDF', 'Export Excel']) {
      await user.click(await screen.findByRole('button', { name }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Order changed');
    }
    expect(print).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
    expect(document.querySelector('#po-print')).toBeNull();
  } finally {
    print.mockRestore();
    download.mockRestore();
  }
});
it('hides printing and Excel for readers without export authority', async () => {
  const calls = fixture(['read'], [order]);
  await userEvent.click(await screen.findByRole('button', { name: /PO-2026/ }, lazyRouteWait));
  await screen.findByRole('button', { name: 'Back to orders' });
  await screen.findByText('2 BOX × 24 = 48 PCS');
  for (const name of ['Print / Save PDF', 'Export Excel'])
    expect(screen.queryByRole('button', { name })).toBeNull();
  expect(calls.mock.calls.some(([path]) => path.endsWith('/export'))).toBe(false);
});
it('keeps both pack and amount formulas relative on later lines and totals the entire saved order', () => {
  const second = priceOrderLine(
    {
      ...item,
      id: '3'.repeat(24),
      allowFractionalPacks: true,
      unitConversions: [{ unit: 'BOX', baseQuantity: '8' }],
    },
    {
      itemId: '3'.repeat(24),
      itemUpdatedAt: at,
      quantity: '1.25',
      unit: 'BOX',
      unitPrice: '20.04',
      discount: '1.05',
      tax: '0.20',
    },
  );
  const lines = [line, second];
  const totals = sumOrder(lines);
  expect(totals.totalCents).toBe(22520);
  const sheet = unzipSync(orderWorkbook({ ...approved, lines, ...totals }));
  const xml = new DOMParser().parseFromString(
    strFromU8(sheet['xl/worksheets/sheet1.xml']!),
    'application/xml',
  );
  const read = (cell: string, tag: string) =>
    xml.querySelector('c[r="' + cell + '"] ' + tag)?.textContent;
  for (const row of [7, 8]) {
    expect(read('G' + row, 'f')).toBe('E' + row + '*F' + row);
    expect(read('L' + row, 'f')).toBe('E' + row + '*I' + row + '-J' + row + '+K' + row);
    expect(read('M' + row, 'f')).toBeUndefined();
  }
  expect(read('M7', 'v')).toBe('201.00');
  expect(read('M8', 'v')).toBe('24.20');
  for (const column of ['J', 'K', 'L', 'M'])
    expect(read(column + '9', 'f')).toBe('SUM(' + column + '7:' + column + '8)');
  expect(xml.querySelector('sheetProtection')).toBeNull();
});
it('keeps catalogue text inert and separates historical values from editable formulas', () => {
  const file = unzipSync(
    orderWorkbook({ ...order, lines: [{ ...line, name: '=SUM(A1:A3) & <text>' }] }),
  );
  const xml = strFromU8(file['xl/worksheets/sheet1.xml']!);
  expect(xml).toContain('=SUM(A1:A3) &amp; &lt;text&gt;');
  expect(xml).not.toContain('<f>=SUM');
  for (const f of ['E7*F7', 'E7*I7-J7+K7', 'SUM(L7:L7)']) expect(xml).toContain('<f>' + f + '</f>');
  expect(xml).toContain('r="M7" s="3"><v>201.00</v>');
  expect(strFromU8(file['xl/workbook.xml']!)).toContain('fullCalcOnLoad="1"');
  expect(() =>
    orderWorkbook({ ...order, lines: [{ ...line, quantity: '1234567890123456' }] }),
  ).toThrow();
});

it('[C] carries KES 104.20 from a half-pack quote to print and the editable order workbook', async () => {
  const priced = priceOrderLine(
    { ...item, allowFractionalPacks: true },
    {
      itemId: id,
      itemUpdatedAt: at,
      quantity: '0.5',
      unit: 'BOX',
      unitPrice: '210.40',
      discount: '2',
      tax: '1',
    },
  );
  const saved = { ...approved, lines: [priced], ...sumOrder([priced]) };
  expect(saved.totalCents).toBe(10420);
  fixture(['read', 'export'], [saved], true, saved);
  const user = userEvent.setup();
  let printed = '';
  const print = vi.spyOn(window, 'print').mockImplementation(() => {
    printed = document.querySelector('#po-print')?.textContent ?? '';
  });
  try {
    await user.click(await screen.findByRole('button', { name: /PO-2026/ }, lazyRouteWait));
    await user.click(await screen.findByRole('button', { name: 'Print / Save PDF' }));
    await waitFor(() => expect(printed).toContain('104.20'));
    expect(printed).toContain('12 PCS');
  } finally {
    print.mockRestore();
  }
  const xml = new DOMParser().parseFromString(
    strFromU8(unzipSync(orderWorkbook(saved))['xl/worksheets/sheet1.xml']!),
    'application/xml',
  );
  const value = (cell: string, tag = 'v') =>
    xml.querySelector('c[r="' + cell + '"] ' + tag)?.textContent;
  expect(value('M7')).toBe('104.20');
  expect(value('L7', 'f')).toBe('E7*I7-J7+K7');
  expect(value('L8', 'f')).toBe('SUM(L7:L7)');
  expect(saved.totalCents).toBe(10420);
});
