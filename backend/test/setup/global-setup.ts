import { randomBytes } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    mongoUri: string;
    operatingUsers: Record<'standard' | 'compact', { database: string; pwd: string }>;
  }
}

/**
 * Starts one single-node replica set for the whole run. It must be a replica set,
 * not a standalone mongod: multi-document transactions require one.
 */
export default async function setup(project: TestProject) {
  const profile = () => ({
    database: 'test_' + randomBytes(4).toString('hex'),
    pwd: randomBytes(32).toString('hex'),
  });
  const operatingUsers = { standard: profile(), compact: profile() };
  const { endpoint, stop } = await isolatedReplica(Object.values(operatingUsers));
  project.provide('operatingUsers', operatingUsers);
  project.provide('mongoUri', endpoint.href);
  return stop;
}

export async function isolatedReplica(profiles: { database: string; pwd: string }[] = []) {
  const secret = () => randomBytes(32).toString('hex');
  const password = secret();
  const replSet = await MongoMemoryReplSet.create({
    replSet: {
      count: 1,
      storageEngine: 'wiredTiger',
      ip: '127.0.0.1',
      auth: {
        enable: true,
        customRootPwd: secret(),
        keyfileContent: secret(),
        extraUsers: [
          ...profiles.map(({ database, pwd }) => ({
            database,
            pwd,
            createUser: 'trial_operator',
            roles: [{ role: 'readWrite', db: database }],
          })),
          {
            database: 'admin',
            createUser: 'fixture_runner',
            pwd: password,
            roles: [
              { role: 'readWriteAnyDatabase', db: 'admin' },
              { role: 'dbAdminAnyDatabase', db: 'admin' },
            ],
          },
        ],
      },
    },
    // The first mongod start can be slow (binary download, antivirus scan on Windows).
    instanceOpts: [{ launchTimeout: 60_000 }],
  });
  // This runner owns only the random databases in the temporary process, including teardown.
  const endpoint = new URL(replSet.getUri());
  if (
    endpoint.hostname !== '127.0.0.1' ||
    !Number(endpoint.port) ||
    ['27017', '27018'].includes(endpoint.port)
  ) {
    await replSet.stop();
    throw new Error('Unexpected test replica endpoint');
  }
  endpoint.username = 'fixture_runner';
  endpoint.password = password;
  endpoint.searchParams.set('authSource', 'admin');
  return {
    endpoint,
    stop: async () => {
      await replSet.stop();
    },
  };
}
