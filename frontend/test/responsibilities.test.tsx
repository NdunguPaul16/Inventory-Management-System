import { screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { accessControls, poPermissions, type PolicyBoard } from '@ims/shared';
import {
  renderRoute,
  testUser,
  jsonResponse,
  sessionBody,
  healthBody,
  lazyRouteWait,
} from './utils';

const id = (letter: string) => letter.repeat(24);
const site = id('e'),
  buyer = id('a'),
  orderReviewer = id('b');
const path = '/settings/purchasing-responsibilities';
const future = '2098-05-19T09:00:00.000Z';
const selection = {
  buyer,
  orderReviewer,
  warehouse: site,
  mode: 'compact' as const,
  expiresAt: future,
};
function setup(
  state: 'pending' | 'prepared' | 'active' | 'standard' | 'revoked',
  permissions: string[] = [state === 'pending' ? accessControls.review : accessControls.request],
  conflict = false,
  eligible = false,
  assigned = false,
  verify = false,
) {
  const user = testUser(permissions);
  if (eligible) user.advancedExperience = true;
  user.roles[0]!.isSystem = false;
  const posts: unknown[] = [];
  const data: PolicyBoard =
    state === 'standard'
      ? { available: false }
      : {
          available: true,
          mode: 'compact',
          state,
          version: 7,
          control: state === 'pending' ? 'accessReviewer' : 'coordinator',
          until: '2099-05-19T09:00:00.000Z',
          startsAt: state === 'active' ? '2025-05-19T09:00:00.000Z' : null,
          selection: state === 'prepared' ? null : selection,
          people: [
            { id: id('c'), name: 'Sample coordinator', duty: 'coordinator' },
            { id: id('d'), name: 'Sample controller', duty: 'accessReviewer' },
            { id: buyer, name: 'Sample buyer', duty: 'buyer' },
            { id: orderReviewer, name: 'Sample reviewer', duty: 'orderReviewer' },
          ],
          warehouses: [{ id: site, name: 'Central store', code: 'WH' }],
          ...(assigned && {
            operations: [
              {
                name: 'Sample clerk',
                duty: 'clerk',
                warehouses: ['WH', 'RIVER'],
                permissions: ['inventory.balances.read', 'inventory.transfers.post'],
              },
            ],
            reviewerCopies: [poPermissions.export],
          }),
          history: [
            { at: '2025-05-19T09:00:00.000Z', version: 7, event: 'purchase.policy.commission' },
          ],
        };
  let requested = true;
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/refresh')) return jsonResponse(200, sessionBody(user));
    if (url.endsWith('/auth/me')) return jsonResponse(200, { data: user, meta: {} });
    if (url.endsWith('/health')) return jsonResponse(200, healthBody());
    if (url.endsWith('/responsibilities')) {
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        if (verify && posts.length === 1)
          return jsonResponse(403, {
            error: {
              code: 'FORBIDDEN',
              message: 'Verify',
              details: {
                challenge: JSON.stringify({
                  purpose: 'inventory.decision.v1',
                  issuedAt: 100,
                  command: posts[0],
                }),
              },
            },
          });
        if (conflict) return jsonResponse(409, { error: { code: 'CONFLICT', message: 'Changed' } });
        return jsonResponse(200, { data: { version: 8, state: 'pending' } });
      }
      return jsonResponse(200, { data });
    }
    if (url.endsWith('/enrollment'))
      return jsonResponse(200, {
        data: {
          control: 'request',
          policyVersion: 7,
          warehouses: [],
          people: !requested
            ? []
            : [
                {
                  name: 'Sample buyer',
                  userId: buyer,
                  version: 1,
                  duty: 'Buyer',
                  state: 'pending',
                  warehouseId: site,
                  requestedBy: 'Sample coordinator',
                  renewal: false,
                },
              ],
        },
      });
    throw Error('Unexpected request');
  });
  vi.stubGlobal('fetch', fetcher);
  renderRoute(path);
  return {
    posts,
    fetcher,
    withdraw: () => {
      requested = false;
    },
  };
}
it('keeps warehouse scope and exact responsibilities visible before independent approval', async () => {
  const { posts } = setup('pending', undefined, false, true, true);
  const region = await screen.findByRole(
    'region',
    { name: 'Warehouse assignments' },
    lazyRouteWait,
  );
  for (const mode of ['Simple', 'Advanced']) {
    await userEvent.click(screen.getByRole('radio', { name: mode }));
    expect(region).toHaveTextContent('Sample clerk · Stock clerk');
    expect(region).toHaveTextContent('WH, RIVER');
    expect(region).toHaveTextContent('View stock balances · Post stock transfers');
    expect(region).toHaveTextContent(
      'Additional order reviewer rights · Print and export purchase orders',
    );
  }
  expect(posts).toEqual([]);
});
it.each(['standard', 'active'] as const)(
  'keeps the %s purchasing configuration independent of the experience',
  async (state) => {
    const { fetcher, posts } = setup(state, undefined, false, true);
    if (state === 'standard')
      await screen.findByRole('link', { name: 'Manage purchasing access' }, lazyRouteWait);
    else await screen.findByText(/Awaiting review · Sample buyer/, {}, lazyRouteWait);
    const main = screen.getByRole('main');
    const original = main.innerHTML;
    const count = fetcher.mock.calls.length;
    expect(screen.getByRole('radio', { name: 'Simple' })).toBeChecked();
    for (const name of ['Advanced', 'Simple']) {
      const choice = screen.getByRole('radio', { name });
      await userEvent.click(choice);
      expect(choice).toBeChecked();
      expect(main.innerHTML).toBe(original);
      expect(main).toBeInTheDocument();
      expect(fetcher).toHaveBeenCalledTimes(count);
      expect(posts).toEqual([]);
    }
  },
);
it('refreshes enrollment changes even when the policy version is unchanged', async () => {
  const { withdraw } = setup('active');
  await screen.findByText(/Awaiting review · Sample buyer/, {}, lazyRouteWait);
  withdraw();
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText(/No pending access requests/);
  expect(screen.queryByText(/Awaiting review · Sample buyer/)).toBeNull();
});
it('offers the ordinary access workflow without any configuration switch', async () => {
  setup('standard');
  const link = await screen.findByRole('link', { name: 'Manage purchasing access' }, lazyRouteWait);
  expect(link).toHaveAttribute('href', '/purchasing/access');
  fireEvent.click(screen.getByText('Compare purchasing responsibilities'));
  expect(screen.getByText(/same business modules/)).toBeVisible();
  expect(screen.queryByRole('combobox')).toBeNull();
});
it.each([
  ['*'],
  ['purchasing.*'],
  [poPermissions.read],
  [accessControls.review, accessControls.request],
])('guards settings for %s', async (...permissions: string[]) => {
  const { fetcher } = setup('prepared', permissions);
  await screen.findByRole('heading', { name: 'Access denied' }, lazyRouteWait);
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/responsibilities'))).toBe(false);
});
it('proposes a warehouse, a buyer and a separate reviewer with an exact Nairobi expiry', async () => {
  const { posts } = setup('prepared');
  const user = userEvent.setup();
  const send = await screen.findByRole(
    'button',
    { name: 'Send proposal for review' },
    lazyRouteWait,
  );
  expect(send).toBeDisabled();
  await user.selectOptions(screen.getByLabelText('Buyer'), buyer);
  await user.selectOptions(screen.getByLabelText('Independent order reviewer'), orderReviewer);
  await user.selectOptions(screen.getByLabelText('Approved warehouse'), site);
  const input = screen.getByLabelText('Ends at (Nairobi time)');
  fireEvent.change(input, { target: { value: '2099-12-31T12:00' } });
  expect(send).toBeDisabled();
  fireEvent.change(input, { target: { value: '2098-05-19T12:00' } });
  await user.click(send);
  await waitFor(() => expect(posts).toEqual([{ ...selection, action: 'propose', version: 7 }]));
  expect(screen.queryByRole('button', { name: 'Approve responsibilities' })).toBeNull();
});
it('confirms separately, refreshes conflicts and never silently resubmits', async () => {
  const { posts } = setup('pending', undefined, true);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: 'Approve responsibilities' }, lazyRouteWait),
  );
  expect(posts).toHaveLength(0);
  expect(screen.getByText('WH · Central store')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Confirm approval' }));
  await screen.findByText(/Responsibilities changed/);
  expect(posts).toEqual([{ action: 'approve', version: 7 }]);
});
it('keeps the exact decision pending until an explicit signature submission', async () => {
  const { posts } = setup('pending', undefined, false, false, false, true);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: 'Approve responsibilities' }, lazyRouteWait),
  );
  await user.click(screen.getByRole('button', { name: 'Confirm approval' }));
  const signature = await screen.findByLabelText('One-time signature');
  expect(signature).toHaveAttribute('type', 'password');
  const send = screen.getByRole('button', { name: 'Verify and submit' });
  expect(send).toBeDisabled();
  expect(posts).toHaveLength(1);
  const evidence = 'A'.repeat(86) + '==';
  fireEvent.change(signature, { target: { value: evidence } });
  await user.click(send);
  await screen.findByText('Responsibilities updated.');
  expect(posts).toEqual([
    { action: 'approve', version: 7 },
    { command: { action: 'approve', version: 7 }, proof: { issuedAt: 100, signature: evidence } },
  ]);
  expect(screen.queryByLabelText('One-time signature')).toBeNull();
});
it('links pending requests, explains renewal and offers emergency suspension', async () => {
  const { posts } = setup('active');
  const user = userEvent.setup();
  await screen.findByText(/Awaiting review · Sample buyer/, {}, lazyRouteWait);
  expect(screen.getByRole('checkbox', { name: /immediately ends/ })).toBeRequired();
  expect(screen.getByText(/Purchasing identities verified/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Suspend access' }));
  await user.click(screen.getByRole('button', { name: 'Confirm suspension' }));
  await waitFor(() => expect(posts).toEqual([{ action: 'suspend', version: 7 }]));
});
it('requires independent recovery after withdrawal', async () => {
  setup('revoked');
  await screen.findByText(/Obtain a new independent mandate/, {}, lazyRouteWait);
  expect(screen.queryByRole('button', { name: /Send|Approve|Renew|Suspend|Withdraw/ })).toBeNull();
});
