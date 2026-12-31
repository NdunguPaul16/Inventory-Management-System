import mongoose from 'mongoose';

// Compare existing documents as well as detecting newly created downstream collections.
// Keep the order, its revision, sequence, access and audit records outside this comparison.
export async function downstreamState() {
  const db = mongoose.connection.db!;
  const names = [
    'stock_movements',
    'stock_balances',
    'cost_layers',
    'posting_requests',
    'serial_numbers',
    'stock_action_requests',
    'stock_counts',
    'goods_received_notes',
    'supplier_invoices',
    'invoices',
    'payments',
    'supplier_payments',
    'payment_allocations',
    'receipts',
    'financial_events',
    'journal_entries',
  ];
  const existing = await db.listCollections({ name: { $in: names } }, { nameOnly: true }).toArray();
  return Promise.all(
    existing
      .map((c) => c.name)
      .sort()
      .map(async (name) => ({
        name,
        records: await db.collection(name).find().sort({ _id: 1 }).toArray(),
      })),
  );
}
