import { useState, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  documentWarning,
  kesText,
  simulationResponse,
  workspaceResult,
  workspaceQuery,
  taskLabels,
  workspaceCopy,
  billingWarning,
  billingTasks,
  billingResult,
  billingQuery,
  billingCopy,
  type BillingQuery,
  type WorkspaceRow,
  type WorkspaceQuery,
  type WorkspaceResult,
} from '@ims/shared';
import { PageHeader } from '../../components/Card';
import { ExperienceDetails } from '../../components/Experience';
import { ApiRequestError } from '../../lib/api';
import { downloadSheet } from '../../lib/single-sheet';
import { useAuth } from '../auth/auth-context';
import { InvoiceSimulation } from './InvoiceSimulation';
import { BillingEntries, BillingSummary } from './BillingReadiness';
import { field, primary, secondary } from './display';

const path = '/sales/reviews/simulations/';
const time = (v: string) =>
  new Date(v).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';
const empty = { customer: '', warehouseId: '', task: '', reference: '' };
type Filters = typeof empty;
function message(e: unknown) {
  if (e instanceof RangeError)
    return 'Excel cannot safely compare these amounts. Check the original evidence.';
  if (e instanceof ApiRequestError && [401, 403, 404].includes(e.status))
    return 'Access unavailable. Check your assignments with an administrator.';
  if (e instanceof ApiRequestError && e.status === 409)
    return 'Refresh from page one. If the conflict remains, narrow the search or ask a supervisor to verify the evidence.';
  return 'Unable to verify the documents. Check your connection and refresh.';
}

function Review({
  reference,
  back,
  billing,
}: {
  reference: string;
  back: () => void;
  billing: boolean;
}) {
  const { authorizedRequest, user } = useAuth();
  const query = useQuery({
    queryKey: ['reconciliation-review', user?.id, billing, reference],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      const { data } = await authorizedRequest(
        path + (billing ? 'billing/' : 'review/') + reference,
        simulationResponse,
        {
          signal,
        },
      );
      if (
        (billing ? data.order.id : data.current?.reference) !== reference ||
        data.lines.length !== data.order.lines.length
      )
        throw Error('Scope changed');
      return data;
    },
  });
  if (query.isSuccess)
    return (
      <InvoiceSimulation
        {...(billing && { orderId: reference })}
        review={{ initial: query.data, back }}
      />
    );
  return (
    <>
      <button className={secondary} onClick={back}>
        {billing ? 'Back to billing readiness' : 'Back to reconciliation'}
      </button>
      {query.isError ? (
        <p role="alert">{message(query.error)}</p>
      ) : (
        <p role="status">Verifying private evidence…</p>
      )}
    </>
  );
}

function Entry({ item, open }: { item: WorkspaceRow; open: () => void }) {
  const { customer, order, warehouse, reference, flags, portion, remaining, unclaimed } = item;
  return (
    <li className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">
            {customer.name} · {order}
          </h3>
          <p className="text-sm text-slate-700">
            {warehouse} · {reference} · {item.status}
          </p>
          {item.invoice && (
            <p className="font-semibold">
              Fictional invoice · {item.invoice.number} · {item.invoice.state}
            </p>
          )}
          {item.document && (
            <p className="text-sm">
              {item.document} · {item.acknowledgement ?? 'Awaiting check'}
            </p>
          )}
        </div>
        <strong>Share · KES {kesText(portion.grossCents)}</strong>
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        {flags.map((f) => (
          <span
            className={
              'rounded-lg px-2 py-1 font-medium ' +
              (f === 'matched'
                ? 'bg-green-50 text-green-900'
                : ['blocked', 'discrepancy', 'expired', 'expiring', 'unmatched'].includes(f)
                  ? 'bg-amber-50 text-amber-950'
                  : 'bg-slate-100 text-slate-800')
            }
            key={f}
          >
            {taskLabels[f]}
          </span>
        ))}
      </div>
      {item.expiresAt && (
        <p className="text-sm">
          Approval · {item.approval} · Validity ends {time(item.expiresAt)}
        </p>
      )}
      {item.warnings.length > 0 && (
        <ul className="list-disc space-y-1 rounded-lg bg-amber-50 py-2 pl-7 pr-3 text-sm text-amber-950">
          {item.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <p className="text-sm">
        Order left after active drafts · KES {kesText(remaining.grossCents)} · Unclaimed handovers ·
        KES {kesText(unclaimed.grossCents)}
      </p>
      <button className={primary} onClick={open}>
        {item.next}
        <span className="sr-only"> · {reference}</span>
      </button>
      <ExperienceDetails title="Allocation and evidence">
        <div className="space-y-1 text-sm">
          <p>
            {customer.customerNo} · Revision {item.revision} · {time(item.at)}
          </p>
          <p>
            Original order · KES {kesText(item.original.grossCents)} · Handovers verified for{' '}
            {item.handoverCount} of {item.deliveryCount} deliveries
          </p>
          <p>
            Share · KES {kesText(portion.netCents)} net + {kesText(portion.taxCents)} tax ={' '}
            {kesText(portion.grossCents)}
          </p>
          {item.expectedTax !== null && item.groupedTax !== null && (
            <p>
              Tax checks · Document KES {kesText(item.expectedTax)} · Grouped KES{' '}
              {kesText(item.groupedTax)}
            </p>
          )}
          <p>
            Independent preparation · {item.preparation ?? 'None'} · Open the draft for line
            quantities, checks and revision history.
          </p>
        </div>
      </ExperienceDetails>
    </li>
  );
}

function Summary({ report }: { report: WorkspaceResult }) {
  const { summary: s, total, checkedAt } = report;
  return (
    <div className="space-y-2">
      <p role="status" className="text-sm">
        {total} private drafts · Checked {time(checkedAt)}
      </p>
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {(
          [
            ['Outstanding', s.outstanding],
            ['Pending review', s.pending],
            ['Blocked', s.blocked],
            ['Unmatched', s.unmatched],
          ] as const
        ).map(([name, value]) => (
          <div key={name} className="rounded-xl bg-slate-100 p-3">
            <dt className="text-sm">{name}</dt>
            <dd className="text-xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm">
        Active shares in these results · <strong>KES {kesText(s.activeGrossCents)}</strong> ·
        Includes held drafts. Tasks can overlap. Order balances can repeat.
      </p>
    </div>
  );
}

export function InvoiceWorkspace({
  close,
  billing = false,
}: {
  close: () => void;
  billing?: boolean;
}) {
  const querySchema = billing ? billingQuery : workspaceQuery;
  const schema = billing ? billingResult : workspaceResult;
  const endpoint = path + (billing ? 'billing' : 'workspace');
  const { authorizedRequest, user } = useAuth();
  const [filters, setFilters] = useState(empty);
  const [applied, setApplied] = useState(empty);
  const [request, setRequest] = useState<WorkspaceQuery | BillingQuery>(() =>
    querySchema.parse({}),
  );
  const [selected, select] = useState('');
  const [fault, setFault] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, refresh] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  const download = useRef<AbortController | null>(null);
  useEffect(() => () => download.current?.abort(), []);
  useEffect(() => {
    top.current?.focus();
  }, [selected, request.page]);
  const query = useQuery({
    queryKey: ['invoice-workspace', user?.id, endpoint, request, version],
    retry: false,
    gcTime: 0,
    enabled: !selected,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      const result = await authorizedRequest(endpoint, schema, {
        method: 'POST',
        body: request,
        signal,
      });
      if (
        result.format !== 'screen' ||
        result.page !== request.page ||
        (request.snapshot && result.snapshot !== request.snapshot)
      )
        throw Error('Refresh required');
      return result;
    },
  });
  const report = query.isSuccess && !query.isFetching && !fault ? query.data : undefined;
  const dirty = Object.keys(filters).some(
    (k) => filters[k as keyof Filters] !== applied[k as keyof Filters],
  );
  function apply(next: Filters) {
    const q = querySchema.safeParse({
      ...next,
      warehouseId: next.warehouseId || undefined,
      task: next.task || undefined,
    });
    if (!q.success) {
      setFault('Use plain text for the customer and reference.');
      return;
    }
    setFault('');
    setFilters(next);
    setApplied(next);
    setRequest(q.data);
    refresh((v) => v + 1);
  }
  async function excel() {
    if (!report || !report.canExport || dirty || busy) return;
    const controller = new AbortController();
    download.current = controller;
    setBusy(true);
    try {
      const copy = await authorizedRequest(endpoint, schema, {
        method: 'POST',
        body: { ...request, page: 1, format: 'excel', snapshot: report.snapshot },
        signal: controller.signal,
      });
      if (copy.snapshot !== report.snapshot || copy.total !== report.total)
        throw Error('Refresh required');
      if (copy.warning === billingWarning) {
        const { billingWorkbook } = await import('./billing-workbook');
        if (!controller.signal.aborted)
          downloadSheet(billingWorkbook(copy), 'billing-readiness-simulation.xlsx');
      } else {
        const { reconciliationWorkbook } = await import('./reconciliation-workbook');
        if (!controller.signal.aborted)
          downloadSheet(reconciliationWorkbook(copy), 'invoice-reconciliation-simulation.xlsx');
      }
    } catch (e) {
      if (!controller.signal.aborted) setFault(message(e));
    } finally {
      setBusy(false);
    }
  }
  function page(n: number) {
    if (report && !dirty) setRequest({ ...request, snapshot: report.snapshot, page: n });
  }
  return (
    <div className="space-y-4 [overflow-wrap:anywhere] print:hidden" tabIndex={-1} ref={top}>
      <PageHeader
        title={billing ? 'Billing readiness' : 'Invoice reconciliation'}
        description={
          billing
            ? 'Find verified handovers on your sales. Check existing drafts before preparing another portion.'
            : 'Find the next check for a private draft. Open one record at a time for independent review.'
        }
      />
      {selected ? (
        <Review
          billing={billing}
          reference={selected}
          back={() => {
            select('');
            apply(applied);
          }}
        />
      ) : (
        <>
          <button className={secondary} disabled={busy} onClick={close}>
            Back to draft sales
          </button>
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
            {billing
              ? billingWarning
              : documentWarning + ' · Local checks only. A match does not issue an invoice.'}
          </p>
          <fieldset disabled={busy} className="min-w-0 space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                apply(filters);
              }}
              className="rounded-xl border border-slate-200 bg-white p-4"
            >
              <div className="grid gap-3 md:grid-cols-3">
                <label>
                  Task
                  <select
                    className={field}
                    value={filters.task}
                    onChange={(e) => setFilters({ ...filters, task: e.target.value })}
                  >
                    <option value="">All tasks and history</option>
                    {Object.entries(billing ? billingTasks : taskLabels)
                      .filter(
                        ([key]) =>
                          billing ||
                          !['issued', 'recovery'].includes(key) ||
                          user?.permissions.includes('sales.orders.issuance.read'),
                      )
                      .map(([key, value]) => (
                        <option key={key} value={key}>
                          {value}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Customer
                  <input
                    className={field}
                    placeholder="Name or customer number"
                    maxLength={120}
                    value={filters.customer}
                    onChange={(e) => setFilters({ ...filters, customer: e.target.value })}
                  />
                </label>
                <label>
                  Warehouse
                  <select
                    className={field}
                    value={filters.warehouseId}
                    onChange={(e) => setFilters({ ...filters, warehouseId: e.target.value })}
                  >
                    <option value="">All assigned warehouses</option>
                    {report?.sites.map((site) => (
                      <option key={site.id} value={site.id}>
                        {site.code} · {site.name}
                      </option>
                    ))}
                    {filters.warehouseId &&
                      !report?.sites.some((s) => s.id === filters.warehouseId) && (
                        <option value={filters.warehouseId}>Check selection</option>
                      )}
                  </select>
                </label>
              </div>
              <ExperienceDetails title="Find a reference" keepOpen={!!filters.reference}>
                <label className="mb-3 block">
                  {billing ? 'Order, delivery or draft' : 'Order, draft or mock document'}
                  {!billing &&
                    user?.permissions.includes('sales.orders.issuance.read') &&
                    ' · includes fictional invoice numbers'}
                  {!billing &&
                    user?.permissions.includes('sales.orders.credits.read') &&
                    ' · search credits with SIM-CN-, CD-, RT- or ERR-'}
                  <input
                    maxLength={120}
                    className={field}
                    value={filters.reference}
                    onChange={(e) => setFilters({ ...filters, reference: e.target.value })}
                  />
                </label>
              </ExperienceDetails>
              <div className="flex flex-wrap gap-2">
                <button className={primary} type="submit">
                  {dirty ? 'Apply filters' : 'Refresh results'}
                </button>
                <button className={secondary} type="button" onClick={() => apply(empty)}>
                  Clear filters
                </button>
              </div>
            </form>
            {dirty && !fault ? (
              <p role="status">Apply your filters to see matching results.</p>
            ) : fault || query.isError ? (
              <p role="alert">{fault || message(query.error)}</p>
            ) : !report ? (
              <p role="status">Checking documents…</p>
            ) : (
              <>
                {report.warning === billingWarning ? (
                  <BillingSummary report={report} />
                ) : (
                  <Summary report={report} />
                )}
                {report.total === 0 ? (
                  <p>
                    {billing
                      ? 'No delivered orders match your access and filters.'
                      : 'No private drafts match your access and filters.'}
                  </p>
                ) : (
                  <>
                    {report.canExport &&
                      (billing ? billingCopy : workspaceCopy).every((p) =>
                        user?.permissions.includes(p),
                      ) && (
                        <button className={secondary} onClick={() => void excel()}>
                          {busy ? 'Verifying export…' : 'Export all results to Excel'}
                        </button>
                      )}
                    {report.warning === billingWarning ? (
                      <BillingEntries report={report} select={select} />
                    ) : (
                      <ul className="space-y-3">
                        {report.data.map((item) => (
                          <Entry
                            key={item.reference}
                            item={item}
                            open={() => select(item.reference)}
                          />
                        ))}
                      </ul>
                    )}
                    {report.total > report.limit && (
                      <nav
                        aria-label={billing ? 'Billing pages' : 'Reconciliation pages'}
                        className="flex flex-wrap items-center gap-3"
                      >
                        <button
                          className={secondary}
                          disabled={report.page === 1}
                          onClick={() => page(report.page - 1)}
                        >
                          Previous
                        </button>
                        Page {report.page} of {Math.ceil(report.total / report.limit)}
                        <button
                          className={secondary}
                          disabled={report.page * report.limit >= report.total}
                          onClick={() => page(report.page + 1)}
                        >
                          Next
                        </button>
                      </nav>
                    )}
                  </>
                )}
              </>
            )}
          </fieldset>
        </>
      )}
    </div>
  );
}
