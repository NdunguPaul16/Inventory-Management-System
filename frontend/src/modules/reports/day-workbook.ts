import { closeLabels, type CloseRow, type CloseTask, type TradingClose } from '@ims/shared';
import { singleSheet, label, formula, numeric, row } from '../../lib/single-sheet';
import { localTime } from './metrics';

export const scopeText = (task: CloseTask | '') =>
  task ? closeLabels[task] : 'All activity and open work';
export function tasks(r: CloseRow) {
  return (
    r.tasks.map((t) => closeLabels[t] + (r.carried.includes(t) ? ' (carried)' : '')).join(' · ') ||
    'No open tasks'
  );
}
export const cutoff = (r: TradingClose) =>
  'Before ' +
  new Date(r.cutoff).toLocaleString('en-GB', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
  }) +
  ' EAT';
export const warning = 'SIMULATION ONLY · NO FISCAL VALUE';
function integer(cell: string, n: number) {
  if (!Number.isSafeInteger(n) || Math.abs(n) >= 1e15) throw RangeError('Excel cents');
  const xml = numeric(cell, String(Math.abs(n)));
  return n < 0 ? xml.replace('<v>', '<v>-') : xml;
}
function labels(n: number, list: string[], style = 0) {
  return list
    .map((v, i) => {
      if (v.length > 32767) throw RangeError('Excel text');
      return label(String.fromCharCode(66 + i) + n, v, style);
    })
    .join('');
}
export function dayBook(r: TradingClose, task: CloseTask | '') {
  const data = [
    row(2, label('B2', 'Inventory inc · Trading day close · ' + warning, 1), 28),
    row(3, label('B3', r.day + ' · ' + r.warehouse.name + ' · ' + cutoff(r), 1), 24),
    row(
      4,
      label(
        'B4',
        scopeText(task) +
          ' · ' +
          r.total +
          (r.total === 1 ? ' order' : ' orders') +
          ' · Gross accepted invoices less credits, including tax',
        1,
      ),
      24,
    ),
    row(
      5,
      label(
        'B5',
        'Offline comparison only. No revenue, cash, receivables or accounting period close.',
        1,
      ),
      24,
    ),
    row(
      6,
      label(
        'B6',
        'Edit the KES formulas in D, E and F. Original cents are locked. Review any change in column I.',
        1,
      ),
      24,
    ),
    row(
      7,
      label(
        'B7',
        r.stockWarning ??
          (r.stock ? 'Whole warehouse stock. ' : 'Stock excluded. ') +
            'Order quantities use base units. Original quantities are exact text.',
        1,
      ),
      24,
    ),
    row(
      8,
      labels(
        8,
        [
          'Order',
          'Customer',
          'Invoices KES',
          'Credits KES',
          'Net KES',
          'Invoice cents',
          'Credit cents',
          'Check',
          'Net cents',
          'Tasks',
        ],
        2,
      ),
      24,
    ),
  ];
  const last = 8 + r.rows.length;
  function amounts(
    n: number,
    v: Pick<TradingClose, 'invoiceCents' | 'creditCents' | 'netCents'>,
    total = false,
  ) {
    const value = (target: string, original: string) =>
      formula(
        target + n,
        total && last >= 9
          ? 'ROUND(SUM(' + target + '9:' + target + last + '),2)'
          : original + n + '/100',
        8,
      );
    return (
      value('D', 'G') +
      value('E', 'H') +
      formula('F' + n, 'ROUND(D' + n + '-E' + n + ',2)', 8) +
      integer('G' + n, v.invoiceCents) +
      integer('H' + n, v.creditCents) +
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
          '/100' +
          (total && last >= 9 ? ',COUNTIF(I9:I' + last + ',"Matches")=' + (last - 8) : '') +
          '),"Matches","Review"),"Review")',
        9,
      ) +
      integer('J' + n, v.netCents)
    );
  }
  r.rows.forEach((o, i) => {
    const n = i + 9;
    data.push(
      row(n, labels(n, [o.order, o.customer]) + amounts(n, o) + label('K' + n, tasks(o)), 180),
    );
  });
  let n = last + 1;
  data.push(row(n, label('B' + n, 'Provisional net', 2) + amounts(n, r, true), 28));
  function line(list: string[], style = 0, h = 38) {
    n++;
    data.push(row(n, labels(n, list, style), h));
  }
  line(
    [
      'Order',
      'SKU · unit',
      'Ordered',
      'Issued',
      'To issue',
      'Handed over',
      'Billed',
      'Uninvoiced',
      'Restocked',
      'Awaiting review',
    ],
    2,
  );
  for (const o of r.rows) {
    for (const l of o.lines)
      line(
        [
          o.order,
          l.sku + ' · ' + l.unit,
          l.ordered,
          l.issued,
          l.outstanding,
          l.handed,
          l.billed,
          l.unbilled,
          l.restocked,
          l.awaiting,
        ],
        0,
        90,
      );
    for (const w of o.warnings) line([o.order, 'Review', w], 0, 160);
  }
  line(
    [
      'Order',
      'SKU · selling unit',
      'Factor',
      'Price cents',
      'Credited base',
      'Check to issue',
      'Check unbilled',
      'Compare',
      'To issue',
      'Unbilled',
    ],
    2,
  );
  for (const o of r.rows)
    for (const l of o.lines) {
      n++;
      // Do not send a Decimal128 quantity to Excel arithmetic when its scaled
      // integer exceeds 15 digits. Original quantities always remain literal text.
      const inputs = [l.ordered, l.issued, l.handed, l.billed, l.outstanding, l.unbilled];
      const scale = Math.max(...inputs.map((x) => x.split('.')[1]?.length ?? 0));
      const digits = inputs.map((x) => x.split('.')[0]!.length + scale);
      const source =
        labels(n, [o.order, l.sku + ' · ' + l.selling, l.factor]) +
        integer('E' + n, l.unitCents) +
        label('F' + n, l.credited);
      if (Math.max(...digits) > 14) {
        data.push(row(n, source + label('I' + n, 'Exact text only'), 86));
        continue;
      }
      const input = n + 1;
      data.push(
        row(
          n,
          source +
            formula('G' + n, 'ROUND(D' + input + '-E' + input + ',' + scale + ')', 6) +
            formula('H' + n, 'ROUND(F' + input + '-G' + input + ',' + scale + ')', 6) +
            formula(
              'I' + n,
              'IFERROR(IF(AND(COUNT(G' +
                n +
                ':H' +
                n +
                ')=2,G' +
                n +
                '=J' +
                n +
                ',H' +
                n +
                '=K' +
                n +
                '),"Matches","Review"),"Review")',
              9,
            ) +
            numeric('J' + n, l.outstanding) +
            numeric('K' + n, l.unbilled),
          86,
        ),
      );
      n++;
      data.push(
        row(
          n,
          labels(n, ['Base inputs', 'Ordered / issued / handed / billed']) +
            inputs
              .slice(0, 4)
              .map((v, i) => numeric(String.fromCharCode(68 + i) + n, v))
              .join(''),
          36,
        ),
      );
    }
  line(['Order', 'Source', 'Nairobi time', 'Event', 'Net cents', 'Tax cents'], 2);
  for (const o of r.rows)
    for (const e of o.events) {
      n++;
      data.push(
        row(
          n,
          labels(n, [o.order, e.ref, localTime(e.at), e.action]) +
            (e.net !== undefined && e.tax !== undefined
              ? integer('F' + n, e.net) + integer('G' + n, e.tax)
              : ''),
          86,
        ),
      );
    }
  if (r.stock) {
    line(
      [
        'Warehouse',
        'SKU · unit',
        'Opening',
        'In',
        'Out',
        'Closing',
        'FIFO',
        'Check',
        'Stock cents',
        'FIFO cents',
      ],
      2,
    );
    for (const p of r.stock) {
      n++;
      data.push(
        row(
          n,
          labels(n, [
            'Whole site',
            p.sku + ' · ' + p.unit,
            p.opening,
            p.incoming,
            p.outgoing,
            p.closing,
            p.fifo,
          ]) +
            formula(
              'I' + n,
              'IF(AND(G' + n + '=H' + n + ',J' + n + '=K' + n + '),"Matches","Review")',
              9,
            ) +
            integer('J' + n, p.closingCents) +
            integer('K' + n, p.fifoCents),
          90,
        ),
      );
    }
  }
  return singleSheet(data, [2, 21, 32, 21, 23, 21, 21, 21, 18, 21, 40], 'Trading close', 'D9', {
    lastLine: last,
    lastRow: n,
  });
}
