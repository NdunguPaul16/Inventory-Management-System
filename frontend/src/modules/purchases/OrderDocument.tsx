import { kesText, type PurchaseOrder } from '@ims/shared';
import { StatusBadge } from '../../components/StatusBadge';
import { Card } from '../../components/Card';
import { createPortal } from 'react-dom';
import { useEffect } from 'react';
import { localTime } from './access';

export function OrderStatus({ status }: { status: PurchaseOrder['status'] }) {
  return (
    <StatusBadge
      tone={
        status === 'Approved'
          ? 'success'
          : status === 'Rejected'
            ? 'danger'
            : status === 'Submitted'
              ? 'warning'
              : 'neutral'
      }
    >
      {status}
    </StatusBadge>
  );
}
export function OrderDocument({
  order: o,
  print = false,
}: {
  order: PurchaseOrder;
  print?: boolean;
}) {
  return (
    <div className="space-y-4 text-sm text-slate-700 [overflow-wrap:anywhere]">
      <Card title={o.number ?? 'Unnumbered draft'} actions={<OrderStatus status={o.status} />}>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 print:grid-cols-2">
          {Object.entries({
            Supplier: o.supplier.name,
            Warehouse: o.warehouse.name,
            'Expected delivery': o.expectedDate,
            Revision: o.revision,
          }).map(([label, text]) => (
            <div key={label}>
              <dt className="mb-1 text-slate-600">{label}</dt>
              <dd className="font-semibold text-navy-900">{text}</dd>
            </div>
          ))}
        </dl>
        {o.submitted && <p className="mt-3">Submitted {localTime(o.submitted.at)} EAT</p>}
        {o.approved && <p>Approved {localTime(o.approved.at)} EAT</p>}
        {!print && o.reason && (
          <p className="mt-3 rounded-lg bg-amber-50 p-3 text-amber-950">
            {o.status} · {o.reason}
          </p>
        )}
      </Card>
      <Card title="Order lines · KES">
        <ol className="divide-y divide-slate-200">
          {o.lines.map((line, i) => (
            <li key={i} className="break-inside-avoid py-3 first:pt-0">
              <div className="flex flex-wrap justify-between gap-2 font-semibold text-navy-900">
                <span>
                  {i + 1}. {line.sku} · {line.name}
                </span>
                <span>KES {kesText(line.totalCents)}</span>
              </div>
              <p className="my-1">
                {line.quantity} {line.unit} × {line.factor} = {line.baseQuantity} {line.baseUnit}
              </p>
              <p>
                Unit price {line.unitPrice} · Gross {kesText(line.grossCents)} · Discount{' '}
                {line.discount} · Tax {line.tax}
              </p>
            </li>
          ))}
        </ol>
        <dl className="ml-auto mt-3 max-w-sm break-inside-avoid space-y-2 border-t border-slate-200 pt-3 tabular-nums">
          {Object.entries({
            Subtotal: o.grossCents,
            Discount: o.discountCents,
            Tax: o.taxCents,
            'Total KES': o.totalCents,
          }).map(([k, v]) => (
            <div
              className="flex flex-wrap justify-between gap-2 last:text-lg last:font-semibold last:text-navy-900"
              key={k}
            >
              <dt>{k}</dt>
              <dd>{kesText(v)}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}
export function PrintOrder({ order, close }: { order: PurchaseOrder; close: () => void }) {
  useEffect(() => {
    const later = setTimeout(() => {
      try {
        window.print();
      } finally {
        close();
      }
    }, 100);
    return () => clearTimeout(later);
  }, [close]);
  return createPortal(
    <article id="po-print" className="hidden print:block">
      <style>
        {
          '@media print { body > :not(#po-print){display:none!important} body{background:white} @page{margin:15mm} }'
        }
      </style>
      <h1 className="mb-4 text-xl font-bold">Inventory inc · Purchase order</h1>
      {order.status !== 'Approved' && (
        <p className="mb-3 font-bold">{order.status} · Not valid for supply</p>
      )}
      <OrderDocument order={order} print />
    </article>,
    document.body,
  );
}
