import { kesText, type SaleSnapshot } from '@ims/shared';
import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Card } from '../../components/Card';

export function DraftDocument({ draft, print = false }: { draft: SaleSnapshot; print?: boolean }) {
  return (
    <article className="space-y-4 text-sm text-slate-800 [overflow-wrap:anywhere]">
      <Card title={draft.number + ' · Draft sale'}>
        <p className="font-semibold">
          {draft.customer.name} · {draft.customer.customerNo}
        </p>
        <p>
          Version {draft.version} ·{' '}
          {new Date(draft.updatedAt).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} EAT
        </p>
        <p className="mt-3 rounded-lg bg-amber-50 p-3 font-medium text-amber-950">
          For review only. Tax is unassessed. No stock reserved or issued. This draft cannot serve
          as a quotation, confirmed order or invoice.
        </p>
        {draft.pricing?.some((p) => p.approval === 'required') && (
          <p className="font-semibold">Price override requires independent approval.</p>
        )}
        <ol className="divide-y divide-slate-200">
          {draft.lines.map((line, index) => (
            <li key={index} className="break-inside-avoid space-y-1 py-4">
              <div className="flex flex-wrap justify-between gap-2 font-semibold">
                <span>
                  {index + 1}. {line.name}
                </span>
                <span>KES {kesText(line.totalCents)}</span>
              </div>
              <p>
                {line.quantity} {line.unit} × KES {kesText(line.unitCents)} per {line.unit}
              </p>
              <p className="text-slate-600">
                {line.sku} · {line.baseQuantity} {line.baseUnit} in stock units
              </p>
              {line.unit !== line.baseUnit && (
                <p>
                  1 {line.unit} = {line.factor} {line.baseUnit}
                </p>
              )}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap justify-between gap-2 border-t border-slate-300 pt-4 text-lg font-semibold">
          <span>Draft total</span>
          <span>KES {kesText(draft.totalCents)}</span>
        </div>
        {!print && (
          <details className="mt-4">
            <summary className="cursor-pointer py-2 font-semibold text-blue-800">
              Saved details
            </summary>
            <p>
              Customer version {draft.customer.version} · {draft.customer.type}
            </p>
            <p>Pricing source · {draft.priceSource}</p>
            {draft.pricing?.map((p, i) => (
              <p key={i}>
                Line {i + 1} · {p.listName ?? p.source} · {p.date}{' '}
                {p.version && '· version ' + p.version} ·{' '}
                {p.originalCents ? 'Suggested KES ' + kesText(p.originalCents) : 'Manual price'} ·
                Applied KES {kesText(p.appliedCents)}{' '}
                {p.overrideReason && '· Override reason · ' + p.overrideReason}
              </p>
            ))}
            {draft.priceReason && <p>Change reason · {draft.priceReason}</p>}
          </details>
        )}
      </Card>
    </article>
  );
}
export function PrintDraft({ draft, close }: { draft: SaleSnapshot; close: () => void }) {
  return createPortal(
    <PrintCopy close={close}>
      <h1 className="text-xl font-bold">Inventory inc · DRAFT SALE</h1>
      <DraftDocument draft={draft} print />
    </PrintCopy>,
    document.body,
  );
}
export function PrintCopy({ close, children }: { close: () => void; children: ReactNode }) {
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        window.print();
      } finally {
        close();
      }
    }, 100);
    return () => clearTimeout(timer);
  }, [close]);
  return (
    <div id="draft-sale-print" className="hidden print:block">
      <style>
        {
          '@media print {body > :not(#draft-sale-print){display:none!important} body{background:white} @page{margin:15mm}}'
        }
      </style>
      {children}
    </div>
  );
}
