import { fireEvent } from '@testing-library/react';
import {
  customerStatement,
  settlementRights as g,
  settlementCommand,
  type SettlementCommand,
} from '@ims/shared';
import { strFromU8, unzipSync } from 'fflate';
import { workbook } from '../src/modules/finance/workbook';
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
function open(
  respond: (body: unknown) => Response,
  reply?: (cmd: SettlementCommand) => Response,
  grants: string[] = [],
) {
  const actor = {
    ...testUser([...new Set([...settlementRead, ...grants])]),
    advancedExperience: true as const,
  };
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
      if (reply && url.endsWith('/settlement'))
        return reply(settlementCommand.parse(JSON.parse(String(options?.body))));
      if (url.endsWith('/settlement/documents')) return respond(JSON.parse(String(options?.body)));
      throw Error('Unexpected request');
    }),
  );
  renderRoute('/finance/receipts', 60000);
  return userEvent.setup();
}
const data = customerStatement.parse({
  customer,
  warehouse,
  currency: 'KES',
  day: '2026-12-30',
  historical: false,
  binding: 'f'.repeat(64),
  due: 58,
  paid: 0,
  credited: 0,
  advances: 0,
  unusedCredit: 0,
  ageing: [58, 0, 0, 0],
  rows: [
    {
      ...invoice,
      type: 'Invoice',
      age: 0,
      band: '0–30',
      remaining: 58,
      reversed: false,
      applied: 0,
    },
  ],
  links: [],
  history: [],
  queue: [],
  print: false,
  excel: false,
});
async function desk(reply: (cmd: SettlementCommand) => Response, permissions: string[] = []) {
  const user = open(
    () => jsonResponse(200, { customer, warehouse, documents: [invoice] }),
    reply,
    permissions,
  );
  await user.selectOptions(
    await screen.findByRole('combobox', { name: 'Customer' }, lazyRouteWait),
    customer.id,
  );
  await user.click(screen.getByRole('button', { name: 'View account' }));
  await user.click(screen.getByRole('button', { name: 'Open payments' }));
  await screen.findByText('Invoices outstanding');
  return user;
}
it('settlement keeps exact KES allocation through presentation changes and recovers an interrupted save by ID', async () => {
  let id = '';
  const user = await desk(
    (cmd) => {
      if (cmd.action === 'prepare') {
        expect(cmd.plan).toMatchObject({
          method: 'Cash',
          reference: 'TEST123',
          amountCents: 100,
          splits: [{ invoice: invoice.number, cents: 58 }],
        });
        id = cmd.requestId;
        throw Error('Lost response');
      }
      if (cmd.action === 'recover') {
        expect(cmd.requestId).toBe(id);
        return jsonResponse(200, {
          action: 'prepare',
          ref: 'SIM-RD-' + 'B'.repeat(24),
          at: invoice.at,
          number: null,
          requestId: id,
        });
      }
      return jsonResponse(200, data);
    },
    [g.prepare, g.allocate, g.recover],
  );
  await user.click(screen.getByRole('button', { name: 'Record payment' }));
  await user.type(screen.getByLabelText('Amount (KES)'), '1.00');
  await user.type(screen.getByLabelText('Voucher or transaction reference'), 'test123');
  await user.type(screen.getByLabelText('Test evidence ID'), 'voucher');
  const amount = screen.getByLabelText(/Due KES 0.58/);
  await user.type(amount, '0.59');
  await user.click(screen.getByRole('button', { name: 'Send for independent review' }));
  expect(await screen.findByText(/Check positive amounts/)).toBeVisible();
  await user.clear(amount);
  await user.type(amount, '0.58');
  await user.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(screen.getByText(/Apply KES 0.58 · Advance KES 0.42/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Send for independent review' }));
  expect(await screen.findByText(/Outcome unknown/)).toBeVisible();
  expect(id).toHaveLength(36);
  expect(screen.getByLabelText('Request ID')).toHaveValue(id);
  await user.click(screen.getByRole('button', { name: 'Look up result' }));
  expect(await screen.findByText(/Prepared · SIM-RD/)).toBeVisible();
});
it('settlement preserves history access without granting actions or showing controls on past dates', async () => {
  const user = await desk((cmd) =>
    jsonResponse(
      200,
      'asOf' in cmd && cmd.asOf ? { ...data, historical: true, day: cmd.asOf } : data,
    ),
  );
  expect(screen.queryByText('Record payment')).toBeNull();
  expect(screen.queryByText('Print statement')).toBeNull();
  fireEvent.change(screen.getByLabelText(/As of/), { target: { value: '2026-12-29' } });
  expect(screen.queryByText('Invoices outstanding')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'View historical statement' }));
  expect(await screen.findByText(/Historical, read only/)).toBeVisible();
});
it('settlement protects original cents and inert labels and rejects unsafe Excel precision', () => {
  const bytes = workbook({ ...data, customer: { ...customer, name: '=1+1' } });
  const xml = strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']!);
  expect(xml).toContain('sheetProtection');
  expect(xml).toContain('G9/100');
  expect(xml).toContain('ROUND(D9-E9,2)');
  expect(xml).toContain('COUNTIF(I9:I9');
  expect(xml).toContain('SUMIF(C9:C9');
  expect(xml).toContain('=1+1');
  expect(xml).not.toContain('<f>=1+1');
  expect(() => workbook({ ...data, due: 1e15 })).toThrow(RangeError);
});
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
