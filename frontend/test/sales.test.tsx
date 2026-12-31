import { billingAccess, billingCopy, billingResult, billingWarning } from '@ims/shared';
import { billingWorkbook } from '../src/modules/sales/billing-workbook';
import { screen } from '@testing-library/react';
import { unzipSync, strFromU8 } from 'fflate';
import { invoiceWorkbook } from '../src/modules/sales/invoice-workbook';
import { reconciliationWorkbook } from '../src/modules/sales/reconciliation-workbook';
import { workspaceAccess, workspaceCopy, workspaceResult } from '@ims/shared';
import * as sheets from '../src/lib/single-sheet';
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
import {
  commercialRights as rights,
  draftRights,
  invoiceCheckAccess,
  simulationAccess,
  simulationWarning,
  trialWarning,
  creditRecord,
  creditCopy,
  creditWarning,
  preparationWarning,
  commercialDocument,
} from '@ims/shared';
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
  eligible = false,
) {
  const user = eligible
    ? { ...testUser(permissions), advancedExperience: true as const }
    : testUser(permissions);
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
const site = { id: 'a'.repeat(24), name: 'North', code: 'N' };
const submission = { warehouseId: site.id, draftId: example.id, version: example.version };
const row = {
  ...submission,
  id: 'b'.repeat(24),
  number: example.number,
  warehouse: site.name,
  submittedAt: example.updatedAt,
};
it('requests a warehouse review and displays an outcome without exposing financial evidence', async () => {
  const data = {
    ...row,
    status: 'Pending',
    confirmation: 'blocked',
    decidedAt: null,
    expiresAt: null,
  };
  let count = 0;
  start(
    [...full, 'inventory.balances.read', rights.request, 'sales.pricing.resolve'],
    (url, body) => {
      if (url.endsWith('/search')) return list();
      if (url.endsWith('/warehouses')) return jsonResponse(200, { data: [site] });
      if (url.endsWith('/reviews/history')) return jsonResponse(200, { data: count ? [data] : [] });
      if (url.endsWith('/reviews')) {
        expect(body).toEqual(submission);
        count++;
        return jsonResponse(200, { data });
      }
      return ok();
    },
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'View ' + example.number }, lazyRouteWait),
  );
  await userEvent.click(await screen.findByText('Request commercial review'));
  expect(await screen.findByText('Review · Pending')).toBeVisible();
  expect(
    screen.queryByText(
      /estimated cost|margin exception|approve commercial review|minimum gross margin/i,
    ),
  ).toBeNull();
  expect(screen.getByText(/Provisional, tax-exclusive estimate/)).toBeVisible();
  expect(count).toBe(1);
});
it('explains the limit without displaying server diagnostics or a false success', async () => {
  start([...full, 'inventory.balances.read', rights.request, 'sales.pricing.resolve'], (url) => {
    if (url.endsWith('/search')) return list();
    if (url.endsWith('/warehouses')) return jsonResponse(200, { data: [site] });
    if (url.endsWith('/reviews/history')) return jsonResponse(200, { data: [] });
    if (url.endsWith('/reviews'))
      return jsonResponse(429, { error: { code: 'RATE_LIMITED', message: 'Private diagnostics' } });
    return ok();
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'View ' + example.number }, lazyRouteWait),
  );
  await userEvent.click(await screen.findByText('Request commercial review'));
  expect(await screen.findByText(/Review limit reached/)).toBeVisible();
  expect(screen.queryByText(/Private diagnostics|Review · Pending/)).toBeNull();
});
it('requires explicit financial and review access before showing the queue', async () => {
  const mock = start(
    [...full, '*', rights.review, rights.evidence, 'inventory.balances.read'],
    () => list(),
  );
  await screen.findByRole('button', { name: 'View ' + example.number }, lazyRouteWait);
  expect(screen.queryByText('Commercial reviews')).toBeNull();
  expect(mock.mock.calls.some(([url]) => url.includes('/reviews'))).toBe(false);
});
it('hides a previously visible review list on access withdrawal', async () => {
  let revoked = false;
  start(
    [...full, rights.review, rights.evidence, 'inventory.balances.read', 'inventory.costs.read'],
    (url) => {
      if (!url.includes('/reviews')) return list();
      if (revoked)
        return jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'Unavailable' } });
      return jsonResponse(200, { data: [{ ...row, decided: false }], sites: [site], next: null });
    },
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Commercial reviews' }, lazyRouteWait),
  );
  expect(await screen.findByText(/Check review/)).toBeVisible();
  revoked = true;
  await userEvent.click(button('Refresh reviews'));
  expect(await screen.findByText(/Review access unavailable/)).toBeVisible();
  expect(screen.queryByText(/Check review/)).toBeNull();
});

function checkRoute(grant: string, reply: () => Response, expireOnCheck = false) {
  let expired = false;
  return start(
    [...full, 'inventory.balances.read', rights.request, 'sales.pricing.resolve', grant],
    (url, body) => {
      if (url.endsWith('/search')) return list();
      if (url.endsWith('/warehouses')) return jsonResponse(200, { data: [site] });
      if (url.endsWith('/reviews/history'))
        return jsonResponse(200, {
          data: [
            {
              ...row,
              status: expired ? 'Expired' : 'Approved',
              confirmation: 'blocked',
              decidedAt: example.updatedAt,
              expiresAt: '2030-01-01T00:00:00.000Z',
            },
          ],
        });
      if (url === '/sales/reviews/' + row.id + '/confirmation-check') {
        expect(body).toEqual(submission);
        const response = reply();
        expired = expireOnCheck;
        return response;
      }
      return ok();
    },
  );
}
const advisory = {
  ...submission,
  reviewId: row.id,
  checkedAt: example.updatedAt,
  status: 'Approved',
  tax: 'unassessed',
  confirmation: 'blocked',
};
it('reports an advisory check only and clears old results if access changes', async () => {
  let calls = 0;
  checkRoute(rights.confirm, () =>
    ++calls === 1
      ? jsonResponse(200, { data: advisory })
      : jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'Internal detail' } }),
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'View ' + example.number }, lazyRouteWait),
  );
  const check = await screen.findByRole('button', { name: 'Check order readiness' });
  check.focus();
  await userEvent.keyboard('{Enter}');
  expect(await screen.findByText(/Commercial checks passed/)).toHaveTextContent(
    'Order confirmation is blocked',
  );
  expect(screen.getByText(/Still a draft/)).toHaveTextContent('Tax is unassessed');
  expect(screen.queryByRole('button', { name: /confirm order/i })).toBeNull();
  await userEvent.click(check);
  await screen.findByText(/Check failed/);
  expect(screen.queryByText(/Commercial checks passed|Internal detail/)).toBeNull();
  expect(calls).toBe(2);
});
it('checks expiry against the server and prompts for a new version', async () => {
  checkRoute(
    rights.confirm,
    () => {
      const response = jsonResponse(200, { data: { ...advisory, status: 'Expired' } });

      return response;
    },
    true,
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'View ' + example.number }, lazyRouteWait),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Check order readiness' }));
  await screen.findByText('Review · Expired');
  expect(screen.getByText(/save a new draft version/)).toBeVisible();
  expect(screen.queryByText('Check order readiness')).toBeNull();
});
it('does not turn a wildcard into an order check', async () => {
  const mock = checkRoute('*', () => jsonResponse(200, { data: advisory }));
  await userEvent.click(
    await screen.findByRole('button', { name: 'View ' + example.number }, lazyRouteWait),
  );
  await screen.findByText(/Review · Approved/);
  expect(screen.queryByText('Check order readiness')).toBeNull();
  expect(mock.mock.calls.some(([url]) => url.endsWith('/confirmation-check'))).toBe(false);
});

const assessment = {
  currency: 'KES',
  pricing: 'exclusive',
  day: '2026-12-23',
  version: 1,
  rounding: 'line-half-up',
  netCents: 250,
  taxCents: 40,
  grossCents: 290,
  lines: [
    {
      netCents: 250,
      taxCents: 40,
      grossCents: 290,
      treatment: { classification: 'standard', rateBps: 1600 },
    },
  ],
};
const acceptedTerms = {
  ...submission,
  reviewId: row.id,
  draftNumber: example.number,
  warehouse: site.name,
  customer: example.customer,
  approvedAt: example.updatedAt,
  assessment,
  lines: [
    {
      sku: 'TEST',
      name: 'Example',
      baseUnit: 'PCS',
      factor: '10',
      unit: 'BOX',
      quantity: '2',
      unitCents: 125,
      totalCents: 250,
      baseQuantity: '20',
    },
  ],
};
const order = {
  ...acceptedTerms,
  number: 'SO-2026-00001',
  id: 'c'.repeat(24),
  confirmedAt: example.updatedAt,
  status: 'Confirmed',
};
const orderAccess = [
  ...full,
  'inventory.balances.read',
  rights.orders,
  rights.request,
  'sales.pricing.resolve',
];
it('requires a deliberate second action and retries an uncertain confirmation with one key', async () => {
  const commands: Record<string, unknown>[] = [];
  const expiresAt = '2030-01-01T00:00:00.000Z';
  start([...orderAccess, rights.confirm], (url, body) => {
    if (url.endsWith('/orders/search'))
      return jsonResponse(200, { data: [], sites: [site], next: null });
    if (url.endsWith('/search')) return list();
    if (url.endsWith('/warehouses')) return jsonResponse(200, { data: [site] });
    if (url.endsWith('/reviews/history'))
      return jsonResponse(200, {
        data: [
          {
            ...row,
            status: 'Approved',
            decidedAt: example.updatedAt,
            expiresAt,
            confirmation: 'blocked',
            assessment,
          },
        ],
      });
    if (url.endsWith('/orders/preview'))
      return jsonResponse(200, { data: { ...acceptedTerms, expiresAt, binding: 'e'.repeat(64) } });
    if (url.endsWith('/orders/confirm')) {
      commands.push(body);
      if (commands.length === 1) throw Error('lost response');
      return jsonResponse(200, { data: order });
    }
    return ok();
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'View ' + example.number }, lazyRouteWait),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Check order readiness' }));
  const confirm = await screen.findByRole('button', { name: 'Confirm sales order' });
  expect(commands).toHaveLength(0);
  expect(screen.getByText(/Commercial order only/)).toBeVisible();
  confirm.focus();
  await userEvent.keyboard('{Enter}');
  await screen.findByText(/Could not verify the result/);
  await userEvent.click(confirm);
  await screen.findByText(/Confirmed SO-2026-00001/);
  expect(commands[0]).toEqual(commands[1]);
  expect(commands[0]).toEqual({
    ...submission,
    reviewId: row.id,
    binding: 'e'.repeat(64),
    requestId: expect.any(String),
  });
});
async function openEvidence(
  respond: () => Response,
  simulation?: (body: Record<string, unknown>) => Response,
) {
  const mock = start(
    [
      ...new Set([
        ...orderAccess,
        ...invoiceCheckAccess,
        ...(simulation
          ? [...simulationAccess, rights.simulationCreate, rights.simulationEdit]
          : []),
      ]),
    ],
    (url, body) => {
      if (simulation && url.endsWith('/simulations/prepare/' + order.id)) return simulation(body);
      if (url.endsWith('/orders/search'))
        return jsonResponse(200, {
          sites: [site],
          next: null,
          data: [
            {
              id: order.id,
              number: order.number,
              customer: order.customer,
              warehouse: order.warehouse,
              confirmedAt: order.confirmedAt,
              draftNumber: order.draftNumber,
            },
          ],
        });
      if (url.endsWith(order.id)) return jsonResponse(200, { data: order });
      if (url.endsWith('/orders/' + order.id + '/invoice-check')) return respond();
      return list();
    },
    true,
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Sales orders' }, lazyRouteWait));
  await userEvent.click(await screen.findByRole('button', { name: /SO-2026/ }));
  await screen.findByRole('button', { name: 'Check invoice evidence' });
  return mock;
}
const assessmentResult = {
  canIssue: false,
  order: order.number,
  checkedAt: order.confirmedAt,
  progress: 'Partially delivered',
  reasons: ['timing', 'partial', 'payment', 'uncertain'],
  external: { firstPaymentAt: order.confirmedAt, firstInvoiceAt: null, claims: 1 },
  deliveries: [
    { number: 'DN-2026-00001', postedAt: order.confirmedAt, handedOverAt: order.confirmedAt },
  ],
  lines: [{ issued: '10', corrected: '0', handedOver: '10', outstanding: '10' }],
};
it('keeps invoice holds visible, opens authorized details with one keyboard check and clears stale evidence on conflict', async () => {
  let stale = false;
  const mock = await openEvidence(() =>
    stale
      ? jsonResponse(409, { error: { code: 'CONFLICT', message: 'private' } })
      : jsonResponse(200, { data: assessmentResult }),
  );
  const calls = () => mock.mock.calls.filter(([url]) => url.endsWith('/invoice-check'));
  expect(calls()).toHaveLength(0);
  button('Check invoice evidence').focus();
  await userEvent.keyboard('{Enter}');
  await screen.findByText(/On hold/);
  expect(screen.getByText(/Fulfillment tracked separately/)).toBeVisible();
  expect(screen.getByText(/Confirmation does not reserve or issue stock/)).toBeVisible();
  expect(screen.getByText(/Payment recorded/)).toBeVisible();
  expect(screen.getByText(/Fiscal acceptance is unknown/)).toBeVisible();
  expect(screen.getByText(/Handed over 10 PCS/)).not.toBeVisible();
  await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(screen.getByText(/Handed over 10 PCS · Still to issue 10 PCS/)).toBeVisible();
  expect(screen.getByText(/KES 2.50 net \+ 0.40 tax = 2.90/)).toBeVisible();
  expect(screen.getByText(/DN-2026-00001/)).toBeVisible();
  expect(screen.getByText(/Confirm the legal supply date/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /issue invoice/i })).toBeNull();
  expect(calls()).toHaveLength(1);
  expect(calls()[0]![1]?.method ?? 'GET').toBe('GET');
  stale = true;
  await userEvent.click(button('Check invoice evidence'));
  await screen.findByText(/Ask a reviewer to reconcile/);
  expect(screen.queryByText(/DN-2026|Payment recorded|private/)).toBeNull();
});
it('withholds invoice evidence after denial and never displays server details', async () => {
  let revoked = false;
  await openEvidence(() =>
    revoked
      ? jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'private' } })
      : jsonResponse(200, { data: assessmentResult }),
  );
  await userEvent.click(button('Check invoice evidence'));
  await screen.findByText(/Payment recorded/);
  revoked = true;
  await userEvent.click(button('Check invoice evidence'));
  await screen.findByText(/Check your account and warehouse access/);
  expect(screen.queryByText(/DN-2026|Payment recorded|private/)).toBeNull();
});

const none = { base: '0', quantity: '0', netCents: 0, taxCents: 0, grossCents: 0 };
const one = { base: '10', quantity: '1', netCents: 125, taxCents: 20, grossCents: 145 };
const two = { base: '20', quantity: '2', netCents: 250, taxCents: 40, grossCents: 290 };
const sim = {
  order,
  checkedAt: order.confirmedAt,
  warning: simulationWarning,
  canIssue: false,
  binding: 'd'.repeat(64),
  holds: [],
  deliveries: assessmentResult.deliveries,
  current: null,
  history: [],
  approval: 'None',
  actions: ['create'],
  lines: [
    { whole: false, handedOver: '20', prior: none, available: two, remaining: two, unclaimed: two },
  ],
};
const pending = {
  reference: 'SIM-' + 'A'.repeat(24),
  revision: 1,
  status: 'Pending',
  at: order.confirmedAt,
  reason: null,
  expiresAt: null,
  lines: [one],
  totals: { netCents: 125, taxCents: 20, grossCents: 145 },
};
const opened = {
  ...sim,
  current: pending,
  history: [pending],
  actions: ['edit'],
  binding: '9'.repeat(64),
  lines: [{ ...sim.lines[0], unclaimed: one, remaining: one }],
};
it('keeps base quantities through view changes and retries a lost private simulation with one request', async () => {
  const attempts: object[] = [];
  await openEvidence(list, (body) => {
    if (!body.action) return jsonResponse(200, { data: sim });
    attempts.push(body);
    if (attempts.length === 1) throw Error('Connection interrupted');
    return jsonResponse(200, { data: opened });
  });
  await userEvent.click(button('Check draft eligibility'));
  const input = await screen.findByLabelText(/Quantity in PCS/);
  await userEvent.clear(input);
  await userEvent.type(input, '5');
  expect(button('Save private draft')).toBeDisabled();
  await userEvent.clear(input);
  await userEvent.type(input, '10');
  expect(screen.getByText('Draft total · KES 1.25 net + 0.20 tax = 1.45')).toBeVisible();
  await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(screen.getByText(/Original terms, reconciliation/).closest('details')).toHaveAttribute(
    'open',
  );
  expect(input).toHaveValue('10');
  await userEvent.click(screen.getByRole('radio', { name: 'Simple' }));
  expect(input).toHaveValue('10');
  expect(screen.getByText(simulationWarning)).toBeVisible();
  await userEvent.click(button('Save private draft'));
  await userEvent.click(await screen.findByRole('button', { name: 'Retry same request' }));
  await screen.findByText(pending.reference);
  expect(screen.getByText(/Give the private reference/)).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toEqual(attempts[1]);
  expect(attempts[1]).toEqual({
    action: 'create',
    requestId: expect.any(String),
    binding: sim.binding,
    quantities: ['10'],
  });
  expect(button('Save revised simulation')).toBeVisible();
  expect(screen.queryByRole('button', { name: /approve simulation|issue invoice/i })).toBeNull();
});
it('keeps fiscal holds visible in either experience and clears stale drafts after access loss', async () => {
  let active = true;
  await openEvidence(list, () =>
    active
      ? jsonResponse(200, { data: { ...sim, holds: ['returns', 'payment'], actions: [] } })
      : jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'hidden history' } }),
  );
  await userEvent.click(button('Check draft eligibility'));
  await screen.findByText('Preparation on hold');
  expect(screen.getByText(/Payment recorded/)).toBeVisible();
  await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(screen.getByText(/Return history needs/)).toBeVisible();
  expect(screen.queryByText('Save private draft')).toBeNull();
  active = false;
  await userEvent.click(button('Reload saved draft'));
  await screen.findByText(/Draft unavailable/);
  expect(screen.queryByText(/Payment recorded|hidden history/)).toBeNull();
});
it('supports reference-only independent review and preserves reasons when switching', async () => {
  const writes: object[] = [];
  start(
    [...simulationAccess, rights.simulationReview],
    (url, body) => {
      if (url.endsWith('/simulations/review/' + pending.reference)) {
        if (body.action) writes.push(body);
        return jsonResponse(200, { data: { ...opened, actions: ['approve', 'reject'] } });
      }
      return list();
    },
    true,
  );
  const ref = await screen.findByLabelText('Private draft reference', {}, lazyRouteWait);
  await userEvent.type(ref, pending.reference);
  await userEvent.click(button('Open private draft'));
  const reason = await screen.findByLabelText(/Reason for decision/);
  expect(button('Approve simulation only')).toBeDisabled();
  await userEvent.type(reason, 'Supply checked');
  await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(reason).toHaveValue('Supply checked');
  expect(ref).toHaveValue(pending.reference);
  expect(screen.queryByText('Save revised simulation')).toBeNull();
  await userEvent.click(button('Approve simulation only'));
  expect(writes).toEqual([
    {
      reference: pending.reference,
      revision: 1,
      action: 'approve',
      reason: 'Supply checked',
      requestId: expect.any(String),
      binding: opened.binding,
    },
  ]);
});

const reviewed = {
  ...pending,
  revision: 2,
  status: 'Reviewed',
  reason: 'Checked',
  expiresAt: order.confirmedAt,
};
const readiness = {
  warning: preparationWarning,
  canPrepare: true,
  holds: [],
  records: [],
  taxCheck: {
    matches: true,
    lines: [{ expectedTax: 20, allocatedTax: 20, exactNet: true }],
    documentTax: 20,
    groupedTax: 20,
  },
};
const finalView = {
  ...opened,
  history: [pending, reviewed],
  current: reviewed,
  actions: [],
  approval: 'Current',
  readiness,
};
async function finalReviewer(answer: (body: Record<string, unknown>) => Response, granted = true) {
  start(
    [...simulationAccess, rights.simulationReview, ...(granted ? [rights.finalReview] : [])],
    (url, body) =>
      url.endsWith('/simulations/review/' + pending.reference) ? answer(body) : list(),
    true,
  );
  const ref = await screen.findByLabelText('Private draft reference', {}, lazyRouteWait);
  await userEvent.type(ref, pending.reference);
  await userEvent.click(button('Open private draft'));
  await screen.findByText(preparationWarning);
  return ref;
}
it('retains final review selections across experiences and retries a lost response without allocating again', async () => {
  const writes: object[] = [];
  const preparation = 'PREP-' + '1'.repeat(24);
  const ref = await finalReviewer((body) => {
    if (!body.action) return jsonResponse(200, { data: finalView });
    writes.push(body);
    if (writes.length === 1) throw Error('Interrupted after save');
    return jsonResponse(200, {
      data: {
        ...finalView,
        binding: '2'.repeat(64),
        readiness: {
          ...readiness,
          canPrepare: false,
          records: [
            {
              reference: pending.reference,
              revision: 2,
              preparation,
              warning: preparationWarning,
              reason: 'Matched goods',
              at: order.confirmedAt,
              expiresAt: order.confirmedAt,
              totals: pending.totals,
              state: 'Current',
            },
          ],
        },
      },
    });
  });
  const save = button('Save private snapshot');
  const reason = screen.getByLabelText(/Final review reason/);
  await userEvent.type(reason, 'Matched goods');
  expect(save).toBeDisabled();
  const check = screen.getByRole('checkbox', { name: /I checked this revision/ });
  await userEvent.click(check);
  await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(screen.getByText(/Tax by line KES/)).toBeVisible();
  await userEvent.click(screen.getByRole('radio', { name: 'Simple' }));
  expect(check).toBeChecked();
  expect(reason).toHaveValue('Matched goods');
  expect(ref).toHaveValue(pending.reference);
  await userEvent.click(save);
  await userEvent.click(await screen.findByRole('button', { name: 'Retry same request' }));
  expect(await screen.findByText(preparation)).toBeVisible();
  expect(writes).toEqual([writes[0], writes[0]]);
  expect(writes[0]).toEqual({
    reference: pending.reference,
    revision: 2,
    action: 'prepare',
    requestId: expect.any(String),
    reason: 'Matched goods',
    binding: opened.binding,
  });
  expect(screen.queryByRole('button', { name: /Save private snapshot|Issue invoice/i })).toBeNull();
  expect(screen.getByText(preparationWarning)).toBeVisible();
});
it('retains the rounding restriction in Simple and Advanced and clears final evidence after authorization loss', async () => {
  let allowed = true;
  await finalReviewer(() =>
    allowed
      ? jsonResponse(200, {
          data: {
            ...finalView,
            readiness: {
              ...readiness,
              canPrepare: false,
              holds: ['rounding'],
              taxCheck: {
                ...readiness.taxCheck,
                matches: false,
                documentTax: 19,
                groupedTax: 19,
                lines: [{ expectedTax: 19, allocatedTax: 20, exactNet: true }],
              },
            },
          },
        })
      : jsonResponse(403, { error: { message: 'Private', code: 'FORBIDDEN' } }),
  );
  expect(screen.getByText(/Refer for a rounding decision/)).toBeVisible();
  await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(screen.getByText(/Review the difference/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Save private snapshot' })).toBeNull();
  allowed = false;
  await userEvent.click(button('Reload saved draft'));
  await screen.findByText(/Draft unavailable/);
  expect(screen.queryByText(/Tax by line KES|Review the difference|Saved total/)).toBeNull();
});
it('keeps the final action unavailable to a draft reviewer without its exact grant', async () => {
  await finalReviewer(() => jsonResponse(200, { data: finalView }), false);
  expect(screen.queryByRole('button', { name: 'Save private snapshot' })).toBeNull();
  expect(screen.getByText(/independent reviewer with final review access/)).toBeVisible();
});

const prepId = 'PREP-' + 'C'.repeat(24);
const until = '2026-12-23T09:15:00.000Z';
const sheet = {
  warning: 'NOT ISSUED — SIMULATION ONLY',
  reference: 'MOCK-DOC-00000001',
  source: pending.reference,
  revision: 2,
  preparation: prepId,
  generatedAt: order.confirmedAt,
  suppliedAt: order.confirmedAt,
  reviewedAt: order.confirmedAt,
  approvedUntil: until,
  order: order.number,
  warehouse: order.warehouse,
  deliveries: ['DN-2026-00001'],
  seller: { name: 'Example seller', address: 'Example Road', marker: 'MOCK-SELLER-111' },
  buyer: { name: order.customer.name, address: 'Example Street', marker: 'MOCK-BUYER-222' },
  customerNo: order.customer.customerNo,
  currency: 'KES',
  pricing: 'exclusive',
  discountCents: 0,
  taxVersion: 1,
  commercialVersion: 1,
  partyVersion: 1,
  independentReview: true,
  lines: [
    {
      line: 1,
      sku: 'TEST',
      description: 'Example',
      unit: 'BOX',
      baseUnit: 'PCS',
      factor: '10',
      unitCents: 125,
      treatment: { classification: 'standard', rateBps: 1600 },
      ...one,
    },
  ],
  ...pending.totals,
};
const readyView = {
  ...finalView,
  readiness: {
    ...readiness,
    canPrepare: false,
    records: [
      {
        reference: pending.reference,
        revision: 2,
        preparation: prepId,
        warning: preparationWarning,
        reason: 'Reviewed goods',
        at: order.confirmedAt,
        expiresAt: until,
        totals: pending.totals,
        state: 'Current',
      },
    ],
  },
  document: {
    available: true,
    canPrint: false,
    canCheck: false,
    hold: null,
    history: [],
    record: null,
    payload: null,
  },
};
const built = {
  ...readyView,
  binding: '4'.repeat(64),
  document: {
    available: false,
    canPrint: true,
    canCheck: true,
    hold: null,
    history: [{ state: 'pending', at: order.confirmedAt, receipt: null }],
    record: sheet,
    payload: 'MOCK-' + 'a'.repeat(64),
  },
};
async function documentReview(
  answer: (body: Record<string, unknown>) => Response,
  extra: string[] = [],
) {
  start(
    [
      ...simulationAccess,
      rights.simulationReview,
      rights.finalReview,
      rights.document,
      rights.print,
      rights.documentPrint,
      rights.documentExport,
      rights.export,
      ...extra,
    ],
    (url, body) =>
      url.endsWith('/simulations/review/' + pending.reference) ||
      url.endsWith('/simulations/review/' + pending.reference + '/credits')
        ? answer(body)
        : list(),
    true,
  );
  const ref = await screen.findByLabelText('Private draft reference', {}, lazyRouteWait);
  await userEvent.type(ref, pending.reference);
  await userEvent.click(button('Open private draft'));
  await screen.findByText('Fictional commercial document');
  return ref;
}
it('keeps the fictional review choice across experiences, reconciles uncertainty and verifies print permission before rendering', async () => {
  const writes: string[] = [];
  const waiting = {
    ...built,
    document: {
      ...built.document,
      history: [
        ...built.document.history,
        { state: 'uncertain', at: order.confirmedAt, receipt: null },
      ],
    },
  };
  const done = {
    ...built,
    document: {
      ...built.document,
      canCheck: false,
      history: [
        ...waiting.document.history,
        { state: 'matched', at: order.confirmedAt, receipt: 'MOCK-ACK-123' },
      ],
    },
  };
  const ref = await documentReview((body) => {
    if (!body.action) return jsonResponse(200, { data: readyView });
    writes.push(String(body.action));
    expect(body.preparation).toBe(prepId);
    return jsonResponse(201, {
      data: writes.length === 1 ? built : writes.length === 2 ? waiting : done,
    });
  });
  const create = button('Create fictional document');
  expect(create).toBeDisabled();
  const check = screen.getByRole('checkbox', { name: /I verified the quantities/ });
  await userEvent.click(check);
  await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(check).toBeChecked();
  expect(ref).toHaveValue(pending.reference);
  await userEvent.click(create);
  expect(await screen.findByText('Simulation total KES 1.45')).toBeVisible();
  expect(screen.getByText(/Payload · MOCK-/)).toBeVisible();
  await userEvent.click(screen.getByRole('radio', { name: 'Simple' }));
  expect(screen.getByText(/NOT ISSUED/)).toBeVisible();
  await userEvent.click(button('Run local check'));
  expect(await screen.findByText(/Outcome unknown/)).toBeVisible();
  expect(screen.queryByText('Run local check')).toBeNull();
  await userEvent.click(button('Reconcile local result'));
  expect(await screen.findByText(/Local match confirmed/)).toBeVisible();
  const copies: string[] = [];
  const printer = vi.spyOn(window, 'print').mockImplementation(() => {
    copies.push(document.querySelector('#draft-sale-print thead')?.textContent ?? '');
  });
  try {
    await userEvent.click(button('Print simulation preview'));
    await vi.waitFor(() => expect(copies).toEqual([sheet.warning + ' · ' + sheet.reference]));
    expect(writes).toEqual(['document', 'mock', 'mock', 'preview']);
  } finally {
    printer.mockRestore();
  }
});
it('clears commercial evidence on denied print and never prints the cached sheet', async () => {
  const printer = vi.spyOn(window, 'print').mockImplementation(() => {});
  try {
    await documentReview((body) =>
      body.action ? jsonResponse(403, {}) : jsonResponse(200, { data: built }),
    );
    await userEvent.click(button('Print simulation preview'));
    expect(await screen.findByText(/Draft unavailable/)).toBeVisible();
    expect(screen.queryByText(/Simulation total/)).toBeNull();
    expect(document.querySelector('#draft-sale-print')).toBeNull();
    expect(printer).not.toHaveBeenCalled();
  } finally {
    printer.mockRestore();
  }
});

const matchedCopy = {
  ...built,
  document: {
    ...built.document,
    canCheck: false,
    canExport: true,
    history: [
      ...built.document.history,
      { state: 'matched', at: order.confirmedAt, receipt: 'MOCK-ACK-123' },
    ],
  },
};
const trialRoles = [
  rights.issueHistory,
  rights.trialIssue,
  rights.trialLookup,
  rights.trialPrint,
  rights.trialExcel,
];
const trialNo = 'SIM-INV-00000001';
function fictional(stage: number) {
  const history = [
    { state: 'pending', receipt: null, at: order.confirmedAt },
    { state: 'uncertain', receipt: null, at: order.confirmedAt },
    { state: 'accepted', receipt: 'SIM-ACK-A001', at: order.confirmedAt },
  ].slice(0, stage);
  return {
    ...matchedCopy,
    binding: String(stage + 5).repeat(64),
    document: {
      ...matchedCopy.document,
      issuance: {
        invoice: stage
          ? { number: trialNo, warning: trialWarning, returnReview: false, history }
          : null,
        priorHold: false,
        canStart: !stage,
        canLookup: stage === 1 || stage === 2,
        canPrint: stage === 3,
        canExport: stage === 3,
      },
    },
  };
}
const creditRole = [
  ...trialRoles,
  rights.creditHistory,
  rights.creditPrepare,
  rights.creditReview,
  rights.creditIssue,
  rights.creditRecover,
  rights.creditPrint,
  rights.creditExport,
];
const eligibleCredit = {
  warning: creditWarning,
  invoice: trialNo,
  binding: 'e'.repeat(64),
  hold: null,
  history: [],
  current: null,
  sources: [
    {
      source: 'RT-2026-00001',
      delivery: sheet.deliveries[0],
      site: 'Store',
      available: ['10'],
      held: ['0'],
    },
  ],
  prior: [none],
  remaining: [one],
  whole: [false],
  actions: ['create'],
};
const creditNote = {
  warning: creditWarning,
  invoice: trialNo,
  source: 'RT-2026-00001',
  reference: 'CD-' + 'C'.repeat(24),
  version: 1,
  at: order.confirmedAt,
  status: 'Draft',
  receipt: null,
  number: null,
  decision: null,
  expiresAt: null,
  reason: 'Verified restock',
  lines: [one],
  totals: pending.totals,
  prior: [none],
  remaining: [none],
};
it('customer credit guides whole pack entry, keeps the draft across modes and sends no money', async () => {
  const writes: Record<string, unknown>[] = [];
  await documentReview((body) => {
    if (!body.action) return jsonResponse(200, { data: fictional(3) });
    writes.push(body);
    return jsonResponse(200, {
      data:
        body.action === 'history'
          ? eligibleCredit
          : {
              ...eligibleCredit,
              current: creditNote,
              history: [creditNote],
              actions: ['edit', 'submit', 'withdraw'],
            },
    });
  }, creditRole);
  await userEvent.click(button('Review credits'));
  const save = await screen.findByRole('button', { name: 'Save credit draft' });
  await userEvent.type(screen.getByLabelText('Reason for credit'), creditNote.reason);
  const qty = screen.getByLabelText(/Credit quantity/);
  await userEvent.clear(qty);
  await userEvent.type(qty, '5');
  expect(save).toBeDisabled();
  await userEvent.click(button('Use all eligible quantities'));
  await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(qty).toHaveValue('10');
  expect(screen.getByText(/Proposed credit · KES 1.45/)).toBeVisible();
  await userEvent.click(save);
  expect(
    await screen.findByRole('button', { name: 'Submit for independent review' }),
  ).toBeEnabled();
  expect(writes[1]).toEqual({
    action: 'create',
    binding: eligibleCredit.binding,
    requestId: expect.any(String),
    source: creditNote.source,
    reason: creditNote.reason,
    quantities: ['10'],
  });
  await userEvent.clear(qty);
  expect(button('Save changes before submitting')).toBeDisabled();
  expect(screen.queryByText('Approve credit')).toBeNull();
});
it('customer credit checks a lost submission by history and refuses a mismatched copy', async () => {
  const actions: string[] = [];
  const approved = {
    ...creditNote,
    status: 'Approved',
    decision: 'Checked evidence',
    expiresAt: until,
  };
  const numbered = { ...approved, version: 2, status: 'Pending', number: 'SIM-CN-00000001' };
  const accepted = { ...numbered, version: 3, status: 'Accepted', receipt: 'SIM-CACK-001' };
  const download = vi.spyOn(sheets, 'downloadSheet').mockImplementation(() => {});
  try {
    await documentReview((body) => {
      if (!body.action) return jsonResponse(200, { data: fictional(3) });
      const action = String(body.action);
      actions.push(action);
      if (action === 'issue') throw Error('simulated lost reply');
      const current = actions.length === 1 ? approved : action === 'history' ? numbered : null;
      return jsonResponse(200, {
        data: {
          ...eligibleCredit,
          current,
          history: [
            current ?? (action === 'excel' ? { ...accepted, number: 'SIM-CN-00000002' } : accepted),
          ],
          actions: current
            ? ['number' in current && current.number ? 'lookup' : 'issue']
            : ['excel'],
        },
      });
    }, creditRole);
    await userEvent.click(button('Review credits'));
    const issue = await screen.findByRole('button', { name: 'Record fictional credit' });
    expect(issue).toBeDisabled();
    await userEvent.click(
      screen.getByRole('checkbox', { name: /I verified the original invoice/ }),
    );
    await userEvent.click(issue);
    expect(await screen.findByText(/Reopen credit history/)).toBeVisible();
    await userEvent.click(button('Review credits'));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Check saved credit outcome' }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Compare credit in Excel' }));
    expect(await screen.findByText(/Reopen credit history/)).toBeVisible();
    expect(actions).toEqual(['history', 'issue', 'history', 'lookup', 'excel']);
    expect(download).not.toHaveBeenCalled();
  } finally {
    download.mockRestore();
  }
});
it('customer credit comparison retains warning, original invoice and protected credit reconciliation', () => {
  const note = creditRecord.parse({
    ...creditNote,
    status: 'Accepted',
    number: 'SIM-CN-00000001',
    receipt: 'SIM-CACK-01',
  });
  const bytes = invoiceWorkbook(
    creditCopy(commercialDocument.parse(sheet), note),
    [false],
    undefined,
    note,
  );
  const xml = strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']!);
  for (const s of [
    creditWarning,
    trialNo,
    note.number!,
    note.source,
    'Review credit',
    'What-if remainder',
    'sheetProtection',
    'H20-H21-H10',
  ])
    expect(xml).toContain(s);
});
it('trial invoice keeps the independent confirmation across modes and checks the same reference through uncertainty', async () => {
  const writes: Record<string, unknown>[] = [];
  const download = vi.spyOn(sheets, 'downloadSheet').mockImplementation(() => {});
  try {
    await documentReview((body) => {
      if (body.action) writes.push(body);
      return jsonResponse(200, { data: fictional(Math.min(3, writes.length)) });
    }, trialRoles);
    const save = button('Record fictional invoice');
    expect(save).toBeDisabled();
    const agree = screen.getByRole('checkbox', { name: /I checked the buyer/ });
    agree.focus();
    await userEvent.keyboard(' ');
    await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
    expect(save).toBeEnabled();
    await userEvent.click(save);
    expect(await screen.findByText(/Pending\. Look up/)).toBeVisible();
    expect(screen.queryByText('Record fictional invoice')).toBeNull();
    await userEvent.click(button('Look up saved result'));
    expect(await screen.findByText(/Result unknown/)).toBeVisible();
    await userEvent.click(screen.getByRole('radio', { name: 'Simple' }));
    await userEvent.click(button('Look up saved result'));
    expect(await screen.findByText(/Accepted in the simulation/)).toBeVisible();
    await userEvent.click(button('Compare fictional invoice in Excel'));
    await screen.findByText(/Excel comparison prepared/);
    expect(writes.map((w) => w.action)).toEqual([
      'trialIssue',
      'trialLookup',
      'trialLookup',
      'trialExcel',
    ]);
    expect(writes.slice(1).every((w) => w.number === trialNo)).toBe(true);
    expect(download).toHaveBeenCalledWith(expect.any(Uint8Array), trialNo + '-simulation.xlsx');
    const xml = strFromU8(unzipSync(download.mock.calls[0]![0])['xl/worksheets/sheet1.xml']!);
    expect(xml).toContain(trialWarning);
    expect(xml).toContain(trialNo);
    expect(xml).toContain('SIM-ACK-A001');
    expect(xml).toContain('<f>');
  } finally {
    download.mockRestore();
  }
});
it('trial invoice reloads after a lost reply without repeating submission or exporting a different record', async () => {
  const download = vi.spyOn(sheets, 'downloadSheet').mockImplementation(() => {});
  const writes: string[] = [];
  try {
    await documentReview((body) => {
      if (body.action) writes.push(String(body.action));
      if (body.action === 'trialIssue') throw Error('disconnected');
      const data = fictional(writes.length ? 3 : 0);
      if (body.action === 'trialExcel') data.document.issuance.invoice!.number = 'SIM-INV-00000099';
      return jsonResponse(200, { data });
    }, trialRoles);
    await userEvent.click(screen.getByRole('checkbox', { name: /I checked the buyer/ }));
    await userEvent.click(button('Record fictional invoice'));
    expect(await screen.findByText(/Result unverified/)).toBeVisible();
    expect(screen.queryByText('Retry same request')).toBeNull();
    await userEvent.click(button('Open private draft'));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Compare fictional invoice in Excel' }),
    );
    expect(await screen.findByText(/Result unverified/)).toBeVisible();
    expect(writes).toEqual(['trialIssue', 'trialExcel']);
    expect(download).not.toHaveBeenCalled();
  } finally {
    download.mockRestore();
  }
});
const billingScreen = billingResult.parse({
  warning: billingWarning,
  checkedAt: order.confirmedAt,
  snapshot: 'a'.repeat(64),
  sites: [site],
  page: 1,
  limit: 8,
  total: 1,
  format: 'screen',
  canExport: true,
  summary: { ready: 1, blocked: 0, pending: 0, full: 0, readyGrossCents: 290 },
  data: [
    {
      id: order.id,
      order: order.number,
      customer: { name: order.customer.name, customerNo: order.customer.customerNo },
      warehouse: order.warehouse,
      confirmedAt: order.confirmedAt,
      progress: 'Fully delivered',
      deliveries: sim.deliveries,
      lines: [
        {
          ...order.lines[0],
          line: 1,
          treatment: assessment.lines[0]!.treatment,
          issued: '20',
          handedOver: '20',
          corrected: '0',
          returned: '0',
          allocated: '0',
          pending: '0',
          unclaimed: two,
        },
      ],
      approval: 'None',
      drafts: [],
      taxDay: assessment.day,
      taxVersion: 1,
      flags: ['ready', 'unallocated'],
      warnings: [],
      next: 'Prepare private draft',
      potential: { netCents: 250, taxCents: 40, grossCents: 290 },
      canIssue: false,
    },
  ],
});
const billingGrants = [...billingAccess, ...billingCopy];
const openBilling = async () => {
  const enter = await screen.findByRole('button', { name: 'Billing readiness' }, lazyRouteWait);
  enter.focus();
  await userEvent.keyboard('{Enter}');
};
it('billing requires an explicit read grant even with reconciliation and a wildcard', async () => {
  const mock = start(
    [...workspaceAccess, ...billingGrants.filter((g) => g !== rights.billing), '*'],
    list,
  );
  await screen.findByLabelText('Private draft reference', {}, lazyRouteWait);
  expect(screen.queryByRole('button', { name: 'Billing readiness' })).toBeNull();
  expect(mock.mock.calls.some(([url]) => url.endsWith('/billing'))).toBe(false);
});
it('billing retains filters and unsaved quantities, saves only a rechecked private draft and reloads on return', async () => {
  const reads: Record<string, unknown>[] = [],
    writes: Record<string, unknown>[] = [];
  start(
    [...billingGrants, 'sales.orders.simulations.create'],
    (url, body) => {
      if (url.endsWith('/billing')) {
        reads.push(body);
        return jsonResponse(200, billingScreen);
      }
      if (url.endsWith('/simulations/billing/' + order.id)) {
        if (!body.action) return jsonResponse(200, { data: sim });
        writes.push(body);
        return jsonResponse(200, { data: opened });
      }
      return list();
    },
    true,
  );
  await openBilling();
  await screen.findByText('Unallocated · 20 PCS');
  expect(screen.getByText(billingWarning)).toBeVisible();
  const details = screen.getByText('Handovers, allocations and original terms').closest('details');
  expect(details).not.toHaveAttribute('open');
  await userEvent.selectOptions(screen.getByLabelText('Warehouse'), site.id);
  await userEvent.selectOptions(screen.getByLabelText('Task'), 'ready');
  await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
  await userEvent.type(screen.getByLabelText('Order, delivery or draft'), 'SO');
  await userEvent.type(screen.getByLabelText('Customer'), 'tra');
  expect(screen.queryByText(/Potential gross/)).toBeNull();
  await userEvent.click(button('Apply filters'));
  await userEvent.click(await screen.findByRole('button', { name: /Prepare private draft/ }));
  const input = await screen.findByLabelText(/Quantity in PCS/);
  await userEvent.clear(input);
  await userEvent.type(input, '10');
  await userEvent.click(screen.getByRole('radio', { name: 'Simple' }));
  expect(input).toHaveValue('10');
  expect(screen.getByText('Draft total · KES 1.25 net + 0.20 tax = 1.45')).toBeVisible();
  await userEvent.click(button('Save private draft'));
  await screen.findByText(pending.reference);
  expect(writes).toEqual([
    { action: 'create', requestId: expect.any(String), binding: sim.binding, quantities: ['10'] },
  ]);
  expect(screen.queryByRole('button', { name: /issue invoice/i })).toBeNull();
  await userEvent.click(button('Back to billing readiness'));
  await screen.findByText('Unallocated · 20 PCS');
  expect(reads).toHaveLength(3);
  expect(reads[2]).toMatchObject({
    warehouseId: site.id,
    reference: 'SO',
    task: 'ready',
    customer: 'tra',
  });
});
it('billing shows holds in both experiences and clears evidence on a denied handoff', async () => {
  const warning = 'Return requires separate review.';
  start(
    [...billingAccess, '*'],
    (url) => {
      if (url.endsWith('/billing'))
        return jsonResponse(200, {
          ...billingScreen,
          summary: { ...billingScreen.summary, ready: 0, blocked: 1, readyGrossCents: 0 },
          data: [
            {
              ...billingScreen.data[0],
              flags: ['blocked', 'returns'],
              warnings: [warning],
              next: 'Check the hold',
            },
          ],
        });
      if (url.endsWith('/billing/' + order.id))
        return jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'hidden terms' } });
      return list();
    },
    true,
  );
  await openBilling();
  expect(await screen.findByText(warning)).toBeVisible();
  await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(screen.getByText(warning)).toBeVisible();
  expect(
    screen.getByText('Handovers, allocations and original terms').closest('details'),
  ).toHaveAttribute('open');
  expect(screen.queryByRole('button', { name: /Export all|Prepare private draft/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: /Check the hold/ }));
  await screen.findByText(/Access unavailable/);
  expect(screen.queryByText(/Potential gross|hidden terms|20 PCS/)).toBeNull();
});
it('billing exports one verified snapshot with editable comparisons and clears results on revocation', async () => {
  const save = vi.spyOn(sheets, 'downloadSheet').mockImplementation(() => {});
  const copies: Record<string, unknown>[] = [];
  try {
    start(billingGrants, (url, body) => {
      if (!url.endsWith('/billing')) return list();
      if (body.format !== 'excel') return jsonResponse(200, billingScreen);
      copies.push(body);
      return copies.length === 1
        ? jsonResponse(200, { ...billingScreen, format: 'excel' })
        : jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'hidden terms' } });
    });
    await openBilling();
    const action = await screen.findByRole('button', { name: 'Export all results to Excel' });
    await userEvent.click(action);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(copies[0]).toMatchObject({ format: 'excel', snapshot: billingScreen.snapshot, page: 1 });
    const file = unzipSync(save.mock.calls[0]![0]);
    const sheet = strFromU8(file['xl/worksheets/sheet1.xml']!);
    expect(sheet).toContain('<sheetProtection');
    expect(sheet).toContain('<f>J9</f>');
    expect(sheet).toContain('<f>K9</f>');
    expect(sheet).toContain('ROUND(D9*AA9,0)-ROUND(E9*AA9,0)');
    expect(sheet).toContain('Check input');
    expect(sheet).not.toMatch(/MOCK-ACK|taxId|email|costCents/);
    await userEvent.click(action);
    await screen.findByText(/Access unavailable/);
    expect(screen.queryByText(/Potential gross|hidden terms/)).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
  } finally {
    save.mockRestore();
  }
});
it('billing workbook rejects incomplete, repeated, mismatched and unsafe quantities', () => {
  const copy = { ...billingScreen, format: 'excel' as const };
  const entry = copy.data[0]!,
    line = entry.lines[0]!;
  expect(() => billingWorkbook({ ...copy, total: 2 })).toThrow('Incomplete');
  expect(() => billingWorkbook({ ...copy, total: 2, data: [entry, entry] })).toThrow('Incomplete');
  expect(() => billingWorkbook({ ...copy, canExport: false })).toThrow('Incomplete');
  for (const allocated of ['1', '100000000'])
    expect(() =>
      billingWorkbook({ ...copy, data: [{ ...entry, lines: [{ ...line, allocated }] }] }),
    ).toThrow('precision');
});

const workspaceGrants = [...workspaceAccess, ...workspaceCopy];
const desk = workspaceResult.parse({
  warning: 'NOT ISSUED — SIMULATION ONLY',
  checkedAt: order.confirmedAt,
  snapshot: '6'.repeat(64),
  canExport: true,
  sites: [site],
  page: 1,
  limit: 8,
  total: 1,
  format: 'screen',
  summary: { outstanding: 1, pending: 0, blocked: 1, unmatched: 1, activeGrossCents: 145 },
  data: [
    {
      reference: pending.reference,
      revision: 2,
      at: order.confirmedAt,
      order: order.number,
      warehouse: site.name,
      customer: { name: order.customer.name, customerNo: order.customer.customerNo },
      status: 'Reviewed',
      approval: 'Expired',
      expiresAt: until,
      preparation: 'Expired',
      document: 'MOCK-DOC-00000001',
      acknowledgement: 'conflict',
      flags: ['blocked', 'unmatched', 'expired', 'partial', 'discrepancy', 'outstanding'],
      next: 'Review the hold',
      warnings: ['Verify the earlier acknowledgement.'],
      original: { netCents: 250, taxCents: 40, grossCents: 290 },
      portion: pending.totals,
      remaining: pending.totals,
      unclaimed: pending.totals,
      deliveryCount: 1,
      handoverCount: 1,
      expectedTax: 20,
      groupedTax: 20,
    },
  ],
});
const openDesk = async () => {
  const enter = await screen.findByRole(
    'button',
    { name: 'Invoice reconciliation' },
    lazyRouteWait,
  );
  enter.focus();
  await userEvent.keyboard('{Enter}');
};
it('reconciliation keeps holds across experiences, retains filters and reloads after direct private review', async () => {
  const reads: Record<string, unknown>[] = [];
  start(
    workspaceGrants,
    (url, body) => {
      if (url.endsWith('/workspace')) {
        reads.push(body);
        return jsonResponse(200, desk);
      }
      if (url.endsWith('/review/' + pending.reference))
        return jsonResponse(200, { data: matchedCopy });
      return list();
    },
    true,
  );
  await openDesk();
  const warning = await screen.findByText('Verify the earlier acknowledgement.');
  expect(warning).toBeVisible();
  const details = screen.getByText('Allocation and evidence').closest('details');
  expect(details).not.toHaveAttribute('open');
  await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
  expect(details).toHaveAttribute('open');
  expect(warning).toBeVisible();
  await userEvent.type(screen.getByLabelText('Order, draft or mock document'), 'MOCK');
  await userEvent.selectOptions(screen.getByLabelText('Task'), 'blocked');
  await userEvent.selectOptions(screen.getByLabelText('Warehouse'), site.id);
  await userEvent.type(screen.getByLabelText('Customer'), 'tra');
  expect(screen.queryByText(/Active shares/)).toBeNull();
  await userEvent.click(button('Apply filters'));
  await userEvent.click(await screen.findByRole('button', { name: /Review the hold/ }));
  await screen.findByText('Fictional commercial document');
  await userEvent.click(button('Back to reconciliation'));
  await screen.findByText('Verify the earlier acknowledgement.');
  expect(reads).toHaveLength(3);
  expect(reads[2]).toMatchObject({
    warehouseId: site.id,
    task: 'blocked',
    customer: 'tra',
    reference: 'MOCK',
    page: 1,
  });
  expect(reads[2]).toEqual(reads[1]);
  await userEvent.click(screen.getByRole('radio', { name: 'Simple' }));
  expect(screen.getByLabelText('Order, draft or mock document')).toBeVisible();
});
it('reconciliation clears stale pages and never offers an export on read-only results', async () => {
  const pages: Record<string, unknown>[] = [];
  start([...workspaceAccess], (url, body) => {
    if (!url.endsWith('/workspace')) return list();
    pages.push(body);
    if (body.page === 2)
      return jsonResponse(409, { error: { code: 'CONFLICT', message: 'private message' } });
    return jsonResponse(200, {
      ...desk,
      canExport: false,
      limit: 8,
      total: pages.length === 1 ? 9 : 0,
      data: pages.length === 1 ? desk.data : [],
    });
  });
  await openDesk();
  await userEvent.click(await screen.findByRole('button', { name: 'Next' }));
  await screen.findByText(/Refresh from page one/);
  expect(pages[1]).toMatchObject({ page: 2, snapshot: desk.snapshot });
  expect(screen.queryByText(/Active shares|private message/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Export all/ })).toBeNull();
  await userEvent.click(button('Refresh results'));
  await screen.findByText(/No private drafts match/);
  expect(pages[2]).not.toHaveProperty('snapshot');
});
it('reconciliation requires its own grant even with a wildcard', async () => {
  const mock = start([...workspaceGrants.filter((g) => g !== rights.reconciliation), '*'], list);
  await screen.findByLabelText('Private draft reference', {}, lazyRouteWait);
  expect(screen.queryByRole('button', { name: 'Invoice reconciliation' })).toBeNull();
  expect(mock.mock.calls.some(([url]) => url.endsWith('/workspace'))).toBe(false);
});
it('reconciliation rechecks export scope, clears revoked results and preserves saved and editable cells separately', async () => {
  const save = vi.spyOn(sheets, 'downloadSheet').mockImplementation(() => {});
  const copies: Record<string, unknown>[] = [];
  try {
    start(workspaceGrants, (url, body) => {
      if (!url.endsWith('/workspace')) return list();
      if (body.format !== 'excel') return jsonResponse(200, desk);
      copies.push(body);
      return copies.length === 1
        ? jsonResponse(200, { ...desk, format: 'excel' })
        : jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'hidden terms' } });
    });
    await openDesk();
    const action = await screen.findByRole('button', { name: 'Export all results to Excel' });
    await userEvent.click(action);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(copies[0]).toMatchObject({ format: 'excel', snapshot: desk.snapshot, page: 1 });
    const file = unzipSync(save.mock.calls[0]![0]);
    const sheet = strFromU8(file['xl/worksheets/sheet1.xml']!);
    expect(sheet).toContain('<sheetProtection');
    expect(sheet).toContain('r="D9" s="7"><f>J9</f>');
    expect(sheet).toContain('r="J9" s="4"><v>1.25</v>');
    expect(sheet).toContain('ROUND(D9*100,0)+ROUND(E9*100,0)');
    expect(sheet).toContain('On hold');
    expect(sheet).not.toMatch(/MOCK-ACK|taxId|email|costCents/);
    await userEvent.click(action);
    await screen.findByText(/Access unavailable/);
    expect(screen.queryByText(/Active shares|hidden terms/)).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
  } finally {
    save.mockRestore();
  }
});
it('reconciliation rejects incomplete copies, active total drift and duplicate rows and encodes customer text literally', () => {
  const entry = desk.data[0]!;
  const copy = { ...desk, format: 'excel' as const };
  for (const bad of [
    desk,
    { ...copy, total: 2 },
    { ...copy, canExport: false },
    { ...copy, summary: { ...desk.summary, activeGrossCents: 144 } },
    { ...copy, total: 2, data: [entry, entry] },
  ])
    expect(() => reconciliationWorkbook(bad)).toThrow();
  const closed = {
    ...entry,
    reference: 'SIM-' + 'B'.repeat(24),
    flags: ['closed' as const],
    status: 'Withdrawn' as const,
    customer: { ...entry.customer, name: '=1+1' },
  };
  const xml = strFromU8(
    unzipSync(reconciliationWorkbook({ ...copy, total: 2, data: [entry, closed] }))[
      'xl/worksheets/sheet1.xml'
    ]!,
  );
  expect(xml).toContain('=1+1</t>');
  expect(xml).not.toContain('<f>=1+1');
  expect(xml).toContain('r="L10" s="3"><v>0</v>');
  expect(xml).toContain('SUM(Z9:Z10)/100');
});

it('commercial workbook checks the matched source again before download and clears the copy on withdrawal', async () => {
  const download = vi.spyOn(sheets, 'downloadSheet').mockImplementation(() => {});
  const writes: Record<string, unknown>[] = [];
  try {
    const ref = await documentReview((body) => {
      if (body.action) writes.push(body);
      return writes.length > 1 ? jsonResponse(403, {}) : jsonResponse(200, { data: matchedCopy });
    });
    await userEvent.click(screen.getByRole('radio', { name: 'Advanced' }));
    expect(ref).toHaveValue(pending.reference);
    await userEvent.click(button('Download Excel comparison'));
    await screen.findByText(/Excel comparison prepared/);
    expect(writes[0]).toMatchObject({
      action: 'excel',
      preparation: prepId,
      binding: built.binding,
      reference: pending.reference,
    });
    expect(download).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      'MOCK-DOC-00000001-simulation.xlsx',
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Simple' }));
    await userEvent.click(button('Download Excel comparison'));
    await screen.findByText(/Draft unavailable/);
    expect(screen.queryByText(/Simulation total/)).toBeNull();
    expect(download).toHaveBeenCalledTimes(1);
  } finally {
    download.mockRestore();
  }
});
it('commercial workbook refuses unverified outcomes and stale payloads', async () => {
  const download = vi.spyOn(sheets, 'downloadSheet').mockImplementation(() => {});
  try {
    await documentReview((body) =>
      jsonResponse(200, {
        data: body.action
          ? {
              ...matchedCopy,
              document: { ...matchedCopy.document, payload: 'MOCK-' + 'b'.repeat(64) },
            }
          : matchedCopy,
      }),
    );
    await userEvent.click(button('Download Excel comparison'));
    await screen.findByText(/Document evidence changed/);
    expect(screen.queryByRole('button', { name: 'Retry same request' })).toBeNull();
    expect(screen.queryByText(/Simulation total/)).toBeNull();
    expect(download).not.toHaveBeenCalled();
  } finally {
    download.mockRestore();
  }
});
it('commercial workbook separates locked original amounts and literal text from editable calculations', () => {
  const record = commercialDocument.parse({
    ...sheet,
    lines: [{ ...sheet.lines[0], sku: '=1+2', description: '@test & <row>' }],
  });
  const files = unzipSync(invoiceWorkbook(record, [false]));
  const xml = new DOMParser().parseFromString(
    strFromU8(files['xl/worksheets/sheet1.xml']!),
    'application/xml',
  );
  expect(xml.querySelector('parsererror')).toBeNull();
  const cell = (ref: string) => xml.querySelector('c[r="' + ref + '"]')!;
  expect(cell('B9').getAttribute('t')).toBe('inlineStr');
  expect(cell('B9').textContent).toBe('=1+2');
  expect(cell('C9').textContent).toBe('@test & <row>');
  expect(cell('C2').textContent).toBe(sheet.warning);
  expect(xml.querySelector('sheetProtection')).not.toBeNull();
  for (const column of 'DEFGH') expect(cell(column + 9).querySelector('f')).not.toBeNull();
  expect(cell('D9').textContent).toBe('D14');
  expect(cell('E9').textContent).toBe('E14');
  expect(cell('F10').textContent).toContain('SUM(P9:P9)');
  expect(cell('H10').textContent).toContain('SUM(F10:G10)');
  expect(cell('I9').textContent).toContain('Tax hold');
  expect(cell('I10').textContent).toContain('Review lines');
  expect(cell('H15').textContent).toBe('1.45');
  expect(Object.keys(files).join()).not.toMatch(/externalLinks|vbaProject/);
  expect(
    Object.values(files)
      .map((bytes) => strFromU8(bytes))
      .join(),
  ).not.toMatch(/HYPERLINK|sessionId|margin|profit|<f>=1\+2/);
  expect(() => invoiceWorkbook(record, [])).toThrow(RangeError);
  expect(() =>
    invoiceWorkbook(
      {
        ...record,
        lines: [
          {
            ...record.lines[0]!,
            quantity: '0.0000001',
            base: '0.0000001',
            unit: 'PCS',
            factor: '1',
            unitCents: 1250000000,
          },
        ],
      },
      [false],
    ),
  ).toThrow(RangeError);
});

it('keeps print and export separate and clears denied order history', async () => {
  let unavailable = false;
  start([...orderAccess, rights.export, '*'], (url) => {
    if (url.endsWith('/orders/search'))
      return jsonResponse(200, {
        sites: [site],
        next: null,
        data: [
          {
            id: order.id,
            number: order.number,
            customer: order.customer,
            warehouse: order.warehouse,
            confirmedAt: order.confirmedAt,
            draftNumber: order.draftNumber,
          },
        ],
      });
    if (url.endsWith(order.id))
      return unavailable
        ? jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'private' } })
        : jsonResponse(200, { data: order });
    return list();
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Sales orders' }, lazyRouteWait));
  await userEvent.click(await screen.findByRole('button', { name: /SO-2026/ }));
  await screen.findByText('Total KES 2.90');
  expect(button('Export order Excel')).toBeVisible();
  expect(screen.queryByText('Check invoice evidence')).toBeNull();
  expect(screen.queryByText('Check draft eligibility')).toBeNull();
  expect(screen.queryByText('Print order')).toBeNull();
  unavailable = true;
  await userEvent.click(button('Back to orders'));
  await userEvent.click(await screen.findByRole('button', { name: /SO-2026/ }));
  await screen.findByRole('alert');
  expect(screen.queryByText('Total KES 2.90')).toBeNull();
});
