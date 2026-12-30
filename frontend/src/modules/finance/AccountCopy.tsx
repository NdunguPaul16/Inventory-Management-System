import { ageingBands, type CustomerStatement } from '@ims/shared';
import { kes, localTime } from '../reports/metrics';
import { copyData, warning } from './workbook';

export function AccountCopy({ data: d, number }: { data: CustomerStatement; number?: string }) {
  const { items, links, notes } = copyData(d, number);
  const lines = [
    ...items.map(
      (r) =>
        r.type +
        ' · ' +
        r.number +
        (r.reversed ? ' · REVERSED' : '') +
        ' · ' +
        localTime(r.at) +
        (r.invoice ? ' · Against ' + r.invoice : '') +
        ' · Original ' +
        kes(r.cents) +
        ' · Applied ' +
        kes(r.applied) +
        ' · Remaining ' +
        kes(r.remaining),
    ),
    ...links.map(
      (l) =>
        (l.undo ? 'Compensated ' : 'Applied ') +
        kes(l.cents) +
        ' · ' +
        l.source +
        ' → ' +
        l.invoice +
        ' · ' +
        localTime(l.at),
    ),
    ...notes,
  ];
  if (!number)
    lines.unshift(
      'Ageing from acceptance · ' +
        d.ageing.map((n, i) => ageingBands[i] + ' days ' + kes(n)).join(' · '),
    );
  const pages: string[][] = [[]];
  let used = 0;
  for (const line of lines) {
    const weight = 1 + Math.ceil(line.length / 60);
    if (used + weight > 25) {
      pages.push([]);
      used = 0;
    }
    pages.at(-1)!.push(line);
    used += weight;
  }
  const receipt = items[0];
  return (
    <>
      <style>
        {
          '@media print{@page{size:A4 portrait;margin:15mm}.payment-copy{font:11pt/1.4 Arial;color:#10213e;overflow-wrap:anywhere}.payment-copy + .payment-copy{break-before:page}}'
        }
      </style>
      {pages.map((page, i) => (
        <article className="payment-copy" key={i}>
          <header className="flex justify-between border-b-2 border-blue-700 pb-3 font-bold">
            <span>Inventory inc</span>
            <span>
              Page {i + 1} of {pages.length}
            </span>
          </header>
          <h2 className="mt-5 text-2xl font-bold">
            {number ? 'Customer receipt · ' + number : 'Customer statement'}
            {number && receipt?.reversed ? ' · REVERSED' : ''}
          </h2>
          <p className="my-3 font-bold">{warning}</p>
          <p>
            {d.customer.name} · {d.customer.customerNo}
          </p>
          <p>
            {d.warehouse.name} · {d.day} · Nairobi
          </p>
          <p className="my-4 border-y py-3 font-bold">
            {number && receipt
              ? 'Original ' + kes(receipt.cents) + ' · Unapplied ' + kes(receipt.remaining)
              : 'Due ' +
                kes(d.due) +
                ' · Advances ' +
                kes(d.advances) +
                ' · Unused credit ' +
                kes(d.unusedCredit)}
          </p>
          {page.map((line, j) => (
            <p className="border-b border-slate-200 py-1" key={j}>
              {line}
            </p>
          ))}
          <p className="mt-5 text-sm">
            Fictional records only. No money collected. No refund determined.
          </p>
        </article>
      ))}
    </>
  );
}
