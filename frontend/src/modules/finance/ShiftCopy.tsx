import { shiftWarning, type ShiftDesk } from '@ims/shared';
import { lines } from './shift-workbook';
export function ShiftCopy({ data: d }: { data: ShiftDesk }) {
  const pages: string[][] = [[]];
  let used = 0;
  for (const line of lines(d)) {
    const height = 1 + Math.ceil(line.length / 60);
    if (used + height > 32) {
      pages.push([]);
      used = 0;
    }
    pages.at(-1)!.push(line);
    used += height;
  }
  return (
    <>
      <style>
        {
          '@media print{@page{size:A4 portrait;margin:15mm}.shift-copy{font:11pt/1.4 Arial;color:#10213e;overflow-wrap:anywhere}.shift-copy + .shift-copy{break-before:page}}'
        }
      </style>
      {pages.map((page, i) => (
        <article key={i} className="shift-copy space-y-2 [overflow-wrap:anywhere]">
          <h2 className="text-lg font-bold">
            Inventory inc · Shift close · {i + 1} / {pages.length}
          </h2>
          <strong>{shiftWarning}</strong>
          <p>
            {d.warehouse} · {d.till} · {d.day} Nairobi · {d.duty} view
          </p>
          {page.map((line, n) => (
            <p key={n}>{line}</p>
          ))}
        </article>
      ))}
    </>
  );
}
