import { fireEvent, screen, waitFor } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import {
  priceOrderLine,
  sumOrder,
  receiptPermissions,
  receiveLine,
  type PurchaseOrder,
  type Receipt,
  type ReceiptAction,
} from '@ims/shared';
import {
  testUser,
  jsonResponse,
  sessionBody,
  healthBody,
  renderRoute,
  lazyRouteWait,
} from './utils';
import { receiptWorkbook } from '../src/modules/receiving/workbook';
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
  quantity: '3',
  unit: 'BOX',
  unitPrice: '100',
  discount: '0',
  tax: '0',
});
const stamp = { by: id, at };
const order: PurchaseOrder = {
  id,
  version: 2,
  revision: 1,
  number: 'PO-2026-00001',
  status: 'Approved',
  expectedDate: '2027-02-10',
  currency: 'KES',
  lines: [line],
  ...sumOrder([line]),
  supplier,
  warehouse: site,
  created: stamp,
  submitted: stamp,
  approved: stamp,
  changed: stamp,
  reason: null,
  auditId: id,
};

const prior = { quantity: '0', cents: 0 };
const input = { lineIndex: 0, quantity: '1', batch: null, serials: [] };
const note: Receipt = {
  id,
  number: 'GRN-2026-00001',
  version: 2,
  orderNumber: order.number!,
  status: 'Submitted',
  order: { orderId: id, version: 2, revision: 1, warehouseId: id },
  supplierId: id,
  supplierName: supplier.name,
  warehouseName: site.name,
  deliveryNote: '=1+1',
  deliveryDate: '2026-01-01',
  acceptedOnly: true,
  lines: [receiveLine(line, prior, input)],
  progressVersion: 0,
  totalCents: 10000,
  changedAt: at,
  postedAt: null,
  reason: null,
  sequence: null,
};
function fixture(actions: ReceiptAction[], enrolled = true) {
  const user = testUser(actions.length ? actions.map((a) => receiptPermissions[a]) : ['*']);
  if (actions.length) user.roles[0]!.isSystem = false;
  const call = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/refresh')) return jsonResponse(200, sessionBody(user));
    if (url.endsWith('/auth/me')) return jsonResponse(200, { data: user, meta: {} });
    if (url.endsWith('/health')) return jsonResponse(200, healthBody());
    if (url.endsWith('/access')) return jsonResponse(200, { data: enrolled ? actions : [] });
    if (url.includes('/orders?'))
      return jsonResponse(200, {
        data: [{ id, number: order.number, supplier: supplier.name, warehouse: site.name }],
        meta: { before: null },
      });
    if (url.endsWith('/orders/' + id))
      return jsonResponse(200, { data: { order, progress: [prior], progressVersion: 0 } });
    if (url.endsWith('/' + id)) return jsonResponse(200, { data: { note, actions } });
    if (init?.method === 'POST')
      return jsonResponse(409, { error: { code: 'CONFLICT', message: 'Order changed' } });
    return jsonResponse(200, { data: [note], meta: { before: null } });
  });
  vi.stubGlobal('fetch', call);
  renderRoute('/purchasing/grns');
  return call;
}
it('keeps wildcard accounts out of the receiving API', async () => {
  const calls = fixture([]);
  await screen.findByRole('button', { name: /Profile menu/ }, lazyRouteWait);
  expect(calls.mock.calls.some(([url]) => url.includes('goods-received-notes'))).toBe(false);
  expect(screen.queryByRole('link', { name: 'Goods received' })).toBeNull();
});
it('waits for receiving authority before loading scoped orders', async () => {
  const calls = fixture(['read', 'prepare'], false);
  await screen.findByText(/Receiving authority unavailable/, {}, lazyRouteWait);
  expect(calls.mock.calls.some(([url]) => url.includes('goods-received-notes?'))).toBe(false);
});
it('previews frozen quantities, explains excess and preserves unsaved entries on conflict', async () => {
  const calls = fixture(['read', 'prepare']);
  fireEvent.click(await screen.findByRole('button', { name: 'Record delivery' }, lazyRouteWait));
  fireEvent.click(await screen.findByRole('button', { name: /Select PO/ }));
  const quantity = await screen.findByLabelText(/Accepted quantity/);
  fireEvent.change(quantity, { target: { value: '4' } });
  expect(screen.getByText(/exceeds the outstanding/)).toBeInTheDocument();
  fireEvent.change(quantity, { target: { value: '1' } });
  expect(screen.getByText(/Accept 24 PCS · Remaining 48 PCS/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Supplier delivery note'), { target: { value: '0001' } });
  fireEvent.change(screen.getByLabelText('Actual delivery date'), {
    target: { value: '2026-01-01' },
  });
  const save = screen.getByRole('button', { name: 'Save draft' });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(save);
  await screen.findByRole('alert');
  expect(quantity).toHaveValue('1');
  fireEvent.click(save);
  await waitFor(() =>
    expect(
      calls.mock.calls.filter(
        ([url, init]) =>
          url.endsWith('/goods-received-notes') &&
          init?.method === 'POST' &&
          init.body === calls.mock.calls.at(-1)?.[1]?.body,
      ),
    ).toHaveLength(2),
  );
});
it('requires explicit independent review and omits unavailable actions', async () => {
  fixture(['read', 'post', 'review']);
  fireEvent.click(await screen.findByRole('button', { name: /Open GRN/ }, lazyRouteWait));
  const post = await screen.findByRole('button', { name: 'Approve and post stock' });
  expect(post).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(post).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Return for correction' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Export Excel' })).toBeNull();
});
it('exports editable calculations beside recorded values and isolates text', () => {
  const xml = strFromU8(unzipSync(receiptWorkbook(note))['xl/worksheets/sheet1.xml']!);
  expect(xml).toContain('<f>D7*E7</f>');
  expect(xml).toContain('<f>ROUND(H7*(C7+F7)/B7,0)-I7</f>');
  expect(xml).toContain('r="K7" s="3"><v>10000</v>');
  expect(xml).toContain('>=1+1</t>');
  expect(xml).not.toContain('<f>=1+1');
  expect(() =>
    receiptWorkbook({ ...note, lines: [{ ...note.lines[0]!, factor: '1.0000000000000001' }] }),
  ).toThrow(RangeError);
});
