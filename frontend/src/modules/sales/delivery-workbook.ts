import type { DeliveryNote, PostedDelivery } from '@ims/shared';
import { row, label, numeric, formula, singleSheet } from '../../lib/single-sheet';

export function deliveryWorkbook(note: DeliveryNote | PostedDelivery) {
  const posted = note.status === 'Posted';
  const { content } = note;
  const columns = [
    'SKU',
    'Item',
    'Unit',
    posted ? 'Trial units' : 'Draft units',
    'Factor',
    'Planned base',
    'Base unit',
    'Outstanding base¹',
    'Left if issued',
    'Saved units',
    'Saved base',
    'Saved remainder',
    'Tracking',
    ...(posted ? ['Stock movement'] : []),
  ];
  const rows = [
    row(
      1,
      label('A1', 'Inventory inc', 1) +
        label('B1', posted ? 'POSTED DELIVERY NOTE' : 'DRAFT DELIVERY NOTE', 1) +
        label('C1', note.number),
      32,
    ),
    row(
      2,
      label('A2', content.number) +
        label('B2', content.customer.name) +
        label('C2', content.warehouse),
      55,
    ),
    row(
      3,
      label('A3', 'Revision ' + note.version) +
        label(
          'B3',
          posted
            ? 'Stock issued. Not a fiscal invoice.'
            : 'Review only. No dispatch, reservation or invoice.',
        ) +
        label('C3', posted ? note.postedAt : note.savedAt),
      55,
    ),
    row(
      4,
      label('B4', 'Edit D to model quantities. F and I are estimates. J–L preserve saved figures.'),
      60,
    ),
    row(
      5,
      label(
        'B5',
        posted
          ? '¹ Outstanding before issue. J–L are recorded quantities.'
          : content.evidence === 'posted'
            ? '¹ Remaining after earlier issues.'
            : '¹ Provisional order requirement. Posted delivery history unavailable.',
      ),
      45,
    ),
    row(
      6,
      columns.map((title, i) => label(String.fromCharCode(65 + i) + '6', title, 2)).join(''),
      40,
    ),
  ];
  content.lines.forEach((l, i) => {
    const r = 7 + i;
    const tracking = [...l.serials, ...l.batches.map((b) => b.batch + ' × ' + b.quantity)].join(
      ', ',
    );
    if (tracking.length > 32767) throw new RangeError();
    rows.push(
      row(
        r,
        label('A' + r, l.sku) +
          label('B' + r, l.name) +
          label('C' + r, l.unit) +
          numeric('D' + r, l.planned) +
          numeric('E' + r, l.factor) +
          formula('F' + r, 'D' + r + '*E' + r, 3) +
          label('G' + r, l.baseUnit) +
          numeric('H' + r, l.outstanding) +
          formula('I' + r, 'H' + r + '-F' + r, 3) +
          numeric('J' + r, l.planned) +
          numeric('K' + r, l.plannedBase) +
          numeric('L' + r, l.remaining) +
          label('M' + r, tracking) +
          (posted
            ? label('N' + r, note.movements.find((m) => m.line === l.line)?.reference ?? '')
            : ''),
        60,
      ),
    );
  });
  return singleSheet(
    rows,
    [22, 42, 25, 16, 16, 20, 15, 20, 18, 18, 18, 19, 44, ...(posted ? [27] : [])],
    posted ? 'Posted delivery' : 'Delivery draft',
  );
}
