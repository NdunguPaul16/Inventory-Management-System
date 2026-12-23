import { screen, within } from '@testing-library/react';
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

const row = {
  id: 'a'.repeat(24),
  type: 'business',
  name: 'Example Studio',
  customerNo: 'CUS-2026-00001',
  version: 1,
  isActive: true,
};
const profile = {
  ...row,
  email: 'example@example.test',
  phone: null,
  createdAt: '2026-12-22T12:00:00.000Z',
  updatedAt: '2026-12-22T12:00:00.000Z',
};
const active = ['customers.read', 'customers.create'];
function start(
  permissions: string[],
  respond: (url: string, body: Record<string, unknown>) => Response | Promise<Response>,
) {
  const user = testUser(permissions);
  const mock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/v1/auth/refresh') return jsonResponse(200, sessionBody(user));
    if (url === '/api/v1/auth/me') return jsonResponse(200, { data: user, meta: {} });
    if (url === '/api/v1/health') return jsonResponse(200, healthBody());
    return respond(url.replace('/api/v1/customers', ''), JSON.parse(String(options?.body ?? '{}')));
  });
  vi.stubGlobal('fetch', mock);
  renderRoute('/sales/customers');
  return mock;
}
const page = (data: unknown[] = [row], nextCursor: string | null = null) =>
  jsonResponse(200, { data, meta: { nextCursor } });
const button = (name: string) => screen.getByRole('button', { name });

it('guards direct URLs and hides navigation without directory access', async () => {
  const fetch = start(['customers.create'], () => {
    throw Error('Unexpected request');
  });
  expect(
    await screen.findByRole('heading', { name: 'Access denied' }, lazyRouteWait),
  ).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Customers' })).toBeNull();
  expect(fetch.mock.calls.some(([url]) => url.includes('customers'))).toBe(false);
});

it('allows authorized selection, returns no write controls and keeps inactive customers visible', async () => {
  const inactive = { ...row, id: 'b'.repeat(24), name: 'Other', isActive: false };
  start(['customers.read'], (url) =>
    url.endsWith('/selection') ? jsonResponse(200, { data: row, meta: {} }) : page([row, inactive]),
  );
  await screen.findByText(row.name, {}, lazyRouteWait);
  expect(screen.getByRole('link', { name: 'Customers' })).toHaveAttribute(
    'href',
    '/sales/customers',
  );
  expect(screen.queryByRole('button', { name: 'Create customer' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Select Other' })).toBeNull();
  await userEvent.click(button('Select ' + row.name));
  await screen.findByText('Selected customer');
  expect(screen.getByText(/this page only/)).toBeVisible();
  await userEvent.click(button('Clear selection'));
  expect(screen.queryByText('Selected customer')).toBeNull();
});

it('preserves page history and resets the cursor on a new search without including names in URLs', async () => {
  const cursor = 'a'.repeat(24) + '.' + 'b'.repeat(64);
  const calls: Record<string, unknown>[] = [];
  const fetch = start(active, (_, body) => {
    calls.push(body);
    if (body.q) return page([]);
    return body.cursor ? page([{ ...row, name: 'Page two' }]) : page([row], cursor);
  });
  await screen.findByText(row.name, {}, lazyRouteWait);
  await userEvent.click(button('Next'));
  await screen.findByText('Page two');
  await userEvent.click(button('Previous'));
  await screen.findByText(row.name);
  await userEvent.click(button('Next'));
  await screen.findByText('Page two');
  await userEvent.type(screen.getByLabelText('Search customers'), 'Example{Enter}');
  await screen.findByText('No customers found.');
  expect(calls.at(-1)).toMatchObject({ q: 'Example' });
  expect(calls.at(-1)).not.toHaveProperty('cursor');
  expect(fetch.mock.calls.every(([url]) => !url.includes('Example'))).toBe(true);
  await userEvent.click(button('Clear filters and show all'));
  expect(await screen.findByText(row.name)).toBeVisible();
});

it('distinguishes loading, unavailable storage and empty data', async () => {
  let resolve!: (response: Response) => void;
  const waiting = new Promise<Response>((done) => {
    resolve = done;
  });
  let loaded = false;
  start(active, () => (loaded ? page([]) : waiting));
  expect(await screen.findByText('Loading customers…', {}, lazyRouteWait)).toBeVisible();
  resolve(jsonResponse(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'unavailable' } }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Customer storage is unavailable');
  expect(screen.queryByRole('button', { name: 'Create customer' })).toBeNull();
  loaded = true;
  await userEvent.click(button('Retry'));
  await screen.findByText('No customers found.');
  expect(button('Create customer')).toBeVisible();
});

it('validates creation, keeps one request key through a lost response and opens the saved profile', async () => {
  const attempts: Record<string, unknown>[] = [];
  start(active, (url, body) => {
    if (url === '/search') return page([]);
    if (url === '') {
      attempts.push(body);
      if (attempts.length === 1) throw new Error('lost response');
    }
    return jsonResponse(200, { data: profile, meta: {} });
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'Create customer' }, lazyRouteWait),
  );
  await userEvent.click(button('Save customer'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/Enter a customer name/);
  await userEvent.type(screen.getByLabelText('Customer name'), row.name);
  await userEvent.selectOptions(
    screen.getByRole('combobox', { name: 'Customer type' }),
    'business',
  );
  await userEvent.click(button('Save customer'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/connection/);
  expect(screen.getByLabelText('Customer name')).toHaveValue(row.name);
  await userEvent.click(button('Save customer'));
  await screen.findByText('Customer saved.');
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toEqual(attempts[1]);
  expect(attempts[0]?.requestId).toBeTruthy();
  expect(await screen.findByText(row.customerNo, { exact: false })).toBeVisible();
  await userEvent.click(button('Back to customers'));
  expect(button('Create customer')).toBeVisible();
});

it('warns about possible matches and permits a safe review before continuing', async () => {
  start(active, (url) =>
    url === '/search'
      ? page([])
      : jsonResponse(409, {
          error: { code: 'CONFLICT', message: 'duplicate', details: { matches: [row] } },
        }),
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Create customer' }, lazyRouteWait),
  );
  await userEvent.type(screen.getByLabelText('Customer name'), row.name);
  await userEvent.selectOptions(
    screen.getByRole('combobox', { name: 'Customer type' }),
    'business',
  );
  await userEvent.click(button('Save customer'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Possible match');
  expect(button('View ' + row.customerNo)).toBeVisible();
  expect(screen.getByLabelText('Customer name')).toHaveValue(row.name);
  await userEvent.click(button('Cancel'));
  expect(button('Create customer')).toBeVisible();
});

it('refuses stale selections and never displays an unauthorized profile', async () => {
  start(['customers.read'], (url) => {
    if (url === '/search') return page();
    if (url.endsWith('/selection'))
      return jsonResponse(200, { data: { ...row, version: 2 }, meta: {} });
    return jsonResponse(403, { error: { code: 'FORBIDDEN', message: 'hidden profile' } });
  });
  await screen.findByText(row.name, {}, lazyRouteWait);
  await userEvent.click(button('Select ' + row.name));
  expect(await screen.findByRole('alert')).toHaveTextContent('record has changed');
  expect(screen.queryByText('Selected customer')).toBeNull();
  await userEvent.click(button('View ' + row.name));
  const error = await screen.findByRole('alert');
  expect(error).toHaveTextContent('access has changed');
  expect(within(error).queryByText('hidden profile')).toBeNull();
});

it('validates optional fields, requires a review and forgets the confirmation after changes', async () => {
  const bodies: Record<string, unknown>[] = [];
  start(active, (url, body) => {
    if (url === '/search') return page([]);
    if (url === '') {
      bodies.push(body);
      if (!body.reviewed)
        return jsonResponse(409, {
          error: { code: 'CONFLICT', message: 'Match', details: { matches: [row] } },
        });
    }
    return jsonResponse(200, { data: profile, meta: {} });
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'Create customer' }, lazyRouteWait),
  );
  await userEvent.type(screen.getByLabelText('Customer name'), row.name);
  await userEvent.selectOptions(
    screen.getByRole('combobox', { name: 'Customer type' }),
    'individual',
  );
  await userEvent.click(screen.getByText('Contact details (optional)'));
  await userEvent.type(screen.getByLabelText('Email'), 'invalid');
  await userEvent.click(button('Save customer'));
  expect(await screen.findByRole('alert')).toHaveTextContent('valid email');
  expect(bodies).toHaveLength(0);
  await userEvent.type(screen.getByLabelText('Email'), '@example.test');
  await userEvent.click(button('Save customer'));
  expect(button('Save customer')).toBeDisabled();
  await userEvent.click(screen.getByRole('checkbox'));
  expect(button('Save customer')).toBeEnabled();
  await userEvent.type(screen.getByLabelText('Customer name'), 's');
  expect(screen.queryByRole('checkbox')).toBeNull();
  await userEvent.click(button('Save customer'));
  expect(button('Save customer')).toBeDisabled();
  await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(button('Save customer'));
  await screen.findByText('Customer saved.');
  expect(bodies.at(-1)?.reviewed).toEqual([{ id: row.id, version: 1 }]);
});
it('edits a profile without changing its type or exposing status controls', async () => {
  let current = profile;
  start(['customers.read', 'customers.update'], (url, body) => {
    if (url === '/search') return page();
    if (body.version) {
      expect(body).toEqual({ version: 1, name: row.name, phone: '', email: 'fixed@example.test' });
      current = { ...profile, email: 'fixed@example.test', version: 2 };
    }
    return jsonResponse(200, { data: current, meta: {} });
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'View ' + row.name }, lazyRouteWait),
  );
  await screen.findByText(/example@example.test/);
  expect(screen.queryByRole('button', { name: 'Deactivate' })).toBeNull();
  await userEvent.click(button('Edit customer'));
  expect(screen.getByRole('combobox', { name: 'Customer type' })).toBeDisabled();
  await userEvent.clear(screen.getByLabelText('Email'));
  await userEvent.type(screen.getByLabelText('Email'), 'fixed@example.test');
  await userEvent.click(button('Save changes'));
  expect(await screen.findByText(/fixed@example.test/)).toBeVisible();
});
it('asks for status confirmation and never allows inactive selection from the profile', async () => {
  let current = profile;
  start(['customers.read', 'customers.deactivate'], (url, body) => {
    if (url === '/search') return page();
    if (url.endsWith('/status')) {
      expect(body).toEqual({ version: 1, isActive: false });
      current = { ...profile, isActive: false, version: 2 };
    }
    return jsonResponse(200, { data: current, meta: {} });
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'View ' + row.name }, lazyRouteWait),
  );
  await screen.findByText(/example@example.test/);
  expect(screen.queryByRole('button', { name: 'Edit customer' })).toBeNull();
  await userEvent.click(button('Deactivate'));
  await userEvent.click(button('Cancel'));
  expect(button('Select customer')).toBeVisible();
  await userEvent.click(button('Deactivate'));
  await userEvent.click(button('Confirm deactivation'));
  expect(await screen.findByText(/Unavailable for selection/)).toBeVisible();
  expect(button('Reactivate')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Select customer' })).toBeNull();
});
