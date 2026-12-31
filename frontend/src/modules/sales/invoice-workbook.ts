import {
  commercialDocument,
  creditRecord,
  simulationTotal,
  type CreditRecord,
  kesText,
  trialInvoice,
  type TrialInvoice,
  type CommercialDocument,
} from '@ims/shared';
import { label, formula, numeric, row, singleSheet } from '../../lib/single-sheet';

// Keep every intermediate integer inside Excel's 15 significant digits.
// The app can hold finer values. Decline this copy rather than rounding the source.
const max = 999999999999999n;
const scale = 1000000n;
const header = (r: number, titles: string[]) =>
  row(r, titles.map((title, i) => label(String.fromCharCode(66 + i) + r, title, 2)).join(''), 25);
const title = (r: number, name: string) => row(r, label('B' + r, name, 2), 23);
const amount = (cell: string, cents: number) => numeric(cell, kesText(cents), 4);
const edit = (cell: string, expression: string) => formula(cell, expression, 8);
const calc = (cell: string, expression: string) =>
  formula(cell, expression, cell.startsWith('I') ? 9 : 3);

export function invoiceWorkbook(
  record: CommercialDocument,
  whole: boolean[],
  issued?: TrialInvoice,
  note?: CreditRecord,
) {
  const credit = note && creditRecord.parse(note);
  if (
    credit &&
    (issued ||
      credit.status !== 'Accepted' ||
      !credit.receipt ||
      !credit.number ||
      credit.totals.grossCents !== record.grossCents)
  )
    throw new RangeError('Unconfirmed credit');
  const invoice = issued && trialInvoice.parse(issued);
  if (invoice && invoice.history.at(-1)?.state !== 'accepted')
    throw new RangeError('Unconfirmed outcome');
  const doc = commercialDocument.parse(record);
  if (
    BigInt(doc.grossCents) * 10000n > max ||
    doc.lines.some((l) => typeof whole[l.line - 1] !== 'boolean')
  )
    throw new RangeError('Unsupported document');
  const last = 8 + doc.lines.length,
    total = last + 1,
    saved = total + 4,
    end = saved + doc.lines.length;
  const rows = [
    row(
      2,
      label('B2', 'Inventory inc', 1) +
        label('C2', credit?.warning ?? invoice?.warning ?? doc.warning, 1) +
        ['D', 'E', 'F', 'G', 'H', 'I'].map((c) => label(c + '2', '', 1)).join(''),
      invoice || credit ? 42 : 25,
    ),
    row(
      3,
      label('B3', credit ? 'Credit comparison' : 'Invoice comparison') +
        label('C3', credit?.number ?? invoice?.number ?? doc.reference) +
        label('D3', doc.order) +
        label('F3', 'Prices before tax') +
        label('I3', invoice || credit ? 'Accepted simulation' : 'Private copy'),
      22,
    ),
    ...(credit
      ? [
          row(
            4,
            label('B4', 'Invoice and source') +
              label('C4', credit.invoice) +
              label('D4', credit.receipt!) +
              label('F4', credit.source),
            32,
          ),
        ]
      : invoice
        ? [
            row(
              4,
              label('B4', 'Source copy') +
                label('C4', doc.reference) +
                label('D4', invoice.history.at(-1)!.receipt!) +
                label('F4', invoice.returnReview ? 'Review return' : 'Original amounts'),
              26,
            ),
          ]
        : []),
    row(
      5,
      label('B5', 'Customer', 2) +
        label('C5', doc.buyer.name) +
        label('D5', doc.customerNo) +
        label('F5', 'Warehouse', 2) +
        label('G5', doc.warehouse),
      Math.max(30, 18 * Math.ceil(Math.max(doc.buyer.name.length / 30, doc.warehouse.length / 14))),
    ),
    row(
      6,
      label('B6', 'Local edits only', 2) +
        label('C6', 'Change quantity or unit price below. Compare with the saved figures.') +
        label('I6', 'No update to Inventory'),
      40,
    ),
    title(7, 'Editable amounts'),
    header(8, [
      'Item / SKU',
      'Description',
      'Quantity',
      'Unit price KES',
      'Net KES',
      'Tax KES',
      'Gross KES',
      'Comparison',
      'Unit',
      'Tax class',
      'Rate (bps)',
      'Quantity scale',
      'Unit cents',
      'Scaled quantity',
      'Net cents',
      'Tax cents',
      'Rate group',
      'Group net cents',
      'Group tax cents',
      'Group check',
      'Line check',
    ]),
  ];
  const original: string[] = [];
  const groups = new Map<string, number>();
  for (const [index, l] of doc.lines.entries()) {
    const r = index + 9,
      h = saved + index;
    const rate = l.treatment.rateBps ?? 0;
    const key = l.treatment.classification + '/' + rate;
    if (!groups.has(key)) groups.set(key, groups.size + 1);
    const multiplier = whole[l.line - 1] || l.unit !== l.baseUnit ? 1n : scale;
    const fraction = (l.quantity.split('.')[1] ?? '').replace(/0+$/, '');
    if (
      10n ** BigInt(fraction.length) > multiplier ||
      BigInt(l.netCents) * multiplier > max ||
      BigInt(l.unitCents) > max ||
      BigInt(l.netCents) * BigInt(rate) + 5000n > max
    )
      throw new RangeError('Unsupported Excel precision');
    const lineHeight = Math.max(
      22,
      17 * Math.ceil(Math.max(l.sku.length / 15, l.description.length / 32, l.unit.length / 12)),
    );
    // Compute from scaled quantity and cents. A remainder blocks the calculation.
    // No user-supplied strings can become formula text.
    const inputs = `AND(COUNT(D${r}:E${r})=2,D${r}>0,E${r}>0,D${r}=O${r}/M${r},E${r}=N${r}/100,N${r}*O${r}<=${max},MOD(N${r}*O${r},M${r})=0)`;
    const group = (column: string) => `SUMIF(R$9:R${last},R${r},${column}$9:${column}${last})`;
    const f = (col: string, expr: string) => calc(col + r, expr);
    const verify = ['D', 'E', 'F', 'G', 'H'].map((col) => col + r + '=' + col + h).join(',');
    const amounts = `AND(COUNT(F${r}:H${r})=3,F${r}=P${r}/100,G${r}=Q${r}/100,H${r}=(P${r}+Q${r})/100)`;
    // The approved line-half-up calculation is valid only if the group agrees.
    const tax = (basis: string) => `INT((${basis}*L${r}+5000)/10000)`;
    rows.push(
      row(
        r,
        label('B' + r, l.sku) +
          label('C' + r, l.description) +
          formula('D' + r, 'D' + h, 6) +
          formula('E' + r, 'E' + h, 7) +
          edit('F' + r, `IF(COUNT(P${r})=1,P${r}/100,"Hold")`) +
          edit('G' + r, `IF(COUNT(Q${r})=1,Q${r}/100,"Hold")`) +
          edit('H' + r, `IF(COUNT(F${r}:G${r})=2,ROUND(SUM(F${r}:G${r}),2),"Hold")`) +
          f(
            'I',
            `IFERROR(IF(V${r}<>"OK",V${r},IF(U${r}<>"OK","Tax hold",IF(AND(${verify}),"Matches","Changed"))),"Check formula")`,
          ) +
          label('J' + r, l.unit) +
          label('K' + r, l.treatment.classification) +
          numeric('L' + r, String(rate)) +
          numeric('M' + r, String(multiplier)) +
          f('N', `IFERROR(ROUND(E${r}*100,0),0)`) +
          f('O', `IFERROR(ROUND(D${r}*M${r},0),0)`) +
          f('P', `IFERROR(IF(${inputs},N${r}*O${r}/M${r},"Hold"),"Hold")`) +
          f('Q', `IFERROR(IF(P${r}*L${r}+5000<=${max},${tax('P' + r)},"Hold"),"Hold")`) +
          numeric('R' + r, String(groups.get(key))) +
          f('S', group('P')) +
          f('T', group('Q')) +
          f(
            'U',
            `IF(AND(S${r}<=${max},S${r}*L${r}+5000<=${max},${tax('S' + r)}=T${r}),"OK","Hold")`,
          ) +
          f(
            'V',
            `IFERROR(IF(COUNT(P${r}:Q${r})<>2,"Check inputs",IF(${amounts},"OK","Check formula")),"Check formula")`,
          ),
        lineHeight,
      ),
    );
    original.push(
      row(
        h,
        label('B' + h, l.sku) +
          label('C' + h, l.description) +
          numeric('D' + h, l.quantity) +
          amount('E' + h, l.unitCents) +
          amount('F' + h, l.netCents) +
          amount('G' + h, l.taxCents) +
          amount('H' + h, l.grossCents) +
          label('I' + h, l.unit, 9) +
          label('J' + h, l.treatment.classification) +
          label(
            'K' + h,
            rate ? kesText(rate) + '%' : l.treatment.classification === 'exempt' ? 'Exempt' : '0%',
          ),
        lineHeight,
      ),
    );
  }
  const statuses = 'I9:I' + last;
  const all = `AND(COUNTIF(${statuses},"Matches")+COUNTIF(${statuses},"Changed")=ROWS(${statuses}),SUM(P9:Q${last})<=${max})`;
  const net = `SUM(P9:P${last})/100`;
  const tax = `SUM(Q9:Q${last})/100`;
  const totalsValid = `AND(COUNT(F${total}:G${total})=2,F${total}=${net},G${total}=${tax})`;
  const match = ['F', 'G', 'H'].map((c) => c + total + '=' + c + end).join(',');
  const consistent = `AND(${totalsValid},COUNT(H${total})=1,H${total}=SUM(P9:Q${last})/100)`;
  const matches = `AND(COUNTIF(${statuses},"Matches")=ROWS(${statuses}),${match})`;
  rows.push(
    row(
      total,
      label('B' + total, 'Totals in KES', 2) +
        edit('F' + total, `IF(${all},${net},"Hold")`) +
        edit('G' + total, `IF(${all},${tax},"Hold")`) +
        edit(
          'H' + total,
          `IFERROR(IF(AND(${all},${totalsValid}),ROUND(SUM(F${total}:G${total}),2),"Hold"),"Hold")`,
        ) +
        calc(
          'I' + total,
          `IFERROR(IF(${all},IF(${consistent},IF(${matches},"Matches","Changed"),"Check formula"),"Review lines"),"Check formula")`,
        ),
      24,
    ),
    row(total + 1, '', 7),
    title(total + 2, credit ? 'Saved credit' : 'Saved approval'),
    header(total + 3, [
      'Item / SKU',
      'Description',
      'Quantity',
      'Unit price KES',
      'Net KES',
      'Tax KES',
      'Gross KES',
      'Unit',
      'Tax class',
      'Tax rate',
    ]),
    ...original,
    row(
      end,
      label('B' + end, 'Approved KES', 2) +
        amount('F' + end, doc.netCents) +
        amount('G' + end, doc.taxCents) +
        amount('H' + end, doc.grossCents),
      24,
    ),
    row(
      end + 1,
      label('B' + (end + 1), 'Preparation') + label('C' + (end + 1), doc.preparation),
      22,
    ),
    row(
      end + 2,
      label('B' + (end + 2), 'Draft revision ' + doc.revision) + label('C' + (end + 2), doc.source),
      22,
    ),
    row(
      end + 3,
      label('B' + (end + 3), 'Seller') + label('C' + (end + 3), doc.seller.name),
      Math.max(22, 18 * Math.ceil(doc.seller.name.length / 30)),
    ),
  );
  doc.deliveries.forEach((dn, i) =>
    rows.push(
      row(end + 4 + i, label('B' + (end + 4 + i), 'Delivery') + label('C' + (end + 4 + i), dn), 18),
    ),
  );
  const footer = end + 3 + doc.deliveries.length;
  if (credit) {
    const prior = simulationTotal(credit.prior),
      remaining = simulationTotal(credit.remaining);
    const billed = simulationTotal([credit.totals, prior, remaining]);
    if (BigInt(billed.grossCents) * 10000n > max)
      throw new RangeError('Credit exceeds Excel limits');
    for (const [i, [name, value]] of (
      [
        ['Original invoice', billed],
        ['Earlier credits', prior],
        ['After this credit', remaining],
      ] as const
    ).entries()) {
      const at = footer + i + 1;
      rows.push(
        row(
          at,
          label('B' + at, name, 2) +
            amount('F' + at, value.netCents) +
            amount('G' + at, value.taxCents) +
            amount('H' + at, value.grossCents),
          24,
        ),
      );
    }
    const r = footer + 4;
    rows.push(
      row(
        r,
        label('B' + r, 'What-if remainder', 2) +
          ['F', 'G', 'H']
            .map((c) =>
              edit(c + r, `IFERROR(ROUND(${c}${r - 3}-${c}${r - 2}-${c}${total},2),"Hold")`),
            )
            .join('') +
          calc(
            'I' + r,
            `IFERROR(IF(AND(I${total}="Matches",F${r}=F${r - 1},G${r}=G${r - 1},H${r}=H${r - 1}),"Matches","Review credit"),"Check formula")`,
          ),
        25,
      ),
    );
    rows.push(
      row(
        r + 1,
        label('B' + (r + 1), 'Credit reference') +
          label('C' + (r + 1), credit.reference) +
          label('D' + (r + 1), credit.at),
        35,
      ),
    );
  }
  return singleSheet(
    rows,
    [2.83, 23, 55, 20, 20, 21, 19, 20, 24, 19, 18, 16, 19, 19, 21, 19, 19, 17, 22, 22, 18, 21],
    credit ? 'Credit comparison' : 'Invoice comparison',
    'D9',
    { lastLine: last, lastRow: footer + (credit ? 5 : 0) },
  );
}
