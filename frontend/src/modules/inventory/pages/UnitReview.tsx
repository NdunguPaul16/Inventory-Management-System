import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { reviewUnits, summarizeUnits, unitWarnings } from '@ims/shared';
import { Card } from '../../../components/Card';
import { useAuth } from '../../auth/auth-context';
import { getUnitPage } from '../api/master-data';

export function UnitReview() {
  const { authorizedRequest, user } = useAuth();
  const [all, setAll] = useState(false);
  const report = useInfiniteQuery({
    queryKey: ['inventory', 'items', 'unit-review', user?.id],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => getUnitPage(authorizedRequest, pageParam, signal),
    getNextPageParam: (page) => page.next,
    retry: false,
    gcTime: 0,
  });
  const items = report.data?.pages.flatMap((page) => page.items) ?? [];
  const summary = summarizeUnits(items);
  return (
    <div className="mb-5 text-sm text-slate-700 [overflow-wrap:anywhere]">
      <Card title="Unit review">
        <p>
          All items, including inactive ones, regardless of list filters. Review suggestions with
          the person who set the pack size. Nothing is saved.
        </p>
        {report.isPending ? (
          <p role="status">Checking units…</p>
        ) : report.isError ? (
          <p role="alert" className="mt-3 text-red-700">
            Could not load the unit review.{' '}
            <button type="button" className="underline" onClick={() => void report.refetch()}>
              Retry review
            </button>
          </p>
        ) : !items.length ? (
          <p role="status" className="mt-3">
            No items to review yet.
          </p>
        ) : (
          <>
            <div className="my-3 rounded-lg bg-slate-50 p-3">
              <p role="status" className="font-medium text-navy-900">
                {report.hasNextPage ? 'Partial review' : 'Review complete'} · Items checked{' '}
                {summary.reviewed} · Conversions {summary.conversions} · Items to check{' '}
                {summary.flagged}
              </p>
              <p className="mt-1">
                Distinct codes ({summary.codes.length}) ·{' '}
                {summary.codes.map((code) => code || '(blank)').join(' · ')}
              </p>
            </div>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={all}
                onChange={(event) => setAll(event.target.checked)}
              />
              Include items without warnings
            </label>
            {!all && !summary.flagged && (
              <p className="mt-2 text-green-800">No unit issues found in the items checked.</p>
            )}
            <div
              className="mt-3 max-h-96 overflow-y-auto rounded-lg"
              tabIndex={0}
              role="region"
              aria-label="Reviewed items"
            >
              {items.map((item) => {
                const rows = reviewUnits(item);
                if (!all && !rows.some((row) => row.warnings.length)) return null;
                return (
                  <div key={item.sku} className="border-t border-slate-200 py-3">
                    <h3 className="font-semibold text-navy-900">
                      {item.sku}
                      {item.isActive ? '' : ' · Inactive'}
                      {item.trackSerial ? ' · Serial numbers required' : ''}
                    </h3>
                    {rows.map((row, index) => (
                      <div key={index} className="mt-2 grid gap-1 sm:grid-cols-2 sm:gap-4">
                        <div>
                          {index === 0 ? 'Base unit' : 'Conversion ' + index} ·{' '}
                          <bdi className="whitespace-pre-wrap font-mono">
                            {JSON.stringify(row.original)}
                          </bdi>
                          {row.factor !== null && (
                            <>
                              {' '}
                              · Stored factor{' '}
                              <bdi className="whitespace-pre-wrap font-mono">
                                {JSON.stringify(row.factor)}
                              </bdi>
                            </>
                          )}
                        </div>
                        <div>
                          {row.suggestion && (
                            <p className="font-medium text-navy-900">
                              Suggested code · <bdi>{row.suggestion}</bdi>
                            </p>
                          )}
                          {row.warnings.map((issue) => (
                            <p key={issue} className="text-amber-900">
                              {unitWarnings[issue]}
                            </p>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
            {report.hasNextPage && (
              <button
                type="button"
                className="mt-3 rounded-lg border border-slate-300 px-3 py-2"
                disabled={report.isFetching}
                onClick={() => void report.fetchNextPage()}
              >
                {report.isFetchingNextPage ? 'Checking…' : 'Check more items'}
              </button>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
