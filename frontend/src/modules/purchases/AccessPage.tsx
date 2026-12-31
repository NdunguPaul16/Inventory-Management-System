import { DecisionProof } from './DecisionProof';
import { pendingDecision, type Signed } from './decision';
import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation } from '@tanstack/react-query';
import { accessBoard, z, type AccessBoard, type AccessChange } from '@ims/shared';
import { useAuth } from '../auth/auth-context';
import { PageHeader, Card } from '../../components/Card';
import { ApiRequestError } from '../../lib/api';
import { ordersPath } from './access';
import { button, field, primary } from './OrderEditor';

const endpoint = ordersPath + '/enrollment';
const status = {
  pending: 'Awaiting review',
  active: 'Active',
  withdrawn: 'Withdrawn',
  declined: 'Declined',
  unassigned: 'No access',
};
const labels = {
  request: 'Send for review',
  approve: 'Approve access',
  decline: 'Decline request',
  withdraw: 'Withdraw access',
};

function Assignment({
  person,
  board,
  save,
  busy,
}: {
  person: AccessBoard['people'][number];
  board: AccessBoard;
  save: (change: AccessChange) => void;
  busy: boolean;
}) {
  const { userId, duty, name, state, requestedBy, version, renewal } = person;
  const [warehouseId, select] = useState('');
  const [decision, confirm] = useState<'approve' | 'decline' | 'withdraw' | null>(null);
  const canRequest =
    !board.paused && board.control === 'request' && state !== 'active' && state !== 'pending';
  const pending = state === 'pending';
  const description =
    decision === 'withdraw' && pending ? 'Withdraw request' : decision && labels[decision];
  const reference = board.people.some(
    (other) =>
      other.userId !== userId && other.name.trim().toLowerCase() === name.trim().toLowerCase(),
  )
    ? ' · Account ending ' + userId.slice(-8)
    : '';
  const site = board.warehouses.find((w) => w.id === person.warehouseId);
  const summary =
    duty === 'Buyer'
      ? 'View orders, create and edit drafts, and submit orders.'
      : 'View orders and approve or reject submissions.';
  return (
    <Card
      title={
        <span>
          {name}
          {reference} · {duty}
        </span>
      }
      actions={<span className="text-sm font-medium text-slate-700">{status[state]}</span>}
    >
      <div className="space-y-3 text-sm text-slate-700">
        <p>{summary}</p>
        {canRequest ? (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (warehouseId && !busy)
                save({ action: 'request', userId, duty, warehouseId, version });
            }}
          >
            <label className="min-w-0 flex-1 basis-56 font-medium">
              Warehouse for {name}
              {reference}
              <select
                className={field}
                required
                value={warehouseId}
                disabled={busy || !board.warehouses.length}
                onChange={(e) => select(e.target.value)}
              >
                <option value="">
                  {board.warehouses.length ? 'Choose a warehouse' : 'No active warehouses'}
                </option>
                {board.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} · {w.name}
                  </option>
                ))}
              </select>
            </label>
            <button className={primary} disabled={busy || !warehouseId}>
              {renewal ? 'Request renewal' : labels.request}
            </button>
          </form>
        ) : (
          (pending || state === 'active') && (
            <>
              <p className="font-medium">
                {site ? site.code + ' · ' + site.name : 'Warehouse unavailable'}
              </p>
              <p>
                {renewal && pending ? 'Renewal requested' : 'Requested'} by{' '}
                {requestedBy ?? 'unavailable account'}
              </p>
              {decision ? (
                <div className="rounded-lg bg-slate-50 p-3">
                  <p className="mb-3 font-medium">
                    {description} for {name}
                    {reference} at {site?.code ?? 'this warehouse'}?
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      className={primary}
                      disabled={busy || (decision === 'approve' && (!site || !requestedBy))}
                      onClick={() => {
                        save({ userId, version, action: decision });
                        confirm(null);
                      }}
                    >
                      {decision === 'approve'
                        ? 'Confirm approval'
                        : decision === 'decline'
                          ? 'Confirm decline'
                          : 'Confirm withdrawal'}
                    </button>
                    <button className={button} disabled={busy} onClick={() => confirm(null)}>
                      Go back
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {pending && !board.paused && board.control === 'review' ? (
                    <>
                      <button
                        className={primary}
                        disabled={busy || !site || !requestedBy}
                        onClick={() => confirm('approve')}
                      >
                        {labels.approve}
                      </button>
                      <button className={button} disabled={busy} onClick={() => confirm('decline')}>
                        {labels.decline}
                      </button>
                    </>
                  ) : (
                    <button className={button} disabled={busy} onClick={() => confirm('withdraw')}>
                      {pending ? 'Withdraw request' : labels.withdraw}
                    </button>
                  )}
                </div>
              )}
            </>
          )
        )}
      </div>
    </Card>
  );
}
export function AccessPage() {
  const { user, authorizedRequest } = useAuth();
  const board = useQuery({
    queryKey: ['purchasing-enrollment', user?.id],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      (await authorizedRequest(endpoint, z.object({ data: accessBoard }), { signal })).data,
  });
  const save = useMutation({
    mutationFn: async (change: AccessChange | Signed<AccessChange>) =>
      (
        await authorizedRequest(
          endpoint,
          z.object({
            data: z.object({ state: z.enum(['pending', 'active', 'withdrawn', 'declined']) }),
          }),
          { method: 'POST', body: change },
        )
      ).data,
    retry: false,
    onSettled: async () => {
      await board.refetch();
    },
  });
  const pending = pendingDecision(save.error);
  const busy = !!pending || save.isPending || board.isFetching;
  return (
    <section aria-label="Purchasing access" className="space-y-4 [overflow-wrap:anywhere]">
      <PageHeader
        title="Purchasing access"
        description="Each operator needs a separate account and approval for one active warehouse. Approval and withdrawal end existing sessions."
      />
      {board.isPending ? (
        <p role="status">Checking access…</p>
      ) : board.isError ? (
        <Card>
          <p role="alert">
            Cannot load purchasing access. Check your permission and sign in again if needed.
          </p>
          <button className={button} onClick={() => void board.refetch()}>
            Retry
          </button>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-2xl text-sm text-slate-700">
              {board.data.control === 'request'
                ? 'Choose the approved warehouse. A separate access reviewer must confirm each request.'
                : 'Check the operator, duty and warehouse against the approved request before deciding.'}
            </p>
            <button
              className={button}
              disabled={busy}
              onClick={() => {
                save.reset();
                void board.refetch();
              }}
            >
              Refresh
            </button>
          </div>
          {pending && save.variables && !('proof' in save.variables) ? (
            <DecisionProof<AccessChange>
              pending={pending}
              command={save.variables}
              send={save.mutate}
              cancel={() => save.reset()}
            />
          ) : save.isError ? (
            <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
              {save.error instanceof ApiRequestError && save.error.status === 409
                ? 'Access changed. Review the refreshed request.'
                : save.error instanceof ApiRequestError &&
                    save.error.status === 403 &&
                    board.data.policyVersion
                  ? 'Check the current mandate. Sign out and sign back in, then use the menu without reloading to verify the change.'
                  : 'Could not confirm the change. Check the latest status before trying again.'}
            </p>
          ) : (
            <p role="status" className="text-sm font-medium">
              {save.isPending
                ? 'Saving…'
                : save.isSuccess
                  ? 'Access updated. ' + status[save.data.state] + '.'
                  : ''}
            </p>
          )}
          {board.data.policyVersion && (
            <p className="text-sm">
              {board.data.paused
                ? 'New access is paused. '
                : 'Only the approved people and warehouse are shown. '}
              <Link to="/settings/purchasing-responsibilities" className="text-blue-700 underline">
                Check purchasing responsibilities
              </Link>
            </p>
          )}
          {!board.data.people.length && board.data.paused ? null : !board.data.people.length ? (
            <Card>
              No eligible operators. A dedicated Buyer or Independent Reviewer account is required.
            </Card>
          ) : (
            board.data.people.map((person) => (
              <Assignment
                key={[
                  person.userId,
                  person.version,
                  board.data.policyVersion,
                  board.data.paused,
                ].join(':')}
                person={person}
                board={board.data}
                busy={busy}
                save={(change) =>
                  save.mutate({ ...change, policyVersion: board.data.policyVersion })
                }
              />
            ))
          )}
        </>
      )}
    </section>
  );
}
