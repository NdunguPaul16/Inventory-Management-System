import { useState, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { pricePage, pricingDay, pricingRights, type PriceRecord } from '@ims/shared';
import { PageHeader, Card } from '../../components/Card';
import { useAuth } from '../auth/auth-context';
import { canAccess } from '../auth/permissions';
import { ApiRequestError } from '../../lib/api';
import { field, primary, secondary, problem } from '../sales/display';
import { PriceEditor, type Edit } from './PriceEditor';

function Terms({ row }: { row: PriceRecord }) {
  const def = row.definition;
  const day = pricingDay(new Date());
  const state = !def.active
    ? 'Retired'
    : def.kind === 'price'
      ? def.start > day
        ? 'Upcoming'
        : def.end && day > def.end
          ? 'Expired'
          : 'Active'
      : 'Active';
  return (
    <div className="space-y-1">
      <p className="font-semibold">
        {row.label} · {row.target}
      </p>
      {def.kind === 'price' && (
        <>
          <p>
            KES {def.amount} per {def.unit} · {def.start} to {def.end ?? 'open ended'}
          </p>
          {row.baseUnit !== def.unit && (
            <p>
              1 {def.unit} = {row.factor} {row.baseUnit}
            </p>
          )}
        </>
      )}
      <p className="text-slate-600">
        {def.kind === 'list'
          ? 'Price list'
          : def.kind === 'assignment'
            ? 'Customer assignment'
            : 'Selling price'}{' '}
        · {state} · Version {row.version} ·{' '}
        {new Date(row.updatedAt).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} EAT
      </p>
    </div>
  );
}
export default function PricingPage() {
  const { user, authorizedRequest } = useAuth();
  const manage = !!user && canAccess(user, pricingRights.manage);
  const trace = !!user && canAccess(user, pricingRights.history);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [history, setHistory] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [term, setTerm] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [generation, setGeneration] = useState(0);
  const [notice, setNotice] = useState('');
  const top = useRef<HTMLDivElement>(null);
  function focus() {
    // Complete focus transfer before the operator can start typing in the new editor.
    top.current?.focus();
  }
  function open(value: Edit | null) {
    setEdit(value);
    setNotice('');
    focus();
  }
  function versions(id: string) {
    setHistory(id);
    setPage(1);
    setNotice('');
    focus();
  }
  const result = useQuery({
    queryKey: ['pricing', user?.id, generation, history, q, kind, status, page],
    enabled: !edit && (!history || trace),
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      authorizedRequest(
        '/sales/pricing/' + (history ? history + '/history' : 'search'),
        pricePage,
        {
          method: 'POST',
          signal,
          body: history
            ? { page }
            : {
                page,
                q,
                kind: kind || undefined,
                active: status ? status === 'active' : undefined,
              },
        },
      ),
  });
  return (
    <div ref={top} tabIndex={-1}>
      <PageHeader
        title="Price lists"
        description="Set selling prices by item and unit. Individual prices take priority over lists, then item defaults."
      />
      {edit && manage ? (
        <PriceEditor
          edit={edit}
          cancel={() => open(null)}
          done={() => {
            setGeneration((n) => n + 1);
            open(null);
            setPage(1);
            setNotice('Saved a new version. Existing drafts keep their recorded prices.');
          }}
        />
      ) : (
        <Card title={history ? 'Price history' : 'Selling prices and assignments'}>
          <div className="space-y-4 text-sm [overflow-wrap:anywhere]">
            {history ? (
              <button className={secondary} onClick={() => versions('')}>
                Back to prices
              </button>
            ) : (
              <>
                {manage && (
                  <div className="flex flex-wrap gap-2">
                    <button className={primary} onClick={() => open({ kind: 'price' })}>
                      New selling price
                    </button>
                    <button className={secondary} onClick={() => open({ kind: 'list' })}>
                      New price list
                    </button>
                    <button className={secondary} onClick={() => open({ kind: 'assignment' })}>
                      Assign customer
                    </button>
                  </div>
                )}
                <form
                  className="flex flex-wrap items-end gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setQ(term.trim());
                    setPage(1);
                  }}
                >
                  <label className="min-w-0 flex-1 basis-52">
                    Search prices
                    <input
                      className={field}
                      type="search"
                      placeholder="Item, list or customer"
                      value={term}
                      maxLength={100}
                      onChange={(e) => setTerm(e.target.value)}
                    />
                  </label>
                  <label>
                    Show
                    <select
                      className={field}
                      value={kind}
                      onChange={(e) => {
                        setKind(e.target.value);
                        setPage(1);
                      }}
                    >
                      <option value="">All entries</option>
                      <option value="price">Prices</option>
                      <option value="list">Lists</option>
                      <option value="assignment">Assignments</option>
                    </select>
                  </label>
                  <label>
                    Status
                    <select
                      className={field}
                      value={status}
                      onChange={(e) => {
                        setStatus(e.target.value);
                        setPage(1);
                      }}
                    >
                      <option value="">All</option>
                      <option value="active">Enabled</option>
                      <option value="retired">Retired</option>
                    </select>
                  </label>
                  <button className={secondary}>Search</button>
                </form>
              </>
            )}
            {notice && <p role="status">{notice}</p>}
            {result.isPending ? (
              <p role="status">Loading prices…</p>
            ) : result.isError ? (
              <div role="alert">
                {result.error instanceof ApiRequestError && result.error.status === 503
                  ? 'Pricing storage is unavailable. Ask an administrator to check setup.'
                  : problem(result.error)}{' '}
                <button className={secondary} onClick={() => void result.refetch()}>
                  Retry
                </button>
              </div>
            ) : !result.data.data.length ? (
              <p>No entries found. Check the filters or add a selling price.</p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {result.data.data.map((row) => {
                  const def = row.definition;
                  return (
                    <li
                      key={row.id + row.version}
                      className="flex flex-wrap items-center justify-between gap-3 py-4"
                    >
                      <Terms row={row} />
                      {!history && (
                        <div className="flex flex-wrap gap-2">
                          {manage && (
                            <>
                              {def.active && (
                                <button
                                  className={secondary}
                                  onClick={() => open({ kind: def.kind, row })}
                                >
                                  Edit
                                </button>
                              )}
                              <button
                                className={secondary}
                                onClick={() => open({ kind: def.kind, row, toggle: true })}
                              >
                                {def.active ? 'Retire' : 'Activate'}
                              </button>
                            </>
                          )}
                          {trace && (
                            <button className={secondary} onClick={() => versions(row.id)}>
                              History
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {(page > 1 || result.data?.meta.more) && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  className={secondary}
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </button>
                Page {page}
                <button
                  className={secondary}
                  disabled={!result.data?.meta.more}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </button>
              </div>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
