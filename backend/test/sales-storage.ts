import mongoose from 'mongoose';
import { disposable } from './receiving-fixture.js';
import { orderIndexes, orderTable, orderValidator } from '../src/modules/sales/order-store.js';
import { noteTable, noteIndexes, noteValidator } from '../src/modules/sales/delivery-store.js';
import { issueTable, issueIndexes, issueValidator } from '../src/modules/sales/issue-store.js';
import {
  customerCollection,
  customerIndexes,
  customerValidator,
} from '../src/modules/customers/model.js';
import { draftCollection, draftIndexes, pricedDraftValidator } from '../src/modules/sales/model.js';
import {
  pricingCollection,
  pricingIndexes,
  pricingValidator,
} from '../src/modules/pricing/model.js';
export async function provisionSales() {
  const db = mongoose.connection.db!;
  disposable(db);
  await db
    .collection<{ _id: string; sequence: number }>('sales_review_events')
    .insertOne({ _id: 'trial', sequence: 0 });
  await db.createCollection('sales_orders', { validator: orderValidator });
  await orderTable(db).createIndexes(orderIndexes);
  await db.createCollection('delivery_draft_revisions', { validator: noteValidator });
  await noteTable(db).createIndexes(noteIndexes);
  await db.createCollection('posted_deliveries', { validator: issueValidator });
  await issueTable(db).createIndexes(issueIndexes);
  await db.createCollection('customers', { validator: customerValidator });
  await customerCollection().createIndexes(customerIndexes);
  await db.createCollection(draftCollection().collectionName, { validator: pricedDraftValidator });
  await draftCollection().createIndexes(draftIndexes);
  await db.createCollection(pricingCollection().collectionName, { validator: pricingValidator });
  await pricingCollection().createIndexes(pricingIndexes);
}
