import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z, receiptStatus, receiptRow, receiptOrderRow, type DeliveryProgress } from '@ims/shared';
import { StatusBadge, type BadgeTone } from '../../components/StatusBadge';
import { ApiRequestError } from '../../lib/api';
import { Card } from '../../components/Card';
import { useAuth } from '../auth/auth-context';
import { button, field, primary } from '../purchases/OrderEditor';
import { grnPath } from './access';
const meta = z.object({ before: z.string().nullable() });
// A previous API may omit delivery altogether. It can still open the approved order.
const orders = z.object({ data: receiptOrderRow.partial({ delivery: true }).array(), meta });
const outstandingOrders = orders.refine(({ data }) =>
  data.every((row) => row.delivery && row.delivery.status !== 'Fully received'),
);
const tones: Record<DeliveryProgress['status'], BadgeTone> = {
  'Awaiting delivery': 'neutral',
  'Part received': 'warning',
  'Fully received': 'success',
};
function OrderProgress({ delivery }: { delivery: DeliveryProgress | null | undefined }) {
  if (!delivery)
    return (
      <p className="text-amber-800">
        Delivery progress unavailable. Search again before receiving.
      </p>
    );
  const open = delivery.lines.filter((line) => line.outstanding !== '0');
  const visible = open.slice(0, 2);
  const more = [
    ...open.slice(visible.length),
    ...delivery.lines.filter((line) => line.outstanding === '0'),
  ];
  const quantity = (line: DeliveryProgress['lines'][number]) => (
    <p key={line.lineIndex}>
      Line {line.lineIndex + 1} ·{' '}
      <strong>
        {line.outstanding} {line.baseUnit}
      </strong>{' '}
      outstanding
    </p>
  );
  return (
    <div className="mt-1 space-y-1">
      <StatusBadge tone={tones[delivery.status]}>{delivery.status}</StatusBadge>
      {visible.map(quantity)}
      {more.length > 0 && (
        <details>
          <summary className="cursor-pointer py-2 font-medium text-blue-800 underline focus-visible:ring-2">
            {open.length > visible.length
              ? `More outstanding lines (${open.length - visible.length})`
              : `Received lines (${more.length})`}
          </summary>
          {more.map(quantity)}
        </details>
      )}
    </div>
  );
}
const notes = z.object({ data: z.array(receiptRow), meta });
export function Directory({
  choosing,
  select,
}: {
  choosing: boolean;
  select: (id: string) => void;
}) {
  const { user, authorizedRequest } = useAuth();
  const [pages, page] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const [outstanding, filter] = useState(false);
  const results = useRef<HTMLDivElement>(null);
  const [q, search] = useState('');
  const before = pages.at(-1);
  const list = useQuery<z.infer<typeof orders> | z.infer<typeof notes>>({
    queryKey: ['grn', user?.id, choosing, q, status, outstanding, before],
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) => {
      const suffix =
        '?' +
        new URLSearchParams({
          q,
          ...(status ? { status } : {}),
          ...(outstanding ? { outstanding: 'true' } : {}),
          ...(before ? { before } : {}),
        });
      return choosing
        ? authorizedRequest(
            grnPath + '/orders' + suffix,
            outstanding ? outstandingOrders : orders,
            { signal },
          )
        : authorizedRequest(grnPath + suffix, notes, { signal });
    },
  });
  const next = list.isError ? null : list.data?.meta.before;
  function navigate(cursors: string[]) {
    page(cursors);
    results.current?.focus();
  }
  return (
    <Card title={choosing ? 'Select an approved order' : 'Delivery register'}>
      {choosing && (
        <p className="mb-3 text-sm text-slate-600">
          Outstanding quantities reflect posted deliveries and reversals. Select an order to check
          the latest quantities.
        </p>
      )}
      <form
        className="mb-4 flex flex-wrap items-end gap-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const term = String(form.get('search') ?? '').trim();
          const onlyOpen = form.has('outstanding');
          if (choosing && !before && q === term && outstanding === onlyOpen) void list.refetch();
          page([]);
          search(term);
          filter(onlyOpen);
          setStatus(String(form.get('status') ?? ''));
        }}
      >
        <label className="min-w-0 flex-1 basis-52">
          {choosing ? 'Order or supplier' : 'GRN, order, supplier or delivery note'}
          <input type="search" maxLength={80} name="search" className={field} />
        </label>
        {choosing ? (
          <label className="flex min-h-11 cursor-pointer items-center gap-2">
            <input
              className="size-5"
              name="outstanding"
              type="checkbox"
              onChange={(e) => e.currentTarget.form?.requestSubmit()}
            />
            Outstanding only
          </label>
        ) : (
          <label>
            Status
            <select name="status" className={field}>
              <option value="">All statuses</option>
              {receiptStatus.options.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
        <button type="submit" className={primary}>
          Search
        </button>
      </form>
      <div
        ref={results}
        tabIndex={-1}
        aria-label={choosing ? 'Approved orders' : 'Deliveries'}
        role="group"
      >
        {choosing && list.isSuccess && !list.isFetching && list.data.data.length > 0 && (
          <p role="status" className="sr-only">
            {list.data.data.length} orders on page {pages.length + 1}
          </p>
        )}
        {list.isPending || (choosing && list.isFetching) ? (
          <p role="status">Loading…</p>
        ) : list.isError ? (
          <>
            {choosing && list.error instanceof ApiRequestError && list.error.status === 403 && (
              <p role="alert">
                You no longer have access to this order list. Check your warehouse assignment.
              </p>
            )}
            {outstanding && list.error instanceof ApiRequestError && list.error.status === 409 && (
              <p role="alert">
                Delivery progress could not be verified. Clear Outstanding only to review all
                matching orders.
              </p>
            )}
            <button className={button} onClick={() => void list.refetch()}>
              List unavailable. Retry
            </button>
          </>
        ) : list.data.data.length === 0 ? (
          <p role="status">
            {outstanding
              ? 'No outstanding deliveries match. Clear Outstanding only to include fully received orders.'
              : choosing
                ? 'No matching approved orders at your warehouse.'
                : 'No matching goods received notes.'}
          </p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {list.data.data.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
              >
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="font-semibold text-navy-900">
                    {row.number} · {'supplier' in row ? row.supplier : row.supplierName}
                  </p>
                  {'supplier' in row ? (
                    <>
                      <p>{row.warehouse} · Approved</p>
                      <OrderProgress delivery={row.delivery} />
                    </>
                  ) : (
                    <>
                      <p>
                        {row.status} · {row.orderNumber} · {row.warehouseName}
                      </p>
                      <p>
                        {row.deliveryDate} · {row.deliveryNote}
                      </p>
                    </>
                  )}
                </div>
                <button className={button} onClick={() => select(row.id)}>
                  {choosing ? 'Select' : 'Open'} {row.number}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        {pages.length > 0 && (
          <button className={button} onClick={() => navigate(pages.slice(0, -1))}>
            Previous
          </button>
        )}
        {next && (
          <button className={button} onClick={() => navigate([...pages, next])}>
            Next
          </button>
        )}
      </div>
    </Card>
  );
}
