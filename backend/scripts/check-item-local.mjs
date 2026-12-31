// Private operator diagnostic. No application startup, schema initialization or history writes.
import mongoose from 'mongoose';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { terminalPrompt } from './check-local.mjs';
import { connectLocal, validateTarget } from './diagnose-local.mjs';
import { guard, safeReason } from './local-diagnostics.mjs';

export async function inspectItem(db, sku) {
  guard(
    typeof sku === 'string' && sku.trim() && sku.trim().length <= 80,
    'SKU_INPUT — enter one SKU.',
  );
  const item = await db
    .collection('items')
    .findOne(
      { sku: sku.trim().toUpperCase() },
      { projection: { _id: 1, isActive: 1, unitConversions: 1 } },
    );
  guard(item, 'ITEM_MISSING — check the SKU privately. Do not create another item.');
  const itemId = item._id;
  const events = await db.collection('audit_logs').countDocuments({
    entityId: String(itemId),
    action: 'item.create',
    entityType: 'item',
  });
  guard(events === 1, 'ITEM_AUDIT — expected exactly one linked item creation. Review privately.');
  return {
    active: item.isActive === true,
    conversionRows: item.unitConversions?.length ?? 0,
    movements: await db.collection('stock_movements').countDocuments({ itemId }),
    balances: await db.collection('stock_balances').countDocuments({ itemId }),
    layers: await db.collection('cost_layers').countDocuments({ itemId }),
  };
}

async function main() {
  try {
    await connectLocal();
    const db = mongoose.connection.db;
    await validateTarget(db);
    const result = await inspectItem(db, await terminalPrompt('Item SKU (hidden): '));
    process.stdout.write('PASS linked item.create / item ' + JSON.stringify(result) + '\n');
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    process.stderr.write('STOP ' + safeReason(error) + '\n');
    process.exitCode = 1;
  });
