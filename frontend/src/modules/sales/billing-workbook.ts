import {
  billingResult,
  billingTasks,
  kesText,
  addSimulationQuantity,
  type BillingResult,
} from '@ims/shared';
import { singleSheet, label, formula, numeric, row } from '../../lib/single-sheet';

const headers = [
  'Order',
  'Line / SKU / base unit',
  'Try handover',
  'Try allocated',
  'Calculated left',
  'Saved left',
  'Difference',
  'Comparison',
  'Handed over',
  'Allocated',
  'Net delivered',
  'Corrected',
  'Received back',
  'Pending',
  'Customer',
  'Warehouse',
  'Sell unit',
  'Factor',
  'Net per unit',
  'Share net',
  'Share tax',
  'Share gross',
  'Ready cents',
  'Tasks',
  'Action and holds',
  'Scale',
  'Tax basis',
  'Draft history',
  'Delivery notes',
];
const column = (i: number) =>
  i < 25 ? String.fromCharCode(66 + i) : 'A' + String.fromCharCode(65 + i - 25);
const amount = (address: string, cents: number) => numeric(address, kesText(cents), 4);
const edit = (address: string, expression: string) => formula(address, expression, 6);

// Compare base units per order line. Never add unrelated quantities or reprice a historical share.
export function billingWorkbook(input: BillingResult) {
  const { format, page, total, data, summary, canExport, checkedAt } = billingResult.parse(input);
  if (
    !canExport ||
    format !== 'excel' ||
    page !== 1 ||
    total !== data.length ||
    !total ||
    total > 100 ||
    new Set(data.map((d) => d.id)).size !== total
  )
    throw new RangeError('Incomplete billing report');
  const rows = [
    row(
      2,
      label('B2', 'Inventory inc', 1) + label('C2', 'BILLING READINESS · SIMULATION ONLY', 1),
      27,
    ),
    row(
      3,
      label('B3', 'Scope', 2) +
        label('C3', 'Private draft planning only. No issued invoice, revenue or receivable.') +
        label('D3', 'Checked (UTC)', 2) +
        label('E3', checkedAt.slice(0, 10)) +
        label('F3', checkedAt.slice(11, 19)) +
        label('G3', 'Orders', 2) +
        numeric('H3', String(total)) +
        label('I3', 'On hold', 2) +
        numeric('J3', String(summary.blocked)),
      40,
    ),
    row(
      4,
      label('B4', 'Compare', 2) +
        label(
          'C4',
          'Edit amber cells in base units. Compare each line separately. Never add unlike units.',
        ) +
        label('D4', 'Ready orders', 2) +
        numeric('E4', String(summary.ready)) +
        label('F4', 'Ready KES', 2) +
        amount('G4', summary.readyGrossCents) +
        label('I4', 'Saved KES only. Edits do not reprice goods.'),
      46,
    ),
    row(
      5,
      label('B5', 'Limits', 2) +
        label(
          'C5',
          'Matches checks quantities only. Fiscal timing, holds and approvals still require review.',
        ) +
        label('D5', 'See tasks and holds to the right.') +
        label('F5', 'Rows KES', 2) +
        formula(
          'G5',
          'SUM(X9:X' + (8 + data.reduce((n, d) => n + d.lines.length, 0)) + ')/100',
          5,
        ) +
        label('I5', 'Corrections already reduce deliveries.'),
      50,
    ),
    row(
      6,
      label('B6', 'Review', 2) +
        label(
          'C6',
          'Pending shares count as allocated. Returns never automatically reduce the claim.',
        ) +
        label('F6', 'Summary', 2) +
        formula('G6', 'IF(G4=G5,"Agrees","Check totals")', 9) +
        label('I6', 'Always recheck the order in Inventory.'),
      43,
    ),
    row(8, headers.map((h, i) => label(column(i) + '8', h, 2)).join(''), 25),
  ];
  let n = 8,
    ready = 0n;
  for (const d of data) {
    const tasks = d.flags.map((f) => billingTasks[f]).join(' · ');
    const notices = [d.next, ...d.warnings].join(' · ');
    const history =
      d.drafts.map((r) => r.reference + ' v' + r.revision + ' ' + r.status).join(' · ') ||
      'No draft';
    const deliveries = d.deliveries
      .map((r) => r.number + ' ' + (r.handedOverAt ?? 'Unverified'))
      .join(' · ');
    if (Math.max(history.length, deliveries.length) > 32000)
      throw new RangeError('Too many references');
    const stage = d.flags.includes('blocked')
      ? 'On hold'
      : d.flags.includes('pending')
        ? 'Pending'
        : d.flags.includes('full')
          ? 'Allocated'
          : 'Matches';
    for (const [index, l] of d.lines.entries()) {
      n++;
      const left = l.unclaimed;
      const quantities = [
        l.issued,
        l.handedOver,
        l.allocated,
        left.base,
        l.pending,
        l.corrected,
        l.returned,
      ];
      const places = Math.max(6, ...quantities.map((v) => v.split('.')[1]?.length ?? 0));
      if (
        places > 12 ||
        quantities.some((v) => BigInt(v.split('.')[0]! + '0'.repeat(places)) >= 100000000000000n) ||
        l.line !== index + 1 ||
        addSimulationQuantity(l.allocated, left.base) !== addSimulationQuantity('0', l.handedOver)
      )
        throw new RangeError('Check quantity precision');
      const eligible = d.flags.includes('ready') ? left.grossCents : 0;
      ready += BigInt(eligible);
      const scale = 'AA' + n;
      const scaled = (c: string) => 'ROUND(' + c + n + '*' + scale + ',0)';
      const diff = (a: string, b: string) => '(' + scaled(a) + '-' + scaled(b) + ')/' + scale;
      const conditions = [
        'COUNT(D' + n + ':H' + n + ')=5',
        'E' + n + '>=0',
        'D' + n + '>=E' + n,
        'D' + n + '<=L' + n,
        ...['D', 'E', 'F', 'H'].map((c) => c + n + '=' + scaled(c) + '/' + scale),
        'F' + n + '=' + diff('D', 'E'),
        'H' + n + '=' + diff('F', 'G'),
      ];
      const check =
        'IFERROR(IF(AND(' +
        conditions.join(',') +
        '),IF(OR(D' +
        n +
        '<>J' +
        n +
        ',E' +
        n +
        '<>K' +
        n +
        ',H' +
        n +
        '<>0),"Changed","' +
        stage +
        '"),"Check input"),"Check input")';
      rows.push(
        row(
          n,
          label('B' + n, d.order) +
            label('C' + n, l.line + '. ' + l.sku + ' · ' + l.name + ' · ' + l.baseUnit) +
            edit('D' + n, 'J' + n) +
            edit('E' + n, 'K' + n) +
            edit('F' + n, diff('D', 'E')) +
            numeric('G' + n, left.base) +
            edit('H' + n, diff('F', 'G')) +
            formula('I' + n, check, 9) +
            numeric('J' + n, l.handedOver) +
            numeric('K' + n, l.allocated) +
            numeric('L' + n, l.issued) +
            numeric('M' + n, l.corrected) +
            numeric('N' + n, l.returned) +
            numeric('O' + n, l.pending) +
            label('P' + n, d.customer.customerNo + ' · ' + d.customer.name) +
            label('Q' + n, d.warehouse) +
            label('R' + n, l.unit) +
            numeric('S' + n, l.factor) +
            amount('T' + n, l.unitCents) +
            amount('U' + n, left.netCents) +
            amount('V' + n, left.taxCents) +
            amount('W' + n, left.grossCents) +
            numeric('X' + n, String(eligible)) +
            label('Y' + n, tasks) +
            label('Z' + n, notices) +
            numeric('AA' + n, String(10 ** places)) +
            label(
              'AB' + n,
              d.taxDay +
                ' · v' +
                d.taxVersion +
                ' · ' +
                l.treatment.classification +
                (l.treatment.rateBps === null ? '' : ' ' + kesText(l.treatment.rateBps) + '%'),
            ) +
            label('AC' + n, history) +
            label('AD' + n, deliveries),
          Math.min(
            395,
            Math.max(
              78,
              Math.ceil(Math.max(notices.length, history.length, deliveries.length) / 42) * 17,
            ),
          ),
        ),
      );
    }
  }
  if (ready !== BigInt(summary.readyGrossCents) || ready > 999999999999999n)
    throw new RangeError('Unsafe total');
  return singleSheet(
    rows,
    [
      3, 22, 46, 19, 19, 20, 20, 20, 23, 20, 20, 19, 19, 19, 19, 36, 28, 16, 18, 20, 20, 20, 20, 20,
      32, 56, 18, 32, 58, 55,
    ],
    'Billing readiness',
    'D9',
    { lastLine: n - 1, lastRow: n },
  );
}
