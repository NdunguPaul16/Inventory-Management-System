import {
  moneyLabels,
  reportLabels,
  reportTitles,
  type ReportQuery,
  type ReportRow,
  type TradingReport,
} from '@ims/shared';
import { label, formula, numeric, row, singleSheet } from '../../lib/single-sheet';
import { filters, guidance, localTime, range, scope } from './metrics';
type Quantity = keyof typeof reportLabels;
type Money = keyof typeof moneyLabels;
function text(address: string, value: string, style = 0) {
  if (value.length > 32767) throw RangeError('Cell too long');
  return label(address, value, style);
}
function cents(cell: string, value: number) {
  const xml = numeric(cell, String(Math.abs(value)));
  return value < 0 ? xml.replace('<v>', '<v>-') : xml;
}
function keys<T extends string>(labels: Record<T, string>, present: (key: T) => boolean) {
  return (Object.keys(labels) as T[]).filter(present);
}
const col = (index: number) => String.fromCharCode(65 + index);
export function reportWorkbook(r: TradingReport, q: ReportQuery) {
  const quantities = keys(reportLabels, (k) => r.data.some((x) => x.amounts[k] !== undefined));
  const money = keys(moneyLabels, (k) => r.shown.money?.[k] !== undefined);
  const headings = [
    'Reference',
    'SKU',
    'Unit',
    'Item',
    'Status',
    'Nairobi time',
    'Party',
    'Historical evidence',
    'Tracking',
    ...quantities.map((k) => 'Recorded · ' + reportLabels[k]),
    ...money.map((k) => moneyLabels[k] + ' · recorded KES cents'),
  ];
  const amount = (k: Quantity) => col(9 + quantities.indexOf(k));
  const price = (k: Money) => col(9 + quantities.length + money.indexOf(k));
  const edits: { label: string; calc: (n: number) => string; kes: boolean }[] = [];
  function difference(title: string, a: Quantity, b: Quantity) {
    if (quantities.includes(a) && quantities.includes(b))
      edits.push({ label: title, calc: (n) => amount(a) + n + '-' + amount(b) + n, kes: false });
  }
  difference('Available', 'onHand', 'reserved');
  difference('Outstanding', 'ordered', 'completed');
  difference('Held', 'received', 'restocked');
  for (const k of money)
    edits.push({ label: moneyLabels[k] + ' KES', calc: (n) => price(k) + n + '/100', kes: true });
  if (r.kind === 'margin') {
    headings.push('Recorded margin');
    edits.push({
      label: 'Margin %',
      kes: true,
      calc: (n) =>
        'IF(' +
        price('net') +
        n +
        '=0,"",100*(' +
        price('net') +
        n +
        '-' +
        price('cost') +
        n +
        ')/' +
        price('net') +
        n +
        ')',
    });
  }
  const base = headings.length;
  headings.push(...edits.map((e) => 'Editable · ' + e.label));
  const info = (n: number, values: string[], height = 33) =>
    row(n, values.map((v, i) => text(col(i) + n, v, n === 1 ? 1 : 0)).join(''), height);
  const rows = [
    info(1, ['Inventory inc · ' + reportTitles[r.kind]]),
    info(2, [r.warehouse.code, r.warehouse.name, '', range(q), localTime(r.generatedAt)], 52),
    info(3, [scope(r), '', '', 'Filters', filters(q)], 68),
    info(
      4,
      [
        'Recorded values',
        '',
        '',
        'Offline copy',
        'Edits cannot change Inventory inc.',
        '',
        '',
        guidance[r.kind],
      ],
      95,
    ),
    info(5, ['Totals below apply to copied rows.', '', '', 'Quantities in base units'], 42),
    row(6, headings.map((h, i) => text(col(i) + '6', h, 2)).join(''), 52),
  ];
  function line(x: ReportRow, n: number) {
    let cells = [
      x.ref,
      x.sku,
      x.unit,
      x.name,
      x.status,
      x.at ? localTime(x.at) : '',
      x.party ?? '',
      x.detail ?? '',
      x.tracking ?? '',
    ]
      .map((v, i) => text(col(i) + n, v))
      .join('');
    for (const k of quantities) {
      const v = x.amounts[k];
      if (v !== undefined) cells += numeric(amount(k) + n, v);
    }
    for (const k of money) {
      const v = x.money?.[k];
      if (v !== undefined) cells += cents(price(k) + n, v);
    }
    if (x.margin) cells += text(col(base - 1) + n, x.margin);
    cells += edits
      .map((edit, i) => formula(col(base + i) + n, edit.calc(n), edit.kes ? 4 : 3))
      .join('');
    rows.push(row(n, cells, 72));
  }
  r.data.forEach((x, i) => line(x, 7 + i));
  const last = r.data.length + 6;
  let n = last;
  for (const { unit, amounts } of r.shown.units) {
    n++;
    let cells = text('A' + n, 'Recorded subtotal', 2) + text('C' + n, unit);
    for (const k of quantities) {
      const v = amounts[k];
      if (v !== undefined) cells += numeric(amount(k) + n, v);
    }
    rows.push(row(n, cells, 25));
    n++;
    cells = text('A' + n, 'Editable subtotal', 2) + text('C' + n, unit);
    // Use a literal comparison. Wildcards in historical units must never mix totals.
    for (const k of quantities) {
      const c = amount(k);
      cells += formula(
        c + n,
        'SUMPRODUCT(--($C$7:$C$' + last + '=C' + n + '),' + c + '7:' + c + last + ')',
        3,
      );
    }
    rows.push(row(n, cells, 25));
  }
  if (money.length) {
    n++;
    rows.push(
      row(
        n,
        text('A' + n, 'Recorded total · cents', 2) +
          money.map((k) => cents(price(k) + n, r.shown.money![k]!)).join(''),
        30,
      ),
    );
    n++;
    rows.push(
      row(
        n,
        text('A' + n, 'Editable total · KES', 2) +
          money
            .map((k) => {
              const c = price(k);
              return formula(c + n, 'SUM(' + c + '7:' + c + last + ')/100', 5);
            })
            .join(''),
        30,
      ),
    );
  }
  return singleSheet(
    rows,
    [33, 24, 14, 32, 36, 27, 28, 54, 34, ...headings.slice(9).map(() => 24)],
    'Trading report',
  );
}
