import { useEffect, useState, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createPortal } from 'react-dom';
import {
  kesCents,
  shiftDesk,
  shiftResult,
  shiftCommand,
  shiftWarning,
  type ShiftDesk,
  type ShiftRow,
} from '@ims/shared';
import { Card, PageHeader } from '../../components/Card';
import { ExperienceDetails } from '../../components/Experience';
import { useAuth } from '../auth/auth-context';
import { useHealth } from '../dashboard/hooks/useHealth';
import { field, primary, secondary } from '../sales/display';
import { PrintCopy } from '../sales/DraftDocument';
import { ApiRequestError } from '../../lib/api';
import { downloadSheet } from '../../lib/single-sheet';
import { kes, localTime } from '../reports/metrics';
import { ShiftCopy } from './ShiftCopy';
import { shiftWorkbook } from './shift-workbook';

const endpoint = '/sales/reviews/shifts';
export default function ShiftsPage() {
  const health = useHealth();
  const { user, authorizedRequest } = useAuth();
  const identity = [user?.id, ...(user?.permissions ?? [])].join('/');
  const initial = useQuery({
    queryKey: ['cashier-shifts', identity],
    enabled: health.data?.app.environment === 'test',
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: ({ signal }) =>
      authorizedRequest(endpoint, shiftDesk, { method: 'POST', signal, body: { action: 'desk' } }),
  });
  return (
    <div className="space-y-4 print:hidden">
      <PageHeader title="Cashier shifts" description={shiftWarning} />
      {health.isPending ? (
        <p role="status">Checking access…</p>
      ) : health.data?.app.environment !== 'test' ? (
        <p role="alert">Available only in the isolated trial.</p>
      ) : initial.isError ? (
        <p role="alert">
          Could not verify the assigned till.{' '}
          <button className={secondary} onClick={() => void initial.refetch()}>
            Retry
          </button>
        </p>
      ) : initial.isPending ? (
        <p role="status">Checking assigned till…</p>
      ) : (
        <Desk key={identity} initial={initial.data} />
      )}
    </div>
  );
}

function Desk({ initial }: { initial: ShiftDesk }) {
  const { authorizedRequest } = useAuth();
  const [data, setData] = useState<ShiftDesk | undefined>(initial);
  const [copy, preview] = useState<ShiftDesk>();
  const [request, lookup] = useState('');
  const [day, date] = useState(initial.day);
  const [notice, setNotice] = useState('');
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const ref = useRef<AbortController | null>(null);
  async function run(action: string, extra: object = {}) {
    if (ref.current) return;
    const change = ['open', 'count', 'review'].includes(action);
    const requestId = change ? crypto.randomUUID() : request.trim();
    const body = shiftCommand.safeParse({
      action,
      ...(action !== 'desk' && action !== 'recover' && { day: data?.day, binding: data?.binding }),
      ...((change || action === 'recover') && { requestId }),
      ...extra,
    });
    if (!body.success) {
      fail(
        'Check the date, request ID or evidence code. Give at least six characters for a reason.',
      );
      return;
    }
    const controller = new AbortController();
    ref.current = controller;
    const { signal } = controller;
    wait(true);
    fail('');
    setNotice('');
    preview(undefined);
    if (change) lookup(requestId);
    let committed = false;
    try {
      const options = { method: 'POST' as const, signal, body: body.data };
      if (action === 'print' || action === 'excel') {
        const current = await authorizedRequest(endpoint, shiftDesk, options);
        if (signal.aborted) return;
        if (action === 'print') preview(current);
        else downloadSheet(shiftWorkbook(current), 'Inventory-shifts-' + current.day + '.xlsx');
        return;
      }
      if (action !== 'desk') {
        const result = await authorizedRequest(endpoint, shiftResult, options);
        if (signal.aborted) return;
        committed = true;
        setNotice(
          { open: 'Shift opened', count: 'Count submitted', review: 'Review recorded' }[
            result.action
          ] +
            ' · ' +
            result.number +
            ' · ' +
            localTime(result.at),
        );
      }
      const latest = await authorizedRequest(endpoint, shiftDesk, {
        ...options,
        body: action === 'desk' ? body.data : { action: 'desk', day: data?.day },
      });
      if (!signal.aborted) {
        setData(latest);
        date(latest.day);
      }
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof RangeError) {
        fail('Use a print copy. These amounts exceed Excel precision.');
        return;
      }
      setData(undefined);
      const code = e instanceof ApiRequestError ? e.status : 0;
      fail(
        committed
          ? 'Recorded. Refresh the shift before continuing.'
          : code === 401 || code === 403
            ? 'Access unavailable. Check your session, assignment and request ID.'
            : code === 409
              ? 'Refresh and check the count, evidence and reason. Every discrepancy needs a reason.'
              : change
                ? 'Outcome unknown. Check the saved request ID before submitting again.'
                : 'Unable to verify the shift. Please refresh.',
      );
    } finally {
      if (!signal.aborted) {
        ref.current = null;
        wait(false);
      }
    }
  }
  useEffect(() => {
    return () => {
      ref.current?.abort();
      ref.current = null;
    };
  }, []);
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
      <Card title={data ? data.warehouse + ' · ' + data.till : 'Assigned till'}>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run('desk', day ? { day } : {});
          }}
        >
          <label className="min-w-0">
            Shift day in Nairobi
            <input
              type="date"
              value={day}
              className={field}
              max={data?.today}
              onChange={(e) => date(e.target.value)}
            />
          </label>
          <button className={secondary}>Refresh</button>
          {data && data.day !== (data.activeDay ?? data.today) && (
            <button type="button" className={secondary} onClick={() => void run('desk')}>
              Current shift
            </button>
          )}
        </form>
        {busy && <p role="status">Checking shift…</p>}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        {(request || data?.canRecover || !data) && (
          <ExperienceDetails title="Check a previous request" keepOpen={!!request}>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run('recover');
              }}
            >
              <label className="min-w-0 grow">
                Request ID
                <input
                  className={field}
                  required
                  value={request}
                  onChange={(e) => lookup(e.target.value)}
                />
              </label>
              <button className={secondary}>Check outcome</button>
            </form>
          </ExperienceDetails>
        )}
      </Card>
      {data && (
        <>
          <p>
            {data.day} · {data.duty === 'reviewer' ? 'Independent review' : 'Your shifts'} · Nairobi
            time
          </p>
          {data.rows.length === 0 && <p>No shifts for this day in your assignment.</p>}
          {data.canOpen && (
            <Card title="Open a shift">
              <Submit key={data.binding} action="open" run={run} />
            </Card>
          )}
          {data.rows.map((r) => (
            <Card key={r.number} title={r.number + ' · ' + r.status}>
              <p>
                {r.cashier} · Opened {localTime(r.opened)} · Float {kes(r.float)}
              </p>
              <p>Payment cutoff {localTime(r.deadline)}</p>
              {r.overdue && (
                <p className="font-semibold text-amber-900">
                  Overdue · Payments stopped. Supervised close required.
                </p>
              )}
              {r.status === 'Open' && !r.overdue && data.duty === 'cashier' && (
                <p>
                  Use Customer receipts for payments. Submit your count only after the last payment
                  has posted.
                </p>
              )}
              {r.status === 'Open' && data.duty === 'reviewer' && (
                <p>Waiting for the cashier to submit a count.</p>
              )}
              {r.counts.length > 0 && (
                <p>Cashier count {kes(r.counts.at(-1)!.cash)} · Payments stopped</p>
              )}
              {r.reason && <p className="font-medium">Review reason · {r.reason}</p>}
              {r.status === 'Flagged' && (
                <p role="alert">
                  Unresolved difference. Investigate separately. No balance was adjusted.
                </p>
              )}
              {r.closed && (
                <p>
                  Reviewed by {r.reviewer} · {localTime(r.closed)}
                </p>
              )}
              <div className="my-3 grid gap-3 lg:grid-cols-3">
                {r.methods.map((m) => (
                  <div className="rounded-lg bg-slate-50 p-3" key={m.method}>
                    <strong>
                      {m.method} · Expected {kes(m.expected)}
                    </strong>
                    <p>
                      {m.count} {m.count === 1 ? 'payment' : 'payments'} · {kes(m.gross)} · Reversed{' '}
                      {kes(m.reversed)}
                    </p>
                    {m.actual !== null && m.difference !== null && (
                      <p>
                        Verified {kes(m.actual)} ·{' '}
                        {m.difference < 0 ? 'Short' : m.difference > 0 ? 'Excess' : 'Balanced'}{' '}
                        {kes(Math.abs(m.difference))}
                      </p>
                    )}
                  </div>
                ))}
              </div>
              {r.canCount && <Submit key={data.binding} action="count" row={r} run={run} />}
              {r.canReview && <Submit key={data.binding} action="review" row={r} run={run} />}
              {r.counts.length > 0 && (
                <ExperienceDetails title="Receipt and count history">
                  {r.counts.map((c, i) => (
                    <p key={i}>
                      {localTime(c.at)} · {kes(c.cash)} {c.reason}
                    </p>
                  ))}
                  {r.receipts.map((p) => (
                    <p key={p.receipt}>
                      {p.receipt} · {localTime(p.at)} · {p.method} · {kes(p.cents)}{' '}
                      {p.reversed && '· Reversed'}
                    </p>
                  ))}
                </ExperienceDetails>
              )}
            </Card>
          ))}
          <Card title="Daily collections">
            {data.totals.length === 0 ? (
              <p>Submit counts and complete independent review for daily totals.</p>
            ) : (
              data.totals.map((m) => (
                <p key={m.method}>
                  {m.method} · {m.count} {m.count === 1 ? 'payment' : 'payments'} · Net {kes(m.net)}{' '}
                  after {kes(m.reversed)} reversed
                </p>
              ))
            )}
            {data.late.map((p) => (
              <p key={p.receipt}>
                Late reversal · {p.number} · {p.receipt} · {p.method} · {kes(p.cents)} · No payout.
                Closed figures unchanged.
              </p>
            ))}
            {data.unassigned > 0 && (
              <p>Unassigned receipts in your warehouse scope · {data.unassigned} excluded</p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {data.print && (
                <button className={secondary} onClick={() => void run('print')}>
                  Print statement
                </button>
              )}
              {data.excel && (
                <button className={secondary} onClick={() => void run('excel')}>
                  Excel comparison
                </button>
              )}
            </div>
          </Card>
        </>
      )}
      {copy &&
        createPortal(
          <PrintCopy close={() => preview(undefined)}>
            <ShiftCopy data={copy} />
          </PrintCopy>,
          document.body,
        )}
    </fieldset>
  );
}

function Submit({
  action,
  row,
  run,
}: {
  action: 'open' | 'count' | 'review';
  row?: ShiftRow;
  run: (action: string, details: object) => Promise<void>;
}) {
  const [error, fail] = useState('');
  const revision = action === 'count' && !!row?.counts.length;
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        const reason = String(fields.get('reason') ?? '').trim();
        try {
          const amount = kesCents(String(fields.get('amount')).trim());
          fail('');
          void run(action, {
            ...(row && { number: row.number }),
            ...(action === 'open' ? { float: amount } : { cash: amount }),
            ...(action !== 'count' && { evidence: fields.get('evidence') }),
            ...(reason && { reason }),
          });
        } catch {
          fail('Enter zero or a positive KES amount with up to two decimal places.');
        }
      }}
    >
      <p className="sm:col-span-2">
        {action === 'open'
          ? 'Confirm the independently verified opening float. Zero is allowed.'
          : action === 'count'
            ? 'Count all cash including the float. Submitting stops new payments.'
            : 'Recount independently. Check M-Pesa and bank evidence. Explain any difference, even one cent.'}
      </p>
      <label>
        {action === 'open'
          ? 'Opening float'
          : action === 'count'
            ? 'Cash counted'
            : 'Independent recount'}{' '}
        (KES)
        <input name="amount" required className={field} inputMode="decimal" />
      </label>
      {action !== 'count' && (
        <label>
          {action === 'open' ? 'Float verification code' : 'Payment verification code'}
          <input name="evidence" required className={field} autoComplete="off" />
        </label>
      )}
      {(action === 'review' || revision) && (
        <label>
          {revision ? 'Reason for recount' : 'Reason for any discrepancy'}
          <input
            className={field}
            name="reason"
            required={revision}
            minLength={6}
            maxLength={160}
          />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <button className={primary}>
        {action === 'open'
          ? 'Open shift'
          : action === 'review'
            ? 'Review and close'
            : revision
              ? 'Submit revised count'
              : 'Submit count'}
      </button>
    </form>
  );
}
