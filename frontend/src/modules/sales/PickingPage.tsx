import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExperienceDetails } from '../../components/Experience';
import { useExperience } from '../../components/experience-context';
import {
  commercialRights,
  pickingPage,
  pickingPreview,
  pickingQuery,
  type PickingPreview,
  type PickingQuery,
} from '@ims/shared';
import { Card, PageHeader } from '../../components/Card';
import { ApiRequestError } from '../../lib/api';
import { useAuth } from '../auth/auth-context';
import { field, primary, secondary } from './display';
import { DeliveryPanel } from './DeliveryPanel';
import { IssuePanel } from './IssuePanel';

const path = '/sales/reviews/picking';
const defaults = pickingQuery.parse({});
const queryOptions = { staleTime: 0, gcTime: 0, retry: false } as const;
const historyNotice =
  'Delivery records are unavailable. Outstanding quantities show the full confirmed order until posted deliveries can be checked.';

function Failure({ error, retry }: { error: unknown; retry: () => void }) {
  const status = error instanceof ApiRequestError ? error.status : 0;
  const denied = [401, 403, 404].includes(status);
  return (
    <div role="alert" className="space-y-3 rounded-lg bg-amber-50 p-4 text-amber-950">
      <p>
        {denied
          ? 'Access denied or order unavailable. Check your assigned warehouses and permissions.'
          : status === 409
            ? 'Order or stock details need review. Check the records before picking.'
            : 'Could not load delivery information. Check your connection and try again.'}
      </p>
      <button className={secondary} onClick={retry}>
        Retry
      </button>
    </div>
  );
}

function Status({ progress }: { progress: PickingPreview['progress'] }) {
  const color =
    progress === 'Fully delivered'
      ? 'bg-green-50 text-green-900'
      : progress === 'Partially delivered'
        ? 'bg-blue-50 text-blue-900'
        : 'bg-amber-50 text-amber-900';
  return (
    <span className={'inline-block rounded-full px-3 py-1 text-sm font-semibold ' + color}>
      {progress}
    </span>
  );
}

function PickDetails({ order }: { order: PickingPreview }) {
  return (
    <>
      <Card
        title={order.number + ' · ' + order.customer.name}
        actions={<Status progress={order.progress} />}
      >
        <p className="font-medium">{order.warehouse}</p>
        <p>Preview only. This does not reserve stock or guarantee availability.</p>
        {order.evidence === 'unavailable' && <p className="mt-2 text-amber-900">{historyNotice}</p>}
        <ExperienceDetails title="Order references">
          <p>
            {order.customer.customerNo} · {order.draftNumber} · Revision {order.version}
          </p>
          <p>
            Confirmed{' '}
            {new Date(order.confirmedAt).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })}{' '}
            EAT
          </p>
        </ExperienceDetails>
      </Card>
      <ol className="space-y-3">
        {order.lines.map((l, index) => {
          const qty = (n: string) => n + ' ' + l.baseUnit;
          return (
            <li key={index}>
              <Card title={index + 1 + '. ' + l.name + ' · ' + l.sku}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-lg font-semibold">Outstanding {qty(l.outstanding)}</p>
                  {l.shortage !== '0' ? (
                    <strong className="rounded bg-red-50 px-2 py-1 text-red-800">
                      Short by {qty(l.shortage)}
                    </strong>
                  ) : (
                    <span className="font-medium text-green-800">
                      {l.outstanding === '0' ? 'Line delivered' : 'Enough stock now'}
                    </span>
                  )}
                </div>
                <p>
                  Ordered {l.quantity} {l.unit}
                  {l.unit !== l.baseUnit && ' (' + qty(l.baseQuantity) + ')'} · Delivered{' '}
                  {l.delivered === null ? 'unavailable' : qty(l.delivered)}
                </p>
                <p>
                  Available for this line {qty(l.covered)} · Warehouse available {qty(l.available)}
                </p>
                {l.trackBatch && <p className="font-semibold">Batch reference required</p>}
                {l.trackSerial && (
                  <p className="font-semibold">Serial number required for each unit</p>
                )}
                <ExperienceDetails title="Stock and conversion details">
                  <p>
                    1 {l.unit} = {qty(l.factor)} at confirmation
                  </p>
                  <p>
                    On hand {qty(l.onHand)} · Reserved {qty(l.reserved)} · Available{' '}
                    {qty(l.available)}
                  </p>
                  <p className="text-slate-600">
                    Repeated items share the same warehouse stock in line order. Other orders may
                    need this stock too.
                  </p>
                </ExperienceDetails>
              </Card>
            </li>
          );
        })}
      </ol>
    </>
  );
}

function Preview({ id, close }: { id: string; close: () => void }) {
  const { user, authorizedRequest } = useAuth();
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus();
  }, []);
  const result = useQuery({
    ...queryOptions,
    queryKey: ['pick-preview', user?.id, id],
    queryFn: ({ signal }) => authorizedRequest(path + '/' + id, pickingPreview, { signal }),
  });
  return (
    <>
      <PageHeader title="Picking preview" />
      <div className="flex flex-wrap gap-2">
        <button ref={back} className={secondary} onClick={close}>
          Back to deliveries
        </button>
        <button
          className={secondary}
          disabled={result.isFetching}
          onClick={() => void result.refetch()}
        >
          Refresh stock
        </button>
      </div>
      {user?.permissions.includes(commercialRights.deliveryRead) && !result.isError && (
        <DeliveryPanel key={id} id={id} order={!result.isError ? result.data?.data : undefined} />
      )}
      {user?.permissions.includes(commercialRights.issued) && !result.isError && result.data && (
        <IssuePanel key={'issues-' + id} order={result.data.data} />
      )}
      {result.isFetching ? (
        <p role="status">Checking warehouse stock…</p>
      ) : result.isError ? (
        <Failure error={result.error} retry={() => void result.refetch()} />
      ) : (
        result.data && <PickDetails order={result.data.data} />
      )}
    </>
  );
}

export default function PickingPage() {
  const { advanced } = useExperience();
  const { user, authorizedRequest } = useAuth();
  const [selection, open] = useState('');
  const [input, edit] = useState<PickingQuery>(defaults);
  const [query, apply] = useState(defaults);
  const [pages, page] = useState<string[]>([]);
  const cursor = pages.at(-1);
  const returnTo = useRef('');
  const result = useQuery({
    ...queryOptions,
    queryKey: ['pick-orders', user?.id, query, cursor],
    enabled: !selection,
    queryFn: ({ signal }) =>
      authorizedRequest(path + '/search', pickingPage, {
        method: 'POST',
        body: { ...query, cursor },
        signal,
      }),
  });
  const list = result.data;
  const search = (filters: PickingQuery) => {
    page([]);
    apply(filters);
    if (!cursor && JSON.stringify(filters) === JSON.stringify(query)) void result.refetch();
  };
  const filtered = !!(
    query.customer ||
    query.order ||
    query.delivery ||
    query.warehouseId ||
    query.progress !== 'Outstanding'
  );
  return (
    <div className="space-y-4 text-sm text-slate-900 [overflow-wrap:anywhere]">
      {selection ? (
        <Preview
          id={selection}
          close={() => {
            returnTo.current = selection;
            open('');
          }}
        />
      ) : (
        <>
          <PageHeader
            title="Sales deliveries"
            description="Find a confirmed order and check stock at its assigned warehouse."
          />
          <Card>
            <form
              className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                search(input);
              }}
            >
              <label className="min-w-0">
                Customer name or reference
                <input
                  className={field}
                  placeholder="Starts with…"
                  maxLength={120}
                  value={input.customer}
                  onChange={(e) => edit({ ...input, customer: e.target.value })}
                />
              </label>
              <label className="min-w-0">
                Order number
                <input
                  className={field}
                  placeholder="SO-"
                  maxLength={30}
                  value={input.order}
                  onChange={(e) => edit({ ...input, order: e.target.value })}
                />
              </label>
              {user?.permissions.includes(commercialRights.issued) && (
                <label className="min-w-0">
                  Posted delivery number
                  <input
                    className={field}
                    placeholder="DN-"
                    maxLength={40}
                    value={input.delivery ?? ''}
                    onChange={(e) => edit({ ...input, delivery: e.target.value, progress: 'All' })}
                  />
                </label>
              )}
              <label className="min-w-0">
                Warehouse
                <select
                  className={field}
                  value={input.warehouseId ?? ''}
                  onChange={(e) => edit({ ...input, warehouseId: e.target.value || undefined })}
                >
                  <option value="">All assigned warehouses</option>
                  {!result.isError &&
                    list?.sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} · {s.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="min-w-0">
                Delivery status
                <select
                  className={field}
                  value={input.progress}
                  onChange={(e) =>
                    edit({ ...input, progress: pickingQuery.shape.progress.parse(e.target.value) })
                  }
                >
                  {pickingQuery.shape.progress.unwrap().options.map((p) => (
                    <option key={p} value={p}>
                      {p === 'Outstanding' ? 'Outstanding only' : p === 'All' ? 'All orders' : p}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                <button className={primary}>Search deliveries</button>
                <button
                  type="button"
                  className={secondary}
                  onClick={() => {
                    edit(defaults);
                    search(defaults);
                  }}
                >
                  Clear filters
                </button>
              </div>
            </form>
          </Card>
          {result.isFetching ? (
            <p role="status">Loading deliveries…</p>
          ) : result.isError ? (
            <Failure error={result.error} retry={() => void result.refetch()} />
          ) : (
            list && (
              <>
                <p className="text-slate-700">
                  Only posted quantities count towards delivery. Choose All orders to include
                  completed deliveries.
                </p>
                {!list.data.length && (
                  <p role="status">
                    {filtered
                      ? 'No matching deliveries. Try clearing the filters.'
                      : 'No outstanding sales orders at your assigned warehouses.'}
                  </p>
                )}
                {list.data.map((o) => (
                  <Card
                    key={o.id}
                    title={o.number + ' · ' + o.customer.name}
                    actions={<Status progress={o.progress} />}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span>
                        {o.warehouse} · {o.customer.customerNo}
                        {advanced && (
                          <span className="block text-sm text-slate-600">
                            Confirmed{' '}
                            {new Date(o.confirmedAt).toLocaleString('en-KE', {
                              timeZone: 'Africa/Nairobi',
                            })}{' '}
                            EAT
                          </span>
                        )}
                      </span>
                      <button
                        className={secondary}
                        aria-label={'Preview picking for ' + o.number}
                        ref={(node) => {
                          if (node && returnTo.current === o.id) {
                            returnTo.current = '';
                            node.focus();
                          }
                        }}
                        onClick={() => open(o.id)}
                      >
                        Preview picking
                      </button>
                    </div>
                  </Card>
                ))}
                <div className="flex flex-wrap gap-2">
                  {!!pages.length && (
                    <button className={secondary} onClick={() => page(pages.slice(0, -1))}>
                      Previous orders
                    </button>
                  )}
                  {list.next && (
                    <button className={secondary} onClick={() => page([...pages, list.next!])}>
                      More orders
                    </button>
                  )}
                </div>
              </>
            )
          )}
        </>
      )}
    </div>
  );
}
