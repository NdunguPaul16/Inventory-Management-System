import { label, numeric, formula, row, singleSheet, downloadSheet } from '../../lib/single-sheet';
import type { BalanceRecord } from './api/balances';
import { BALANCE_PAGE_SIZE } from './api/balances';

const header = [
  'SKU',
  'Item',
  'Location',
  'Unit',
  'On hand',
  'Reserved',
  'Unreserved',
  'FIFO cents',
  'FIFO (KES)',
];
const columns = 'BCDEFGHIJ';

export function balanceWorkbook(records: readonly BalanceRecord[], page: number) {
  if (
    !records.length ||
    records.length > BALANCE_PAGE_SIZE ||
    !Number.isSafeInteger(page) ||
    page < 1
  )
    throw new RangeError('Expected one visible page');
  if (
    records.some((r) => !Number.isSafeInteger(r.value) || r.value < 0) ||
    records.reduce((sum, r) => sum + BigInt(r.value), 0n) > 999999999999999n
  )
    throw new RangeError('Unsupported Excel cents');
  const rows = [
    row(
      2,
      label('B2', 'Inventory inc stock balances', 1) +
        columns
          .slice(1)
          .split('')
          .map((c) => `<c r="${c}2" s="1"/>`)
          .join(''),
      22,
    ),
    row(3, label('B3', 'Balances')),
    row(5, label('B5', 'Page ' + page, 2) + label('C5', 'Exported rows only', 2)),
    row(6, header.map((h, i) => label(columns.charAt(i) + 6, h, 2)).join(''), 20),
  ];
  records.forEach((record, i) => {
    const n = i + 7;
    const { itemId: item, locationId: location } = record;
    const fields = [item.sku, item.name, location.code + ' - ' + location.name, item.baseUnit];
    const lines = Math.max(
      1,
      ...fields.map((s, j) => Math.ceil(s.length / ([16, 30, 28, 12][j] ?? 12))),
    );
    rows.push(
      row(
        n,
        fields.map((text, j) => label(columns.charAt(j) + n, text)).join('') +
          numeric('F' + n, record.onHand.$numberDecimal) +
          numeric('G' + n, record.reserved.$numberDecimal) +
          formula('H' + n, `F${n}-G${n}`, 3) +
          numeric('I' + n, String(record.value)) +
          formula('J' + n, `I${n}/100`, 4),
        Math.min(400, lines * 16),
      ),
    );
  });
  const last = records.length + 6;
  rows.push(
    row(
      last + 1,
      label('I' + (last + 1), 'Page total (KES)', 2) +
        formula('J' + (last + 1), `SUM(J7:J${last})`, 5),
      20,
    ),
  );
  const widths = [2, 21, 38, 36, 16, 20, 20, 20, 22, 23];
  return singleSheet(rows, widths, 'Balances');
}

export function downloadBalances(records: readonly BalanceRecord[], page: number) {
  downloadSheet(balanceWorkbook(records, page), 'Inventory-balances-page-' + page + '.xlsx');
}
