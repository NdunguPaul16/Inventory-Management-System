import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { accessControls as controls, poPermissions, type AccessBoard } from '@ims/shared';
import {
  renderRoute,
  testUser,
  jsonResponse,
  sessionBody,
  healthBody,
  lazyRouteWait,
} from './utils';
import { permissionChoices, permissionLabel } from '../src/modules/roles/permissions';

const userId = 'a'.repeat(24),
  warehouseId = 'b'.repeat(24);
function fixture(
  control: AccessBoard['control'],
  permissions = [String(controls[control])],
  state: AccessBoard['people'][number]['state'] = 'unassigned',
  conflict = false,
  sameName = false,
) {
  const user = testUser(permissions);
  user.roles[0]!.isSystem = false;
  const changes: unknown[] = [];
  const board: AccessBoard = {
    control,
    warehouses: [{ id: warehouseId, code: 'CENTRAL', name: 'Central store' }],
    people: [
      {
        name: 'Sample Buyer',
        duty: 'Buyer',
        userId,
        state,
        version: 3,
        warehouseId: state === 'unassigned' ? null : warehouseId,
        renewal: state === 'withdrawn',
        requestedBy: 'Example requester',
      },
    ],
  };
  if (sameName) board.people.push({ ...board.people[0]!, userId: 'c'.repeat(24) });
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/refresh')) return jsonResponse(200, sessionBody(user));
    if (url.endsWith('/auth/me')) return jsonResponse(200, { data: user, meta: {} });
    if (url.endsWith('/health')) return jsonResponse(200, healthBody());
    if (url.endsWith('/enrollment')) {
      if (init?.method === 'POST') {
        const data = JSON.parse(String(init.body));
        changes.push(data);
        if (conflict) return jsonResponse(409, { error: { code: 'CONFLICT', message: 'Changed' } });
        const person = board.people[0]!;
        person.state =
          data.action === 'request'
            ? 'pending'
            : data.action === 'withdraw'
              ? 'withdrawn'
              : 'active';
        person.version++;
        person.warehouseId = warehouseId;
        return jsonResponse(200, { data: person });
      }
      return jsonResponse(200, { data: board });
    }
    throw new Error('Unexpected request');
  });
  vi.stubGlobal('fetch', fetcher);
  renderRoute('/purchasing/access');
  return { changes, fetcher };
}
it.each([
  ['*'],
  ['purchasing.*'],
  [controls.request, controls.review],
  [controls.review, 'roles.update'],
])('keeps %s out of the access board', async (...permissions: string[]) => {
  const { fetcher } = fixture('request', permissions);
  await screen.findByRole('heading', { name: 'Access denied' }, lazyRouteWait);
  expect(screen.queryByRole('link', { name: 'Purchasing access' })).toBeNull();
  expect(fetcher.mock.calls.some(([url]) => url.includes('/enrollment'))).toBe(false);
});
it('distinguishes operators with the same name before review', async () => {
  fixture('request', undefined, 'unassigned', false, true);
  expect(
    await screen.findByLabelText(/Warehouse for Sample Buyer .*aaaaaaaa/, {}, lazyRouteWait),
  ).toBeVisible();
  expect(screen.getByLabelText(/Warehouse for Sample Buyer .*cccccccc/)).toBeVisible();
});
it('requires an explicit warehouse and separates requests from reviews', async () => {
  const { changes } = fixture('request');
  const user = userEvent.setup();
  const submit = await screen.findByRole('button', { name: 'Send for review' }, lazyRouteWait);
  expect(screen.getByRole('link', { name: 'Purchasing access' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Purchase orders' })).toBeNull();
  expect(submit).toBeDisabled();
  await user.selectOptions(screen.getByLabelText('Warehouse for Sample Buyer'), warehouseId);
  await user.click(submit);
  await screen.findByText('Awaiting review');
  expect(changes).toEqual([{ action: 'request', userId, duty: 'Buyer', warehouseId, version: 3 }]);
  expect(screen.queryByRole('button', { name: 'Approve access' })).toBeNull();
});
it('reviews the named request before approval and confirms withdrawal', async () => {
  const { changes } = fixture('review', undefined, 'pending');
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Approve access' }, lazyRouteWait));
  expect(screen.getByText(/Requested by Example requester/)).toBeVisible();
  expect(screen.getByText(/Sample Buyer at CENTRAL/)).toBeVisible();
  expect(changes).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'Confirm approval' }));
  await user.click(await screen.findByRole('button', { name: 'Withdraw access' }));
  await user.click(screen.getByRole('button', { name: 'Confirm withdrawal' }));
  await screen.findByText('Withdrawn');
  expect(changes).toEqual([
    { action: 'approve', userId, version: 3 },
    { action: 'withdraw', userId, version: 4 },
  ]);
});
it('refreshes stale requests without resubmitting', async () => {
  const { changes } = fixture('request', undefined, 'withdrawn', true);
  const user = userEvent.setup();
  await user.selectOptions(
    await screen.findByLabelText('Warehouse for Sample Buyer', {}, lazyRouteWait),
    warehouseId,
  );
  await user.click(screen.getByRole('button', { name: 'Request renewal' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Access changed'));
  expect(changes).toHaveLength(1);
});
it('keeps purchasing out of ordinary role choices', () => {
  const protectedKeys = [...Object.values(controls), ...Object.values(poPermissions)];
  const choices = permissionChoices([], protectedKeys).flatMap((g) => g.permissions);
  for (const key of protectedKeys) expect(choices).not.toContain(key);
  expect(permissionLabel('*')).toContain('except purchase orders');
});
