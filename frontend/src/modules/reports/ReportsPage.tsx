import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { ExperienceDetails } from '../../components/Experience';
import {
  reportOptions,
  closeRead,
  reportQuery,
  tradingReport,
  reportTitles,
  reportExportLimit,
  currentReports,
  reportPageSize,
  type ReportKind,
  type ReportQuery,
  type TradingReport,
  type z,
} from '@ims/shared';
import { useAuth } from '../auth/auth-context';
import { Card, PageHeader } from '../../components/Card';
import { ApiRequestError } from '../../lib/api';
import { downloadSheet } from '../../lib/single-sheet';
import { field, primary, secondary } from '../sales/display';
import { PrintCopy } from '../sales/DraftDocument';
import { reportWorkbook } from './report-workbook';
import { groups, tasks, localTime } from './metrics';
import { Presentation } from './Presentation';
import { TradingDay } from './TradingClose';

type Options = z.infer<typeof reportOptions>['data'];
const endpoint = '/reports/run';
const fresh = { staleTime: 0, gcTime: 0, retry: false, refetchOnMount: 'always' } as const;
const outstanding = (kind: ReportKind) => ['purchases', 'sales', 'orders'].includes(kind);
function issue(error: unknown) {
  if (error instanceof ApiRequestError) {
    if (error.status === 401 || error.status === 403)
      return 'Report access unavailable. Check your warehouse and permissions.';
    if (error.status === 404) return 'Reports are available only in the isolated reporting trial.';
    if (error.status === 400) return 'Narrow the date or item range, or choose a smaller copy.';
    if (error.status === 409)
      return 'The report changed or its records need reconciliation. Refresh from the first page.';
  }
  if (error instanceof RangeError)
    return 'This report exceeds Excel precision or cell limits. Use a printed copy to preserve exact values.';
  return 'Unable to load the report. Check the connection and try again.';
}
export default function ReportsPage() {
  const { user, authorizedRequest } = useAuth();
  const identity = [user?.id, ...(user?.permissions ?? [])].join('/');
  const list = useQuery({
    ...fresh,
    queryKey: ['report-options', identity],
    queryFn: ({ signal }) => authorizedRequest('/reports/options', reportOptions, { signal }),
  });
  return (
    <div className="print:hidden">
      <PageHeader
        title="Trading reports"
        description="Check stock, deliveries and returns at one warehouse at a time."
      />
      {list.isError ? (
        <p role="alert">
          {issue(list.error)}{' '}
          <button className={secondary} onClick={() => void list.refetch()}>
            Retry
          </button>
        </p>
      ) : list.isPending ? (
        <p role="status">Checking report access…</p>
      ) : (
        <Workspace key={identity + JSON.stringify(list.data)} options={list.data.data} />
      )}
    </div>
  );
}

function Workspace({ options }: { options: Options }) {
  const sites = Array.from(new Map(options.flatMap((o) => o.sites).map((x) => [x.id, x])).values());
  const [site, setSite] = useState(sites[0]?.id ?? '');
  const allowed = options.filter((o) => o.sites.some((s) => s.id === site));
  const { user } = useAuth();
  const dayReview =
    closeRead.every((p) => user?.permissions.includes(p)) &&
    allowed.some((o) => o.kind === 'deliveries');
  const [kind, select] = useState<ReportKind | '' | 'close'>('');
  const [focus, open] = useState(false);
  const option = allowed.find((o) => o.kind === kind);
  function change(next: typeof kind, only = false) {
    select(next);
    open(only);
  }
  return (
    <div className="space-y-4">
      <Card>
        <div className="grid gap-4 text-sm sm:grid-cols-2">
          <label>
            Warehouse
            <select
              className={field}
              value={site}
              onChange={(e) => {
                setSite(e.target.value);
                change('');
              }}
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </label>
          <label>
            Choose report
            <select
              className={field}
              value={kind}
              onChange={(e) => change(e.target.value as typeof kind)}
            >
              <option value="">Management overview</option>
              {dayReview && <option value="close">Trading day close</option>}
              {Object.entries(groups).map(([group, kinds]) => {
                const available = kinds.filter((k) => allowed.some((o) => o.kind === k));
                return available.length ? (
                  <optgroup label={group} key={group}>
                    {available.map((k) => (
                      <option value={k} key={k}>
                        {reportTitles[k]}
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
          </label>
        </div>
      </Card>
      {dayReview && kind === 'close' ? (
        <TradingDay key={site} site={site} />
      ) : option ? (
        <Report key={site + kind} option={option} site={site} only={focus} />
      ) : (
        <Card title="Management overview">
          <p className="mb-3 text-sm text-slate-600">
            Each count covers matching lines at this warehouse. Open a task to check the quantities.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {allowed
              .filter((o) => tasks[o.kind])
              .map((o) => (
                <Task
                  key={site + o.kind}
                  site={site}
                  kind={o.kind}
                  view={() => change(o.kind, outstanding(o.kind))}
                />
              ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {dayReview && (
              <button className={secondary} onClick={() => change('close')}>
                Review trading day
              </button>
            )}
            {allowed.map((o) => (
              <button
                type="button"
                key={o.kind}
                className={secondary}
                onClick={() => change(o.kind)}
              >
                {reportTitles[o.kind]}
              </button>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
function Task({ site, kind, view }: { site: string; kind: ReportKind; view: () => void }) {
  const { authorizedRequest, user } = useAuth();
  const result = useQuery({
    ...fresh,
    queryKey: ['report-task', user?.id, site, kind],
    queryFn: ({ signal }) =>
      authorizedRequest(endpoint, tradingReport, {
        signal,
        method: 'POST',
        body: { kind, site, outstanding: outstanding(kind) },
      }),
  });
  return (
    <button
      className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-left text-blue-950 hover:bg-blue-100"
      onClick={view}
    >
      <span className="block font-semibold">{tasks[kind]}</span>
      <span role="status" className="text-sm">
        {result.isError
          ? 'Unavailable · Open to retry'
          : result.isFetching || !result.data
            ? 'Checking…'
            : result.data.total.count +
              (result.data.total.count === 1 ? ' line · ' : ' lines · ') +
              localTime(result.data.generatedAt)}
      </span>
    </button>
  );
}
function Report({ option, site, only }: { option: Options[number]; site: string; only: boolean }) {
  const { authorizedRequest } = useAuth();
  const kind = option.kind;
  const blank = reportQuery.parse({ site, kind });
  const [draft, edit] = useState({ ...blank, outstanding: only });
  const [query, apply] = useState(draft);
  const [result, setResult] = useState<TradingReport>();
  const [print, show] = useState<TradingReport>();
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    void authorizedRequest(endpoint, tradingReport, {
      method: 'POST',
      body: query,
      signal: controller.signal,
    })
      .then((r) => {
        if (!controller.signal.aborted) setResult(r);
      })
      .catch((err) => {
        if (!controller.signal.aborted) fail(issue(err));
      });
    return () => active.current?.abort();
  }, [query, authorizedRequest]);
  function request(next: ReportQuery) {
    active.current?.abort();
    show(undefined);
    fail('');
    wait(false);
    setResult(undefined);
    apply({ ...next });
  }
  function reset(next: ReportQuery) {
    edit(next);
    request(next);
  }
  async function copy(format: 'print' | 'excel', scope: 'page' | 'filtered') {
    if (!result || busy) return;
    const controller = new AbortController();
    active.current = controller;
    wait(true);
    fail('');
    try {
      const r = await authorizedRequest(endpoint, tradingReport, {
        method: 'POST',
        body: { ...query, snapshot: result.snapshot, format, scope },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (format === 'print') show(r);
      else downloadSheet(reportWorkbook(r, query), 'Inventory-' + kind + '-' + scope + '.xlsx');
    } catch (err) {
      if (!controller.signal.aborted) {
        fail(issue(err));
        setResult(undefined);
      }
    } finally {
      if (!controller.signal.aborted) wait(false);
    }
  }
  const valid = !draft.from || !draft.to || draft.from <= draft.to;
  const party = ['purchases', 'receipts'].includes(kind)
    ? 'Supplier'
    : ['stock', 'low', 'catalogue', 'valuation', 'movements'].includes(kind)
      ? ''
      : 'Customer';
  const input = (
    label: string,
    key: 'search' | 'item' | 'party' | 'status' | 'from' | 'to',
    date = false,
  ) => (
    <label className="min-w-0">
      {label}
      <input
        type={date ? 'date' : 'search'}
        className={field}
        maxLength={80}
        max={date ? '9999-12-31' : undefined}
        value={draft[key] ?? ''}
        onChange={(e) =>
          edit({ ...draft, [key]: date && !e.target.value ? undefined : e.target.value })
        }
      />
    </label>
  );
  return (
    <>
      <Card>
        <form
          className="space-y-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            const input = reportQuery.safeParse(draft);
            if (input.success) request(input.data);
            else fail('Check the date range and filters before running the report.');
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {input('Search records', 'search')}
            {!currentReports.includes(kind) && (
              <>
                {input('From (Nairobi)', 'from', true)}
                {input('Through (Nairobi)', 'to', true)}
              </>
            )}
          </div>
          {!valid && <p role="alert">Choose an end date on or after the start date.</p>}
          {outstanding(kind) && (
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={draft.outstanding}
                onChange={(e) => edit({ ...draft, outstanding: e.target.checked })}
              />
              Outstanding quantities only
            </label>
          )}
          <ExperienceDetails
            title="More filters"
            keepOpen={Boolean(draft.item || draft.status || draft.party)}
          >
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {input('SKU or item', 'item')}
              {party && input(party, 'party')}
              {input('Exact status', 'status')}
            </div>
          </ExperienceDetails>
          <div className="flex flex-wrap gap-2">
            <button disabled={!valid} className={primary}>
              Run report
            </button>
            <button className={secondary} type="button" onClick={() => reset(blank)}>
              Clear filters
            </button>
            <button
              className={secondary}
              type="button"
              onClick={() => request({ ...query, page: 1, snapshot: undefined })}
            >
              Refresh report
            </button>
          </div>
        </form>
      </Card>
      {error ? (
        <p role="alert">{error}</p>
      ) : !result ? (
        <p role="status">Loading report…</p>
      ) : (
        <Card>
          <Presentation
            result={result}
            query={query}
            drill={(sku) => reset({ ...query, item: sku, page: 1, snapshot: undefined })}
          />
          <div className="mt-4 flex flex-wrap gap-2">
            {(['Previous', 'Next'] as const).map((label, i) => (
              <button
                key={label}
                className={secondary}
                disabled={
                  busy ||
                  (i === 0 ? query.page === 1 : query.page * reportPageSize >= result.total.count)
                }
                onClick={() =>
                  request({ ...query, page: query.page + (i ? 1 : -1), snapshot: result.snapshot })
                }
              >
                {label}
              </button>
            ))}
          </div>
          {!!result.data.length && (option.print || option.excel) && (
            <section className="mt-5 space-y-3 border-t border-slate-200 pt-4">
              <h3 className="font-semibold">Copies of the displayed results</h3>
              {(['page', 'filtered'] as const).map((scope) => {
                const limited = scope === 'filtered' && result.total.count > reportExportLimit;
                const label = scope === 'page' ? 'page' : 'full filtered report';
                return (
                  <div key={scope} className="flex flex-wrap gap-2">
                    {option.print && (
                      <button
                        disabled={busy || limited}
                        className={secondary}
                        onClick={() => void copy('print', scope)}
                      >
                        Print {label}
                      </button>
                    )}
                    {option.excel && (
                      <button
                        disabled={busy || limited}
                        className={secondary}
                        onClick={() => void copy('excel', scope)}
                      >
                        Excel · {label}
                      </button>
                    )}
                    {limited && <p>Filter to {reportExportLimit} rows or fewer for a full copy.</p>}
                  </div>
                );
              })}
              {busy && <p role="status">Checking access and preparing copy…</p>}
            </section>
          )}
        </Card>
      )}
      {print &&
        createPortal(
          <PrintCopy close={() => show(undefined)}>
            <h1 className="mb-4 text-xl font-bold">Inventory inc · Trading reports</h1>
            <Presentation result={print} query={query} />
          </PrintCopy>,
          document.body,
        )}
    </>
  );
}
