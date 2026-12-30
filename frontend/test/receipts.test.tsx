import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { settlementRead, settlementWarning } from '@ims/shared';
import {
  healthBody,
  jsonResponse,
  lazyRouteWait,
  renderRoute,
  sessionBody,
  testUser,
} from './utils';
import { canAccess } from '../src/modules/auth/permissions';

const warehouse = { id: 'a'.repeat(24), code: 'N', name: 'North' };
const customer = {
  id: 'b'.repeat(24),
  customerNo: 'CUS-2026-00001',
  name: 'Example shop',
  isActive: true,
};
const invoice = {
  number: 'SIM-INV-00000001',
  cents: 58,
  order: 'SO-2026-00001',
  invoice: null,
  at: '2026-12-30T07:21:00.000Z',
};
const credit = { ...invoice, number: 'SIM-CN-00000001', invoice: invoice.number, cents: 29 };
function open(respond: (body: unknown) => Response) {
  const actor = { ...testUser([...new Set(settlementRead)]), advancedExperience: true as const };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options?: RequestInit) => {
      if (url.endsWith('/auth/refresh')) return jsonResponse(200, sessionBody(actor));
      if (url.endsWith('/auth/me')) return jsonResponse(200, { data: actor, meta: {} });
      if (url.endsWith('/health')) return jsonResponse(200, healthBody());
      if (url.endsWith('/settlement/options'))
        return jsonResponse(200, {
          today: '2026-12-30',
          sites: [warehouse],
          customers: [customer],
        });
      if (url.endsWith('/settlement/documents')) return respond(JSON.parse(String(options?.body)));
      throw Error('Unexpected request');
    }),
  );
  renderRoute('/finance/receipts', 60000);
  return userEvent.setup();
}
it('requires explicit financial scope even for the receipts navigation link', () => {
  for (const rights of [
    ['*'],
    ['finance.read', 'receipts.*'],
    ['receipts.history'],
    ['receipts.create'],
  ])
    expect(canAccess(testUser(rights), 'receipts.history')).toBe(false);
});
it('retains original cents, warnings and credit links across presentation changes and clears results on a new search', async () => {
  const query = vi.fn(() =>
    jsonResponse(200, { customer, warehouse, documents: [invoice, credit] }),
  );
  const user = open(query);
  const search = await screen.findByRole('searchbox', { name: 'Find a customer' }, lazyRouteWait);
  expect(screen.getByRole('link', { name: 'Customer receipts' })).toBeVisible();
  await user.type(search, 'missing');
  expect(screen.getByText(/No matching customers/)).toBeVisible();
  await user.clear(search);
  await user.type(search, 'shop');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Customer' }), customer.id);
  await user.tab();
  await user.keyboard('{Enter}');
  expect(await screen.findByText('KES 0.58')).toBeVisible();
  expect(screen.getByText('KES 0.29')).toBeVisible();
  expect(screen.getByText('Against ' + invoice.number)).toBeVisible();
  expect(screen.getByText(settlementWarning)).toBeVisible();
  expect(screen.getAllByText(/Order SO-/)[0]).not.toBeVisible();
  await user.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(screen.getAllByText(/Order SO-/)[0]).toBeVisible();
  expect(query).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledWith({ site: warehouse.id, customerId: customer.id });
  await user.clear(search);
  expect(screen.queryByText('KES 0.58')).toBeNull();
});
it('shows empty history and drops previous financial details on rejected refresh', async () => {
  let ok = true;
  const user = open(() =>
    ok
      ? jsonResponse(200, { customer, warehouse, documents: [] })
      : jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'Private' } }),
  );
  await user.selectOptions(
    await screen.findByRole('combobox', { name: 'Customer' }, lazyRouteWait),
    customer.id,
  );
  await user.click(screen.getByRole('button', { name: 'View account' }));
  expect(await screen.findByText(/No accepted invoices/)).toBeVisible();
  ok = false;
  await user.click(screen.getByRole('button', { name: 'Refresh records' }));
  expect(await screen.findByText(/Unable to verify the complete account/)).toBeVisible();
  expect(screen.queryByText(/No accepted invoices/)).toBeNull();
  expect(screen.queryByText(/Private/)).toBeNull();
});
