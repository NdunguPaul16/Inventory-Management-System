import { OrderDirectory, ordersPath } from './SalesOrders';
import { ReviewDirectory } from './CommercialReview';
import {
  commercialRights,
  orderPage,
  simulationAccess,
  workspaceAccess,
  billingAccess,
} from '@ims/shared';
import { InvoiceWorkspace } from './InvoiceWorkspace';
import { InvoiceSimulation } from './InvoiceSimulation';
import { WarehouseCheck } from './WarehouseCheck';
import { useCallback, useState, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { reviewResult, draftRights, saleResult, type SaleSnapshot } from '@ims/shared';
import { PageHeader } from '../../components/Card';
import { useAuth } from '../auth/auth-context';
import { canAccess } from '../auth/permissions';
import { downloadSheet } from '../../lib/single-sheet';
import { DraftDirectory } from './DraftDirectory';
import { DraftDocument, PrintDraft } from './DraftDocument';
import { DraftForm } from './DraftForm';
import { secondary, primary, problem } from './display';

function Readiness({ path, version }: { path: string; version: number }) {
  const { user, authorizedRequest } = useAuth();
  const check = useQuery({
    queryKey: ['readiness', user?.id, path, version],
    queryFn: ({ signal }) => authorizedRequest(path + '/readiness', reviewResult, { signal }),
    enabled: false,
    gcTime: 0,
    retry: false,
  });
  const report = check.data?.data;
  return (
    <section className="space-y-2 rounded-xl bg-amber-50 p-4 text-sm text-amber-950">
      <strong className="block">Draft pricing check</strong>
      <button
        className={secondary}
        disabled={check.isFetching}
        onClick={() => void check.refetch()}
      >
        {check.isFetching ? 'Checking…' : 'Check readiness'}
      </button>
      {check.isError ? (
        <p role="alert">{problem(check.error)}</p>
      ) : (
        !check.isFetching &&
        report && (
          <div role="status">
            {version === report.version ? (
              <>
                <p>Pricing · {report.pricing}</p>
                <ul className="list-disc pl-5">
                  {report.issues.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p>Draft changed. Reopen the latest version.</p>
            )}
          </div>
        )
      )}
    </section>
  );
}
function Detail({
  id,
  edit,
  close,
}: {
  id: string;
  edit: ((draft: SaleSnapshot) => void) | undefined;
  close: () => void;
}) {
  const { user, authorizedRequest } = useAuth();
  const [revision, setRevision] = useState<number | null>(null);
  const [print, setPrint] = useState<SaleSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const closePrint = useCallback(() => setPrint(null), []);
  const path = '/sales/drafts/' + id;
  const result = useQuery({
    queryKey: ['draftSale', user?.id, id, revision],
    queryFn: ({ signal }) =>
      authorizedRequest(path + (revision ? '/versions/' + revision : ''), saleResult, { signal }),
    retry: false,
    gcTime: 0,
  });
  const draft = result.data?.data;
  const linked = useQuery({
    queryKey: ['sales-orders', user?.id, 'draft', id],
    enabled:
      !!draft &&
      !!user?.permissions.includes(commercialRights.orders) &&
      user.permissions.includes('inventory.balances.read'),
    queryFn: ({ signal }) =>
      authorizedRequest(ordersPath + '/search', orderPage, {
        method: 'POST',
        body: { q: draft!.number, limit: 1 },
        signal,
      }),
    gcTime: 0,
    retry: false,
  });
  const order = linked.isSuccess && linked.data.data.find((o) => o.draftNumber === draft?.number);
  const canCopy = user && canAccess(user, draftRights.copy);
  async function copy(format: 'print' | 'excel') {
    if (!draft || busy || revision) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await authorizedRequest(path + '/copy', saleResult, {
        method: 'POST',
        body: { version: draft.version, format },
      });
      if (format === 'print') setPrint(data);
      else {
        const { draftWorkbook } = await import('./workbook');
        downloadSheet(draftWorkbook(data), data.number + '-draft-v' + data.version + '.xlsx');
      }
    } catch (e) {
      setError(
        e instanceof RangeError
          ? 'Excel cannot safely display these exact values. Use the print copy.'
          : problem(e),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <button className={secondary} disabled={busy} onClick={close}>
          Back to drafts
        </button>
        {draft && result.isSuccess && !revision && (
          <>
            {edit && !order && !linked.isFetching && (
              <button className={primary} disabled={busy} onClick={() => edit(draft)}>
                Edit draft
              </button>
            )}
            {canCopy && (
              <>
                <button className={secondary} disabled={busy} onClick={() => void copy('print')}>
                  Print draft
                </button>
                <button className={secondary} disabled={busy} onClick={() => void copy('excel')}>
                  Export Excel
                </button>
              </>
            )}
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {revision && (
        <div className="flex flex-wrap gap-3 items-center">
          <strong>Earlier version · read only</strong>
          <button className={secondary} onClick={() => setRevision(null)}>
            Latest version
          </button>
        </div>
      )}
      {result.isPending ? (
        <p role="status">Loading draft…</p>
      ) : result.isError ? (
        <p role="alert">
          {problem(result.error)}{' '}
          <button className={secondary} onClick={() => void result.refetch()}>
            Retry
          </button>
        </p>
      ) : (
        draft && (
          <>
            {order && (
              <p role="status">
                Confirmed {order.number}. This saved draft is read only. See Sales orders for the
                accepted figures.
              </p>
            )}
            {!order && !revision && <Readiness path={path} version={draft.version} />}
            {!revision && user?.permissions.includes('inventory.balances.read') && (
              <WarehouseCheck key={draft.id + ':' + draft.version} draft={draft} />
            )}
            <DraftDocument draft={draft} />
            {draft.version > 1 && (
              <button
                disabled={busy}
                className={secondary}
                onClick={() => {
                  setRevision(draft.version - 1);
                  setError('');
                }}
              >
                View version {draft.version - 1}
              </button>
            )}
          </>
        )
      )}
      {print && <PrintDraft draft={print} close={closePrint} />}
    </div>
  );
}
export default function DraftSalesPage() {
  const { user } = useAuth();
  const cache = useQueryClient();
  const [id, setId] = useState<string | null>(null);
  const [form, setForm] = useState<{ original: SaleSnapshot | null } | null>(null);
  const [notice, setNotice] = useState('');
  const [orders, showOrders] = useState(false);
  const history = [
    commercialRights.orders,
    'customers.read',
    'inventory.items.read',
    'inventory.balances.read',
  ].every((p) => user?.permissions.includes(p));
  const [queue, showQueue] = useState(false);
  const [reconcile, showReconciliation] = useState(false);
  const [billing, showBilling] = useState(false);
  const mayBill = billingAccess.every((g) => user?.permissions.includes(g));
  const mayReconcile = workspaceAccess.every((g) => user?.permissions.includes(g));
  const reviews = [
    commercialRights.review,
    commercialRights.evidence,
    'inventory.costs.read',
    'inventory.balances.read',
  ].every((p) => user?.permissions.includes(p));
  const top = useRef<HTMLDivElement>(null);
  const focus = () => requestAnimationFrame(() => top.current?.focus());
  const write = !!user && canAccess(user, draftRights.price);
  const canCreate = write && canAccess(user, draftRights.create);
  const canEdit = write && canAccess(user, draftRights.edit);
  function open(value: string | null) {
    setForm(null);
    setId(value);
    setNotice('');
    focus();
  }
  function prepare(original: SaleSnapshot | null) {
    setForm({ original });
    setNotice('');
    focus();
  }
  if (history && orders) return <OrderDirectory close={() => showOrders(false)} />;
  if (reviews && queue) return <ReviewDirectory close={() => showQueue(false)} />;
  if (mayBill && billing && user)
    return (
      <InvoiceWorkspace
        billing
        key={'billing-' + user.id}
        close={() => {
          showBilling(false);
          focus();
        }}
      />
    );
  if (mayReconcile && reconcile && user)
    return (
      <InvoiceWorkspace
        key={user.id}
        close={() => {
          showReconciliation(false);
          focus();
        }}
      />
    );
  return (
    <div ref={top} tabIndex={-1}>
      <PageHeader
        title="Draft sales"
        description="Prepare and review a sale before any order, invoice or stock issue."
      />
      {history && !form && (
        <button className={secondary + ' mb-4 mr-2'} onClick={() => showOrders(true)}>
          Sales orders
        </button>
      )}
      {mayBill && !form && !id && (
        <button className={secondary + ' mb-4 mr-2'} onClick={() => showBilling(true)}>
          Billing readiness
        </button>
      )}
      {mayReconcile && !form && !id && (
        <button className={secondary + ' mb-4 mr-2'} onClick={() => showReconciliation(true)}>
          Invoice reconciliation
        </button>
      )}
      {reviews && !form && !id && (
        <button className={secondary + ' mb-4'} onClick={() => showQueue(true)}>
          Commercial reviews
        </button>
      )}
      {!form &&
        !id &&
        user &&
        [...simulationAccess, commercialRights.simulationReview].every((g) =>
          user.permissions.includes(g),
        ) && <InvoiceSimulation key={user.id} />}
      {notice && (
        <p role="status" className="mb-4 text-green-800">
          {notice}
        </p>
      )}
      {form && (form.original ? canEdit : canCreate) ? (
        <DraftForm
          original={form.original}
          cancel={() => open(id)}
          saved={(row) => {
            void cache.invalidateQueries({ queryKey: ['draftSales'] });
            open(row.id);
            setNotice('Draft saved.');
          }}
        />
      ) : (
        id && <Detail id={id} close={() => open(null)} edit={canEdit ? prepare : undefined} />
      )}
      <div hidden={!!id || !!form}>
        <DraftDirectory open={open} create={canCreate ? () => prepare(null) : undefined} />
      </div>
    </div>
  );
}
