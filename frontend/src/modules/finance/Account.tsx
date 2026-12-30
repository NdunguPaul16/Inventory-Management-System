import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  customerStatement,
  receiptResult,
  settlementRights as g,
  ageingBands,
  type SettlementScope,
  type CustomerStatement,
  type ReceiptResult,
} from '@ims/shared';
import { Card } from '../../components/Card';
import { ExperienceDetails } from '../../components/Experience';
import { useAuth } from '../auth/auth-context';
import { field, primary, secondary } from '../sales/display';
import { PrintCopy } from '../sales/DraftDocument';
import { kes, localTime } from '../reports/metrics';
import { ApiRequestError } from '../../lib/api';
import { downloadSheet } from '../../lib/single-sheet';
import { PaymentEditor } from './PaymentEditor';
import { describe } from './payment-text';
import { AccountCopy } from './AccountCopy';
import { workbook } from './workbook';

const endpoint = '/sales/reviews/settlement';
const titles = {
  prepare: 'Prepared',
  approve: 'Approved',
  withdraw: 'Withdrawn',
  reject: 'Rejected',
  post: 'Posted',
};
const actions = {
  prepare: 'Prepare',
  approve: 'Approve',
  withdraw: 'Withdraw',
  reject: 'Reject',
  post: 'Post after review',
};
export function Account({ scope, today }: { scope: SettlementScope; today: string }) {
  const { user, authorizedRequest } = useAuth();
  const has = (p: string) => !!user?.permissions.includes(p);
  const [day, setDay] = useState('');
  const [view, show] = useState<CustomerStatement>();
  const [print, preview] = useState<{ data: CustomerStatement; number?: string }>();
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const [notice, notify] = useState('');
  const [lookup, setLookup] = useState('');
  const [search, filter] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function run(action: string, details: object = {}) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    wait(true);
    fail('');
    notify('');
    const write = !['account', 'recover', 'print', 'excel'].includes(action);
    const requestId = write ? crypto.randomUUID() : lookup.trim();
    if (write) setLookup(requestId);
    const read = () =>
      authorizedRequest(endpoint, customerStatement, {
        method: 'POST',
        signal,
        body: { ...scope, action: 'account', ...(day && { asOf: day }) },
      });
    let committed: ReceiptResult | undefined;
    try {
      if (action === 'print' || action === 'excel') {
        const number = (details as { number?: string }).number;
        const data = await authorizedRequest(endpoint, customerStatement, {
          method: 'POST',
          signal,
          body: { ...scope, action, ...details, binding: view?.binding, ...(day && { asOf: day }) },
        });
        if (signal.aborted) return;
        if (action === 'print') preview({ data, ...(number && { number }) });
        else
          downloadSheet(
            workbook(data, number),
            'Inventory-' + (number ?? 'statement') + '-' + data.day + '.xlsx',
          );
        return;
      }
      if (action !== 'account') {
        committed = await authorizedRequest(endpoint, receiptResult, {
          method: 'POST',
          signal,
          body: {
            ...scope,
            action,
            ...details,
            ...(write && { binding: view?.binding }),
            requestId,
          },
        });
        if (signal.aborted) return;
        notify(titles[committed.action] + ' · ' + (committed.number ?? committed.ref));
      }
      const data = await read();
      if (!signal.aborted) show(data);
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof RangeError) {
        fail('Use a print copy. Excel cannot preserve these values exactly.');
        return;
      }
      show(undefined);
      const code = e instanceof ApiRequestError ? e.status : 0;
      fail(
        committed
          ? 'Recorded. Refresh to check the latest statement.'
          : code === 401 || code === 403
            ? 'Access unavailable. Check your session, assignment and review authority.'
            : code === 409
              ? 'Check your evidence, possible duplicates and remaining balances. Refresh before continuing.'
              : code === 400
                ? 'Check dates, references and amounts.'
                : write
                  ? 'Outcome unknown. Keep the request ID and look it up before retrying.'
                  : 'Account unavailable. Check the connection and retry.',
      );
    } finally {
      if (!signal.aborted) {
        active.current = null;
        wait(false);
      }
    }
  }
  function copies(number?: string) {
    return (
      <div className="flex flex-wrap gap-2">
        {view?.print && (
          <button className={secondary} onClick={() => void run('print', { number })}>
            Print {number ? 'receipt' : 'statement'}
          </button>
        )}
        {view?.excel && (
          <button className={secondary} onClick={() => void run('excel', { number })}>
            Excel {number ? 'receipt' : 'statement'}
          </button>
        )}
      </div>
    );
  }
  return (
    <Card title="Payments and statements">
      <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-end gap-2">
          <label>
            As of (Nairobi, optional)
            <input
              className={field}
              type="date"
              max={today}
              value={day}
              onChange={(e) => {
                show(undefined);
                setDay(e.target.value);
                notify('');
                fail('');
              }}
            />
          </label>
          <button className={primary} onClick={() => void run('account')}>
            {day ? 'View historical statement' : view ? 'Refresh payments' : 'Open payments'}
          </button>
          {view && copies()}
        </div>
        {(busy || notice) && <p role="status">{busy ? 'Checking account…' : notice}</p>}
        {error && (
          <p role="alert" className="text-red-800">
            {error}
          </p>
        )}
        {(lookup || has(g.recover)) && (
          <ExperienceDetails title="Recover a submission" keepOpen={!!lookup}>
            <p>Keep this ID if interrupted. Look up the original result before a new attempt.</p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1">
                Request ID
                <input
                  className={field}
                  readOnly={!has(g.recover)}
                  value={lookup}
                  onChange={(e) => setLookup(e.target.value)}
                />
              </label>
              {has(g.recover) && (
                <button
                  disabled={!lookup.trim()}
                  className={secondary}
                  onClick={() => void run('recover')}
                >
                  Look up result
                </button>
              )}
            </div>
          </ExperienceDetails>
        )}
        {view && (
          <>
            <h3 className="font-semibold">
              {view.customer.name} · {view.warehouse.name} · {view.day}
              {view.historical ? ' · Historical, read only' : ''}
            </h3>
            <dl className="grid gap-2 sm:grid-cols-3">
              {(
                [
                  ['Invoices outstanding', view.due],
                  ['Unapplied payments', view.advances],
                  ['Unused credits', view.unusedCredit],
                ] as const
              ).map(([k, n]) => (
                <div key={k} className="rounded-lg bg-blue-50 p-3">
                  <dt>{k}</dt>
                  <dd className="text-lg font-semibold tabular-nums text-navy-900">{kes(n)}</dd>
                </div>
              ))}
            </dl>
            <p>Unapplied amounts need separate review. No refund is determined or paid.</p>
            <ul className="space-y-2">
              {view.rows
                .filter((r) => r.type === 'Invoice' && r.remaining)
                .map((r) => (
                  <li key={r.number}>
                    {r.number} · {kes(r.remaining)} open · {r.age} days
                  </li>
                ))}
            </ul>
            {!view.historical && (
              <PaymentEditor
                key={view.binding}
                data={view}
                has={has}
                save={(plan) => void run('prepare', { plan })}
              />
            )}
            {view.queue.map((q) => (
              <article key={q.ref} className="space-y-2 rounded-xl border border-slate-300 p-3">
                <strong>
                  {q.stale
                    ? 'Review no longer valid'
                    : q.approvedUntil
                      ? 'Approved until ' + localTime(q.approvedUntil)
                      : 'Awaiting independent review'}{' '}
                  · {q.ref}
                </strong>
                <p>{describe(q.plan)}</p>
                {q.plan.kind === 'reverse' && (
                  <p>Full compensation including every application of this payment. No refund.</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {q.actions.map((a) => (
                    <button
                      key={a}
                      className={a === 'reject' || a === 'withdraw' ? secondary : primary}
                      onClick={() => void run(a, { ref: q.ref })}
                    >
                      {actions[a]}
                    </button>
                  ))}
                </div>
              </article>
            ))}
            <ExperienceDetails title="Ageing and reconciliation">
              <p>
                Days since acceptance · Payments applied {kes(view.paid)} · Credits applied{' '}
                {kes(view.credited)}
              </p>
              {ageingBands.map((b, i) => (
                <p key={b}>
                  {b} days · {kes(view.ageing[i]!)}
                </p>
              ))}
              {view.rows.map((r) => (
                <p key={r.number}>
                  {r.number} · {r.type} · {kes(r.cents)} · Applied {kes(r.applied)} · Remaining{' '}
                  {kes(r.remaining)} {r.reversed && ' · Reversed'}
                </p>
              ))}
              {view.links.map((l) => (
                <p key={l.id}>
                  {l.undo ? 'Compensated' : 'Applied'} · {l.source} → {l.invoice} · {kes(l.cents)} ·{' '}
                  {localTime(l.at)}
                </p>
              ))}
            </ExperienceDetails>
            <History data={view} search={search} filter={filter} copies={copies} />
          </>
        )}
      </fieldset>
      {print &&
        createPortal(
          <PrintCopy close={() => preview(undefined)}>
            <AccountCopy {...print} />
          </PrintCopy>,
          document.body,
        )}
    </Card>
  );
}
function History({
  data,
  search,
  filter,
  copies,
}: {
  data: CustomerStatement;
  search: string;
  filter: (s: string) => void;
  copies: (n: string) => React.ReactNode;
}) {
  const matching = data.history
    .filter((h) =>
      [h.number, h.ref, titles[h.action], describe(h.plan)]
        .join(' ')
        .toLowerCase()
        .includes(search.toLowerCase().trim()),
    )
    .reverse();
  return (
    <>
      <label className="block">
        Search payment history
        <input
          className={field}
          placeholder="Receipt, voucher, invoice or evidence"
          type="search"
          value={search}
          onChange={(e) => filter(e.target.value)}
        />
      </label>
      {!matching.length && <p>No matching payment activity.</p>}
      {matching
        .filter((h) => h.action === 'post')
        .map((h) => (
          <div key={h.ref} className="space-y-1 border-t border-slate-200 py-2">
            <strong>
              {h.number ?? (h.plan.kind === 'reverse' ? 'Reversal' : 'Allocation')} ·{' '}
              {localTime(h.at)}{' '}
              {data.rows.some((r) => r.number === h.number && r.reversed) && ' · Reversed'}
            </strong>
            <p>{describe(h.plan)}</p>
            {h.number && copies(h.number)}
          </div>
        ))}
      <ExperienceDetails title="Approval and audit history">
        {matching.map((h, i) => (
          <p className="mb-2" key={i}>
            {localTime(h.at)} · {h.operator} · {titles[h.action]} · {h.ref} · {describe(h.plan)}
          </p>
        ))}
      </ExperienceDetails>
    </>
  );
}
