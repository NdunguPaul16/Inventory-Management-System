import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Link, useLocation } from 'react-router';
import { expect, it, vi } from 'vitest';
import { ExperienceSelector } from '../src/components/Experience';
import { useExperience } from '../src/components/experience-context';
import { AuthProvider } from '../src/modules/auth/AuthProvider';
import { useAuth } from '../src/modules/auth/auth-context';
import { jsonResponse, sessionBody, testUser } from './utils';

function Probe() {
  const auth = useAuth();
  const { advanced } = useExperience();
  const { pathname } = useLocation();
  return (
    <>
      <ExperienceSelector />
      <p>
        {auth.user?.id ?? auth.status} {advanced ? 'expanded' : 'guided'} {pathname}
      </p>
      <Link to="/next">Next</Link>
      <input aria-label="Work" />
      <button onClick={() => void auth.reloadUser().catch(() => undefined)}>Reload</button>
      <button onClick={() => void auth.logout()}>Exit</button>
      <button
        onClick={() =>
          void auth.login({ email: 'staff@example.test', password: 'fictional trial input' })
        }
      >
        Enter
      </button>
    </>
  );
}

const account = (id = 'first') => ({ ...testUser([]), id, advancedExperience: true as const });
function start() {
  const server = { user: testUser([]), expired: false, revoked: false };
  server.user = account();
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/logout')) return new Response(null, { status: 204 });
    if (server.revoked || (server.expired && url.endsWith('/me')))
      return jsonResponse(401, { error: { code: 'UNAUTHENTICATED', message: 'Expired' } });
    if (url.endsWith('/me')) return jsonResponse(200, { data: server.user, meta: {} });
    server.expired = false;
    return jsonResponse(200, sessionBody(server.user));
  });
  vi.stubGlobal('fetch', fetch);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <AuthProvider>
          <Probe />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { server, actor: userEvent.setup(), fetch };
}
const radio = (name: string) => screen.getByRole('radio', { name });
it('retains the session choice through navigation and rotation but resets after eligibility withdrawal', async () => {
  const { server, actor, fetch } = start();
  await screen.findByText('first guided /');
  expect(screen.getByRole('group', { name: 'Experience' })).toBeVisible();
  expect(radio('Simple')).toBeChecked();
  radio('Simple').focus();
  await actor.keyboard('{ArrowRight}');
  expect(radio('Advanced')).toHaveFocus();
  await actor.click(screen.getByText('Next'));
  await screen.findByText('first expanded /next');
  expect(fetch).toHaveBeenCalledTimes(2);
  const work = screen.getByLabelText('Work');
  await actor.type(work, 'pending');
  server.expired = true;
  await actor.click(screen.getByText('Reload'));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(6));
  expect(radio('Advanced')).toBeChecked();
  server.user = { ...testUser([]), id: 'first' };
  await actor.click(screen.getByText('Reload'));
  await screen.findByText('first guided /next');
  expect(screen.queryByRole('radio')).toBeNull();
  expect(work).toHaveValue('pending');
  expect(work).toBeInTheDocument();
  server.user = account();
  await actor.click(screen.getByText('Reload'));
  expect(await screen.findByRole('radio', { name: 'Simple' })).toBeChecked();
});
it('isolates accounts and clears a choice on sign-out, re-login and invalidation', async () => {
  const { server, actor } = start();
  await screen.findByText('first guided /');
  await actor.click(radio('Advanced'));
  server.user = account('second');
  await actor.click(screen.getByText('Reload'));
  await screen.findByText('second guided /');
  await actor.click(radio('Advanced'));
  await actor.click(screen.getByText('Exit'));
  await screen.findByText('anonymous guided /');
  expect(screen.queryByRole('radio')).toBeNull();
  await actor.click(screen.getByText('Enter'));
  await screen.findByText('second guided /');
  await actor.click(radio('Advanced'));
  server.revoked = true;
  await actor.click(screen.getByText('Reload'));
  await screen.findByText('anonymous guided /');
  expect(screen.queryByRole('radio')).toBeNull();
  server.revoked = false;
  await actor.click(screen.getByText('Enter'));
  await screen.findByText('second guided /');
  expect(radio('Simple')).toBeChecked();
});
