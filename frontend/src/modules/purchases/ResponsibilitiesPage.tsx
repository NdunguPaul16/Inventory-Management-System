import { DecisionProof } from './DecisionProof';
import { pendingDecision, type Signed } from './decision';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  z,
  accessBoard,
  policyBoard,
  policyState,
  operationalLabels,
  type PolicyBoard,
  type PolicyCommand,
} from '@ims/shared';
import { useAuth } from '../auth/auth-context';
import { Card, PageHeader } from '../../components/Card';
import { ApiRequestError } from '../../lib/api';
import { localTime, ordersPath } from './access';
import { responsibilityLabels } from './responsibility-labels';
import { permissionLabel } from '../roles/permissions';
import { button, field, primary } from './OrderEditor';

const endpoint = ordersPath + '/responsibilities';
type Board = Extract<PolicyBoard, { available: true }>;
type Decision = Exclude<PolicyCommand['action'], 'propose'>;
const labels = {
  approve: 'Approve responsibilities',
  decline: 'Decline proposal',
  withdraw: 'Withdraw authority',
  suspend: 'Suspend access',
};
const states = {
  prepared: 'Ready for proposal',
  active: 'Approved',
  suspended: 'Suspended',
  revoked: 'Withdrawn',
  pending: 'Awaiting independent review',
};

function Comparison() {
  return (
    <details className="rounded-xl bg-white p-4 text-sm leading-relaxed text-slate-700 ring-1 ring-slate-200">
      <summary className="cursor-pointer font-semibold text-slate-900">
        Compare purchasing responsibilities
      </summary>
      <p className="mt-3">
        Both configurations offer the same business modules. Each person sees the work their account
        is allowed to do.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <p>
          <strong className="block">Standard Business · default</strong>Five different people handle
          administration, access requests, access reviews, buying and order reviews.
        </p>
        <p>
          <strong className="block">Compact Business · separate approval required</strong>Four
          people use five sign-ins. Only the administrator may also coordinate access, using a
          separate account.
        </p>
      </div>
      <p className="mt-3">
        A buyer cannot approve their own work, even after changing accounts. Controller changes
        require independent verification. Single-owner purchasing is unavailable.
      </p>
    </details>
  );
}
function Responsibilities({
  board,
  busy,
  send,
}: {
  board: Board;
  busy: boolean;
  send: (command: PolicyCommand) => void;
}) {
  const { authorizedRequest, user } = useAuth();
  const { people, warehouses, version, mode, state, selection, control, until, startsAt } = board;
  const [decision, confirm] = useState<Decision | null>(null);
  const [buyer, setBuyer] = useState(selection?.buyer ?? '');
  const [reviewer, setReviewer] = useState(selection?.orderReviewer ?? '');
  const [site, setSite] = useState(selection?.warehouse ?? '');
  const [end, setEnd] = useState('');
  const [now, updateClock] = useState(Date.now);
  useEffect(() => {
    const tick = () => updateClock(Date.now());
    const timer = window.setInterval(tick, 10000);
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
    };
  }, []);
  const mandateExpired = Date.parse(until) <= now;
  const expired = mandateExpired || (!!selection && Date.parse(selection.expiresAt) <= now);
  const author = control === 'coordinator';
  const showProposal = author && !mandateExpired && state !== 'pending' && state !== 'revoked';
  const untilMs = Date.parse(end + ':00+03:00');
  const datesValid = untilMs > now && untilMs <= Date.parse(until);
  const selected = warehouses.find((w) => w.id === selection?.warehouse);
  const name = (p: Board['people'][number]) =>
    people.some((o) => o.id !== p.id && o.name.trim().toLowerCase() === p.name.trim().toLowerCase())
      ? p.name + ' · Account ending ' + p.id.slice(-8)
      : p.name;
  const selectedName = (id: string) => name(people.find((p) => p.id === id)!);
  const pending = useQuery({
    queryKey: ['purchasing-enrollment', user?.id],
    enabled: state === 'active' && !expired,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      (
        await authorizedRequest(ordersPath + '/enrollment', z.object({ data: accessBoard }), {
          signal,
        })
      ).data,
  });
  const requests = pending.data?.people.filter((p) => p.state === 'pending');
  const review = state === 'pending' && !author;
  return (
    <>
      <Card
        title={(mode === 'compact' ? 'Compact' : 'Standard') + ' Business · version ' + version}
        actions={
          <span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-medium">
            {expired && state !== 'revoked' && state !== 'suspended' ? 'Expired' : states[state]}
          </span>
        }
      >
        <div className="space-y-4 text-sm text-slate-700">
          {board.operations && (
            <section aria-label="Warehouse assignments" className="space-y-2">
              <h2 className="font-semibold">Warehouse assignments included in this decision</h2>
              <p>
                Check each person, site and permission before approval. Withdrawal also ends these
                assignments. Sign in again after approval.
              </p>
              {board.operations.map((entry, i) => (
                <div key={i} className="rounded border p-2 break-words">
                  <strong>
                    {entry.name} · {operationalLabels[entry.duty]}
                  </strong>
                  <p>{entry.warehouses.join(', ')}</p>
                  <p>{entry.permissions.map(permissionLabel).join(' · ')}</p>
                </div>
              ))}
              {board.reviewerCopies && (
                <p>
                  Additional order reviewer rights ·{' '}
                  {board.reviewerCopies.map(permissionLabel).join(' · ')}
                </p>
              )}
            </section>
          )}
          <dl className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ['coordinator', 'Access coordinator'],
                ['accessReviewer', 'Independent access reviewer'],
              ] as const
            ).map(([duty, title]) => (
              <div key={duty}>
                <dt>{title}</dt>
                <dd className="font-semibold text-slate-950">
                  {name(people.find((p) => p.duty === duty)!)}
                </dd>
              </div>
            ))}
            {selection && (
              <>
                <div>
                  <dt>Buyer</dt>
                  <dd className="font-semibold">{selectedName(selection.buyer)}</dd>
                </div>
                <div>
                  <dt>Independent order reviewer</dt>
                  <dd className="font-semibold">{selectedName(selection.orderReviewer)}</dd>
                </div>
                <div>
                  <dt>Warehouse</dt>
                  <dd className="font-semibold">
                    {selected?.code} · {selected?.name}
                  </dd>
                </div>
                <div>
                  <dt>Delegation · Nairobi time</dt>
                  <dd className="font-semibold">
                    {startsAt ? localTime(startsAt) : 'From approval'} to{' '}
                    {localTime(selection.expiresAt)}
                  </dd>
                </div>
              </>
            )}
          </dl>
          <p>
            Independent verification ends {localTime(until)} Nairobi time.{' '}
            {mandateExpired || state === 'revoked'
              ? 'Obtain a new independent mandate before resuming.'
              : 'For sensitive changes, sign in within five minutes, use the menu without reloading the browser and complete second verification.'}
          </p>
          {state === 'active' && !expired && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-blue-50 p-3">
              <p>
                {pending.isPending
                  ? 'Checking access requests…'
                  : pending.isError || pending.data?.policyVersion !== version
                    ? 'Refresh to check current requests.'
                    : requests?.length
                      ? 'Awaiting review · ' +
                        requests.map((r) => selectedName(r.userId)).join(', ')
                      : 'No pending access requests. Each operator needs individual approval.'}
              </p>
              <Link className={primary + ' inline-flex items-center'} to="/purchasing/access">
                Manage purchasing access
              </Link>
            </div>
          )}
          {review && (
            <p>
              Check the buyer, reviewer, warehouse and end date against the independent mandate.
              Approval allows individual access requests.
            </p>
          )}
          {state === 'pending' && author && (
            <p>
              The independent access reviewer must decide this proposal. You cannot approve your own
              request.
            </p>
          )}
          {state !== 'revoked' &&
            (decision ? (
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="mb-3 font-medium">
                  {labels[decision]} for version {version}?{' '}
                  {decision === 'withdraw'
                    ? 'All operators lose access. A new independent mandate will be required.'
                    : decision === 'suspend'
                      ? 'Operators will be signed out of purchasing. Resuming needs fresh approvals.'
                      : decision === 'approve'
                        ? 'Access for each person still requires a separate review.'
                        : 'A new proposal will be required.'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    className={primary}
                    disabled={busy}
                    onClick={() => {
                      send({ action: decision, version });
                      confirm(null);
                    }}
                  >
                    Confirm{' '}
                    {
                      {
                        approve: 'approval',
                        decline: 'decline',
                        withdraw: 'withdrawal',
                        suspend: 'suspension',
                      }[decision]
                    }
                  </button>
                  <button className={button} disabled={busy} onClick={() => confirm(null)}>
                    Go back
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {review && (
                  <>
                    <button
                      className={primary}
                      disabled={busy || expired}
                      onClick={() => confirm('approve')}
                    >
                      {labels.approve}
                    </button>
                    <button className={button} disabled={busy} onClick={() => confirm('decline')}>
                      {labels.decline}
                    </button>
                  </>
                )}
                {state !== 'suspended' && (
                  <button className={button} disabled={busy} onClick={() => confirm('suspend')}>
                    {labels.suspend}
                  </button>
                )}
                <button className={button} disabled={busy} onClick={() => confirm('withdraw')}>
                  {labels.withdraw}
                </button>
              </div>
            ))}
        </div>
      </Card>
      {showProposal && !decision && (
        <Card
          title={
            selection ? 'Renew or change responsibilities' : 'Assign purchasing responsibilities'
          }
        >
          <form
            className="space-y-4 text-sm font-medium"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && buyer && reviewer && site && datesValid)
                send({
                  action: 'propose',
                  version,
                  mode,
                  buyer,
                  orderReviewer: reviewer,
                  warehouse: site,
                  expiresAt: new Date(untilMs).toISOString(),
                });
            }}
          >
            <p className="font-normal text-slate-700">
              Choose independently verified people. Anyone who prepares an order is excluded from
              reviewing it.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              {(
                [
                  ['buyer', 'Buyer', buyer, setBuyer],
                  ['orderReviewer', 'Independent order reviewer', reviewer, setReviewer],
                ] as const
              ).map(([duty, label, value, update]) => (
                <label key={duty} className="min-w-0">
                  {label}
                  <select
                    className={field}
                    required
                    value={value}
                    onChange={(e) => update(e.target.value)}
                  >
                    <option value="">Choose a person</option>
                    {people
                      .filter((p) => p.duty === duty)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {name(p)}
                        </option>
                      ))}
                  </select>
                </label>
              ))}
              <label className="min-w-0">
                Approved warehouse
                <select
                  className={field}
                  value={site}
                  required
                  onChange={(e) => setSite(e.target.value)}
                >
                  <option value="">Choose a warehouse</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} · {w.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0">
                Ends at (Nairobi time)
                <input
                  type="datetime-local"
                  className={field}
                  required
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                  aria-invalid={!!end && !datesValid}
                  aria-describedby="end-help"
                />
              </label>
            </div>
            <p id="end-help" className={end && !datesValid ? 'text-red-800' : 'font-normal'}>
              Choose a future time no later than {localTime(until)}.
            </p>
            {state === 'active' && (
              <label className="flex items-start gap-2 rounded-lg bg-amber-50 p-3">
                <input type="checkbox" required className="mt-1" />I understand that sending this
                proposal immediately ends existing purchasing access. Both operators will need fresh
                approval.
              </label>
            )}
            <button
              className={primary}
              disabled={busy || !buyer || !reviewer || !site || !datesValid}
            >
              {selection ? 'Send renewal for review' : 'Send proposal for review'}
            </button>
          </form>
        </Card>
      )}
      <Card title="Recent decisions and access history">
        <ol className="divide-y divide-slate-200 text-sm">
          {board.history.map((entry, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2 py-2">
              <span>
                {responsibilityLabels.get(entry.event) ?? 'Purchasing change'} · v{entry.version}
              </span>
              <time className="text-slate-600" dateTime={entry.at}>
                {localTime(entry.at)} EAT
              </time>
            </li>
          ))}
        </ol>
      </Card>
    </>
  );
}
export function ResponsibilitiesPage() {
  const { user, authorizedRequest } = useAuth();
  const cache = useQueryClient();
  const board = useQuery({
    queryKey: ['responsibilities', user?.id],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      (await authorizedRequest(endpoint, z.object({ data: policyBoard }), { signal })).data,
  });
  async function refresh() {
    await Promise.all([
      board.refetch(),
      cache.invalidateQueries({ queryKey: ['purchasing-enrollment', user?.id] }),
    ]);
  }
  const save = useMutation({
    mutationFn: (body: PolicyCommand | Signed<PolicyCommand>) =>
      authorizedRequest(
        endpoint,
        z.object({ data: z.object({ state: policyState, version: z.number() }) }),
        { method: 'POST', body },
      ),
    retry: false,
    onSettled: refresh,
  });
  const pending = pendingDecision(save.error);
  const busy = !!pending || board.isFetching || save.isPending;
  return (
    <section
      className="max-w-4xl space-y-4 [overflow-wrap:anywhere]"
      aria-label="Purchasing responsibilities"
    >
      <PageHeader
        title="Purchasing responsibilities"
        description="Check who can request access, review it and work with purchase orders."
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {pending && save.variables && !('proof' in save.variables) ? (
          <DecisionProof<PolicyCommand>
            pending={pending}
            command={save.variables}
            send={save.mutate}
            cancel={() => save.reset()}
          />
        ) : save.isError ? (
          <p role="alert" className="text-red-800">
            {save.error instanceof ApiRequestError && save.error.status === 409
              ? 'Responsibilities changed. Review the latest version.'
              : 'Change unconfirmed. Check the latest version, sign in again and verify your authority.'}
          </p>
        ) : (
          <p role="status" className="text-sm">
            {busy
              ? 'Checking responsibilities…'
              : save.isSuccess
                ? 'Responsibilities updated.'
                : ''}
          </p>
        )}
        <button
          className={button}
          disabled={busy}
          onClick={() => {
            save.reset();
            void refresh();
          }}
        >
          Refresh
        </button>
      </div>
      {board.isError ? (
        <p role="alert">
          Cannot verify responsibilities. Check your access and independent verification before
          trying again.
        </p>
      ) : board.data?.available ? (
        <Responsibilities
          key={board.data.version}
          board={board.data}
          busy={busy}
          send={save.mutate}
        />
      ) : board.data ? (
        <Card title="Standard Business">
          <p className="mb-3 text-sm">
            Compact Business is unavailable in this installation. Use independent review for each
            purchasing account.
          </p>
          <Link to="/purchasing/access" className="text-blue-700 underline">
            Manage purchasing access
          </Link>
        </Card>
      ) : null}
      <Comparison />
    </section>
  );
}
