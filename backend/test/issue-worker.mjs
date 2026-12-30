// Compete with the parent application through the real authenticated HTTP stack.
// The short-lived test connection and session arrive only over the private IPC pipe.
import process from 'node:process';
import { URL } from 'node:url';
import mongoose from 'mongoose';
import request from 'supertest';
import { createTestApp } from './helpers.ts';
import { connectDb } from '../src/config/db.ts';
import { AuditLog } from '../src/modules/audit/model.ts';

if (process.send && process.env.NODE_ENV === 'test') {
  process.once(
    'message',
    async ({ uri, dbName, people, sites, actor, path, body, now, commercial }) => {
      try {
        const endpoint = new URL(uri);
        if (
          endpoint.hostname !== '127.0.0.1' ||
          !Number(endpoint.port) ||
          ['27017', '27018'].includes(endpoint.port) ||
          endpoint.username !== 'fixture_runner' ||
          !/^test_[a-f0-9]{8}$/.test(dbName)
        )
          throw new Error();
        await connectDb(uri, { dbName, autoIndex: false, autoCreate: false });
        if (commercial?.shutdownBeforeCommit && body.action === 'trialIssue') {
          // Exercise a controlled host shutdown after both inserts, before
          // commit. Abort this child's disposable transaction and close IPC.
          const create = AuditLog.create.bind(AuditLog);
          AuditLog.create = async (records, options) => {
            const result = await create(records, options);
            if (
              records[0].action === 'invoice-document.trialIssue' &&
              options.session.inTransaction()
            ) {
              await options.session.abortTransaction();
              await mongoose.disconnect();
              process.exit(17);
            }
            return result;
          };
        }
        const app = createTestApp(undefined, (id) => sites[id], {
          db: mongoose.connection.db,
          identify: (id) => people[id],
          clearForCorrection: () => true,
          policy: () => ({ version: 1, floorBps: 0 }),
          now: () => new Date(now),
          tax: () => commercial?.tax,
          ...(commercial && {
            invoiceCustomers: () => [commercial.customerId],
            invoiceHistory: (id) => (id === commercial.orderId ? commercial.history : undefined),
            invoiceSupply: (id) => (id === commercial.orderId ? commercial.supply : undefined),
            documentParties: (id) => (id === commercial.orderId ? commercial.parties : undefined),
          }),
        });
        process.send('ready');
        await new Promise((resolve) => process.once('message', resolve));
        const response = await request(app).post(path).set('Authorization', actor).send(body);
        process.send(response.status);
      } catch {
        process.send('failed');
      } finally {
        await mongoose.disconnect();
        if (process.connected) process.disconnect();
      }
    },
  );
}
