import { connectDb, disconnectDb } from '../config/db.js';
import { loadEnvFile, parseEnv } from '../config/env.js';
import { reconcileWithScanCounts } from '../modules/inventory/engine/service.js';

/** Read-only job entry point for an external nightly scheduler. */
async function main(): Promise<void> {
  let connected = false;
  try {
    loadEnvFile();
    const env = parseEnv(process.env);
    if (!env.MONGODB_URI || !process.env.MONGODB_DB_NAME) {
      throw new Error('Database configuration is incomplete');
    }

    const start = performance.now();
    const client = await connectDb(env.MONGODB_URI, {
      dbName: env.MONGODB_DB_NAME,
      autoIndex: false,
      autoCreate: false,
    });
    connected = true;
    const required = ['stock_balances', 'cost_layers', 'stock_movements'];
    const db = client.connection.db!;
    const present = await db
      .listCollections({ name: { $in: required }, type: 'collection' }, { nameOnly: true })
      .toArray();
    if (present.length !== required.length) throw new Error('Missing ledger storage');
    const { result, scanned } = await reconcileWithScanCounts();
    process.stdout.write(
      `Stock reconciliation ${new Date().toISOString()}: checked=${result.checked}, differences=${result.differences.length}, balances=${scanned.balances}, layers=${scanned.layers}, movements=${scanned.movements}, elapsedMs=${Math.round(performance.now() - start)}\n`,
    );
    if (result.differences.length > 0) process.exitCode = 2;
  } catch {
    process.stderr.write('Stock reconciliation failed; no stock records were changed.\n');
    process.exitCode = 1;
  } finally {
    if (connected) {
      await disconnectDb().catch(() => {
        process.stderr.write('Stock reconciliation could not close the database connection.\n');
        process.exitCode = 1;
      });
    }
  }
}

void main();
