import { PrintReceipt } from '../src/modules/receiving/ReceiptDocument';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { it, expect, vi } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import {
  priceOrderLine,
  sumOrder,
  receiptPermissions,
  quantityReceipt,
  quantitySource,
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
function fixture(
  actions: ReceiptAction[],
  enrolled = true,
  list?: (params: URLSearchParams) => Response | Promise<Response>,
) {
  const user = testUser(actions.length ? actions.map((a) => receiptPermissions[a]) : ['*']);
  if (actions.length) user.roles[0]!.isSystem = false;
  const call = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/refresh')) return jsonResponse(200, sessionBody(user));
    if (url.endsWith('/auth/me')) return jsonResponse(200, { data: user, meta: {} });
    if (url.endsWith('/health')) return jsonResponse(200, healthBody());
    if (url.endsWith('/access')) return jsonResponse(200, { data: enrolled ? actions : [] });
    if (url.includes('/orders?') && list)
      return list(new URL(url, 'https://example.test').searchParams);
    if (url.includes('/orders?'))
      return jsonResponse(200, {
        data: [{ id, number: order.number, supplier: supplier.name, warehouse: site.name }],
        meta: { before: null },
      });
    if (url.endsWith('/orders/' + id))
      return jsonResponse(200, {
        data: actions.includes('costs.read')
          ? { order, progress: [prior], progressVersion: 0 }
          : quantitySource.parse({
              order: {
                ...order,
                lines: order.lines.map((l) => ({ ...l, costReviewRequired: false })),
              },
              progress: [prior],
              progressVersion: 0,
            }),
      });
    if (url.endsWith('/' + id))
      return jsonResponse(200, {
        data: {
          note: actions.includes('costs.read') ? note : quantityReceipt.parse(note),
          actions,
        },
      });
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
  expect(screen.queryByText(/Proposed KES/)).toBeNull();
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
  fixture(['read', 'post', 'review', 'costs.read']);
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

const approved = { id, number: order.number, supplier: supplier.name, warehouse: site.name };
function page(delivery: unknown, before: string | null = null) {
  return jsonResponse(200, { data: [{ ...approved, delivery }], meta: { before } });
}
const partial = {
  status: 'Part received',
  lines: [
    { lineIndex: 0, outstanding: '0', baseUnit: 'PCS' },
    { lineIndex: 1, outstanding: '0.75', baseUnit: 'KG' },
    { lineIndex: 2, outstanding: '12', baseUnit: 'PCS' },
    { lineIndex: 3, outstanding: '5', baseUnit: 'L' },
  ],
};
it('shows separate approval and delivery labels, filters across pages and restores completed orders by keyboard', async () => {
  const user = userEvent.setup();
  const queries: URLSearchParams[] = [];
  fixture(['read', 'prepare'], true, (params) => {
    queries.push(params);
    if (!params.has('outstanding'))
      return page({ status: 'Fully received', lines: [partial.lines[0]] });
    if (params.has('before'))
      return page({
        status: 'Awaiting delivery',
        lines: [{ lineIndex: 0, outstanding: '72', baseUnit: 'PCS' }],
      });
    return page(partial, id);
  });
  await user.click(await screen.findByRole('button', { name: 'Record delivery' }, lazyRouteWait));
  await screen.findByText('Fully received');
  expect(screen.getByText('Main store · Approved')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Select PO/ })).toBeEnabled();
  await user.type(screen.getByRole('searchbox'), 'Sample');
  await user.tab();
  const only = screen.getByRole('checkbox', { name: 'Outstanding only' });
  expect(only).toHaveFocus();
  await user.keyboard('[Space]');
  await screen.findByText('Part received');
  expect(only).toHaveFocus();
  expect(screen.getByText('0.75 KG')).toBeVisible();
  expect(screen.getByText('12 PCS')).toBeVisible();
  const detail = screen.getByText(/More outstanding lines/);
  expect(screen.getByText('5 L')).not.toBeVisible();
  await user.click(detail);
  expect(screen.getByText('5 L')).toBeVisible();
  expect(screen.getByText('0 PCS')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByText('Awaiting delivery');
  expect(screen.getByRole('group', { name: 'Approved orders' })).toHaveFocus();
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({
    q: 'Sample',
    outstanding: 'true',
    before: id,
  });
  await user.click(screen.getByRole('button', { name: 'Previous' }));
  await screen.findByText('Part received');
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByText('Awaiting delivery');
  await user.click(only);
  await screen.findByText('Fully received');
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({ q: 'Sample' });
  expect(screen.queryByRole('button', { name: 'Previous' })).toBeNull();
});
it('refreshes the same search after another receiver completes an order and rejects stale filter data', async () => {
  let completed = false;
  fixture(['read', 'prepare'], true, () =>
    page(completed ? { status: 'Fully received', lines: [partial.lines[0]] } : partial),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Record delivery' }, lazyRouteWait));
  await screen.findByText('Part received');
  completed = true;
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByText('Fully received');
  expect(screen.queryByText('0.75 KG')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Outstanding only' }));
  await screen.findByRole('button', { name: /List unavailable. Retry/ });
  expect(screen.queryByText('Fully received')).toBeNull();
});
it('removes previous quantities and explains a denied repeat read after access changes', async () => {
  let allowed = true;
  fixture(['read', 'prepare'], true, () =>
    allowed
      ? page(partial)
      : jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'Access denied' } }),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Record delivery' }, lazyRouteWait));
  await screen.findByText('0.75 KG');
  allowed = false;
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByText(/no longer have access/);
  expect(screen.queryByText('0.75 KG')).toBeNull();
  expect(screen.queryByRole('button', { name: /Select PO/ })).toBeNull();
});
it('announces pending, unavailable, inconsistent and empty results and retries without losing the filter', async () => {
  let resolve!: (response: Response) => void;
  const pending = new Promise<Response>((done) => {
    resolve = done;
  });
  let retry = false;
  fixture(['read', 'prepare'], true, (params) => {
    if (!params.has('outstanding')) return pending;
    if (retry) return jsonResponse(200, { data: [], meta: { before: null } });
    retry = true;
    return jsonResponse(409, { error: { code: 'CONFLICT', message: 'Check progress' } });
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Record delivery' }, lazyRouteWait));
  await screen.findByText('Loading…');
  resolve(page(null));
  await screen.findByText(/Delivery progress unavailable/);
  expect(screen.queryByText('Fully received')).toBeNull();
  const only = screen.getByRole('checkbox', { name: 'Outstanding only' });
  fireEvent.click(only);
  await screen.findByText(/could not be verified/);
  fireEvent.click(screen.getByRole('button', { name: /List unavailable. Retry/ }));
  await screen.findByText(/No outstanding deliveries match/);
  expect(only).toBeChecked();
});
it('keeps the operational receipt and editable quantity formulas without hidden purchase amounts', async () => {
  fixture(['read', 'export']);
  fireEvent.click(await screen.findByRole('button', { name: /Open GRN/ }, lazyRouteWait));
  expect(await screen.findByText(/Quantities only/)).toBeVisible();
  expect(screen.queryByText(/KES|Delivery value|Order line net/)).toBeNull();
  const files = unzipSync(receiptWorkbook(quantityReceipt.parse(note)));
  const all = Object.values(files)
    .map((bytes) => strFromU8(bytes))
    .join('');
  expect(all).toContain('<f>D7*E7</f>');
  expect(all).toContain('<f>B7-C7-F7</f>');
  expect(all).toContain('HANDLE');
  expect(all).not.toMatch(/KES|cents|ROUND\(|SUM\(|<v>10000<\/v>/i);
});
it('uses the same projection for the print document, including genuine financial zero', () => {
  const close = vi.fn();
  const view = render(<PrintReceipt note={quantityReceipt.parse(note)} close={close} />);
  const content = () => document.getElementById('grn-print')!.textContent;
  expect(content()).toContain('24 PCS');
  expect(content()).not.toMatch(/KES|Delivery value|Order line net/);
  view.rerender(<PrintReceipt note={note} close={close} />);
  expect(content()).toContain('Delivery value KES 100.00');
  expect(content()).toContain('Previously assigned KES 0.00');
  view.unmount();
});
