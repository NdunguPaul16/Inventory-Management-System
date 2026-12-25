import { kesText, type OrderDocument } from '@ims/shared';
import { row, label, numeric, formula, singleSheet } from '../../lib/single-sheet';

export function orderWorkbook(order: OrderDocument) {
  const tax = order.assessment;
  if (tax.grossCents > 999999999999999) throw new RangeError();
  const columns = [
    'SKU',
    'Item',
    'Unit',
    'Quantity',
    'Factor',
    'Preview base',
    'Base unit',
    'Unit KES',
    'Class',
    'Rate %',
    'Preview net',
    'Preview tax',
    'Preview total',
    'Saved net',
    'Saved tax',
    'Saved total',
    'Saved quantity',
    'Saved unit KES',
    'Saved base',
    'Saved rate %',
  ];
  const rows = [
    row(
      1,
      label('A1', 'Inventory inc', 1) +
        label('B1', 'CONFIRMED SALES ORDER', 1) +
        label('C1', order.number),
      32,
    ),
    row(
      2,
      label('A2', order.customer.customerNo) +
        label('B2', order.customer.name) +
        label('C2', order.warehouse),
      55,
    ),
    row(
      3,
      label('A3', order.draftNumber) +
        label('B3', 'Not a delivery note or tax invoice. No stock reserved.') +
        label('C3', order.confirmedAt),
      60,
    ),
    row(4, label('B4', 'KES · Tax exclusive · Trial only. Edit D, E, H and J for estimates.'), 60),
    row(5, label('B5', 'N–T show saved values. Changes here cannot update your order.'), 60),
    row(
      6,
      columns.map((name, i) => label(String.fromCharCode(65 + i) + '6', name, 2)).join(''),
      35,
    ),
  ];
  order.lines.forEach((l, i) => {
    const r = i + 7,
      assessed = tax.lines[i]!,
      rate = assessed.treatment.rateBps;
    // Limit formula intermediates to Excel precision. The saved amounts never depend on formulas.
    if (BigInt(l.totalCents) * BigInt(rate ?? 0) > 999999999999999n) throw new RangeError();
    const percent = (col: string) =>
      rate === null ? label(col + r, 'Exempt') : numeric(col + r, kesText(rate));
    rows.push(
      row(
        r,
        label('A' + r, l.sku) +
          label('B' + r, l.name) +
          label('C' + r, l.unit) +
          numeric('D' + r, l.quantity) +
          numeric('E' + r, l.factor) +
          formula('F' + r, 'D' + r + '*E' + r, 3) +
          label('G' + r, l.baseUnit) +
          numeric('H' + r, kesText(l.unitCents)) +
          label('I' + r, assessed.treatment.classification) +
          percent('J') +
          formula('K' + r, 'D' + r + '*H' + r, 3) +
          formula('L' + r, rate === null ? '0' : 'ROUND(K' + r + '*J' + r + '/100,2)', 3) +
          formula('M' + r, 'K' + r + '+L' + r, 3) +
          numeric('N' + r, kesText(l.totalCents)) +
          numeric('O' + r, kesText(assessed.taxCents)) +
          numeric('P' + r, kesText(assessed.grossCents)) +
          numeric('Q' + r, l.quantity) +
          numeric('R' + r, kesText(l.unitCents)) +
          numeric('S' + r, l.baseQuantity) +
          percent('T'),
        55,
      ),
    );
  });
  const last = 6 + order.lines.length;
  rows.push(
    row(
      last + 1,
      label('B' + (last + 1), 'Order totals · KES', 2) +
        ['K', 'L', 'M']
          .map((c) => formula(c + (last + 1), 'SUM(' + c + '7:' + c + last + ')', 3))
          .join('') +
        numeric('N' + (last + 1), kesText(tax.netCents)) +
        numeric('O' + (last + 1), kesText(tax.taxCents)) +
        numeric('P' + (last + 1), kesText(tax.grossCents)),
      34,
    ),
  );
  return singleSheet(
    rows,
    columns.map((_, i) => (i === 1 ? 40 : i === 2 ? 30 : 22)),
    'Sales order',
  );
}
