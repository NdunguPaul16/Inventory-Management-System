import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, inject } from 'vitest';
import { connectDb } from '../../src/config/db.js';

// Each test file gets its own database on the shared replica set.
const dbName = `test_${randomUUID().slice(0, 8)}`;

beforeAll(async () => {
  const uri = inject('mongoUri');
  const endpoint = new URL(uri);
  if (
    process.env.NODE_ENV !== 'test' ||
    endpoint.hostname !== '127.0.0.1' ||
    !Number(endpoint.port) ||
    ['27017', '27018'].includes(endpoint.port) ||
    endpoint.username !== 'fixture_runner'
  ) {
    throw new Error('Expected an isolated authenticated test process');
  }
  await connectDb(uri, { dbName });
  checkedDatabase();
  // Connecting releases the models' automatic collection and index creation.
  // Wait for that work before a short suite can reach dropDatabase().
  await Promise.all(Object.values(mongoose.connection.models).map((model) => model.init()));
});

function checkedDatabase() {
  const db = mongoose.connection.db;
  const expected = new URL(inject('mongoUri'));
  if (
    !db ||
    db.databaseName !== dbName ||
    mongoose.connection.host !== expected.hostname ||
    mongoose.connection.port !== Number(expected.port) ||
    db.client.options.credentials?.username !== 'fixture_runner'
  ) {
    throw new Error('Unexpected test database or connection');
  }
  return db;
}

afterAll(async () => {
  try {
    if (mongoose.connection.readyState === 1) {
      const db = checkedDatabase();
      await mongoose.connection.dropDatabase();
      if (await db.listCollections({}, { nameOnly: true }).hasNext())
        throw new Error('Test database teardown incomplete');
    }
  } finally {
    await mongoose.disconnect();
  }
});
