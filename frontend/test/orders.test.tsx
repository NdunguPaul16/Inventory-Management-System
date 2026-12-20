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
function fixture(actions: POAction[], rows: PurchaseOrder[] = [], enrolled = true) {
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
    if (init?.method === 'POST')
      return jsonResponse(409, {
        error: { code: 'CONFLICT', message: 'Terms changed. Reopen the order.' },
      });
    if (url.endsWith(id))
      return jsonResponse(200, { data: { order, actions: actions.filter((a) => a !== 'read') } });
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
