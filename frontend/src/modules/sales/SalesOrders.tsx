import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createPortal } from 'react-dom';
import {
  commercialRights as grant,
  invoiceCheckAccess,
  simulationAccess,
  orderResponse,
  orderPage,
  orderPreview,
  kesText,
  type OrderDocument,
  type SaleTax,
  type CommercialSubmission,
  type z,
} from '@ims/shared';
import { useAuth } from '../auth/auth-context';
import { downloadSheet } from '../../lib/single-sheet';
import { PageHeader } from '../../components/Card';
import { field, primary, secondary, problem } from './display';
import { PrintCopy } from './DraftDocument';
import { InvoiceCheckPanel } from './InvoiceCheckPanel';
import { InvoiceSimulation } from './InvoiceSimulation';

export const ordersPath = '/sales/reviews/orders';
const money = (n: number) => 'KES ' + kesText(n);
const date = (value: string) =>
  new Date(value).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }) + ' EAT';
const warning =
  'Commercial order only. Confirmation does not reserve or issue stock. This is neither a delivery note nor a tax invoice.';
export function TaxTotals({ value }: { value: SaleTax }) {
  return (
    <section className="rounded-lg bg-slate-50 p-3 text-slate-900">
      <p>
        Net {money(value.netCents)} · Tax {money(value.taxCents)}
      </p>
      <p className="text-lg font-semibold">Total {money(value.grossCents)}</p>
      <details>
        <summary className="py-2 cursor-pointer">Tax by line</summary>
        <p>
          Tax-exclusive · {value.day} · Policy {value.version} · Rounded per line
        </p>
        {value.lines.map(({ treatment, netCents, taxCents, grossCents }, i) => (
          <p key={i}>
            Line {i + 1} · {treatment.classification}{' '}
            {treatment.rateBps !== null ? kesText(treatment.rateBps) + '%' : ''} · {money(netCents)}{' '}
            + {money(taxCents)} = {money(grossCents)}
          </p>
        ))}
      </details>
    </section>
  );
}

type Preview = z.infer<typeof orderPreview>['data'];
function Terms({ order }: { order: Preview | OrderDocument }) {
  return (
    <article className="space-y-2 [overflow-wrap:anywhere]">
      <h3 className="font-semibold text-lg">
        {'number' in order ? 'Confirmed sales order · ' + order.number : 'Review your order'}
      </h3>
      <p>
        {order.customer.name} · {order.customer.customerNo} · {order.warehouse}
      </p>
      <p>
        {order.draftNumber} · Version {order.version} · Approved {date(order.approvedAt)}
      </p>
      {'confirmedAt' in order ? (
        <p>Confirmed {date(order.confirmedAt)} · Fulfillment tracked separately</p>
      ) : (
        <p>Approval expires {date(order.expiresAt)}. Confirm only if these terms are correct.</p>
      )}
      <ol className="divide-y divide-slate-200">
        {order.lines.map((l, i) => (
          <li key={i} className="py-2 break-inside-avoid">
            <strong>
              {i + 1}. {l.name} · {l.sku}
            </strong>
            <p>
              {l.quantity} {l.unit} × {money(l.unitCents)} = {money(l.totalCents)} net
            </p>
            {l.unit !== l.baseUnit && (
              <p>
                1 {l.unit} = {l.factor} {l.baseUnit} · {l.baseQuantity} {l.baseUnit} total
              </p>
            )}
            <p>
              {order.assessment.lines[i]!.treatment.classification} · Tax{' '}
              {money(order.assessment.lines[i]!.taxCents)} · Total{' '}
              {money(order.assessment.lines[i]!.grossCents)}
            </p>
          </li>
        ))}
      </ol>
      <TaxTotals value={order.assessment} />
      <p className="rounded-lg bg-amber-50 p-3 text-amber-950">{warning} Trial amounts only.</p>
    </article>
  );
}

export function ConfirmSale({
  selection,
}: {
  selection: CommercialSubmission & { reviewId: string };
}) {
  const { authorizedRequest } = useAuth();
  const cache = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ preview: Preview; requestId: string } | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<OrderDocument | null>(null);
  async function proceed() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (!pending) {
        const { data } = await authorizedRequest(ordersPath + '/preview', orderPreview, {
          method: 'POST',
          body: selection,
        });
        if (
          data.reviewId !== selection.reviewId ||
          data.warehouseId !== selection.warehouseId ||
          data.draftId !== selection.draftId ||
          data.version !== selection.version
        )
          throw Error();
        setPending({ preview: data, requestId: crypto.randomUUID() });
      } else {
        const { data } = await authorizedRequest(ordersPath + '/confirm', orderResponse, {
          method: 'POST',
          body: { ...selection, requestId: pending.requestId, binding: pending.preview.binding },
        });
        setSaved(data);
        void cache.invalidateQueries({ queryKey: ['sales-orders'] });
      }
    } catch (e) {
      if (
        e instanceof Error &&
        'status' in e &&
        [400, 401, 403, 404, 409].includes(Number(e.status))
      ) {
        setPending(null);
        setError('Order unavailable. Check sales orders, then refresh the draft and approval.');
      } else setError('Could not verify the result. Check sales orders or retry the same request.');
    } finally {
      setBusy(false);
    }
  }
  if (saved)
    return (
      <p role="status">
        Confirmed {saved.number}. Open Sales orders for your copy. {warning}
      </p>
    );
  return (
    <div className="space-y-2 rounded-lg border border-slate-300 p-3 print:hidden">
      {pending && <Terms order={pending.preview} />}
      {error && <p role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} className={primary} onClick={() => void proceed()}>
          {busy ? 'Checking…' : pending ? 'Confirm sales order' : 'Check order readiness'}
        </button>
        {pending && (
          <button
            className={secondary}
            disabled={busy}
            onClick={() => {
              setPending(null);
              setError('');
            }}
          >
            Go back
          </button>
        )}
      </div>
    </div>
  );
}

function Document({ id }: { id: string }) {
  const { user, authorizedRequest } = useAuth();
  const [print, setPrint] = useState<OrderDocument | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = useCallback(() => setPrint(null), []);
  const path = ordersPath + '/' + id;
  const result = useQuery({
    queryKey: ['sales-order', user?.id, id],
    queryFn: ({ signal }) => authorizedRequest(path, orderResponse, { signal }),
    gcTime: 0,
    retry: false,
  });
  async function copy(format: 'print' | 'excel') {
    setBusy(true);
    setError('');
    try {
      const { data } = await authorizedRequest(path + '/copy', orderResponse, {
        method: 'POST',
        body: { format },
      });
      if (format === 'print') setPrint(data);
      else {
        const { orderWorkbook } = await import('./order-workbook');
        downloadSheet(orderWorkbook(data), data.number + '.xlsx');
      }
    } catch (e) {
      setError(
        e instanceof RangeError
          ? 'These amounts exceed safe spreadsheet precision. Use the approved order.'
          : problem(e),
      );
      void result.refetch();
    } finally {
      setBusy(false);
    }
  }
  if (result.isError)
    return <p role="alert">Order unavailable. Check your account and warehouse access.</p>;
  if (!result.data) return <p role="status">Opening order…</p>;
  return (
    <div className="space-y-3">
      <Terms order={result.data.data} />
      {user && invoiceCheckAccess.every((g) => user.permissions.includes(g)) && (
        <InvoiceCheckPanel
          key={user.id + ':' + id}
          path={path + '/invoice-check'}
          order={result.data.data}
          refreshOrder={() => void result.refetch()}
        />
      )}
      {user && simulationAccess.every((g) => user.permissions.includes(g)) && (
        <InvoiceSimulation key={user.id + ':simulation:' + id} orderId={id} />
      )}
      <div className="flex flex-wrap gap-2">
        {user?.permissions.includes(grant.print) && (
          <button className={secondary} disabled={busy} onClick={() => void copy('print')}>
            Print order
          </button>
        )}
        {user?.permissions.includes(grant.export) && (
          <button className={secondary} disabled={busy} onClick={() => void copy('excel')}>
            Export order Excel
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {print &&
        createPortal(
          <PrintCopy close={close}>
            <h1>Inventory inc</h1>
            <Terms order={print} />
          </PrintCopy>,
          document.body,
        )}
    </div>
  );
}

export function OrderDirectory({ close }: { close: () => void }) {
  const { user, authorizedRequest } = useAuth();
  const [query, setQuery] = useState('');
  const [q, search] = useState('');
  const [warehouseId, choose] = useState('');
  const [pages, page] = useState<string[]>([]);
  const [id, open] = useState('');
  const cursor = pages.at(-1);
  const result = useQuery({
    queryKey: ['sales-orders', user?.id, q, warehouseId, cursor],
    queryFn: ({ signal }) =>
      authorizedRequest(ordersPath + '/search', orderPage, {
        method: 'POST',
        signal,
        body: { q, cursor, warehouseId: warehouseId || undefined },
      }),
    enabled: !id,
    retry: false,
    gcTime: 0,
  });
  const list = result.data;
  return (
    <section className="space-y-4 print:hidden rounded-xl bg-white p-4 [overflow-wrap:anywhere]">
      <PageHeader
        title="Sales orders"
        description="Confirmed commercial commitments at your assigned warehouses."
      />
      <button className={secondary} onClick={id ? () => open('') : close}>
        {id ? 'Back to orders' : 'Back to drafts'}
      </button>
      {id ? (
        <Document key={id} id={id} />
      ) : (
        <>
          <form
            className="flex flex-wrap gap-3 items-end"
            onSubmit={(e) => {
              e.preventDefault();
              search(query.trim());
              page([]);
            }}
          >
            <label className="min-w-0 grow">
              Order, draft or customer
              <input
                className={field}
                maxLength={100}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <label className="min-w-0 grow">
              Order warehouse
              <select
                className={field}
                value={warehouseId}
                onChange={(e) => {
                  choose(e.target.value);
                  page([]);
                }}
              >
                <option value="">All assigned</option>
                {list?.sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name}
                  </option>
                ))}
              </select>
            </label>
            <button className={primary}>Search orders</button>
          </form>
          {result.isError ? (
            <p role="alert">
              Orders unavailable. Check access.{' '}
              <button className={secondary} onClick={() => void result.refetch()}>
                Retry
              </button>
            </p>
          ) : result.isFetching ? (
            <p role="status">Loading orders…</p>
          ) : (
            list && (
              <>
                {!list.data.length && <p>No matching confirmed sales orders.</p>}
                {list.data.map((o) => (
                  <button
                    key={o.id}
                    className={secondary + ' block w-full text-left'}
                    onClick={() => open(o.id)}
                  >
                    {o.number} · {o.customer.name} · {o.warehouse} · {date(o.confirmedAt)}
                  </button>
                ))}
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
              </>
            )
          )}
        </>
      )}
    </section>
  );
}
