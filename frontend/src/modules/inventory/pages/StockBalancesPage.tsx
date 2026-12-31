import { ApiRequestError } from '../../../lib/api';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Card, PageHeader } from '../../../components/Card';
import { ExperienceDetails } from '../../../components/Experience';
import { formatDateTime } from '../../../lib/format';
import { useAuth } from '../../auth/auth-context';
import { canAccess } from '../../auth/permissions';
import { BALANCE_PAGE_SIZE, getBalances, stockReadOptions } from '../api/balances';

const money = new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES' });

export function StockBalancesPage() {
  const { authorizedRequest, user } = useAuth();
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [locationCodeInput, setLocationCodeInput] = useState('');
  const [locationCode, setLocationCode] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const [exportError, setExportError] = useState('');
  const [exporting, setExporting] = useState(false);
  const before = cursors.at(-1);
  const client = useQueryClient();
  const queryKey = ['inventory', 'balances', search, locationCode, before] as const;
  const balances = useQuery({
    ...stockReadOptions,
    queryKey,
    queryFn: ({ signal }) =>
      getBalances(authorizedRequest, signal, {
        q: search,
        locationCode,
        before,
      }),
    retry: false,
  });

  const visible = balances.data ?? [];
  const canExport = user?.permissions.includes('inventory.balances.export');
  const canValue = user?.permissions.includes('inventory.valuation.read');
  const valued = canValue && visible.every((balance) => balance.value !== undefined);
  const totalValue = valued ? visible.reduce((sum, balance) => sum + balance.value!, 0) : undefined;
  async function exportPage() {
    setExportError('');
    setExporting(true);
    try {
      const { downloadBalances } = await import('../balance-export');
      const fresh = await getBalances(authorizedRequest, undefined, {
        q: search,
        locationCode,
        before,
        exportPage: true,
      });
      if (
        fresh.length !== visible.length ||
        fresh.some(
          (row, index) =>
            row._id !== visible[index]?._id || row.version !== visible[index]?.version,
        )
      ) {
        setExportError('Balances changed. Refresh and review this page before exporting.');
        return;
      }
      const copy = canValue ? fresh : fresh.map(({ value: _hidden, ...quantity }) => quantity);
      // A newer server projection can withdraw value while the screen is still open.
      if (valued && fresh.some((row) => row.value === undefined))
        client.setQueryData(queryKey, copy);
      downloadBalances(copy, cursors.length + 1);
    } catch {
      void balances.refetch();
      setExportError(
        'Could not export. Refresh the page and check your export access and Excel precision.',
      );
    } finally {
      setExporting(false);
    }
  }
  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExportError('');
    setSearch(searchInput.trim());
    setLocationCode(locationCodeInput.trim().toUpperCase());
    setCursors([]);
  }

  return (
    <>
      <PageHeader
        title="Stock balances"
        description={
          canValue
            ? 'On-hand quantities and FIFO value by item and location.'
            : 'On-hand and reserved quantities by item and location.'
        }
      />
      <Card>
        <ExperienceDetails title="Check stock by warehouse">
          <p className="mb-3 text-sm text-slate-700">
            Search for an item or enter a warehouse code. Compare each location in its own base
            unit.
            {canValue && ' FIFO value reflects the remaining stock layers in KES.'}
            {canExport &&
              ' Each Excel copy covers the current page. Include every page in your daily review.'}
          </p>
        </ExperienceDetails>
        <form onSubmit={submitSearch} className="mb-4 grid gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="balance-search"
              className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
            >
              Search stock
            </label>
            <input
              id="balance-search"
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="SKU, item or location"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-200"
            />
          </div>
          <div>
            <label
              htmlFor="balance-location-code"
              className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500"
            >
              Location code
            </label>
            <input
              id="balance-location-code"
              type="text"
              value={locationCodeInput}
              onChange={(event) => setLocationCodeInput(event.target.value)}
              placeholder="Exact code, or leave blank"
              maxLength={80}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium"
          >
            Search all balances
          </button>
        </form>
        {balances.isPending || balances.isFetching ? (
          <p role="status" className="py-10 text-center text-sm text-slate-500">
            Loading stock balances…
          </p>
        ) : balances.isError ? (
          <div role="alert" className="py-10 text-center text-sm text-red-700">
            {balances.error instanceof ApiRequestError && balances.error.status === 403
              ? 'Stock access is unavailable. Check your location assignment and viewing rights.'
              : 'Could not load stock balances.'}{' '}
            <button
              type="button"
              onClick={() => void balances.refetch()}
              className="font-medium underline"
            >
              Retry
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div role="status" className="space-y-2 py-10 text-center text-sm text-slate-600">
            {before ? (
              <>
                <p>No more balances on this page.</p>
                <button
                  type="button"
                  className="text-blue-700 underline"
                  onClick={() => setCursors(cursors.slice(0, -1))}
                >
                  Previous page
                </button>
              </>
            ) : search || locationCode ? (
              <>
                <p>No balances match these filters.</p>
                <button
                  type="button"
                  className="text-blue-700 underline"
                  onClick={() => {
                    setSearch('');
                    setSearchInput('');
                    setLocationCode('');
                    setLocationCodeInput('');
                  }}
                >
                  Clear filters and show all
                </button>
              </>
            ) : (
              <>
                <p className="font-medium text-slate-900">No stock balances yet.</p>
                <p>
                  Creating an item adds it to the catalogue. A balance appears after a stock
                  movement is posted for a location.
                </p>
                {user && canAccess(user, 'inventory.opening.request') && (
                  <p>
                    For goods already on hand, check the physical count and any pending requests
                    before you{' '}
                    <Link to="/inventory/opening-stock" className="text-blue-700 underline">
                      review opening stock
                    </Link>
                    .
                  </p>
                )}
              </>
            )}
          </div>
        ) : (
          <>
            {canExport && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={exporting || balances.isFetching}
                  onClick={() => void exportPage()}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                >
                  {exporting ? 'Preparing Excel…' : 'Export this page to Excel'}
                </button>
                <span className="text-xs text-slate-600">
                  Only the rows shown. Excel calculates unreserved quantities
                  {valued && ' and KES totals'}.
                </span>
              </div>
            )}
            {exportError && (
              <p role="alert" className="mb-3 text-sm text-red-700">
                {exportError}
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="min-w-[750px] w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                    <th scope="col" className="pb-3 pr-4">
                      Item
                    </th>
                    <th scope="col" className="pb-3 pr-4">
                      Location
                    </th>
                    <th scope="col" className="pb-3 pr-4 text-right">
                      On hand
                    </th>
                    <th scope="col" className="pb-3 pr-4 text-right">
                      Reserved
                    </th>
                    {canValue && (
                      <th scope="col" className="pb-3 pr-4 text-right">
                        FIFO value
                      </th>
                    )}
                    <th scope="col" className="pb-3">
                      Last movement
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((balance) => (
                    <tr key={balance._id} className="border-b border-slate-100 last:border-0">
                      <td className="py-3 pr-4">
                        <Link
                          to={`/inventory/items/${balance.itemId._id}/stock?locationId=${balance.locationId._id}`}
                          className="block font-medium text-blue-700 hover:underline"
                        >
                          {balance.itemId.sku}
                        </Link>
                        <span className="text-xs text-slate-500">{balance.itemId.name}</span>
                      </td>
                      <td className="py-3 pr-4 text-slate-700">
                        {balance.locationId.code} — {balance.locationId.name}
                      </td>
                      <td className="py-3 pr-4 text-right tabular-nums">
                        {balance.onHand.$numberDecimal} {balance.itemId.baseUnit}
                      </td>
                      <td className="py-3 pr-4 text-right tabular-nums">
                        {balance.reserved.$numberDecimal} {balance.itemId.baseUnit}
                      </td>
                      {canValue && (
                        <td className="py-3 pr-4 text-right tabular-nums">
                          {balance.value === undefined
                            ? 'Unavailable'
                            : money.format(balance.value / 100)}
                        </td>
                      )}
                      <td className="py-3 text-slate-600">
                        {balance.lastMovementAt ? formatDateTime(balance.lastMovementAt) : 'Never'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-sm text-slate-600">
              <p>
                {visible.length} balances on this page
                {totalValue !== undefined && <> · FIFO value {money.format(totalValue / 100)}</>}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCursors(cursors.slice(0, -1))}
                  disabled={cursors.length === 0 || balances.isFetching}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 disabled:opacity-40"
                >
                  Previous
                </button>
                <span>Page {cursors.length + 1}</span>
                <button
                  type="button"
                  onClick={() => {
                    const last = visible.at(-1);
                    if (last) setCursors([...cursors, last._id]);
                  }}
                  disabled={visible.length < BALANCE_PAGE_SIZE || balances.isFetching}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
