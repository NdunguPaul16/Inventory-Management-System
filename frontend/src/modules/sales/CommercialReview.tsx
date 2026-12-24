import { ConfirmSale, TaxTotals } from './SalesOrders';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  commercialHistory,
  commercialRights,
  confirmationCheck,
  type CommercialSubmission,
  commercialResult,
  commercialQueue,
  commercialEvidence,
  kesText,
  type SaleSnapshot,
  type CommercialEvidence,
} from '@ims/shared';
import { ApiRequestError } from '../../lib/api';
import { PageHeader } from '../../components/Card';
import { useAuth } from '../auth/auth-context';
import { field, secondary, primary } from './display';
const path = '/sales/reviews';
const warning =
  'Provisional, tax-exclusive estimate. Confirmation is blocked. No stock is reserved or issued.';
function message(error: unknown) {
  if (error instanceof ApiRequestError) {
    if (error.status === 429) return 'Review limit reached. Wait 15 minutes before trying again.';
    if (error.status === 403 || error.status === 401)
      return 'Review access unavailable. Check your permissions and warehouse.';
    if (error.status === 409)
      return 'Check the latest draft, stock and selling terms before requesting another review.';
  }
  return 'Review unavailable. Refresh or ask your administrator.';
}
function date(value: string) {
  return new Date(value).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';
}
function OrderCheck({
  reviewId,
  selection,
  refresh,
}: {
  reviewId: string;
  selection: CommercialSubmission;
  refresh: () => void;
}) {
  const { user, authorizedRequest } = useAuth();
  const check = useQuery({
    queryKey: ['confirmation-check', user?.id, reviewId, selection],
    enabled: false,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data } = await authorizedRequest(
        path + '/' + reviewId + '/confirmation-check',
        confirmationCheck,
        {
          signal,
          method: 'POST',
          body: selection,
        },
      );
      if (
        data.reviewId !== reviewId ||
        data.draftId !== selection.draftId ||
        data.version !== selection.version ||
        data.warehouseId !== selection.warehouseId
      )
        throw new Error('Review selection changed.');
      return data;
    },
  });
  return (
    <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-amber-950 print:hidden">
      <p>Still a draft. Tax is unassessed. A commercial approval cannot guarantee stock.</p>
      <button
        className={secondary}
        disabled={check.isFetching}
        onClick={async () => {
          const result = await check.refetch();
          if (result.isSuccess && result.data.status !== 'Approved') refresh();
        }}
      >
        Check order readiness
      </button>
      {check.isFetching ? (
        <p role="status">Checking approval and stock…</p>
      ) : check.isError ? (
        <p role="alert">
          Check failed. Refresh the review before relying on it. {message(check.error)}
        </p>
      ) : (
        check.data && (
          <p role="status">
            {check.data.status === 'Approved'
              ? 'Commercial checks passed'
              : 'Approval needs review'}{' '}
            at {date(check.data.checkedAt)}. Order confirmation is blocked. No order number was
            issued.
          </p>
        )
      )}
    </div>
  );
}

export function RequestReview({
  draft,
  warehouseId,
}: {
  draft: SaleSnapshot;
  warehouseId: string;
}) {
  const { user, authorizedRequest } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const body = { draftId: draft.id, version: draft.version, warehouseId };
  const history = useQuery({
    queryKey: ['review-history', user?.id, body],
    gcTime: 0,
    retry: false,
    refetchInterval: 60000,
    queryFn: ({ signal }) =>
      authorizedRequest(path + '/history', commercialHistory, { method: 'POST', body, signal }),
  });
  async function request() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await authorizedRequest(path, commercialResult, { method: 'POST', body });
      await history.refetch();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const current = history.data?.data.find((r) => r.version === draft.version);
  return (
    <section
      aria-label="Commercial review"
      className="border-t border-slate-200 pt-3 space-y-2 text-sm"
    >
      <h3 className="font-semibold">Independent commercial review</h3>
      <p>
        Send the saved prices and quantities to a different authorized person.{' '}
        {current?.assessment ? 'No stock is reserved or issued.' : warning}
      </p>
      {history.isFetching ? (
        <p role="status">Checking review status…</p>
      ) : history.isError ? (
        <p role="alert">{message(history.error)}</p>
      ) : current ? (
        <>
          <p role="status">
            Review · {current.status}
            {current.status === 'Approved' && current.expiresAt
              ? ' until ' + date(current.expiresAt)
              : ''}
          </p>
          {current.assessment && <TaxTotals value={current.assessment} />}
          {current.status === 'Confirmed' && (
            <p>Saved as a sales order. Open Sales orders to view the accepted terms.</p>
          )}
          {current.status === 'Approved' &&
            current.assessment &&
            user?.permissions.includes(commercialRights.confirm) &&
            user.permissions.includes(commercialRights.orders) && (
              <ConfirmSale key={current.id} selection={{ ...body, reviewId: current.id }} />
            )}
          {current.status === 'Approved' &&
            !current.assessment &&
            user?.permissions.includes(commercialRights.confirm) && (
              <OrderCheck
                key={current.id}
                reviewId={current.id}
                selection={body}
                refresh={() => void history.refetch()}
              />
            )}
          {['Expired', 'Invalidated', 'Declined', 'Withdrawn'].includes(current.status) && (
            <p>Review the selling terms and save a new draft version before resubmitting.</p>
          )}
        </>
      ) : (
        <button className={primary} disabled={busy} onClick={() => void request()}>
          {busy ? 'Sending…' : 'Request commercial review'}
        </button>
      )}
      <button
        className={secondary}
        disabled={busy || history.isFetching}
        onClick={() => void history.refetch()}
      >
        Refresh review
      </button>
      {error && <p role="alert">{error}</p>}
      {history.isSuccess && !history.isFetching && !!history.data.data.length && (
        <details>
          <summary>Review history</summary>
          <ul>
            {history.data.data.map((row) => (
              <li key={row.id}>
                Version {row.version} · {row.status} · {date(row.submittedAt)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function amount(value: number) {
  return (value < 0 ? '−' : '') + 'KES ' + kesText(Math.abs(value));
}
function Figures({ row }: { row: CommercialEvidence }) {
  const { terms, draft } = row;
  return (
    <div className="space-y-3 text-sm [overflow-wrap:anywhere]">
      <h3 className="font-semibold">
        {draft.number} · Version {draft.version} · {draft.customer.name}
      </h3>
      <p>
        {row.warehouse} · Submitted {date(row.submittedAt)}
      </p>
      <p className="rounded-lg bg-amber-50 p-3 text-amber-950">
        {row.assessment ? 'No stock is reserved or issued.' : warning} Actual cost depends on future
        FIFO consumption.
      </p>
      {row.assessment && <TaxTotals value={row.assessment} />}
      {row.withdrawal && (
        <p>
          Withdrawn at {date(row.withdrawal.at)} · {row.withdrawal.reason}
        </p>
      )}
      <p role="status">
        Review · {row.status}
        {row.decision
          ? ' · ' +
            (row.decision === 'Approve' ? 'Approved' : 'Declined') +
            ' by ' +
            row.reviewer +
            ' at ' +
            date(row.decidedAt!)
          : ''}
        {row.expiresAt ? ' · Expires ' + date(row.expiresAt) : ''}
      </p>
      <p>
        Net {amount(terms.total.netCents)} · Estimated cost {amount(terms.total.costCents)} · Gross
        profit {amount(terms.total.profitCents)} · Margin {terms.total.margin}
      </p>
      <p>
        Policy {row.policyVersion} · Minimum gross margin {kesText(terms.floorBps)}% · Markup{' '}
        {terms.total.markup ?? 'undefined at zero cost'}
      </p>
      {draft.priceReason && <p>Price change · {draft.priceReason}</p>}
      {terms.marginReview && <p className="font-semibold">Margin exception required</p>}
      {terms.belowCost && <p className="font-semibold">Below-cost approval required</p>}
      {terms.priceReview && (
        <p className="font-semibold">Manual or overridden price review required</p>
      )}
      <ol className="divide-y divide-slate-200">
        {draft.lines.map((line, i) => {
          const cost = terms.lines[i]!,
            price = draft.pricing![i]!;
          return (
            <li key={i} className="py-3 space-y-1">
              <strong>
                {line.sku} · {line.name}
              </strong>
              <p>
                {line.quantity} {line.unit} at {amount(line.unitCents)} · {line.baseQuantity}{' '}
                {line.baseUnit}
              </p>
              <p>
                Estimated cost {amount(cost.costCents)} · Gross margin {cost.margin}
                {cost.belowCost ? ' · Below cost' : cost.belowFloor ? ' · Below floor' : ''}
              </p>
              <p>
                Price source · {price.source === 'missing' ? 'Manual' : price.source}
                {price.overrideReason ? ' · Override reason · ' + price.overrideReason : ''}
              </p>
              <details>
                <summary>Price and FIFO evidence</summary>
                <p>
                  {price.date} · {price.listName ?? 'No price list'} ·{' '}
                  {price.originalCents === null
                    ? 'No catalogue price'
                    : 'Original ' + amount(price.originalCents) + ' · Version ' + price.version}
                </p>
                <p>
                  Gross profit {amount(cost.profitCents)} · Markup{' '}
                  {cost.markup ?? 'undefined at zero cost'}
                </p>
                <ul>
                  {cost.slices.map((s) => (
                    <li key={s.layerId}>
                      {date(s.receivedAt)} · {s.quantity} {line.baseUnit} · {amount(s.costCents)} ·
                      Layer {s.layerId}
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function ReviewDetail({ id, close }: { id: string; close: () => void }) {
  const { user, authorizedRequest } = useAuth();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const endpoint = path + '/' + id;
  const detail = useQuery({
    queryKey: ['commercial-evidence', user?.id, id],
    retry: false,
    gcTime: 0,
    refetchInterval: 60000,
    queryFn: ({ signal }) => authorizedRequest(endpoint, commercialEvidence, { signal }),
  });
  const row = detail.data?.data;
  async function decide(action: 'Approve' | 'Decline' | 'Withdraw') {
    if (!row || busy) return;
    setBusy(true);
    setError('');
    try {
      await authorizedRequest(
        endpoint + (action === 'Withdraw' ? '/withdraw' : '/decision'),
        commercialResult,
        {
          method: 'POST',
          body:
            action === 'Withdraw'
              ? { binding: row.binding, reason: reason.trim() }
              : { action, binding: row.binding },
        },
      );
    } catch (e) {
      setError(message(e));
    } finally {
      await detail.refetch();
      setBusy(false);
    }
  }
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 print:hidden">
      <button className={secondary} onClick={close} disabled={busy}>
        Back to reviews
      </button>
      {detail.isFetching || busy ? (
        <p role="status">Checking current evidence…</p>
      ) : detail.isError ? (
        <p role="alert">{message(detail.error)}</p>
      ) : (
        row && (
          <>
            <Figures row={row} />
            {row.canWithdraw && (
              <details>
                <summary>Withdraw approval</summary>
                <label>
                  Withdrawal reason
                  <input
                    className={field}
                    maxLength={240}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <button
                  className={secondary}
                  disabled={reason.trim().length < 3}
                  onClick={() => void decide('Withdraw')}
                >
                  Withdraw this approval
                </button>
              </details>
            )}
            {row.status === 'Pending' && (
              <div className="flex flex-wrap gap-2">
                {row.canApprove ? (
                  <button className={primary} onClick={() => void decide('Approve')}>
                    Approve commercial review
                  </button>
                ) : (
                  <p>Additional approval authority is required.</p>
                )}
                <button className={secondary} onClick={() => void decide('Decline')}>
                  Decline review
                </button>
              </div>
            )}
          </>
        )
      )}
      {error && <p role="alert">{error}</p>}
      <button
        className={secondary}
        disabled={busy || detail.isFetching}
        onClick={() => void detail.refetch()}
      >
        Refresh evidence
      </button>
    </section>
  );
}

export function ReviewDirectory({ close }: { close: () => void }) {
  const { user, authorizedRequest } = useAuth();
  const [warehouse, setWarehouse] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const [selected, select] = useState('');
  const before = pages.at(-1);
  const params = new URLSearchParams();
  if (before) params.set('before', before);
  if (warehouse) params.set('warehouseId', warehouse);
  const list = useQuery({
    queryKey: ['commercial-queue', user?.id, warehouse, before],
    gcTime: 0,
    retry: false,
    enabled: !selected,
    queryFn: ({ signal }) =>
      authorizedRequest(path + '?' + params.toString(), commercialQueue, { signal }),
  });
  const next = list.data?.next;
  return (
    <section className="space-y-3 print:hidden">
      <PageHeader
        title="Commercial reviews"
        description="Review submitted drafts from other sellers at your assigned warehouses."
      />
      {selected ? (
        <ReviewDetail key={selected} id={selected} close={() => select('')} />
      ) : (
        <>
          <button className={secondary} onClick={close}>
            Back to drafts
          </button>
          <button className={secondary} onClick={() => void list.refetch()}>
            Refresh reviews
          </button>
          {warehouse && (
            <button
              className={secondary}
              onClick={() => {
                setWarehouse('');
                setPages([]);
              }}
            >
              Clear warehouse
            </button>
          )}
          {list.isFetching ? (
            <p role="status">Loading reviews…</p>
          ) : list.isError ? (
            <p role="alert">{message(list.error)}</p>
          ) : (
            list.data && (
              <>
                <label className="block text-sm">
                  Review warehouse
                  <select
                    className={field}
                    value={warehouse}
                    onChange={(e) => {
                      setWarehouse(e.target.value);
                      setPages([]);
                    }}
                  >
                    <option value="">All assigned warehouses</option>
                    {list.data.sites.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} · {w.name}
                      </option>
                    ))}
                  </select>
                </label>
                {!list.data.data.length && <p>No submitted drafts here.</p>}
                <ul className="space-y-2">
                  {list.data.data.map((row) => (
                    <li key={row.id}>
                      <button
                        className={secondary + ' w-full text-left [overflow-wrap:anywhere]'}
                        onClick={() => select(row.id)}
                      >
                        {row.number} · Version {row.version} · {row.warehouse} ·{' '}
                        {row.decided ? 'Decision history' : 'Check review'}
                      </button>
                    </li>
                  ))}
                </ul>
                {!!pages.length && (
                  <button className={secondary} onClick={() => setPages(pages.slice(0, -1))}>
                    Previous reviews
                  </button>
                )}
                {next && (
                  <button className={secondary} onClick={() => setPages([...pages, next])}>
                    More reviews
                  </button>
                )}
              </>
            )
          )}
        </>
      )}
    </section>
  );
}
