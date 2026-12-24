import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { pickingPermissions } from '@ims/shared';
import {
  healthBody,
  jsonResponse,
  lazyRouteWait,
  renderRoute,
  sessionBody,
  testUser,
} from './utils';

const site = { id: 'a'.repeat(24), code: 'WEST', name: 'West store' };
const row = {
  id: 'b'.repeat(24),
  number: 'SO-2026-00001',
  warehouse: site.name,
  confirmedAt: '2026-12-20T08:00:00.000Z',
  customer: { name: 'Sample shop', customerNo: 'CUS-2026-00001' },
  progress: 'Awaiting delivery',
  evidence: 'unavailable',
};
const line = {
  name: 'Cable',
  sku: 'AB',
  unit: 'ROLL',
  quantity: '1',
  baseQuantity: '10',
  baseUnit: 'M',
  factor: '10',
  delivered: null,
  outstanding: '10',
  onHand: '10',
  reserved: '0.125',
  available: '9.875',
  covered: '9.875',
  shortage: '0.125',
  trackBatch: true,
  trackSerial: false,
};
const page = (data = [row], next: string | null = null) =>
  jsonResponse(200, { data, sites: [site], next });
const detail = () =>
  jsonResponse(200, {
    data: {
      ...row,
      draftNumber: 'SD-2026-00001',
      version: 2,
      lines: [
        line,
        {
          ...line,
          name: 'Tools',
          sku: 'TW',
          trackBatch: false,
          trackSerial: true,
          unit: 'PCS',
          baseUnit: 'PCS',
          factor: '1',
          baseQuantity: '1',
          outstanding: '1',
          reserved: '0',
          available: '10',
          covered: '1',
          shortage: '0',
        },
      ],
    },
  });
function start(
  respond: (url: string, body: Record<string, string>) => Response | Promise<Response>,
  permissions: string[] = [...pickingPermissions],
) {
  const user = testUser(permissions);
  const mock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/v1/auth/refresh') return jsonResponse(200, sessionBody(user));
    if (url === '/api/v1/auth/me') return jsonResponse(200, { data: user, meta: {} });
    if (url === '/api/v1/health') return jsonResponse(200, healthBody());
    return respond(url, JSON.parse(String(options?.body ?? '{}')));
  });
  vi.stubGlobal('fetch', mock);
  renderRoute('/sales/picking', 60000);
  return mock;
}
const button = (name: string) => screen.getByRole('button', { name });
const preview = 'Preview picking for ' + row.number;
it.each(
  [['*'], ['sales.orders.read'], ['sales.*'], pickingPermissions.slice(0, 3)].map((p) => [p]),
)('denies navigation and requests without all exact grants %j', async (permissions) => {
  const mock = start(() => page(), permissions!);
  await screen.findByRole('heading', { name: 'Access denied' }, lazyRouteWait);
  expect(screen.queryByRole('link', { name: 'Sales deliveries' })).toBeNull();
  expect(mock.mock.calls.some(([url]) => url.includes('/picking'))).toBe(false);
});
it('keeps shortages and tracking visible, expands details and discards stale results on denial', async () => {
  let denied = false;
  start((url) => (url.endsWith('/search') ? page() : denied ? jsonResponse(403, {}) : detail()));
  const user = userEvent.setup();
  const open = await screen.findByRole('button', { name: preview }, lazyRouteWait);
  open.focus();
  expect(screen.getByRole('link', { name: 'Sales deliveries' })).toHaveAttribute(
    'href',
    '/sales/picking',
  );
  await user.keyboard('{Enter}');
  await screen.findByText('Short by 0.125 M');
  expect(screen.getByText('Batch reference required')).toBeVisible();
  expect(screen.getByText('Serial number required for each unit')).toBeVisible();
  expect(screen.getByText(/does not reserve stock/)).toBeVisible();
  expect(screen.getAllByText(/Delivered unavailable/, { selector: 'p' })[0]!.textContent).toContain(
    '1 ROLL',
  );
  await user.click(screen.getAllByText('Stock and conversion details')[0]!);
  expect(screen.getByText('1 ROLL = 10 M at confirmation')).toBeVisible();
  expect(screen.getByText(/On hand 10 M/)).toBeVisible();
  denied = true;
  await user.click(button('Refresh stock'));
  await screen.findByText(/Access denied/);
  expect(screen.queryByText('Short by 0.125 M')).toBeNull();
});
it('applies filters before paging, retains criteria after a preview and clears the cursor', async () => {
  const sent: Record<string, string>[] = [];
  start((url, body) => {
    if (!url.endsWith('/search')) return detail();
    sent.push(body);
    return body.progress === 'Fully delivered'
      ? page([])
      : page([row], body.cursor ? null : row.id);
  });
  const user = userEvent.setup();
  await screen.findByRole('button', { name: preview }, lazyRouteWait);
  expect(sent[0]?.progress).toBe('Outstanding');
  await user.type(screen.getByLabelText('Customer name or reference'), 'Sam');
  await user.type(screen.getByLabelText('Order number'), 'SO-');
  await user.selectOptions(screen.getByLabelText('Warehouse'), site.id);
  await user.click(button('Search deliveries'));
  await user.click(await screen.findByRole('button', { name: 'More orders' }));
  await screen.findByRole('button', { name: 'Previous orders' });
  expect(sent.at(-1)).toMatchObject({
    customer: 'Sam',
    order: 'SO-',
    warehouseId: site.id,
    cursor: row.id,
  });
  await user.click(button(preview));
  await screen.findByText(/Short by/);
  await user.click(button('Back to deliveries'));
  await screen.findByRole('button', { name: 'Previous orders' });
  expect(screen.getByLabelText('Order number')).toHaveValue('SO-');
  await user.selectOptions(screen.getByLabelText('Delivery status'), 'Fully delivered');
  await user.click(button('Search deliveries'));
  await screen.findByText(/No matching deliveries/);
  expect(sent.at(-1)?.cursor).toBeUndefined();
  await user.click(button('Clear filters'));
  await screen.findByRole('button', { name: preview });
  expect(sent.at(-1)).toEqual(sent[0]);
});
it('distinguishes loading, error, retry and an empty queue', async () => {
  let finish!: (r: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  let first = true;
  start(() => {
    if (first) {
      first = false;
      return pending;
    }
    return page([]);
  });
  await screen.findByText('Loading deliveries…', {}, lazyRouteWait);
  finish(jsonResponse(500, {}));
  await screen.findByText(/Could not load delivery/);
  await userEvent.click(button('Retry'));
  await screen.findByText(/No outstanding sales orders/);
});
