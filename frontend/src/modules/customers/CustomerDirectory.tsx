import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { customerPage, type CustomerQuery, type CustomerSummary } from '@ims/shared';
import { Card } from '../../components/Card';
import { CatalogEmpty, CatalogSearch } from '../../components/CatalogControls';
import { StatusBadge } from '../../components/StatusBadge';
import { ApiRequestError } from '../../lib/api';
import { useAuth } from '../auth/auth-context';

export const secondary =
  'min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50';
export const primary =
  'min-h-11 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50';
export const input =
  'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500';
const kindLabel = { individual: 'Individual', business: 'Business' };

export function CustomerIdentity({ customer }: { customer: CustomerSummary }) {
  return (
    <div className="min-w-0">
      <p className="break-words font-semibold text-slate-900 [overflow-wrap:anywhere]">
        {customer.name}
      </p>
      <p className="mt-1 text-sm text-slate-600">
        {customer.customerNo} · {kindLabel[customer.type]}
      </p>
    </div>
  );
}

const initial: CustomerQuery = { q: '', status: 'active', limit: 20 };
export function CustomerDirectory({
  open,
  create,
  select,
  busy,
}: {
  open: (id: string) => void;
  create?: (() => void) | undefined;
  select: (customer: CustomerSummary) => void;
  busy: boolean;
}) {
  const { authorizedRequest, user } = useAuth();
  const [draft, setDraft] = useState(initial);
  const [filter, setFilter] = useState(initial);
  const [pages, setPages] = useState<string[]>([]);
  const cursor = pages.at(-1);
  const list = useQuery({
    queryKey: ['customers', user?.id, filter, cursor],
    queryFn: ({ signal }) =>
      authorizedRequest('/customers/search', customerPage, {
        method: 'POST',
        body: { ...filter, cursor },
        signal,
      }),
    retry: false,
    gcTime: 0,
  });
  function apply(event: FormEvent) {
    event.preventDefault();
    setFilter({ ...draft, q: draft.q.trim() });
    setPages([]);
  }
  function clear() {
    const reset = { ...initial, status: 'all' as const };
    setFilter(reset);
    setDraft(reset);
    setPages([]);
  }
  const next = list.data?.meta.nextCursor;
  const unavailable = list.error instanceof ApiRequestError && list.error.status === 503;
  return (
    <Card
      title="Customer directory"
      actions={
        create &&
        list.isSuccess && (
          <button className={primary} type="button" disabled={busy} onClick={create}>
            Create customer
          </button>
        )
      }
    >
      <form
        onSubmit={apply}
        className="flex flex-wrap items-end gap-3 text-sm font-medium text-slate-700"
      >
        <CatalogSearch
          label="customers"
          hint="Name or customer number"
          value={draft.q}
          onChange={(q) => setDraft({ ...draft, q })}
        />
        <label className="min-w-0 grow sm:grow-0">
          Customer type
          <select
            className={input}
            value={draft.type ?? ''}
            onChange={(e) =>
              setDraft({ ...draft, type: (e.target.value || undefined) as CustomerQuery['type'] })
            }
          >
            <option value="">All types</option>
            <option value="individual">Individual</option>
            <option value="business">Business</option>
          </select>
        </label>
        <label className="min-w-0 grow sm:grow-0">
          Status
          <select
            className={input}
            value={draft.status}
            onChange={(e) =>
              setDraft({ ...draft, status: e.target.value as CustomerQuery['status'] })
            }
          >
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="all">All</option>
          </select>
        </label>
        <button className={primary} disabled={draft.q.length > 160}>
          Search
        </button>
        <button type="button" className={secondary} onClick={clear}>
          Clear
        </button>
      </form>
      {draft.q.length > 160 && <p role="alert">Search with 160 characters or fewer.</p>}
      <div className="mt-4" aria-live="polite">
        {list.isPending ? (
          <p role="status">Loading customers…</p>
        ) : list.isError ? (
          <div role="alert">
            <p>
              {unavailable
                ? 'Customer storage is unavailable. Ask an administrator to check setup.'
                : 'Could not load customers.'}
            </p>
            <button type="button" className={secondary} onClick={() => void list.refetch()}>
              Retry
            </button>
          </div>
        ) : (
          <>
            {!list.data.data.length ? (
              <CatalogEmpty
                label="customers"
                filtered={Boolean(filter.q || filter.type || filter.status !== 'all' || cursor)}
                canCreate={Boolean(create)}
                clear={clear}
              />
            ) : (
              <ul className="divide-y divide-slate-200">
                {list.data.data.map((row) => (
                  <li key={row.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                      <CustomerIdentity customer={row} />
                    </div>
                    <div>
                      <StatusBadge tone={row.isActive ? 'success' : 'neutral'}>
                        {row.isActive ? 'Active' : 'Inactive'}
                      </StatusBadge>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        className={secondary}
                        type="button"
                        aria-label={'View ' + row.name}
                        disabled={busy}
                        onClick={() => open(row.id)}
                      >
                        View
                      </button>
                      {row.isActive && (
                        <button
                          className={secondary}
                          type="button"
                          aria-label={'Select ' + row.name}
                          disabled={busy}
                          onClick={() => select(row)}
                        >
                          Select
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {(pages.length > 0 || next) && (
              <nav
                aria-label="Customer pages"
                className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <span>Page {pages.length + 1}</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={secondary}
                    disabled={!pages.length}
                    onClick={() => setPages((p) => p.slice(0, -1))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className={secondary}
                    disabled={!next}
                    onClick={() => next && setPages([...pages, next])}
                  >
                    Next
                  </button>
                </div>
              </nav>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
