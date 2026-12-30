import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  closeLabels,
  closeWarning,
  pricingDay,
  reportPageSize,
  tradingClose,
  type CloseQuery,
  type CloseTask,
  type TradingClose,
} from '@ims/shared';
import { ExperienceDetails } from '../../components/Experience';
import { Card } from '../../components/Card';
import { ApiRequestError } from '../../lib/api';
import { downloadSheet } from '../../lib/single-sheet';
import { useAuth } from '../auth/auth-context';
import { PrintCopy } from '../sales/DraftDocument';
import { field, primary, secondary } from '../sales/display';
import { kes, localTime } from './metrics';
import { DaySummary } from './day-copies';
import { dayBook, scopeText, cutoff } from './day-workbook';

function message(error: unknown) {
  if (error instanceof RangeError)
    return 'Excel cannot preserve this precision. Use a printed summary instead.';
  if (error instanceof ApiRequestError) {
    if (error.status === 403 || error.status === 401)
      return 'Access unavailable. Check your session and assigned warehouse.';
    if (error.status === 409)
      return 'Figures withheld. Refresh the review. If the problem continues, reconcile audit links, document amounts and possible duplicate stock restorations.';
    if (error.status === 400)
      return 'Check the trading date or narrow the task selection. Copies support up to 500 orders and stock rows combined.';
  }
  return 'Unable to load this day. Check your connection and try again.';
}
export function TradingDay({ site }: { site: string }) {
  const { authorizedRequest } = useAuth();
  const [day, date] = useState(() => pricingDay(new Date()));
  const [task, filter] = useState<CloseTask | ''>('');
  const [result, show] = useState<TradingClose>();
  const [print, preview] = useState<TradingClose>();
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  function clear() {
    active.current?.abort();
    wait(false);
    show(undefined);
    preview(undefined);
    fail('');
  }
  async function load(
    page = 1,
    format: CloseQuery['format'] = 'screen',
    taskFilter = task,
    paginate = false,
  ) {
    const previous = format !== 'screen' || paginate;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    wait(true);
    fail('');
    if (format === 'screen') show(undefined);
    try {
      const data = await authorizedRequest('/reports/close', tradingClose, {
        method: 'POST',
        signal: controller.signal,
        body: {
          day,
          site,
          format,
          page,
          ...(taskFilter && { task: taskFilter }),
          ...(previous && { snapshot: result?.snapshot, cutoff: result?.cutoff }),
        },
      });
      if (controller.signal.aborted) return;
      if (format === 'print') preview(data);
      else if (format === 'excel')
        downloadSheet(dayBook(data, taskFilter), 'Inventory-trading-day-' + day + '.xlsx');
      else show(data);
    } catch (e) {
      if (!controller.signal.aborted) {
        if (!(e instanceof RangeError)) show(undefined);
        fail(message(e));
      }
    } finally {
      if (!controller.signal.aborted) wait(false);
    }
  }
  return (
    <div className="space-y-4 text-sm [overflow-wrap:anywhere]">
      <Card title="Trading day close">
        <p>Review assigned orders and open work at one warehouse. {closeWarning}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
          className="mt-4 flex flex-wrap items-end gap-3"
        >
          <label className="min-w-0 grow">
            Nairobi day
            <input
              required
              className={field}
              type="date"
              max={pricingDay(new Date())}
              value={day}
              onChange={(e) => {
                clear();
                date(e.target.value);
              }}
            />
          </label>
          <label className="min-w-0 grow">
            Task
            <select
              className={field}
              value={task}
              onChange={(e) => {
                clear();
                filter(e.target.value as CloseTask | '');
              }}
            >
              <option value="">All activity and open work</option>
              {Object.entries(closeLabels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <button className={primary} disabled={busy || !day}>
            Review day
          </button>
        </form>
        {busy && <p role="status">Checking records and permissions…</p>}
        {error && (
          <p role="alert" className="mt-3 text-red-800">
            {error}
          </p>
        )}
      </Card>
      {result && (
        <>
          <Card title={result.warehouse.name + ' · ' + result.day}>
            <p role="status">
              {scopeText(task)} · {result.total} {result.total === 1 ? 'order' : 'orders'} ·{' '}
              {result.activity} with activity on this day
            </p>
            <p className="mt-1 text-slate-600">
              {cutoff(result)}. Review again for newer activity.
            </p>
            <div className="my-4 grid gap-3 sm:grid-cols-3">
              {(
                [
                  ['Invoices', result.invoiceCents],
                  ['Credits', result.creditCents],
                  ['Provisional net invoiced', result.netCents],
                ] as const
              ).map(([label, n]) => (
                <div key={label} className="rounded-lg bg-slate-50 p-3">
                  <p>{label}</p>
                  <strong className="text-lg tabular-nums">{kes(n)}</strong>
                </div>
              ))}
            </div>
            <p>
              Accepted fictional amounts including tax for this day only. Unresolved outcomes stay
              out of the figures. Check the original reference before any retry.
            </p>
            {!result.total ? (
              <p className="py-3 font-medium">
                No matching orders. Check the date, warehouse or task.
              </p>
            ) : !result.tasks.length ? (
              <p className="py-3 font-medium text-emerald-800">
                No open tasks on the matching orders.
              </p>
            ) : (
              <>
                <h3 className="mt-4 font-semibold">Orders to check</h3>
                <p>
                  Each order can appear in several tasks. Carried means the same issue was open at
                  midnight.
                </p>
                <div className="my-3 grid gap-2 sm:grid-cols-2">
                  {result.tasks.map((t) => (
                    <button
                      type="button"
                      key={t.key}
                      disabled={busy}
                      className={secondary + ' text-left'}
                      onClick={() => {
                        filter(t.key);
                        void load(1, 'screen', t.key);
                      }}
                    >
                      {closeLabels[t.key]} · {t.orders} ({t.carried} carried)
                    </button>
                  ))}
                </div>
              </>
            )}
            {result.stockWarning && (
              <p className="mb-3 text-amber-900" role="alert">
                {result.stockWarning}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {task && (
                <button
                  className={secondary}
                  disabled={busy}
                  onClick={() => {
                    filter('');
                    void load(1, 'screen', '');
                  }}
                >
                  Show all tasks
                </button>
              )}
              {result.print && (
                <button className={secondary} disabled={busy} onClick={() => void load(1, 'print')}>
                  Print summary
                </button>
              )}
              {result.excel && (
                <button className={secondary} disabled={busy} onClick={() => void load(1, 'excel')}>
                  Download Excel
                </button>
              )}
            </div>
          </Card>
          {result.rows.map((r) => (
            <Card key={r.order} title={r.order + ' · ' + r.customer}>
              <p>
                {r.activity ? 'Activity on this day' : 'Carried forward'} · {kes(r.netCents)}{' '}
                provisional net
              </p>
              <ul className="my-2 text-amber-900">
                {r.tasks.map((t) => (
                  <li key={t}>
                    {closeLabels[t]}
                    {r.carried.includes(t) ? ' · carried' : ''}
                  </li>
                ))}
              </ul>
              {r.warnings.map((w) => (
                <p key={w} role="alert" className="font-medium text-red-800">
                  {w}
                </p>
              ))}
              {r.lines.map((l, i) => (
                <p key={i} className="my-2">
                  <strong>
                    {l.sku} · {l.unit}
                  </strong>{' '}
                  · {l.outstanding} to issue · {l.unbilled} handed over without invoice ·{' '}
                  {l.awaiting} restocked for credit review
                </p>
              ))}
              <ExperienceDetails title="Quantities, prices and audit history">
                {r.lines.map((l, i) => (
                  <div className="mb-2" key={i}>
                    <p>
                      {l.sku} · 1 {l.selling} = {l.factor} {l.unit} · {kes(l.unitCents)} per{' '}
                      {l.selling} before tax
                    </p>
                    <p>
                      In {l.unit} · ordered {l.ordered} · issued {l.issued} · handed over {l.handed}{' '}
                      · billed {l.billed} · restocked {l.restocked} · credited {l.credited}
                    </p>
                  </div>
                ))}
                <p>
                  Day invoices {kes(r.invoiceCents)} less credits {kes(r.creditCents)}.
                </p>
                <ol className="mt-2 divide-y divide-slate-200">
                  {r.events.map((e, i) => (
                    <li className="py-2" key={i}>
                      <time dateTime={e.at}>{localTime(e.at)}</time> · {e.ref} · {e.action}
                      {e.net !== undefined &&
                        e.tax !== undefined &&
                        ' · ' + kes(e.net) + ' + ' + kes(e.tax) + ' tax'}
                    </li>
                  ))}
                </ol>
              </ExperienceDetails>
            </Card>
          ))}
          {result.total > reportPageSize && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                className={secondary}
                disabled={busy || result.page === 1}
                onClick={() => void load(result.page - 1, 'screen', task, true)}
              >
                Previous
              </button>
              Page {result.page} of {Math.ceil(result.total / reportPageSize)}
              <button
                className={secondary}
                disabled={busy || result.page * reportPageSize >= result.total}
                onClick={() => void load(result.page + 1, 'screen', task, true)}
              >
                Next
              </button>
            </div>
          )}
          {result.stock && (
            <Card title="Warehouse stock and FIFO">
              <p>
                Entire site, independent of customer and task filters. Quantities use each item’s
                base unit.
              </p>
              {!result.stock.length && <p>No posted stock at this cutoff.</p>}
              {result.stock.map((p) => (
                <div key={p.sku} className="mt-3 border-t border-slate-200 pt-3">
                  <p>
                    <strong>
                      {p.sku} · {p.closing} {p.unit}
                    </strong>{' '}
                    · FIFO {kes(p.fifoCents)}
                  </p>
                  <ExperienceDetails title="Compare movements and FIFO">
                    <p>
                      Opening {p.opening} + in {p.incoming} − out {p.outgoing} = {p.closing}{' '}
                      {p.unit} · FIFO {p.fifo} {p.unit}
                    </p>
                    <p>
                      {kes(p.openingCents)} + {kes(p.inCents)} − {kes(p.outCents)} ={' '}
                      {kes(p.closingCents)}
                    </p>
                  </ExperienceDetails>
                </div>
              ))}
            </Card>
          )}
        </>
      )}
      {print &&
        createPortal(
          <PrintCopy close={() => preview(undefined)}>
            <DaySummary report={print} task={task} />
          </PrintCopy>,
          document.body,
        )}
    </div>
  );
}
