import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AVAILABLE_SECTIONS, NAV_SECTIONS } from '../src/app/navigation';
import { healthBody, mockFetch, renderRoute, jsonResponse, sessionBody, testUser } from './utils';

describe('AppLayout', () => {
  it('checks live active catalogue entries on demand and reports failed lookups separately', async () => {
    const user = testUser(['*']);
    let offline = false;
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/refresh')) return jsonResponse(200, sessionBody(user));
        if (url.endsWith('/me')) return jsonResponse(200, { data: user, meta: {} });
        if (url.endsWith('/health')) return jsonResponse(200, healthBody());
        calls.push(url);
        if (offline)
          return jsonResponse(503, { error: { code: 'UNAVAILABLE', message: 'Unavailable' } });
        return jsonResponse(200, {
          data: url.includes('/items?') ? [{ id: 'a'.repeat(24) }] : [],
          meta: {},
        });
      }),
    );
    renderRoute('/');
    const button = await screen.findByRole('button', { name: 'Check stock setup' });
    expect(calls).toEqual([]);
    await userEvent.click(button);
    expect(await screen.findByText('Active item found')).toBeVisible();
    expect(screen.getByText(/no active location found/)).toBeVisible();
    expect(calls).toEqual([
      '/api/v1/inventory/items?status=active&limit=1',
      '/api/v1/inventory/locations?status=active&limit=1',
    ]);
    offline = true;
    await userEvent.click(screen.getByRole('button', { name: 'Check setup again' }));
    expect(await screen.findByText(/Could not verify both lists/)).toBeVisible();
    expect(screen.queryByText(/no active location found/)).toBeNull();
  });
  it('only lists available work, keeps protected placeholders and supports keyboard collapse', async () => {
    mockFetch(200, healthBody());
    renderRoute('/');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    for (const label of ['Dashboard', 'Inventory', 'Purchasing', 'Settings', 'Audit'])
      expect(within(nav).getByRole('heading', { name: label })).toBeInTheDocument();
    for (const item of NAV_SECTIONS.flatMap((s) => s.items)) {
      // Purchasing duties, private sales and warehouse picking require explicit grants.
      const active =
        item.path !== '/sales/drafts' &&
        item.path !== '/sales/picking' &&
        item.path !== '/reports/trading' &&
        item.path !== '/finance/receipts' &&
        item.path !== '/finance/shifts' &&
        item.path !== '/sales/price-lists' &&
        item.path !== '/purchasing/orders' &&
        item.path !== '/purchasing/grns' &&
        item.path !== '/purchasing/access' &&
        item.path !== '/settings/purchasing-responsibilities' &&
        AVAILABLE_SECTIONS.some((s) => s.items.includes(item));
      expect(Boolean(within(nav).queryByRole('link', { name: item.label }))).toBe(active);
    }
    expect(within(nav).getByRole('link', { name: 'Categories' })).toHaveAttribute(
      'href',
      '/inventory/categories',
    );
    expect(within(nav).queryByRole('link', { name: 'Draft sales' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Sales deliveries' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Trading reports' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Customer receipts' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Cashier shifts' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Price lists' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Purchase orders' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Goods received' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Purchasing access' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Purchasing responsibilities' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
    const group = within(nav).getByRole('button', { name: 'Inventory' });
    group.focus();
    await userEvent.keyboard('{Enter}');
    expect(group).toHaveAttribute('aria-expanded', 'false');
    expect(within(nav).queryByRole('link', { name: 'Items' })).toBeNull();
    await userEvent.keyboard(' ');
    expect(within(nav).getByRole('link', { name: 'Items' })).toBeInTheDocument();
  });
  it('offers only permitted shortcuts and does not fetch business data on the homepage', async () => {
    const reader = testUser(['suppliers.read']);
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/refresh')) return jsonResponse(200, sessionBody(reader));
      if (url.endsWith('/me')) return jsonResponse(200, { data: reader, meta: {} });
      return jsonResponse(200, healthBody());
    });
    vi.stubGlobal('fetch', fetchMock);
    renderRoute('/');
    const main = within(await screen.findByRole('main'));
    expect(main.getByRole('link', { name: /Find suppliers/ })).toHaveAttribute(
      'href',
      '/purchasing/suppliers',
    );
    expect(main.queryByRole('link', { name: /stock balances/i })).toBeNull();
    expect(main.queryByText('Setting up your stock?')).toBeNull();
    expect(fetchMock.mock.calls.every(([url]) => /\/(refresh|me|health)$/.test(url))).toBe(true);
  });
  it('renders a placeholder naming the phase that delivers a page', async () => {
    mockFetch(200, healthBody());
    renderRoute('/purchasing/landed-costs');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Landed costs' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Phase 3')).toBeInTheDocument();
  });

  it('navigates when a menu link is clicked', async () => {
    mockFetch(200, healthBody());
    renderRoute('/');

    await userEvent.click(await screen.findByRole('link', { name: 'Stock balances' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Stock balances' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Stock balances' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('toggles the mobile menu button', async () => {
    mockFetch(200, healthBody());
    renderRoute('/');

    const button = await screen.findByRole('button', { name: 'Open menu' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Dismiss navigation' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('discards stale online indicators after failed polling and shows recovery', async () => {
    mockFetch(200, healthBody());
    renderRoute('/system/status');
    await screen.findByText('Online');
    expect(screen.getByText('Operational')).toBeVisible();
    mockFetch(0, null, new Error('offline'));
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await screen.findByText('API offline');
    expect(screen.queryByText('Online')).toBeNull();
    expect(screen.queryByText('Operational')).toBeNull();
    expect(screen.getByText('Unreachable')).toBeVisible();
    mockFetch(200, healthBody());
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await screen.findByText('Online');
    expect(screen.getByText('Operational')).toBeVisible();
  });
  it('shows the API status in the top bar', async () => {
    mockFetch(200, healthBody());
    renderRoute('/');
    expect(await screen.findByText('Online')).toBeInTheDocument();
  });
});
