import { closeWarning, type CloseTask, type TradingClose } from '@ims/shared';
import { kes, localTime } from './metrics';
import { cutoff, scopeText, tasks, warning } from './day-workbook';

// Split summaries into short, fixed-height groups. No record or item is truncated.
export function DaySummary({ report: r, task }: { report: TradingClose; task: CloseTask | '' }) {
  const blocks: string[] = [];
  for (const o of r.rows) {
    blocks.push(
      o.order + ' · ' + o.customer + ' · Day net ' + kes(o.netCents),
      tasks(o),
      ...o.warnings,
    );
    for (const l of o.lines)
      blocks.push(
        o.order +
          ' · ' +
          l.sku +
          ' · ' +
          l.unit +
          ' · To issue ' +
          l.outstanding +
          ' · Uninvoiced ' +
          l.unbilled +
          ' · Restocked for review ' +
          l.awaiting,
      );
    // Preserve the latest outcome per numbered document. Full history stays in
    // the details and workbook, including unnumbered drafts and previous checks.
    const numbered = o.events.filter((e) => /^SIM-(INV|CN)-/.test(e.ref));
    for (const e of new Map(numbered.map((e) => [e.ref, e])).values())
      blocks.push(e.ref + ' · ' + e.action + ' · ' + localTime(e.at));
  }
  if (r.stock)
    for (const p of r.stock)
      blocks.push(
        'Whole site · ' +
          p.sku +
          ' · ' +
          p.unit +
          ' · Opening ' +
          p.opening +
          ' + in ' +
          p.incoming +
          ' − out ' +
          p.outgoing +
          ' = ' +
          p.closing +
          ' · FIFO ' +
          kes(p.fifoCents),
      );
  if (!blocks.length) blocks.push('No matching activity or open work.');
  const pages: string[][] = [[]];
  let used = 0;
  for (const block of blocks) {
    const weight = Math.ceil(block.length / 64) + 1;
    if (used + weight > 31) {
      pages.push([]);
      used = 0;
    }
    pages.at(-1)!.push(block);
    used += weight;
  }
  return (
    <>
      <style>
        {
          '@media print{@page{size:A4 portrait;margin:14mm}.day-copy{font:11pt/1.35 Arial;color:#11213e;overflow-wrap:anywhere}.day-copy + .day-copy{break-before:page}}'
        }
      </style>
      {pages.map((page, i) => (
        <article key={i} className="day-copy">
          <div className="flex justify-between border-b pb-2 font-bold">
            <span>Inventory inc · Trading day close</span>
            <span>
              Page {i + 1} of {pages.length}
            </span>
          </div>
          <h2 className="mt-3 text-xl font-bold">
            {r.day} · {r.warehouse.name}
          </h2>
          <p>
            {cutoff(r)} · {scopeText(task)} · {r.total} {r.total === 1 ? 'order' : 'orders'}
          </p>
          <p className="my-2 font-semibold">{warning}</p>
          <p>
            Day invoices {kes(r.invoiceCents)} less credits {kes(r.creditCents)} including tax
          </p>
          <p className="text-lg font-bold">Provisional net invoiced {kes(r.netCents)}</p>
          <p className="my-2">{closeWarning}</p>
          {r.stockWarning && <strong>{r.stockWarning}</strong>}
          {page.map((line, j) => (
            <p className="border-t border-slate-300 py-1" key={j}>
              {line}
            </p>
          ))}
        </article>
      ))}
    </>
  );
}
