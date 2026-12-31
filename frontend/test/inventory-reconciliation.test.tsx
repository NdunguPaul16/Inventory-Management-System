import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  healthBody,
  jsonResponse,
  lazyRouteWait,
  renderRoute,
  sessionBody,
  testUser,
} from './utils';

const itemId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const locationId = 'bbbbbbbbbbbbbbbbbbbbbbbb';

function mockApi(
  permissions: string[],
  result: { quantityOnly?: boolean; checked: number; differences: unknown[] } | null = {
    checked: 1,
    differences: [],
  },
  eligible = false,
) {
  const user = { ...testUser(permissions), ...(eligible && { advancedExperience: true as const }) };
  const fetchMock = vi.fn(async (url: string) => {
    if (url === '/api/v1/auth/refresh') return jsonResponse(200, sessionBody(user));
    if (url === '/api/v1/auth/me') return jsonResponse(200, { data: user, meta: {} });
    if (url === '/api/v1/health') return jsonResponse(200, healthBody());
    if (url === '/api/v1/inventory/reconciliation') {
      return result
        ? jsonResponse(200, { data: result, meta: {} })
        : jsonResponse(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'Unavailable' } });
    }
    throw new Error(`Unexpected test request: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function reconciliationCalls(fetchMock: ReturnType<typeof mockApi>) {
  return fetchMock.mock.calls.filter(([url]) => url === '/api/v1/inventory/reconciliation');
}

describe('stock reconciliation page', () => {
  it('keeps the quantity-only warning and result when switching experience by keyboard', async () => {
    const api = mockApi(
      ['inventory.reconciliation.read'],
      { checked: 2, differences: [], quantityOnly: true },
      true,
    );
    const actor = userEvent.setup();
    renderRoute('/inventory/reconciliation');
    await actor.click(
      await screen.findByRole('button', { name: 'Run reconciliation' }, lazyRouteWait),
    );
    const result = await screen.findByText('No quantity differences found.');
    const guide = screen.getByText('How to verify the daily close').closest('details');
    expect(guide).not.toHaveAttribute('open');
    screen.getByRole('radio', { name: 'Simple' }).focus();
    await actor.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Advanced' })).toBeChecked();
    expect(guide).toHaveAttribute('open');
    expect(screen.getByText(/Ask an authorized valuation reviewer/)).toBeVisible();
    expect(screen.getByText(/Quantity comparison only/)).toBeVisible();
    expect(result).toBeVisible();
    expect(reconciliationCalls(api)).toHaveLength(1);
    await actor.keyboard('{ArrowLeft}');
    expect(guide).not.toHaveAttribute('open');
    expect(result).toBeVisible();
  });
  it('does not treat zero checked pairs as evidence of a clean day', async () => {
    mockApi(['inventory.reconciliation.read', 'inventory.valuation.read'], {
      checked: 0,
      differences: [],
    });
    renderRoute('/inventory/reconciliation');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Run reconciliation' }, lazyRouteWait),
    );
    expect(await screen.findByText(/No stock records were checked/)).toBeVisible();
    expect(screen.queryByText('No differences found.')).toBeNull();
  });
  it('runs only after an explicit click and reports a clean ledger', async () => {
    const fetchMock = mockApi(['inventory.reconciliation.read', 'inventory.valuation.read']);
    renderRoute('/inventory/reconciliation');
    expect(
      await screen.findByRole('button', { name: 'Run reconciliation' }, lazyRouteWait),
    ).toBeInTheDocument();
    expect(reconciliationCalls(fetchMock)).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Run reconciliation' }));
    expect(await screen.findByText('No differences found.')).toBeInTheDocument();
    expect(reconciliationCalls(fetchMock)).toHaveLength(1);
  });

  it('shows each ledger, layer and balance value when a difference is found', async () => {
    const fetchMock = mockApi(['inventory.reconciliation.read', 'inventory.valuation.read'], {
      checked: 1,
      differences: [
        {
          itemId,
          locationId,
          balanceQty: '2',
          ledgerQty: '1',
          layerQty: '1',
          balanceValue: 200,
          ledgerValue: 100,
          layerValue: 100,
        },
      ],
    });
    renderRoute('/inventory/reconciliation');
    await userEvent.click(await screen.findByRole('button', { name: 'Run reconciliation' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('1 stock difference found');
    expect(screen.getByText(/Ksh\s*2\.00/)).toBeVisible();
    expect(screen.getByRole('link', { name: `${itemId} / ${locationId}` })).toHaveAttribute(
      'href',
      `/inventory/items/${itemId}/stock?locationId=${locationId}`,
    );
    expect(reconciliationCalls(fetchMock)).toHaveLength(1);
  });

  it('denies users without reconciliation permission and does not call its API', async () => {
    const fetchMock = mockApi(['inventory.balances.read']);
    renderRoute('/inventory/reconciliation');
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    expect(reconciliationCalls(fetchMock)).toHaveLength(0);
  });

  it('shows a safe error without keeping a stale result after failure', async () => {
    const fetchMock = mockApi(['inventory.reconciliation.read'], null);
    renderRoute('/inventory/reconciliation');
    await userEvent.click(await screen.findByRole('button', { name: 'Run reconciliation' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be completed');
    expect(reconciliationCalls(fetchMock)).toHaveLength(1);
  });
});
it('identifies a quantity-only result without claiming that costs reconcile', async () => {
  mockApi(['inventory.reconciliation.read'], { checked: 1, differences: [], quantityOnly: true });
  renderRoute('/inventory/reconciliation');
  await userEvent.click(
    await screen.findByRole('button', { name: 'Run reconciliation' }, lazyRouteWait),
  );
  expect(await screen.findByText('No quantity differences found.')).toBeVisible();
  expect(screen.queryByText('No differences found.')).toBeNull();
});
