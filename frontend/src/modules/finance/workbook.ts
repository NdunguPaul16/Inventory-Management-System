import { ageingBands, type CustomerStatement } from '@ims/shared';
import { singleSheet, label, numeric, row, formula } from '../../lib/single-sheet';
import { localTime } from '../reports/metrics';

export const warning = 'SIMULATION ONLY · NO FISCAL VALUE · NO MONEY TRANSFER';
export function copyData(d: CustomerStatement, number?: string) {
  const items = d.rows.filter((r) => !number || r.number === number);
  if (number && items.length !== 1) throw RangeError('Missing receipt');
  const links = d.links.filter((l) => !number || l.source === number);
  const notes: string[] = [];
  for (const h of d.history) {
    if (h.action !== 'post') continue;
    const p = h.plan;
    if (p.kind === 'receipt' && (!number || number === h.number)) {
      notes.push(
        h.number + ' · ' + p.method + ' · Paid on ' + p.paymentDay + ' · Reference ' + p.reference,
        'Evidence ' +
          p.evidence +
          ' · Posted by ' +
          h.operator +
          (p.corrects ? ' · Replaces ' + p.corrects : ''),
      );
    }
    if (p.kind === 'reverse' && (!number || p.source === number))
      notes.push('Reversed ' + p.source + ' · ' + localTime(h.at) + ' · ' + p.reason);
  }
  return { items, links, notes };
}

export function workbook(d: CustomerStatement, number?: string) {
  const { items, links, notes } = copyData(d, number);
  const content: string[] = [];
  const title = number ? 'Customer receipt' : 'Customer statement';
  const head = [
    title + ' · Inventory inc · ' + warning,
    d.customer.customerNo + ' · ' + d.customer.name,
    d.warehouse.name +
      ' · ' +
      d.day +
      ' Nairobi · ' +
      (number ?? 'Original amounts and applications'),
    'Offline comparison only. Edit D–F. Original cents are locked. Check column I after each change.',
    'Reversed receipts retain their original amount but contribute zero. No refund has been assessed.',
    'Balances by document in KES. Applications and their compensating entries are listed below.',
  ];
  head.forEach((v, i) => content.push(row(i + 2, label('B' + (i + 2), v, 1), 25)));
  const labels = (n: number, values: string[]) =>
    row(n, values.map((v, i) => label(String.fromCharCode(66 + i) + n, v, 2)).join(''), 24);
  content.push(
    labels(8, [
      'Source',
      'Category',
      'Original KES',
      'Applied KES',
      'Left KES',
      'Original cents',
      'Applied cents',
      'Check',
      'Left cents',
      'Accepted / posted',
    ]),
  );
  const integer = (r: string, v: number) => {
    if (v >= 1e15) throw RangeError('Excel cents');
    return numeric(r, String(v));
  };
  const last = items.length + 8;
  items.forEach((r, i) => {
    const n = i + 9;
    const val = (a: string, f: string) => formula(a + n, f, 7);
    content.push(
      row(
        n,
        label('B' + n, r.number) +
          label('C' + n, r.reversed ? 'Reversed' : r.type) +
          val('D', 'G' + n + '/100') +
          val('E', 'H' + n + '/100') +
          val('F', r.reversed ? '0' : 'ROUND(D' + n + '-E' + n + ',2)') +
          integer('G' + n, r.cents) +
          integer('H' + n, r.applied) +
          formula(
            'I' + n,
            'IFERROR(IF(AND(COUNT(D' +
              n +
              ':F' +
              n +
              ')=3,D' +
              n +
              '=G' +
              n +
              '/100,E' +
              n +
              '=H' +
              n +
              '/100,F' +
              n +
              '=J' +
              n +
              '/100),"Matches","Review"),"Review")',
            9,
          ) +
          integer('J' + n, r.remaining) +
          label(
            'K' + n,
            localTime(r.at) +
              (r.invoice ? ' · ' + r.invoice : r.band ? ' · ' + r.band + ' days' : ''),
          ),
        50,
      ),
    );
  });
  let n = last + 1;
  const totals: [string, string, number][] = number
    ? [['Unapplied', 'Receipt', items[0]!.remaining]]
    : [
        ['Due', 'Invoice', d.due],
        ['Advances', 'Receipt', d.advances],
        ['Unused credits', 'Credit', d.unusedCredit],
      ];
  for (const [name, category, original] of totals) {
    const sum =
      last < 9 ? '0' : 'ROUND(SUMIF(C9:C' + last + ',"' + category + '",F9:F' + last + '),2)';
    const checks = last < 9 ? 'TRUE' : 'COUNTIF(I9:I' + last + ',"Matches")=' + (last - 8);
    content.push(
      row(
        n,
        label('B' + n, name, 2) +
          formula('F' + n, sum, 7) +
          formula(
            'I' + n,
            'IFERROR(IF(AND(ISNUMBER(F' +
              n +
              '),F' +
              n +
              '=J' +
              n +
              '/100,' +
              checks +
              '),"Matches","Review"),"Review")',
            9,
          ) +
          integer('J' + n, original),
        26,
      ),
    );
    n++;
  }
  if (!number) {
    content.push(labels(n++, ['Age in days', 'Open cents', 'Open KES']));
    d.ageing.forEach((v, i) => {
      content.push(
        row(
          n,
          label('B' + n, ageingBands[i]!) +
            integer('C' + n, v) +
            formula('D' + n, 'C' + n + '/100', 4),
          20,
        ),
      );
      n++;
    });
  }
  content.push(
    labels(n++, [
      'Application',
      'Source',
      'Invoice',
      'Cents',
      'KES',
      'Entry',
      'Posted',
      'Link ID',
      'Undoes',
    ]),
  );
  for (const l of links) {
    content.push(
      row(
        n,
        label('B' + n, l.ref) +
          label('C' + n, l.source) +
          label('D' + n, l.invoice) +
          integer('E' + n, l.cents) +
          formula('F' + n, 'E' + n + '/100', 4) +
          label('G' + n, l.undo ? 'Compensation' : 'Applied') +
          label('H' + n, localTime(l.at)) +
          label('I' + n, l.id) +
          label('J' + n, l.undo ?? ''),
        74,
      ),
    );
    n++;
  }
  for (const note of notes) {
    const parts = Array.from(note);
    while (parts.length) {
      content.push(row(n, label('B' + n, parts.splice(0, 100).join(''), 1), 24));
      n++;
    }
  }
  return singleSheet(content, [3, 27, 21, 21, 18, 18, 18, 19, 19, 19, 33], title, 'D9', {
    lastLine: last,
    lastRow: n - 1,
  });
}
