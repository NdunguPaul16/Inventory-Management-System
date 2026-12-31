import { render, screen } from '@testing-library/react';
import { QueryClientProvider, QueryClient } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { it, vi, expect } from 'vitest';
import { DraftDirectory } from '../src/modules/sales/DraftDirectory';
import { DraftPicker } from '../src/modules/sales/DraftPicker';
import { ApiRequestError } from '../src/lib/api';
import { example } from './sales-fixture';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/modules/auth/auth-context', () => ({
  useAuth: () => ({ user: { id: 'fictional' }, authorizedRequest: request }),
}));
const setup = (content: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{content}</QueryClientProvider>);
const button = (name: string) => screen.getByRole('button', { name });
it('shows a safe storage error, retries and prevents creation until the list is available', async () => {
  request
    .mockRejectedValueOnce(new ApiRequestError(503, 'SERVICE_UNAVAILABLE', 'sensitive'))
    .mockResolvedValueOnce({ data: [], meta: { next: null } });
  setup(<DraftDirectory open={vi.fn()} create={vi.fn()} />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading drafts');
  expect(await screen.findByRole('alert')).toHaveTextContent('storage is unavailable');
  expect(screen.queryByText('sensitive')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Create draft sale' })).toBeNull();
  await userEvent.click(button('Retry'));
  expect(await screen.findByText(/No drafts yet/)).toBeVisible();
  expect(button('Create draft sale')).toBeEnabled();
});
it('opens the selected draft, omits write controls for readers and resets the cursor for new filters', async () => {
  const open = vi.fn();
  request
    .mockResolvedValueOnce({ data: [example], meta: { next: example.id } })
    .mockResolvedValueOnce({
      data: [{ ...example, number: 'SD-2026-00002' }],
      meta: { next: null },
    })
    .mockResolvedValueOnce({ data: [], meta: { next: null } });
  setup(<DraftDirectory open={open} create={undefined} />);
  await userEvent.click(await screen.findByRole('button', { name: 'View ' + example.number }));
  expect(open).toHaveBeenCalledWith(example.id);
  expect(screen.queryByRole('button', { name: 'Create draft sale' })).toBeNull();
  await userEvent.click(button('Next'));
  await screen.findByText('Page 2');
  expect(request.mock.calls.at(-1)?.[2].body.cursor).toBe(example.id);
  await userEvent.selectOptions(screen.getByLabelText('Customer type'), 'individual');
  await userEvent.type(screen.getByLabelText('Search drafts'), 'Studio{Enter}');
  expect(await screen.findByText(/No matching drafts/)).toBeVisible();
  expect(request.mock.calls.at(-1)?.[2].body).toMatchObject({
    q: 'Studio',
    kind: 'individual',
    cursor: undefined,
  });
});
it('finds an option by keyboard without submitting the draft', async () => {
  const choose = vi.fn();
  const lookup = vi.fn(async (q: string) => ({ rows: q ? [{ id: '1' }] : [], next: null }));
  setup(
    <DraftPicker
      label="items"
      placeholder="SKU"
      fetchPage={lookup}
      describe={() => 'Example item'}
      choose={choose}
      cancel={vi.fn()}
    />,
  );
  await screen.findByText(/No matches/);
  expect(screen.getByLabelText('Search items')).toHaveFocus();
  await userEvent.keyboard('Example{Enter}');
  const option = await screen.findByRole('button', { name: 'Example item' });
  option.focus();
  await userEvent.keyboard('{Enter}');
  expect(choose).toHaveBeenCalledWith({ id: '1' });
});
