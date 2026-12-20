import { kesText, type PurchaseOrder } from '@ims/shared';
import { label, numeric, formula, row, singleSheet, downloadSheet } from '../../lib/single-sheet';

export function orderWorkbook(o: PurchaseOrder) {
  if (
    !o.lines.length ||
    [o.grossCents, o.discountCents, o.taxCents, o.totalCents].some(
      (n) => !Number.isSafeInteger(n) || n > 999999999999999,
    )
  )
    throw new RangeError('Excel cent precision');
  const headings = [
    'SKU',
    'Item',
    'Buy unit',
    'Quantity',
    'Base per unit',
    'Base quantity',
    'Stock unit',
    'Unit KES',
    'Discount KES',
    'Tax KES',
    'Line KES',
    'Recorded KES',
  ];
  const rows = [
    row(
      2,
      label('B2', 'Inventory inc', 1) +
        label('C2', 'Purchase order · KES', 1) +
        label('D2', o.number ?? 'Draft', 2) +
        label('E2', o.status, 2) +
        label('F2', 'Revision ' + o.revision),
      26,
    ),
    row(
      3,
      label('B3', 'Supplier', 2) +
        label('C3', o.supplier.name) +
        label('D3', 'Warehouse', 2) +
        label('E3', o.warehouse.name) +
        label('F3', 'Expected', 2) +
        label('G3', o.expectedDate),
      Math.max(28, Math.ceil(Math.max(o.supplier.name.length, o.warehouse.name.length) / 16) * 16),
    ),
    row(
      4,
      label('B4', 'Source', 2) +
        label('C4', 'Saved revision ' + o.revision) +
        label('D4', 'Approved (UTC)', 2) +
        label('E4', o.approved?.at ?? 'No approval') +
        label('F4', 'Currency', 2) +
        label('G4', o.currency),
      32,
    ),
    row(
      5,
      label('B5', 'Local copy', 2) +
        label('C5', 'Edits do not update Inventory inc.') +
        label('L5', 'Calculated', 2) +
        label('M5', 'Original', 2),
      30,
    ),
    row(6, headings.map((h, i) => label('BCDEFGHIJKLM'.charAt(i) + '6', h, 2)).join(''), 26),
  ];
  for (const [i, line] of o.lines.entries()) {
    const r = i + 7;
    numeric('G' + r, line.baseQuantity);
    rows.push(
      row(
        r,
        label('B' + r, line.sku) +
          label('C' + r, line.name) +
          label('D' + r, line.unit) +
          numeric('E' + r, line.quantity) +
          numeric('F' + r, line.factor) +
          formula('G' + r, 'E' + r + '*F' + r, 3) +
          label('H' + r, line.baseUnit) +
          numeric('I' + r, line.unitPrice) +
          numeric('J' + r, line.discount) +
          numeric('K' + r, line.tax) +
          formula('L' + r, 'E' + r + '*I' + r + '-J' + r + '+K' + r, 4) +
          numeric('M' + r, kesText(line.totalCents)),
        Math.max(
          20,
          Math.ceil(
            Math.max(
              line.sku.length / 16,
              line.name.length / 29,
              line.unit.length / 14,
              line.baseUnit.length / 12,
            ),
          ) * 17,
        ),
      ),
    );
  }
  const n = o.lines.length + 7;
  rows.push(
    row(
      n,
      label('H' + n, 'Totals KES', 2) +
        ['J', 'K', 'L', 'M']
          .map((c) => formula(c + n, 'SUM(' + c + '7:' + c + (n - 1) + ')', 5))
          .join(''),
      25,
    ),
  );
  return singleSheet(rows, [2, 22, 37, 24, 30, 22, 25, 16, 22, 22, 22, 22, 22], 'Purchase order');
}
export function downloadOrder(order: PurchaseOrder) {
  downloadSheet(orderWorkbook(order), (order.number ?? 'Draft') + '-r' + order.revision + '.xlsx');
}
