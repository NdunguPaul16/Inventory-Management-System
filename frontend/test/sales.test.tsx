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
import { draftRights } from '@ims/shared';
import { example } from './sales-fixture';
const full = ['customers.read', 'inventory.items.read', ...Object.values(draftRights)];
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
) {
  const user = testUser(permissions);
  const mock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/v1/auth/refresh') return jsonResponse(200, sessionBody(user));
    if (url === '/api/v1/auth/me') return jsonResponse(200, { data: user, meta: {} });
    if (url === '/api/v1/health') return jsonResponse(200, healthBody());
    return respond(url.replace('/api/v1', ''), JSON.parse(String(options?.body ?? '{}')));
  });
  vi.stubGlobal('fetch', mock);
  renderRoute('/sales/drafts');
  return mock;
}

const list = () => jsonResponse(200, { data: [summary], meta: { next: null } });
const ok = () => jsonResponse(200, { data: { ...example, priceSource, priceReason }, meta: {} });
it.each(
  [
    ['*'],
    ['sales.read'],
    full.filter((p) => p !== 'inventory.items.read'),
    full.filter((p) => p !== 'customers.read'),
  ].map((p) => [p]),
)('guards the draft route and navigation for incomplete access %j', async (permissions) => {
  const mock = start(permissions!, () => list());
  await screen.findByRole('heading', { name: 'Access denied' }, lazyRouteWait);
  expect(screen.queryByRole('link', { name: 'Draft sales' })).toBeNull();
  expect(mock.mock.calls.some(([url]) => url.includes('/sales/drafts'))).toBe(false);
});
it('keeps selling, edit and export actions unavailable to readers', async () => {
  start(['customers.read', 'inventory.items.read', draftRights.read], (url) =>
    url.endsWith('/search') ? list() : ok(),
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'View ' + example.number }, lazyRouteWait),
  );
  await screen.findByText(/Tax is unassessed/);
  expect(screen.getByRole('link', { name: 'Draft sales' })).toHaveAttribute(
    'href',
    '/sales/drafts',
  );
  for (const name of ['Edit draft', 'Create draft sale', 'Export Excel', 'Print draft'])
    expect(screen.queryByRole('button', { name })).toBeNull();
});
it('preserves one request ID and a complete draft after a lost response and sends no client totals', async () => {
  const attempts: Record<string, unknown>[] = [];
  start(full, (url, body) => {
    if (url === '/customers/search')
      return jsonResponse(200, {
        data: [{ ...example.customer, isActive: true }],
        meta: { nextCursor: null },
      });
    if (url.endsWith('/search')) return list();
    if (url.endsWith('/items')) return jsonResponse(200, { data: [item], meta: { next: null } });
    if (url === '/sales/drafts') {
      attempts.push(body);
      if (attempts.length === 1) throw new Error('lost response');
    }
    return ok();
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'Create draft sale' }, lazyRouteWait),
  );
  await userEvent.click(await screen.findByRole('button', { name: /Fictional Studio/ }));
  await userEvent.click(button('Add item'));
  await userEvent.click(await screen.findByRole('button', { name: /TEST · Example/ }));
  await userEvent.selectOptions(screen.getByLabelText('Selling unit'), 'BOX');
  await userEvent.clear(screen.getByLabelText('Quantity'));
  await userEvent.type(screen.getByLabelText('Quantity'), '2');
  await userEvent.type(screen.getByLabelText('Price per BOX (KES)'), '1.25');
  expect(screen.getByText(/Line total · KES 2.50/)).toBeVisible();
  await userEvent.click(button('Save draft'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/connection/);
  await userEvent.click(button('Save draft'));
  await screen.findByText('Draft saved.');
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toEqual(attempts[1]);
  expect(attempts[0]?.requestId).toBeTruthy();
  expect(attempts[0]).not.toHaveProperty('totalCents');
  expect(attempts[0]?.lines).toEqual([
    {
      itemId: item.id,
      itemUpdatedAt: item.updatedAt,
      unit: 'BOX',
      quantity: '2',
      unitPrice: '1.25',
    },
  ]);
});
it('requires a price reason and preserves the entered values when a revision is stale', async () => {
  let sent: Record<string, unknown> | undefined;
  start(full, (url, body) => {
    if (url.endsWith('/search')) return list();
    if (body.lines) {
      sent = body;
      return jsonResponse(409, { error: { code: 'CONFLICT', message: 'stale' } });
    }
    return ok();
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'View ' + example.number }, lazyRouteWait),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Edit draft' }));
  const price = screen.getByLabelText('Price per BOX (KES)');
  await userEvent.clear(price);
  await userEvent.type(price, '3');
  const reason = screen.getByLabelText('Reason for price change');
  expect(reason).toBeRequired();
  await userEvent.type(reason, 'Example change');
  await userEvent.click(button('Save draft'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/changed/);
  expect(price).toHaveValue('3');
  expect(sent).toMatchObject({ priceReason: 'Example change', version: 1 });
});
it.each([1, 2])(
  'requires an explicit choice unless only one warehouse is eligible (%i)',
  async (n) => {
    const sites = ['a', 'b'].slice(0, n).map((code) => ({ id: code.repeat(24), name: code, code }));
    let withdrawn = false;
    start([...full, 'inventory.balances.read'], (url, body) => {
      if (url.endsWith('/search')) return list();
      if (url.endsWith('/warehouses')) return jsonResponse(200, { data: sites });
      if (url.endsWith('/availability')) {
        expect(body).toEqual({ warehouseId: sites[0]!.id, version: example.version });
        return withdrawn
          ? jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'Unavailable' } })
          : jsonResponse(200, {
              data: {
                ...body,
                rows: [
                  {
                    itemId: item.id,
                    sku: item.sku,
                    baseUnit: 'PCS',
                    required: '20',
                    available: '19',
                    enough: false,
                  },
                ],
              },
            });
      }
      return ok();
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'View ' + example.number }, lazyRouteWait),
    );
    const menu = await screen.findByLabelText('Fulfillment warehouse');
    if (n === 2) {
      expect(menu).toHaveValue('');
      expect(screen.queryByText('Check available stock')).toBeNull();
      await userEvent.selectOptions(menu, sites[0]!.id);
    }
    expect(menu).toHaveValue(sites[0]!.id);
    await userEvent.click(button('Check available stock'));
    await screen.findByText(/Available 19 PCS/);
    if (n === 2) await userEvent.selectOptions(menu, sites[1]!.id);
    else {
      withdrawn = true;
      await userEvent.click(button('Check available stock'));
      await screen.findByText(/Your access has changed/);
    }
    expect(screen.queryByText(/Available 19 PCS/)).toBeNull();
  },
);
