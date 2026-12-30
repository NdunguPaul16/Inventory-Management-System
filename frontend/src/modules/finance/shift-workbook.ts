import { shiftWarning, type ShiftDesk } from '@ims/shared';
import { formula, label, numeric, row, singleSheet } from '../../lib/single-sheet';
import { localTime, kes } from '../reports/metrics';

export function lines(d: ShiftDesk) {
  if (d.rows.some((x) => !x.closed)) throw RangeError('Incomplete day');
  return [
    ...d.totals.map(
      (m) =>
        m.method +
        ' · ' +
        m.count +
        (m.count === 1 ? ' payment · ' : ' payments · ') +
        kes(m.gross) +
        ' less ' +
        kes(m.reversed) +
        ' reversed · Net ' +
        kes(m.net),
    ),
    ...d.rows.flatMap((r) => [
      r.number +
        ' · ' +
        r.status +
        (r.overdue ? ' · Overdue' : '') +
        ' · ' +
        r.cashier +
        ' · Float ' +
        kes(r.float) +
        ' · ' +
        localTime(r.opened),
      ...r.methods.map(
        (m) =>
          m.method +
          ' · Expected ' +
          kes(m.expected) +
          ' · Verified ' +
          kes(m.actual!) +
          ' · Difference ' +
          kes(m.difference!),
      ),
      ...r.counts.map(
        (c) =>
          'Cash count ' +
          kes(c.cash) +
          ' · ' +
          localTime(c.at) +
          (c.reason ? ' · ' + c.reason : ''),
      ),
      'Reviewed by ' +
        r.reviewer +
        ' · ' +
        localTime(r.closed!) +
        (r.reason ? ' · ' + r.reason : ''),
      ...r.receipts.map(
        (p) =>
          p.receipt +
          ' · ' +
          p.method +
          ' · ' +
          kes(p.cents) +
          ' · ' +
          localTime(p.at) +
          (p.reversed ? ' · Reversed' : ''),
      ),
    ]),
    ...d.late.map(
      (p) =>
        'Late reversal · ' +
        p.number +
        ' · ' +
        p.receipt +
        ' · ' +
        p.method +
        ' · ' +
        kes(p.cents) +
        ' · ' +
        localTime(p.at) +
        ' · No payout',
    ),
    ...(d.duty === 'reviewer'
      ? ['Unassigned historical receipts in scope, excluded · ' + d.unassigned]
      : []),
  ];
}
export function shiftWorkbook(d: ShiftDesk) {
  const data = lines(d);
  const cells = [
    'Inventory inc · Shift close · ' + shiftWarning,
    d.warehouse + ' · ' + d.till + ' · ' + d.day + ' Nairobi · ' + d.duty + ' view',
    'Compare each payment method separately. Cash expected includes the opening float.',
    'Edit yellow D–F formulas offline. Original cents are locked. Column I checks the copy.',
    'A matching copy may still contain a shortage or excess. See the recorded decision in K.',
    'Late reversals appear separately. No balance or cash payout changes.',
  ].map((v, i) => row(i + 2, label('B' + (i + 2), v, 1), 25));
  cells.push(
    row(
      8,
      [
        'Shift',
        'Method',
        'Expected KES',
        'Verified KES',
        'Difference KES',
        'Expected cents',
        'Verified cents',
        'Copy check',
        'Difference cents',
        'Close',
      ]
        .map((v, i) => label(String.fromCharCode(i + 66) + '8', v, 2))
        .join(''),
      28,
    ),
  );
  let n = 9;
  for (const r of d.rows)
    for (const m of r.methods) {
      if (m.actual === null || Math.max(m.expected, m.actual) >= 1e15)
        throw RangeError('Unsupported Excel cents');
      const f = (c: string, v: string) => formula(c + n, v, 7);
      cells.push(
        row(
          n,
          label('B' + n, r.number) +
            label('C' + n, m.method) +
            f('D', 'G' + n + '/100') +
            f('E', 'H' + n + '/100') +
            f('F', 'ROUND(E' + n + '-D' + n + ',2)') +
            numeric('G' + n, String(m.expected)) +
            numeric('H' + n, String(m.actual)) +
            formula(
              'I' + n,
              `IFERROR(IF(AND(COUNT(D${n}:F${n})=3,D${n}=G${n}/100,E${n}=H${n}/100,F${n}=J${n}/100),"Matches","Review"),"Review")`,
              9,
            ) +
            formula('J' + n, 'H' + n + '-G' + n, 3) +
            label('K' + n, r.status),
          28,
        ),
      );
      n++;
    }
  const last = n - 1;
  for (const note of data) {
    const chars = Array.from(note);
    while (chars.length) {
      cells.push(row(n, label('B' + n, chars.splice(0, 98).join(''), 1), 27));
      n++;
    }
  }
  return singleSheet(cells, [3, 24, 16, 21, 21, 22, 21, 21, 18, 24, 15], 'Shift close', 'D9', {
    lastLine: last,
    lastRow: n - 1,
  });
}
