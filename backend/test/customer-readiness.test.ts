import { it, expect } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createTestApp, fixtureAccessToken } from './helpers.js';
import { Role } from '../src/modules/roles/model.js';
import { User } from '../src/modules/users/model.js';
import { Counter } from '../src/modules/counters/model.js';
import {
  customerCollection,
  customerIndexes,
  customerValidator,
} from '../src/modules/customers/model.js';

it('requires the approved customer layout before admitting requests and never initializes it', async () => {
  const app = createTestApp();
  const role = await Role.create({
    name: randomUUID(),
    permissions: ['customers.read', 'customers.create'],
  });
  const actor = await User.create({
    name: 'Fixture',
    email: randomUUID() + '@example.test',
    passwordHash: 'unused',
    roleIds: [role._id],
  });
  const header = 'Bearer ' + (await fixtureAccessToken(actor._id));
  const create = () =>
    request(app)
      .post('/api/v1/customers')
      .set('Authorization', header)
      .send({ name: 'Fixture operator', type: 'individual', requestId: randomUUID() });
  const search = () =>
    request(app).post('/api/v1/customers/search').set('Authorization', header).send({});
  const db = mongoose.connection.db!;
  await create().expect(503);
  await search().expect(503);
  expect(await db.listCollections({ name: 'customers' }).hasNext()).toBe(false);
  await db.createCollection('customers', { validator: customerValidator });
  await create().expect(503);
  await customerCollection().createIndexes(
    customerIndexes.map((spec) =>
      spec.name === 'customer_number' ? { ...spec, unique: false } : spec,
    ),
  );
  await create().expect(503);
  expect(await customerCollection().countDocuments()).toBe(0);
  expect(await Counter.countDocuments({ prefix: 'CUS' })).toBe(0);
});
