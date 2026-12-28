import type { CustomerReturn } from '@ims/shared';
import { row, label, numeric, formula, singleSheet } from '../../lib/single-sheet';

export function returnWorkbook(r: CustomerReturn) {
  if (r.status !== 'Posted') throw new RangeError();
  const labels = (n: number, values: string[]) =>
    values.map((v, i) => label(String.fromCharCode(65 + i) + n, v, n === 6 ? 2 : 0)).join('');
  const rows = [
    row(
      1,
      labels(1, ['Inventory inc', 'POSTED CUSTOMER RETURN', r.reference, r.order, r.number, r.at]),
      40,
    ),
    row(
      2,
      labels(2, [
        r.customer.customerNo,
        r.customer.name,
        r.origin.code,
        r.destination.code,
        r.handover.reference,
        r.handover.at,
      ]),
      42,
    ),
    row(
      3,
      labels(3, [
        'Return reason',
        r.reason,
        'Discrepancy',
        r.discrepancy ?? '',
        'Inspection',
        r.inspection ?? '',
        'Review',
        r.decisionReason ?? '',
      ]),
      120,
    ),
    row(
      4,
      label(
        'B4',
        'Edit D–G to model base units. H shows any difference. I shows held units. J–M preserve the posted quantities.',
      ),
      90,
    ),
    row(5, label('B5', 'No credit note or refund. Stock includes only posted saleable units.'), 55),
    row(
      6,
      labels(6, [
        'SKU',
        'Item',
        'Base unit',
        'Trial received',
        'Trial saleable',
        'Trial quarantine',
        'Trial damaged',
        'Unclassified',
        'Held',
        'Received',
        'Saleable',
        'Quarantine',
        'Damaged',
        'Requested',
        'Batch',
        'Serial',
        'Sold in',
        'Factor',
        'Line',
        'Movement references by line',
      ]),
      50,
    ),
  ];
  for (const [i, x] of r.lines.entries()) {
    const c = x.condition,
      n = i + 7;
    const links = r.movements
      .filter((m) => m.line === x.line)
      .map((m) => m.reference)
      .join(', ');
    if (!c || !x.received || links.length > 32767) throw new RangeError();
    const cells = (start: number) =>
      [x.received!, c.restock, c.quarantine, c.damaged]
        .map((v, j) => numeric(String.fromCharCode(start + j) + n, v))
        .join('');
    rows.push(
      row(
        n,
        labels(n, [x.sku, x.name, x.baseUnit]) +
          cells(68) +
          formula('H' + n, 'D' + n + '-SUM(E' + n + ':G' + n + ')', 3) +
          formula('I' + n, 'SUM(F' + n + ':G' + n + ')', 3) +
          cells(74) +
          numeric('N' + n, x.requested) +
          label('O' + n, x.batch ?? '') +
          label('P' + n, x.serial ?? '') +
          label('Q' + n, x.unit) +
          numeric('R' + n, x.factor) +
          numeric('S' + n, String(x.line)) +
          label('T' + n, links),
        60,
      ),
    );
  }
  return singleSheet(
    rows,
    [24, 46, 24, 24, 24, 36, 22, 28, 20, 18, 18, 18, 18, 18, 24, 24, 16, 16, 12, 48],
    'Customer return',
  );
}
