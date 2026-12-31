import { kesText, type SaleSnapshot } from '@ims/shared';
import { row, label, numeric, formula, singleSheet } from '../../lib/single-sheet';

// Formula text contains only fixed column names and local row numbers.
// Treat catalogue values as plain inline strings, including formula-like names.
export function draftWorkbook(draft: SaleSnapshot) {
  if (draft.currency !== 'KES' || draft.totalCents > 999999999999999)
    throw new RangeError('Unsupported worksheet precision');
  const headers = [
    'SKU',
    'Item',
    'Sell unit',
    'Quantity',
    'Factor',
    'Preview base',
    'Base unit',
    'Unit KES',
    'Preview KES',
    'Saved quantity',
    'Saved price KES',
    'Saved base',
    'Saved KES',
  ];
  const rows = [
    row(
      1,
      label('A1', 'Inventory inc', 1) +
        label('B1', 'DRAFT SALE', 1) +
        label('C1', draft.number, 2) +
        label('D1', 'Version ' + draft.version, 2),
      28,
    ),
    row(
      2,
      label('A2', draft.customer.customerNo) +
        label('B2', draft.customer.name) +
        label('C2', draft.updatedAt),
      48,
    ),
    row(3, label('B3', 'For review only · no invoice, payment or stock reservation.', 2), 50),
    row(4, label('B4', 'Tax unassessed. Edit D and H for estimates. J–M show the saved copy.'), 60),
    row(
      5,
      label('B5', 'Local changes cannot update Inventory inc. Check any fractional cents.'),
      45,
    ),
    row(
      6,
      headers.map((name, i) => label(String.fromCharCode(65 + i) + '6', name, 2)).join(''),
      32,
    ),
  ];
  draft.lines.forEach((line, index) => {
    const r = index + 7;
    const price = kesText(line.unitCents);
    rows.push(
      row(
        r,
        label('A' + r, line.sku) +
          label('B' + r, line.name) +
          label('C' + r, line.unit) +
          numeric('D' + r, line.quantity) +
          numeric('E' + r, line.factor) +
          formula('F' + r, 'D' + r + '*E' + r, 3) +
          label('G' + r, line.baseUnit) +
          numeric('H' + r, price) +
          formula('I' + r, 'D' + r + '*H' + r, 3) +
          numeric('J' + r, line.quantity) +
          numeric('K' + r, price) +
          numeric('L' + r, line.baseQuantity) +
          numeric('M' + r, kesText(line.totalCents)),
        Math.max(
          32,
          Math.ceil(
            Math.max(
              line.name.length / 26,
              line.sku.length / 15,
              line.unit.length / 14,
              line.baseUnit.length / 12,
            ),
          ) * 19,
        ),
      ),
    );
  });
  const last = 6 + draft.lines.length;
  rows.push(
    row(
      last + 1,
      label('B' + (last + 1), 'Draft totals · KES', 2) +
        formula('I' + (last + 1), 'SUM(I7:I' + last + ')', 3) +
        numeric('M' + (last + 1), kesText(draft.totalCents)),
      30,
    ),
  );
  return singleSheet(rows, [24, 38, 30, 22, 20, 22, 16, 20, 24, 22, 22, 22, 24], 'Draft sale');
}
