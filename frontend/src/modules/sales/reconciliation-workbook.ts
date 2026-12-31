import { kesText, taskLabels, workspaceResult, type WorkspaceResult } from '@ims/shared';
import { label, formula, numeric, row, singleSheet } from '../../lib/single-sheet';

const headers = [
  'Order',
  'Draft / customer',
  'Try net',
  'Try tax',
  'Try gross',
  'Saved gross',
  'Difference',
  'Comparison',
  'Saved net',
  'Saved tax',
  'In total',
  'Warehouse',
  'Copy',
  'Approval',
  'Valid until (UTC)',
  'Preparation',
  'Mock check',
  'Tasks',
  'Review required',
  'Order gross',
  'Order left',
  'Unclaimed',
  'Document tax',
  'Grouped tax',
  'Active cents',
  'Saved cents',
];
const cell = (i: number) => (i < 25 ? String.fromCharCode(66 + i) : 'AA');
const amount = (address: string, cents: number | null) =>
  cents === null ? label(address, 'Unchecked') : numeric(address, kesText(cents), 4);
const trial = (address: string, expression: string) => formula(address, expression, 7);

// All formulas use local cell references. Names, references and holds are literal text.
// Repeated order balances are context only. Sum active shares once in integer cents.
export function reconciliationWorkbook(report: WorkspaceResult) {
  const { data, summary, total, format, canExport, checkedAt, warning, page } =
    workspaceResult.parse(report);
  if (
    !canExport ||
    format !== 'excel' ||
    page !== 1 ||
    !total ||
    total !== data.length ||
    total > 100 ||
    new Set(data.map((d) => d.reference)).size !== total
  )
    throw new RangeError('Incomplete comparison');
  const last = 8 + total,
    end = last + 1;
  const rows = [
    row(2, label('B2', 'Inventory inc', 1) + label('C2', warning, 1), 28),
    row(
      3,
      label('B3', 'Reconciliation', 2) +
        label('C3', 'Private draft shares · KES') +
        label('D3', 'As of (UTC)', 2) +
        label('E3', checkedAt.slice(0, 10)) +
        label('F3', checkedAt.slice(11, 19)) +
        label('G3', 'Outstanding', 2) +
        numeric('H3', String(summary.outstanding)) +
        label('I3', 'Blocked', 2) +
        numeric('J3', String(summary.blocked)),
      23,
    ),
    row(
      4,
      label('B4', 'Compare', 2) +
        label(
          'C4',
          'Edit amber formulas locally. Use positive amounts or zero with up to two decimals.',
        ) +
        label('D4', 'Saved amounts and holds stay fixed.') +
        label('F4', 'Pending', 2) +
        numeric('G4', String(summary.pending)) +
        label('I4', 'Unmatched', 2) +
        numeric('J4', String(summary.unmatched)),
      45,
    ),
    row(
      5,
      label('B5', 'Scope', 2) +
        label('C5', 'Active shares include holds. Rejected and withdrawn drafts are excluded.') +
        label('D5', 'Balances may repeat per order.') +
        label('F5', 'Active gross', 2) +
        amount('G5', summary.activeGrossCents) +
        label('I5', 'Local arithmetic only. Never use for settlement.'),
      45,
    ),
    row(
      6,
      label('B6', 'Evidence', 2) +
        label(
          'C6',
          'Scroll right for status, exceptions and tax checks. Verify current approvals in Inventory inc.',
        ) +
        label('I6', 'Matches checks amounts only.'),
      44,
    ),
    row(8, headers.map((h, i) => label(cell(i) + '8', h, 2)).join(''), 25),
  ];
  let saved = 0n;
  for (const [index, d] of data.entries()) {
    const n = index + 9;
    const active = !d.flags.includes('closed');
    if (active) saved += BigInt(d.portion.grossCents);
    const gross = 'ROUND(D' + n + '*100,0)+ROUND(E' + n + '*100,0)';
    const difference = '(ROUND(F' + n + '*100,0)-ROUND(G' + n + '*100,0))/100';
    const conditions = [
      'COUNT(D' + n + ':H' + n + ')=5',
      'MIN(D' + n + ':E' + n + ')>=0',
      ...['D', 'E', 'F', 'H'].map((c) => c + n + '=ROUND(' + c + n + ',2)'),
      'F' + n + '=(' + gross + ')/100',
      'H' + n + '=' + difference,
      'F' + n + '<=99999999999.99',
    ];
    const status = !active
      ? 'Closed'
      : d.flags.includes('blocked')
        ? 'On hold'
        : d.flags.includes('expired')
          ? 'Expired'
          : 'Matches';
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
      status +
      '"),"Check input"),"Check input")';
    rows.push(
      row(
        n,
        label('B' + n, d.order) +
          label(
            'C' + n,
            d.reference +
              ' · v' +
              d.revision +
              ' · ' +
              d.customer.customerNo +
              ' · ' +
              d.customer.name,
          ) +
          trial('D' + n, 'J' + n) +
          trial('E' + n, 'K' + n) +
          trial('F' + n, '(' + gross + ')/100') +
          amount('G' + n, d.portion.grossCents) +
          trial('H' + n, difference) +
          formula('I' + n, check, 9) +
          amount('J' + n, d.portion.netCents) +
          amount('K' + n, d.portion.taxCents) +
          numeric('L' + n, active ? '1' : '0') +
          label('M' + n, d.warehouse) +
          label(
            'N' + n,
            d.invoice
              ? [d.document, d.invoice.number, d.invoice.state].join(' · ')
              : (d.document ?? 'None'),
          ) +
          label('O' + n, d.status + ' · ' + d.approval) +
          label('P' + n, d.expiresAt ?? 'None') +
          label('Q' + n, d.preparation ?? 'None') +
          label('R' + n, d.acknowledgement ?? 'None') +
          label('S' + n, d.flags.map((k) => taskLabels[k]).join(' · ')) +
          label('T' + n, [d.next, ...d.warnings].join(' · ')) +
          amount('U' + n, d.original.grossCents) +
          amount('V' + n, d.remaining.grossCents) +
          amount('W' + n, d.unclaimed.grossCents) +
          amount('X' + n, d.expectedTax) +
          amount('Y' + n, d.groupedTax) +
          formula('Z' + n, 'IF(I' + n + '="Check input",0,L' + n + '*ROUND(F' + n + '*100,0))', 3) +
          formula('AA' + n, 'L' + n + '*ROUND(G' + n + '*100,0)', 3),
        Math.min(395, Math.max(80, Math.ceil((d.warnings.join(' ').length + 55) / 46) * 18)),
      ),
    );
  }
  if (
    saved !== BigInt(summary.activeGrossCents) ||
    data.some((d) => d.portion.grossCents > 9999999999999)
  )
    throw new RangeError('Unsafe amount');
  const invalid = 'COUNTIF(I9:I' + last + ',"Check input")>0';
  const sum = (c: string) => 'SUM(' + c + '9:' + c + last + ')/100';
  rows.push(
    row(
      end,
      label('B' + end, 'Active total', 2) +
        label('C' + end, 'Excludes released shares') +
        trial('F' + end, 'IF(' + invalid + ',"Check input",' + sum('Z') + ')') +
        formula('G' + end, sum('AA'), 5) +
        trial('H' + end, 'IFERROR(ROUND(F' + end + '-G' + end + ',2),"Check input")') +
        formula(
          'I' + end,
          'IFERROR(IF(OR(' +
            invalid +
            ',F' +
            end +
            '<>' +
            sum('Z') +
            ',G' +
            end +
            '<>G5,H' +
            end +
            '<>ROUND(F' +
            end +
            '-G' +
            end +
            ',2)),"Check input",IF(COUNTIF(I9:I' +
            last +
            ',"Matches")=' +
            total +
            ',"Matches","Review rows")),"Check input")',
          9,
        ),
      26,
    ),
  );
  return singleSheet(
    rows,
    [
      3, 21, 42, 18, 18, 20, 20, 20, 23, 20, 20, 12, 26, 24, 26, 30, 18, 18, 32, 57, 20, 20, 20, 20,
      20, 20, 20,
    ],
    'Reconciliation',
    'D9',
    { lastLine: last, lastRow: end },
  );
}
