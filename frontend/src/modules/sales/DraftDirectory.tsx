import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { kesText, salePage, type SaleQuery } from '@ims/shared';
import { Card } from '../../components/Card';
import { useAuth } from '../auth/auth-context';
import { field, secondary, primary, problem } from './display';

const initial: SaleQuery = { q: '', limit: 12 };
export function DraftDirectory({
  open,
  create,
}: {
  open: (id: string) => void;
  create: (() => void) | undefined;
}) {
  const { user, authorizedRequest } = useAuth();
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<SaleQuery['kind']>();
  const [query, setQuery] = useState(initial);
  const [pages, setPages] = useState<string[]>([]);
  const cursor = pages.at(-1);
  const list = useQuery({
    queryKey: ['draftSales', user?.id, query, cursor],
    queryFn: ({ signal }) =>
      authorizedRequest('/sales/drafts/search', salePage, {
        method: 'POST',
        body: { ...query, cursor },
        signal,
      }),
    retry: false,
    gcTime: 0,
  });
  function apply(e: FormEvent) {
    e.preventDefault();
    setPages([]);
    setQuery({ ...initial, q: search.trim(), kind });
  }
  function clear() {
    setSearch('');
    setKind(undefined);
    setPages([]);
    setQuery(initial);
  }
  const next = list.data?.meta.next;
  return (
    <Card
      title="Draft sales"
      actions={
        create &&
        list.isSuccess && (
          <button className={primary} onClick={create}>
            Create draft sale
          </button>
        )
      }
    >
      <form onSubmit={apply} className="flex flex-wrap items-end gap-3 text-sm font-medium">
        <label className="min-w-0 flex-1 basis-52">
          Search drafts
          <input
            type="search"
            className={field}
            maxLength={100}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Draft number or customer"
          />
        </label>
        <label className="min-w-0">
          Customer type
          <select
            className={field}
            value={kind ?? ''}
            onChange={(e) => setKind((e.target.value || undefined) as SaleQuery['kind'])}
          >
            <option value="">All types</option>
            <option value="individual">Individual</option>
            <option value="business">Business</option>
          </select>
        </label>
        <button className={secondary}>Search</button>
        {(kind || search || query.q || query.kind) && (
          <button type="button" className={secondary} onClick={clear}>
            Clear filters
          </button>
        )}
      </form>
      {list.isPending ? (
        <p className="py-6" role="status">
          Loading drafts…
        </p>
      ) : list.isError ? (
        <div className="py-6 text-sm" role="alert">
          {problem(list.error)}{' '}
          <button className={secondary} onClick={() => void list.refetch()}>
            Retry
          </button>
        </div>
      ) : list.data.data.length === 0 ? (
        <p role="status" className="py-8 text-center text-sm text-slate-600">
          {query.q || query.kind
            ? 'No matching drafts. Try a different name or number.'
            : pages.length
              ? 'No further drafts. Return to the previous page.'
              : create
                ? 'No drafts yet. Create a draft sale to begin.'
                : 'No drafts available.'}
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-slate-200">
          {list.data.data.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center gap-3 py-4 text-sm [overflow-wrap:anywhere]"
            >
              <div className="min-w-0 flex-1 basis-48">
                <p className="font-semibold text-slate-900">{row.customer.name}</p>
                <p>
                  {row.number} · Version {row.version}
                </p>
                <p className="text-slate-500">
                  {new Date(row.updatedAt).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })}{' '}
                  EAT
                </p>
              </div>
              <strong>
                {row.currency} {kesText(row.totalCents)}
              </strong>
              <button
                aria-label={'View ' + row.number}
                className={secondary}
                onClick={() => open(row.id)}
              >
                View
              </button>
            </li>
          ))}
        </ul>
      )}
      {(pages.length > 0 || next) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-sm">
          <span>Page {pages.length + 1}</span>
          <div className="flex flex-wrap gap-2">
            <button
              className={secondary}
              disabled={!pages.length}
              onClick={() => setPages(pages.slice(0, -1))}
            >
              Previous
            </button>
            <button
              className={secondary}
              disabled={!next}
              onClick={() => next && setPages([...pages, next])}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}
