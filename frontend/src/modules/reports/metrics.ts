import {
  currentReports,
  kesText,
  type ReportKind,
  type ReportQuery,
  type TradingReport,
} from '@ims/shared';

export const groups: Record<string, ReportKind[]> = {
  Inventory: ['stock', 'low', 'catalogue', 'movements'],
  Purchasing: ['purchases', 'receipts'],
  Sales: ['sales', 'orders', 'deliveries', 'corrections'],
  Returns: ['returns', 'custody'],
  'Financial reports': ['valuation', 'costs', 'margin'],
};
export const tasks: Partial<Record<ReportKind, string>> = {
  low: 'Check shortages',
  purchases: 'Awaiting supply',
  sales: 'Awaiting delivery',
  custody: 'Review held goods',
};
export const guidance: Record<ReportKind, string> = {
  stock: 'Available = on hand less reserved. Held returns stay separate.',
  low: 'Active items at or below reorder level, using available stock. Check items without a site balance separately.',
  catalogue: 'Active catalogue items with no balance here. No stocking requirement is assumed.',
  movements: 'By posting date. In and out are separate. Current catalogue labels.',
  purchases:
    'By approval date. Current progress uses posted receipts less reversals. Amounts are approved commitments.',
  receipts: 'By original posting date. Reversed receipts shown separately. Values exclude tax.',
  sales:
    'By confirmation date. Completed means issued less corrections. Returns do not reopen orders.',
  orders:
    'By confirmation date. Your orders only. Order amounts do not establish revenue, invoices or payments.',
  deliveries: 'By issue date. Original quantities before corrections or returns.',
  corrections: 'By correction date. Pre-dispatch corrections restore stock and reopen quantities.',
  returns:
    'Latest state per claim, by last change. Physical returns do not issue credit notes or refunds.',
  custody:
    'Held = received less restocked, including uninspected and damaged goods. Excluded from saleable stock.',
  valuation:
    'Remaining layers by acquisition or restoration date, reconciled to current balances and movements.',
  costs: 'By posting date. Original FIFO issue and restoration values are shown separately.',
  margin:
    'Provisional only. Fully delivered, tax-assessed lines from your orders excluding return claims. Profit = order value excluding tax less net issued FIFO cost. Margin = profit ÷ order value excluding tax.',
};
export function kes(value: number) {
  return 'KES ' + (value < 0 ? '-' : '') + kesText(Math.abs(value));
}
const clock = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'medium',
  timeZone: 'Africa/Nairobi',
});
export const localTime = (at: string) => clock.format(new Date(at)) + ' EAT';
export const range = (q: ReportQuery) =>
  currentReports.includes(q.kind)
    ? 'Current position'
    : (q.from || 'First record') + ' to ' + (q.to || 'Latest') + ' · Nairobi dates';
export const filters = (q: ReportQuery) =>
  [
    q.search && 'Search ' + q.search,
    q.item && 'Item ' + q.item,
    q.party && 'Party ' + q.party,
    q.status && 'Status ' + q.status,
    q.outstanding && 'Outstanding only',
  ]
    .filter(Boolean)
    .join(' · ') || 'All matching lines';
export const scope = (r: TradingReport) =>
  (r.scope === 'filtered' ? 'Full filtered report' : 'Page ' + r.page) +
  ' · ' +
  r.shown.count +
  ' of ' +
  r.total.count +
  ' rows';
