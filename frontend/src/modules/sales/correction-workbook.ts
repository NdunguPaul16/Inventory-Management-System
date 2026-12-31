import type { CorrectionRecord } from '@ims/shared';
import { row, label, numeric, formula, singleSheet } from '../../lib/single-sheet';

export function correctionWorkbook(record: CorrectionRecord) {
  if (record.status !== 'Posted') throw new RangeError();
  const titles = [
    'SKU',
    'Item',
    'Unit',
    'Trial units',
    'Factor',
    'Trial base',
    'Base unit',
    'Before (base)',
    'Trial left',
    'Recorded units',
    'Recorded base',
    'Recorded left',
    'Original movement',
    'Restorations',
    'Tracking',
    'Issued units',
  ];
  const rows = [
    row(
      1,
      label('A1', 'Inventory inc', 1) +
        label('B1', 'POSTED DELIVERY REVERSAL', 1) +
        label('C1', record.reference),
      35,
    ),
    row(
      2,
      label('A2', record.number) +
        label('B2', record.warehouse) +
        label('C2', record.order) +
        label('D2', record.at),
      48,
    ),
    row(
      3,
      label('A3', 'Correction reason') +
        label('B3', record.reason) +
        label('C3', 'Review reason') +
        label('D3', record.decisionReason ?? ''),
      100,
    ),
    row(
      4,
      label(
        'B4',
        'Edit D to model quantities. F and I recalculate. J–L keep the recorded amounts.',
      ),
      65,
    ),
    row(5, label('B5', 'Pre-dispatch correction only. No customer return or credit note.'), 50),
    row(6, titles.map((t, i) => label(String.fromCharCode(65 + i) + '6', t, 2)).join(''), 45),
  ];
  record.lines.forEach((l, i) => {
    const n = 7 + i;
    const links = record.movements
      .filter((m) => l.line === m.line)
      .map((m) => m.reference + ' × ' + m.quantity)
      .join(', ');
    const tracking = [...l.serials, ...l.batches.map((b) => b.batch + ' × ' + b.quantity)].join(
      ', ',
    );
    if (Math.max(links.length, tracking.length) > 32767) throw new RangeError();
    rows.push(
      row(
        n,
        label('A' + n, l.sku) +
          label('B' + n, l.name) +
          label('C' + n, l.unit) +
          numeric('D' + n, l.quantity) +
          numeric('E' + n, l.factor) +
          formula('F' + n, 'D' + n + '*E' + n, 3) +
          label('G' + n, l.baseUnit) +
          numeric('H' + n, l.before) +
          formula('I' + n, 'H' + n + '-F' + n, 3) +
          numeric('J' + n, l.quantity) +
          numeric('K' + n, l.restore) +
          numeric('L' + n, l.left) +
          label('M' + n, l.original) +
          label('N' + n, links) +
          label('O' + n, tracking) +
          numeric('P' + n, l.issued),
        60,
      ),
    );
  });
  return singleSheet(
    rows,
    [24, 44, 24, 30, 16, 16, 16, 20, 16, 18, 18, 18, 24, 42, 42, 18],
    'Delivery reversal',
  );
}
