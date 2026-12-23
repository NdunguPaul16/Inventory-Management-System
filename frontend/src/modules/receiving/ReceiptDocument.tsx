import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { type ReceiptView as Receipt, kesText, combineQuantity } from '@ims/shared';
import { Card } from '../../components/Card';
import { localTime } from '../purchases/access';
export function ReceiptDocument({ note: n }: { note: Receipt }) {
  return (
    <div className="space-y-3 text-sm text-slate-700 [overflow-wrap:anywhere]">
      <Card
        title={n.number}
        actions={
          <strong>
            {n.status} · v{n.version}
          </strong>
        }
      >
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-2">
          {Object.entries({
            Supplier: n.supplierName,
            Warehouse: n.warehouseName,
            'Purchase order': n.orderNumber + ' · rev ' + n.order.revision,
            'Delivery note': n.deliveryNote,
            Delivered: n.deliveryDate,
            Updated: localTime(n.changedAt) + ' EAT',
          }).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className="font-semibold text-navy-900">{value}</dd>
            </div>
          ))}
        </dl>
        {n.reason && <p className="mt-2 font-medium">Reason — {n.reason}</p>}
        {n.status !== 'Posted' && (
          <p className="mt-2 font-semibold">
            {n.status === 'Reversed'
              ? 'Reversed · Original amounts shown for reference.'
              : 'Awaiting posting · No stock added.'}
          </p>
        )}
      </Card>
      {n.lines.map((l) => (
        <article
          key={l.lineIndex}
          className="space-y-1 rounded-xl border border-slate-200 bg-white p-4 print:break-inside-avoid"
        >
          <h3 className="font-semibold text-navy-900">
            {l.lineIndex + 1}. {l.name} · {l.sku}
          </h3>
          <p>
            Ordered {l.orderedPacks} {l.unit} × {l.factor} = {l.ordered} {l.baseUnit}
          </p>
          <p>
            Previously posted {l.prior.quantity} · Outstanding before{' '}
            {combineQuantity(l.ordered, l.prior.quantity, true)} {l.baseUnit}
          </p>
          <p className="font-semibold text-navy-900">
            Accepted {l.quantity} {l.inBase ? l.baseUnit : l.unit} · {l.baseQuantity} {l.baseUnit} ·
            Remaining {l.outstanding} {l.baseUnit}
          </p>
          {l.batch && <p>Batch {l.batch}</p>}
          {l.serials.length > 0 && <p>Serials — {l.serials.join(', ')}</p>}
          {'netCents' in l && (
            <>
              {' '}
              <p>
                Order line net KES {kesText(l.netCents)} · Previously assigned KES{' '}
                {kesText(l.prior.cents)}
              </p>
              <strong>Delivery value KES {kesText(l.allocatedCents)}</strong>
            </>
          )}
        </article>
      ))}
      {'totalCents' in n ? (
        <p className="text-right text-lg font-semibold text-navy-900">
          {n.postedAt ? 'Original' : 'Proposed'} stock value · KES {kesText(n.totalCents)}
        </p>
      ) : (
        <p>Quantities only. Financial details require separate access.</p>
      )}
    </div>
  );
}
export function PrintReceipt({ note, close }: { note: Receipt; close: () => void }) {
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        window.print();
      } finally {
        close();
      }
    }, 100);
    return () => clearTimeout(t);
  }, [close]);
  return createPortal(
    <article id="grn-print" className="hidden print:block">
      <style>
        {
          '@media print { body > :not(#grn-print){display:none!important} body{background:white} @page{margin:15mm} }'
        }
      </style>
      <h1 className="mb-4 text-xl font-bold">Inventory inc · Goods received note</h1>
      <ReceiptDocument note={note} />
    </article>,
    document.body,
  );
}
