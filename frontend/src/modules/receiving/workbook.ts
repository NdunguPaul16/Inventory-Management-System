import { type ReceiptView as Receipt, kesText } from '@ims/shared';
import { row, label, numeric, formula, singleSheet } from '../../lib/single-sheet';
export function receiptWorkbook(n: Receipt) {
  const financial = 'totalCents' in n;
  const headers = [
    'Item',
    'Ordered base',
    'Prior base',
    'Accepted',
    'Factor',
    'New base',
    'Outstanding',
    'Eligible cents',
    'Prior cents',
    'New cents',
    'Recorded cents',
    'Projected KES',
    'Recorded KES',
    'Entered in',
    'Base unit',
    'Batch',
    'Serials',
    'PO unit',
    'PO factor',
    'Recorded base',
    'Recorded open',
    'SKU',
  ];
  if (!financial) headers.splice(7, 6);
  const rows = [
    row(1, label('A1', 'Inventory inc · Goods received', 1), 26),
    row(
      2,
      label('A2', n.number) +
        label('B2', n.status) +
        label('C2', 'Version ' + n.version) +
        label('D2', n.orderNumber) +
        label('E2', 'PO rev ' + n.order.revision),
      26,
    ),
    row(
      3,
      label('A3', n.supplierName) +
        label('B3', n.deliveryDate) +
        label('C3', n.warehouseName) +
        label('D3', n.deliveryNote),
      36,
    ),
    row(
      4,
      label(
        'A4',
        !financial
          ? 'Edit D for estimates. Recorded quantities remain in N and O.'
          : 'Edit accepted quantities in D for estimates only. Columns K, M, T and U preserve recorded figures.',
      ),
    ),
    row(
      5,
      label(
        'A5',
        !financial
          ? 'Quantity copy · no stock authority'
          : n.status === 'Posted'
            ? 'Posted snapshot · all values in KES or cents'
            : 'Historical copy · no current stock authority',
      ),
    ),
    row(6, headers.map((h, i) => label(String.fromCharCode(65 + i) + '6', h, 2)).join(''), 24),
  ];
  n.lines.forEach((l, index) => {
    const i = index + 7;
    const amounts = 'totalCents' in n ? n.lines[index] : undefined;
    const serials = l.serials.join(' · ');
    // Keep the ratio numerator inside Excel's 15-digit precision budget.
    const places = Math.max(
      ...[l.ordered, l.prior.quantity, l.baseQuantity].map((v) => v.split('.')[1]?.length ?? 0),
    );
    const scaled =
      BigInt(l.ordered.replace('.', '')) *
      10n ** BigInt(places - (l.ordered.split('.')[1]?.length ?? 0));
    if (
      serials.length > 32767 ||
      scaled * BigInt(Math.max(1, amounts?.netCents ?? 1)) > 999999999999999n
    )
      throw new RangeError('Excel precision');
    const address = (col: string) =>
      (!financial && col >= 'N' ? String.fromCharCode(col.charCodeAt(0) - 6) : col) + i;
    const text = (col: string, v: string) => label(address(col), v);
    const number = (col: string, v: number | string) => numeric(address(col), String(v));
    rows.push(
      row(
        i,
        text('A', l.name) +
          number('B', l.ordered) +
          number('C', l.prior.quantity) +
          number('D', l.quantity) +
          number('E', l.inBase ? '1' : l.factor) +
          formula('F' + i, 'D' + i + '*E' + i, 3) +
          formula('G' + i, 'B' + i + '-C' + i + '-F' + i, 3) +
          (amounts
            ? number('H', amounts.netCents) +
              number('I', amounts.prior.cents) +
              formula('J' + i, 'ROUND(H' + i + '*(C' + i + '+F' + i + ')/B' + i + ',0)-I' + i, 3) +
              number('K', amounts.allocatedCents) +
              formula('L' + i, 'J' + i + '/100', 4) +
              number('M', kesText(amounts.allocatedCents))
            : '') +
          text('N', l.inBase ? l.baseUnit : l.unit) +
          text('O', l.baseUnit) +
          text('P', l.batch ?? '') +
          text('Q', serials) +
          text('R', l.unit) +
          number('S', l.factor) +
          number('T', l.baseQuantity) +
          number('U', l.outstanding) +
          text('V', l.sku),
        40,
      ),
    );
  });
  const last = rows.length;
  if ('totalCents' in n)
    rows.push(
      row(
        last + 1,
        label('A' + (last + 1), 'Total KES', 2) +
          formula('L' + (last + 1), 'SUM(J7:J' + last + ')/100', 5) +
          numeric('M' + (last + 1), kesText(n.totalCents)),
        26,
      ),
    );
  return singleSheet(
    rows,
    !financial
      ? [34, 17, 15, 18, 12, 16, 18, 16, 16, 22, 36, 16, 16, 19, 19, 26]
      : [34, 17, 15, 18, 12, 16, 18, 20, 16, 16, 22, 20, 20, 16, 16, 22, 36, 16, 16, 19, 19, 26],
    'Goods received',
  );
}
