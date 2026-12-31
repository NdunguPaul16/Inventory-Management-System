import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { expect, vi, inject } from 'vitest';
import { connectDb } from '../src/config/db.js';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prepareSigned } from '../src/modules/purchases/commissioning.js';
import { installed } from '../src/modules/purchases/policy.js';
import {
  readMandate,
  signingText,
  verifyRuntime,
} from '../src/modules/purchases/operating-proof.js';
import { fixture } from './operational-fixture.js';
import { disposable } from './receiving-fixture.js';

const device = () => {
  const pair = generateKeyPairSync('ed25519');
  return {
    pin: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    sign: (text: string) => sign(null, Buffer.from(text), pair.privateKey).toString('base64'),
  };
};
export async function verifyDecisions(mode: 'compact' | 'standard') {
  const dir = await mkdtemp(join(tmpdir(), 'ims-operating-'));
  const path = join(dir, 'proof.json');
  const issuer = device(),
    witness = device(),
    propose = device(),
    review = device();
  const original = mongoose.connection.db!;
  disposable(original);
  const { database, pwd } = inject('operatingUsers')[mode];
  const uri = inject('mongoUri');
  const restricted = new URL(uri);
  restricted.username = 'trial_operator';
  restricted.password = pwd;
  restricted.searchParams.set('authSource', database);
  const connect = async (target: string, dbName: string) => {
    await mongoose.disconnect();
    await connectDb(target, { dbName, autoCreate: false, autoIndex: false });
    return mongoose.connection.db!;
  };
  try {
    const db = await connect(uri, database);
    disposable(db);
    for (const model of Object.values(mongoose.models)) {
      await model.createCollection();
      await model.createIndexes();
    }
    vi.stubEnv('INVENTORY_OPERATIONS_FILE', path);
    vi.stubEnv('INVENTORY_SIGNER_KEY', issuer.pin);
    vi.stubEnv('INVENTORY_WITNESS_KEY', witness.pin);
    const actors = await fixture(mode, async (data, sheet) => {
      vi.stubEnv('NODE_ENV', 'development');
      const entry = await db
        .listCollections({ name: 'purchase_authorities' }, { nameOnly: false })
        .next();
      const { reference, ...mandate } = data;
      if (!entry?.info?.uuid) throw new Error('Missing collection identity');
      const claim = {
        purpose: 'inventory.operations.v1',
        database: db.databaseName,
        replica: (await db.command({ hello: 1 })).setName,
        account: 'trial_operator',
        collection: Buffer.from(entry.info.uuid.buffer).toString('hex'),
        kind: 'commission',
        mandate,
        coordinator: propose.pin,
        accessReviewer: review.pin,
      };
      const pack = (input: typeof claim) => {
        const text = signingText(input);
        return {
          claim: input,
          sheet,
          signature: issuer.sign(text),
          countersignature: witness.sign(text),
        };
      };
      const save = (value: unknown) => writeFile(path, JSON.stringify(value), { mode: 0o600 });
      const good = pack(claim);
      await save({ ...good, countersignature: good.signature });
      await expect(readMandate()).rejects.toThrow();
      await save({ ...good, claim: { ...claim, mandate: { ...mandate, sites: [] } } });
      await expect(readMandate()).rejects.toThrow();
      await save({ ...good, sheet: { ...(sheet as object), reference: 'OTHER' } });
      await expect(readMandate()).rejects.toThrow();
      await save(pack({ ...claim, coordinator: review.pin }));
      await expect(readMandate()).rejects.toThrow();
      await save(pack({ ...claim, account: 'fixture_runner' }));
      await expect((await readMandate())!.target(db)).rejects.toThrow();
      const scoped = await connect(restricted.href, database);
      await save(pack({ ...claim, collection: '0'.repeat(32) }));
      await expect((await readMandate())!.target(scoped)).rejects.toThrow();
      await save(good);
      const signed = (await readMandate())!;
      await expect(verifyRuntime(scoped, signed)).rejects.toThrow();
      await expect(prepareSigned(reference)).rejects.toThrow();
      expect(await installed()).toBeNull();
      expect(await prepareSigned(signed.input.reference)).toEqual({
        state: 'prepared',
        version: 1,
      });
      await expect(prepareSigned(signed.input.reference)).rejects.toThrow();
      await expect(verifyRuntime(scoped, null)).rejects.toThrow();
      await verifyRuntime(scoped, (await readMandate())!);
      return signed.operations;
    });
    const {
      options,
      clerk,
      admin,
      get,
      author,
      control,
      buyer,
      reviewer,
      proposal,
      receiver,
      inspector,
      a,
      manager,
      sheet,
    } = actors;
    const api = createApp(options);
    const board = '/purchase-orders/responsibilities',
      grants = '/purchase-orders/enrollment';
    const submit = (token: string, endpoint: string, body: object) =>
      request(api)
        .post('/api/v1' + endpoint)
        .set('Authorization', token)
        .send(body);
    const coordinator = await author.login(api),
      independent = await control.login(api);
    const challenge = async (
      token: string,
      path: string,
      body: object,
      key: ReturnType<typeof device>,
    ) => {
      const r = await submit(token, path, body).expect(403);
      const text = r.body.error.details.challenge;
      const parsed = JSON.parse(text);
      expect(parsed.command).toEqual(body);
      expect(text).not.toContain(token);
      return { issuedAt: parsed.issuedAt, signature: key.sign(text) };
    };
    await submit(await admin.login(api), board, proposal).expect(403);
    await get(await clerk.login(api), '/inventory/balances', api).expect(403);
    const proof = await challenge(coordinator, board, proposal, propose);
    await submit(coordinator, board, {
      command: { ...proposal, warehouse: actors.b },
      proof,
    }).expect(403);
    await submit(await author.login(api), board, { command: proposal, proof }).expect(403);
    // Sign genuinely old evidence without changing MongoDB's process clock.
    const fresh = (await submit(coordinator, board, proposal).expect(403)).body.error.details
      .challenge;
    for (const issuedAt of [Date.now() - 60001, Date.now() + 60000]) {
      const signature = propose.sign(JSON.stringify({ ...JSON.parse(fresh), issuedAt }));
      await submit(coordinator, board, {
        command: proposal,
        proof: { issuedAt, signature },
      }).expect(403);
    }
    expect((await installed())?.version).toBe(1);
    await submit(coordinator, board, { command: proposal, proof }).expect(200);
    await submit(coordinator, board, { command: proposal, proof }).expect(409);
    const approve = { action: 'approve', version: 2 };
    const wrong = await challenge(independent, board, approve, propose);
    await submit(independent, board, { command: approve, proof: wrong }).expect(403);
    await submit(independent, board, {
      command: approve,
      proof: await challenge(independent, board, approve, review),
    }).expect(200);
    for (const who of [buyer, reviewer]) {
      const target = { userId: who.account, policyVersion: 3 };
      const requestAccess = {
        ...target,
        action: 'request',
        duty: who === buyer ? 'Buyer' : 'Independent Reviewer',
        version: 0,
        warehouseId: a,
      };
      const grant = { ...target, action: 'approve', version: 1 };
      await submit(coordinator, grants, {
        command: requestAccess,
        proof: await challenge(coordinator, grants, requestAccess, propose),
      }).expect(200);
      await submit(independent, grants, {
        command: grant,
        proof: await challenge(independent, grants, grant, review),
      }).expect(200);
      await get(await who.login(api), '/purchase-orders/access', api).expect(200);
    }
    for (const who of [receiver, inspector])
      await get(await who.login(api), '/goods-received-notes/access', api).expect(200);
    const worker = await clerk.login(api);
    await get(worker, '/inventory/balances', api).expect(200);
    const catalogue = await actors.registrar.login(api);
    await submit(catalogue, '/suppliers', {
      name: 'Fictional supplies',
      supportedCurrencies: ['KES'],
    }).expect(201);
    await submit(catalogue, '/inventory/items', {
      type: 'TRADING_GOOD',
      name: 'Fictional bolt',
      sku: 'BOLT',
      baseUnit: 'PCS',
    }).expect(201);
    await submit(catalogue, '/inventory/locations', {
      name: 'Other',
      code: 'OTHER',
      type: 'WAREHOUSE',
    }).expect(403);
    await submit(catalogue, '/inventory/opening-stock', {}).expect(403);
    await submit(catalogue, board, { action: 'approve', version: 3 }).expect(403);
    await submit(worker, '/suppliers', {
      name: 'Not allowed',
      supportedCurrencies: ['KES'],
    }).expect(403);
    if (process.env.IMS_OPERATING_BROWSER === '1' && mode === 'compact') {
      const checker = await manager.login(api);
      const input = {
        locationId: a,
        itemId: sheet.lines[0]!.itemId,
        quantity: '4',
        unitCost: 805,
        sourceDoc: { type: 'PILOT', number: 'OPEN', id: randomUUID() },
      };
      const id = (await submit(worker, '/inventory/opening-stock', input).expect(201)).body.data.id;
      await submit(checker, '/inventory/requests/' + id + '/approve', {}).expect(200);
      await submit(checker, '/inventory/requests/' + id + '/post', {}).expect(201);
      const { walk } = await import('./operating-browser.js');
      await walk(api, actors);
    }
    await submit(independent, board, { action: 'suspend', version: 3 }).expect(200);
    await get(catalogue, '/suppliers', api).expect(401);
    expect([401, 403]).toContain((await get(worker, '/inventory/balances', api)).status);
  } finally {
    vi.unstubAllEnvs();
    const runner = await connect(uri, database);
    disposable(runner);
    expect(runner.databaseName).toBe(database);
    await runner.dropDatabase();
    await connect(uri, original.databaseName);
    await unlink(path).catch(() => undefined);
    await rmdir(dir);
  }
}
