import { useCallback, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  z,
  poOrder,
  poList,
  poStatus,
  poDetail,
  poEvent,
  kesText,
  type PurchaseOrder,
  type POCommand,
  type POAction,
} from '@ims/shared';
import { useAuth } from '../auth/auth-context';
import { Card, PageHeader } from '../../components/Card';
import { ordersPath, useOrderAccess, localTime } from './access';
import { OrderEditor, button, field, primary } from './OrderEditor';
import { OrderDocument, OrderStatus, PrintOrder } from './OrderDocument';
import { ApiRequestError } from '../../lib/api';

const labels: Record<POAction, string> = {
  create: 'Draft created',
  read: 'View',
  edit: 'Draft edited',
  submit: 'Submitted',
  approve: 'Approved',
  reject: 'Rejected',
  cancel: 'Cancelled',
  export: 'Export',
  audit: 'History',
};
function Activity({ id }: { id: string }) {
  const { user, authorizedRequest } = useAuth();
  const [before, setBefore] = useState<number | null>(null);
  const history = useQuery({
    queryKey: ['po', user?.id, 'activity', id, before],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      (
        await authorizedRequest(
          ordersPath + '/' + id + '/history' + (before ? '?before=' + before : ''),
          z.object({
            data: z.object({ entries: z.array(poEvent), before: z.number().nullable() }),
          }),
          { signal },
        )
      ).data,
  });
  return (
    <Card title="Order activity">
      {history.isPending ? (
        <p role="status">Loading activity…</p>
      ) : history.isError ? (
        <button className={button} onClick={() => void history.refetch()}>
          Activity unavailable. Retry
        </button>
      ) : (
        <>
          {history.data.entries.map(({ action, order }) => (
            <details key={order.version} className="border-b border-slate-200 py-3">
              <summary className="cursor-pointer text-sm font-medium">
                {labels[action]} · Revision {order.revision} · {localTime(order.changed.at)} EAT
              </summary>
              <p className="my-3 break-all text-xs text-slate-600">
                Actor {order.changed.by} · Audit reference {order.auditId}
              </p>
              <OrderDocument order={order} />
            </details>
          ))}
          <div className="mt-3 flex gap-2">
            {before && (
              <button className={button} onClick={() => setBefore(null)}>
                Latest
              </button>
            )}
            {history.data.before && (
              <button className={button} onClick={() => setBefore(history.data.before)}>
                Older activity
              </button>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
function failure(e: unknown) {
  if (e instanceof ApiRequestError)
    return e.status === 403 ? 'Access changed. Reopen your order list.' : e.message;
  if (e instanceof RangeError)
    return 'These figures exceed Excel precision. Use the exact printable order instead.';
  return 'Could not finish this action. Retry unchanged to avoid duplicates.';
}
export function OrdersPage() {
  const access = useOrderAccess();
  const { user, authorizedRequest } = useAuth();
  const cache = useQueryClient();
  const [id, select] = useState<string | null>(null);
  const [editing, edit] = useState(false);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [pages, page] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [decision, choose] = useState<'submit' | 'approve' | 'reject' | 'cancel' | null>(null);
  const [message, setMessage] = useState('');
  const [busy, lock] = useState(false);
  const [activity, toggle] = useState(false);
  const [printing, print] = useState<PurchaseOrder | null>(null);
  const endPrint = useCallback(() => print(null), []);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const enabled = access.isSuccess && access.data.includes('read');
  const before = pages.at(-1);
  const list = useQuery({
    queryKey: ['po', user?.id, 'list', query, status, before],
    enabled: enabled && !id && !editing,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      authorizedRequest(
        ordersPath +
          '?' +
          new URLSearchParams({ q: query, ...(status && { status }), ...(before && { before }) }),
        poList,
        { signal },
      ),
  });
  const detail = useQuery({
    queryKey: ['po', user?.id, 'detail', id],
    enabled: enabled && !!id,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      (await authorizedRequest(ordersPath + '/' + id, z.object({ data: poDetail }), { signal }))
        .data,
  });
  const o = detail.data?.order;
  function reset() {
    setMessage('');
    choose(null);
    setReason('');
    edit(false);
    toggle(false);
    attempt.current = null;
  }
  function back() {
    reset();
    select(null);
    void access.refetch();
  }
  async function act(
    command:
      | Omit<Extract<POCommand, { action: 'create' }>, 'requestId'>
      | Omit<Extract<POCommand, { action: 'edit' }>, 'requestId'>
      | { action: 'submit' | 'approve' | 'cancel' | 'reject'; version: number; reason?: string },
  ) {
    if (busy) return;
    lock(true);
    setMessage('');
    try {
      const body = JSON.stringify([id, command]);
      if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
      const response = await authorizedRequest(
        ordersPath + (id ? '/' + id + '/actions' : ''),
        z.object({ data: poDetail }),
        { method: 'POST', body: { ...command, requestId: attempt.current.key } },
      );
      const saved = response.data.order;
      await cache.cancelQueries({ queryKey: ['po', user?.id, 'detail', saved.id] });
      cache.setQueryData(['po', user?.id, 'detail', saved.id], response.data);
      reset();
      select(saved.id);
      page([]);
      void cache.invalidateQueries({ queryKey: ['po', user?.id, 'list'] });
    } catch (e) {
      setMessage(failure(e));
      if (e instanceof ApiRequestError && [401, 403].includes(e.status)) void access.refetch();
    } finally {
      lock(false);
    }
  }
  async function documentCopy(excel: boolean) {
    lock(true);
    setMessage('');
    try {
      const snapshot = (
        await authorizedRequest(ordersPath + '/' + id + '/export', z.object({ data: poOrder }), {
          method: 'POST',
        })
      ).data;
      if (snapshot.version !== o?.version) {
        setMessage('Order changed. Reopen it before exporting.');
        return;
      }
      if (excel) (await import('./workbook')).downloadOrder(snapshot);
      else print(snapshot);
    } catch (e) {
      setMessage(failure(e));
    } finally {
      lock(false);
    }
  }
  const can = (a: POAction) => access.data?.includes(a) && detail.data?.actions.includes(a);
  if (access.isLoading) return <p role="status">Checking access…</p>;
  if (!enabled)
    return (
      <Card title="Purchase orders">
        <p role="alert">Purchasing access unavailable.</p>
        <button className={button} onClick={() => void access.refetch()}>
          Check again
        </button>
      </Card>
    );
  return (
    <section aria-label="Purchase orders" className="space-y-4 [overflow-wrap:anywhere]">
      <PageHeader
        title="Purchase orders"
        description="Agree quantities and prices before delivery. Only a separate receipt can add stock."
      />
      {message && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
          {message}
        </p>
      )}
      {id && (
        <button className={button} disabled={busy} onClick={back}>
          Back to orders
        </button>
      )}
      {id && detail.isPending ? (
        <p role="status">Loading order…</p>
      ) : id && detail.isError ? (
        <button className={button} onClick={() => void detail.refetch()}>
          Order unavailable. Retry
        </button>
      ) : editing ? (
        <OrderEditor
          order={id ? o : undefined}
          busy={busy}
          cancel={reset}
          onSave={(draft) =>
            void act(
              id && o ? { action: 'edit', version: o.version, draft } : { action: 'create', draft },
            )
          }
        />
      ) : id && o ? (
        <>
          <OrderDocument order={o} />
          <Card title="Next steps">
            <div className="flex flex-wrap gap-2">
              {can('edit') && (
                <button
                  className={button}
                  disabled={busy}
                  onClick={() => {
                    reset();
                    edit(true);
                  }}
                >
                  {o.status === 'Rejected' ? 'Revise order' : 'Edit draft'}
                </button>
              )}
              {(['submit', 'approve', 'reject', 'cancel'] as const).map(
                (a) =>
                  can(a) && (
                    <button
                      key={a}
                      disabled={busy}
                      className={a === 'submit' || a === 'approve' ? primary : button}
                      onClick={() => {
                        setMessage('');
                        choose(a);
                        setReason('');
                      }}
                    >
                      {
                        {
                          submit: 'Submit for approval',
                          approve: 'Approve',
                          reject: 'Return for correction',
                          cancel: 'Cancel order',
                        }[a]
                      }
                    </button>
                  ),
              )}
              {can('audit') && (
                <button
                  className={button}
                  aria-expanded={activity}
                  onClick={() => toggle(!activity)}
                >
                  Activity history
                </button>
              )}
              {can('export') && (
                <>
                  <button
                    disabled={busy}
                    className={button}
                    onClick={() => void documentCopy(true)}
                  >
                    Export Excel
                  </button>
                  <button
                    disabled={busy}
                    className={button}
                    onClick={() => void documentCopy(false)}
                  >
                    Print / Save PDF
                  </button>
                </>
              )}
              {!detail.data?.actions.length && (
                <p className="text-sm">No actions available for this revision.</p>
              )}
            </div>
            {decision && can(decision) && (
              <form
                className="mt-4 space-y-3 rounded-lg bg-slate-50 p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act({
                    action: decision,
                    version: o.version,
                    ...(['reject', 'cancel'].includes(decision) && { reason: reason.trim() }),
                  });
                }}
              >
                <p className="font-medium">
                  {
                    {
                      submit: 'Submit this revision for independent approval?',
                      approve: 'Approve these terms without receiving any stock?',
                      reject: 'Return this revision to the buyer?',
                      cancel: 'Cancel this order permanently and retain its history?',
                    }[decision]
                  }
                </p>
                {(decision === 'reject' || decision === 'cancel') && (
                  <label className="block text-sm">
                    Reason
                    <input
                      className={field}
                      value={reason}
                      required
                      maxLength={500}
                      pattern=".*\S.*"
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                )}
                <div className="flex gap-2">
                  <button className={primary} disabled={busy}>
                    Confirm {decision}
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => choose(null)}
                  >
                    Go back
                  </button>
                </div>
              </form>
            )}
          </Card>
          {activity && can('audit') && <Activity id={id} />}
          {printing && <PrintOrder order={printing} close={endPrint} />}
        </>
      ) : (
        <Card
          title="Orders"
          actions={
            access.data.includes('create') && (
              <button
                className={primary}
                onClick={() => {
                  reset();
                  edit(true);
                }}
              >
                New order
              </button>
            )
          }
        >
          <form
            className="mb-4 grid items-end gap-3 text-sm font-medium sm:grid-cols-[1fr_10rem_auto_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              page([]);
              setQuery(search.trim());
            }}
          >
            <label>
              Search orders
              <input
                className={field}
                type="search"
                value={search}
                maxLength={100}
                placeholder="Number, supplier or SKU"
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <label>
              Status
              <select
                className={field}
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  page([]);
                }}
              >
                <option value="">All statuses</option>
                {poStatus.options.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <button className={button}>Search</button>
            <button
              type="button"
              className={button}
              onClick={() => {
                page([]);
                setQuery('');
                setSearch('');
                setStatus('');
              }}
            >
              Clear
            </button>
          </form>
          {list.isPending ? (
            <p role="status">Loading orders…</p>
          ) : list.isError ? (
            <button className={button} onClick={() => void list.refetch()}>
              Could not load orders. Retry
            </button>
          ) : (
            <>
              {!list.data.data.length && (
                <p className="py-8 text-center text-slate-600">
                  {query || status
                    ? 'No matching orders. Clear the filters to see more.'
                    : 'No purchase orders for your warehouses yet.'}
                </p>
              )}
              <ul className="divide-y divide-slate-200">
                {list.data.data.map((row) => (
                  <li key={row.id}>
                    <button
                      className="grid w-full items-center gap-2 rounded-lg px-2 py-4 text-left text-sm hover:bg-blue-50 focus-visible:ring-2 sm:grid-cols-[2fr_2fr_1fr_1fr]"
                      onClick={() => {
                        reset();
                        select(row.id);
                      }}
                    >
                      <span>
                        <strong className="block text-blue-700">
                          {row.number ?? 'Draft · ' + row.id.slice(-6)}
                        </strong>
                        {row.supplier.name}
                      </span>
                      <span>
                        {row.warehouse.name}
                        <span className="block text-slate-600">Expected {row.expectedDate}</span>
                      </span>
                      <span>
                        <OrderStatus status={row.status} />
                      </span>
                      <strong className="sm:text-right">KES {kesText(row.totalCents)}</strong>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                <button
                  className={button}
                  disabled={!pages.length}
                  onClick={() => page(pages.slice(0, -1))}
                >
                  Previous
                </button>
                Page {pages.length + 1}
                <button
                  className={button}
                  disabled={!list.data.meta.before}
                  onClick={() => page([...pages, list.data.meta.before!])}
                >
                  Next
                </button>
              </div>
            </>
          )}
        </Card>
      )}
    </section>
  );
}
