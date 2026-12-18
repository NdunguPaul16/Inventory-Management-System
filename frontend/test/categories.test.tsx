import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { it, expect, vi } from 'vitest';
import { healthBody, jsonResponse, renderRoute, sessionBody, testUser } from './utils';

const now = '2026-12-17T08:00:00.000Z';
const row = {
  id: 'a'.repeat(24),
  name: 'Bulk goods',
  description: 'Group of goods',
  version: 2,
  isActive: true,
  createdAt: now,
  updatedAt: now,
};
const item = {
  id: 'b'.repeat(24),
  name: 'Box',
  sku: 'FIXTURE',
  categoryId: row.id,
  category: { ...row, isActive: false },
  type: 'TRADING_GOOD',
  baseUnit: 'PCS',
  trackSerial: false,
  trackBatch: false,
  isActive: true,
  createdAt: now,
  updatedAt: now,
};
function mock(permissions: string[], fail = false) {
  const user = testUser(permissions);
  let current = { ...row };
  const calls: { url: string; method: string; body?: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/refresh')) return jsonResponse(200, sessionBody(user));
      if (url.endsWith('/me')) return jsonResponse(200, { data: user, meta: {} });
      if (url.endsWith('/health')) return jsonResponse(200, healthBody());
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const categories = url.includes('/inventory/categories');
      if (fail) {
        fail = false;
        return jsonResponse(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'Try again' } });
      }
      if (method === 'POST')
        return jsonResponse(409, {
          error: { code: 'CONFLICT', message: 'That category name is already in use.' },
        });
      if (method === 'PATCH') {
        if (categories)
          current = { ...current, ...JSON.parse(String(init?.body)), version: current.version + 1 };
        return jsonResponse(200, { data: categories ? current : item, meta: {} });
      }
      return jsonResponse(200, {
        data: categories ? (url.includes('q=missing') ? [] : [current]) : [item],
        meta: {},
      });
    }),
  );
  return calls;
}
it('denies a direct route and hides navigation without category read', async () => {
  const calls = mock(['inventory.items.read']);
  renderRoute('/inventory/categories');
  await screen.findByRole('heading', { name: 'Access denied' });
  expect(screen.queryByRole('link', { name: 'Categories' })).toBeNull();
  expect(calls).toEqual([]);
});
it('allows read-only search, status and retry with a clear empty state', async () => {
  const calls = mock(['inventory.categories.read'], true);
  renderRoute('/inventory/categories');
  await screen.findByRole('heading', { name: 'Categories', level: 1 }, { timeout: 5000 });
  await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  await screen.findByText(row.name);
  expect(screen.queryByRole('button', { name: /Edit |Create category/ })).toBeNull();
  await userEvent.selectOptions(screen.getByLabelText('Status'), 'inactive');
  await userEvent.type(screen.getByLabelText('Search categories'), 'missing{Enter}');
  await screen.findByText('No categories found.');
  expect(calls.at(-1)?.url).toContain('q=missing&status=inactive');
  await userEvent.click(screen.getByRole('button', { name: /Clear filters/ }));
  await screen.findByText(row.name);
});
it('corrects invalid and duplicate names, cancels with Escape and submits a versioned status change', async () => {
  const calls = mock(['*']);
  renderRoute('/inventory/categories');
  await screen.findByText(row.name);
  await userEvent.click(screen.getByRole('button', { name: 'Create category' }));
  expect(screen.getByLabelText('Category name')).toHaveFocus();
  await userEvent.click(screen.getByRole('button', { name: 'Save category' }));
  expect(screen.getByRole('alert')).toHaveTextContent('at least two');
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
  await userEvent.type(screen.getByLabelText('Category name'), ' Bulk   goods {Enter}');
  expect(await screen.findByRole('alert')).toHaveTextContent('already in use');
  expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ name: row.name });
  await userEvent.keyboard('{Escape}');
  await userEvent.click(screen.getByRole('button', { name: 'Edit Bulk goods' }));
  await userEvent.click(screen.getByLabelText('Active'));
  await userEvent.click(screen.getByRole('button', { name: 'Deactivate category' }));
  await screen.findByText(/Category deactivated/);
  expect(screen.getByText('Inactive', { selector: 'span' })).toBeVisible();
  expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
    version: 2,
    isActive: false,
  });
});
it('shows a retained inactive category, filters and allows explicit clearing without implicit changes', async () => {
  const calls = mock(['*']);
  renderRoute('/inventory/items');
  await screen.findByRole('cell', { name: 'Bulk goods (inactive)' });
  expect(calls.some((c) => c.url.includes('/categories'))).toBe(false);
  await userEvent.click(screen.getByRole('button', { name: /Filter by category/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Uncategorized' }));
  await waitFor(() =>
    expect(calls.some((c) => c.url.includes('categoryId=uncategorized'))).toBe(true),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Edit Box' }));
  const choose = screen.getByRole('button', { name: /Category .optional./ });
  await userEvent.click(choose);
  const input = screen.getByLabelText('Find a category');
  fireEvent.change(input, { target: { value: 'Bulk' } });
  await waitFor(() => expect(calls.some((c) => c.url.includes('q=Bulk&status=active'))).toBe(true));
  await userEvent.keyboard('{Escape}');
  expect(choose).toHaveFocus();
  await userEvent.click(choose);
  await userEvent.click(screen.getByRole('button', { name: 'Uncategorized' }));
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText('Item saved.');
  expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ categoryId: null });
});
