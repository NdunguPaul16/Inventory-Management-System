import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFile, lstat, realpath } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import mongoose, { type mongo } from 'mongoose';
import { z } from '@ims/shared';
import { openingDigest } from '../inventory/opening-sheet.js';
import { inspectReceiving } from '../receiving/storage.js';
import {
  charter,
  ensure,
  installed,
  sitesFor,
  validateDirectory,
  type OperationalTrust,
  type Verification,
} from './policy.js';

// Pins are independent of the signed package. There are no bundled trust anchors.
const key = z.string().length(60);
const signature = z.string().length(88);
const claim = z.strictObject({
  purpose: z.literal('inventory.operations.v1'),
  database: z.string().min(1).max(63),
  replica: z.string().min(1).max(128),
  account: z.string().min(1).max(128),
  collection: z.string().regex(/^[0-9a-f]{32}$/),
  kind: z.enum(['commission', 'recover', 'transition']),
  mandate: charter.omit({ reference: true }),
  coordinator: key,
  accessReviewer: key,
});
const envelope = z.strictObject({
  claim,
  signature,
  countersignature: signature,
  sheet: z.unknown().optional(),
});
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export const signingText = (value: unknown) => JSON.stringify(claim.parse(value));
function bytes(s: string, length: number) {
  const buf = Buffer.from(s, 'base64');
  ensure(buf.length === length && buf.toString('base64') === s);
  return buf;
}
function publicKey(value: string) {
  const k = createPublicKey({ key: bytes(value, 44), format: 'der', type: 'spki' });
  ensure(
    k.asymmetricKeyType === 'ed25519' &&
      k.export({ type: 'spki', format: 'der' }).toString('base64') === value,
  );
  return k;
}
function valid(text: string, pin: string, sig: string) {
  return verify(null, Buffer.from(text), publicKey(pin), bytes(sig, 64));
}

// An opaque UUID-shaped commitment binds the policy and its audit snapshot to
// this specific signed payload, including both approval keys and the target.
function reference(text: string) {
  const h = hash(text);
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    '4' + h.slice(13, 16),
    '8' + h.slice(17, 20),
    h.slice(20, 32),
  ].join('-');
}

export class FactorRequired extends Error {
  constructor(readonly challenge: string) {
    super('Verify the exact decision on the independent device.');
  }
}
export const proofSchema = z.strictObject({
  issuedAt: z.number().int().safe().positive(),
  signature,
});
export type Proof = z.infer<typeof proofSchema>;
export async function readMandate() {
  const {
    INVENTORY_OPERATIONS_FILE: path,
    INVENTORY_SIGNER_KEY: issuer,
    INVENTORY_WITNESS_KEY: witness,
  } = process.env;
  if ([path, issuer, witness].every((v) => v === undefined)) return null;
  ensure(path && isAbsolute(path) && issuer && witness && process.env.NODE_ENV !== 'production');
  const root = await realpath(fileURLToPath(new URL('../../../../', import.meta.url)));
  const entry = await lstat(path);
  const outside = relative(root, await realpath(path));
  ensure(
    (outside.startsWith('..' + sep) || isAbsolute(outside)) &&
      entry.isFile() &&
      entry.nlink === 1 &&
      entry.size < 524288,
  );
  const pack = envelope.parse(JSON.parse(await readFile(path, 'utf8')));
  const c = pack.claim;
  const text = signingText(c);
  const pins = [issuer, witness, c.coordinator, c.accessReviewer];
  pins.forEach(publicKey);
  ensure(
    new Set(pins).size === 4 &&
      valid(text, issuer, pack.signature) &&
      valid(text, witness, pack.countersignature),
  );
  const input = charter.parse({ ...c.mandate, reference: reference(text) });
  ensure(
    input.operations &&
      Date.parse(input.verifiedAt) <= Date.now() &&
      Date.parse(input.until) > Date.now(),
  );
  ensure(
    input.openingDigest
      ? openingDigest(pack.sheet) === input.openingDigest
      : pack.sheet === undefined,
  );
  async function target(db: mongo.Db) {
    ensure(
      db === mongoose.connection.db &&
        db.databaseName === c.database &&
        db.client.options.credentials?.username &&
        db.client.options.hosts.length === 1 &&
        db.client.options.hosts[0]?.host === '127.0.0.1',
    );
    const hello = await db.command({ hello: 1 });
    const { authInfo } = await db.command({ connectionStatus: 1 });
    const port = mongoose.connection.port;
    ensure(
      hello.isWritablePrimary === true &&
        hello.setName === c.replica &&
        hello.hosts?.length === 1 &&
        !hello.passives?.length &&
        !hello.arbiters?.length &&
        ['localhost:' + port, '127.0.0.1:' + port].includes(hello.hosts[0]) &&
        authInfo.authenticatedUsers?.length === 1 &&
        authInfo.authenticatedUsers[0].user === c.account,
    );
    ensure(
      port &&
        authInfo.authenticatedUsers[0].db === c.database &&
        isDeepStrictEqual(authInfo.authenticatedUserRoles, [{ role: 'readWrite', db: c.database }]),
    );
    const found = await db
      .listCollections({ name: 'purchase_authorities' }, { nameOnly: false })
      .next();
    ensure(
      found?.info?.uuid &&
        Buffer.from(found.info.uuid.buffer).toString('hex') === c.collection &&
        (await inspectReceiving(db)) === 'ready',
    );
  }
  function forDecision(proof?: Proof): Verification['secondFactor'] {
    return async ({ userId, sessionId, version, command }) => {
      const m = input.members.find((member) => member.account === userId);
      ensure(m && (m.duty === 'coordinator' || m.duty === 'accessReviewer'));
      const issuedAt = proof?.issuedAt ?? Date.now();
      const age = Date.now() - issuedAt;
      ensure(age >= 0 && age < 60000 && Date.now() < Date.parse(input.until));
      const challenge = JSON.stringify({
        purpose: 'inventory.decision.v1',
        reference: input.reference,
        person: m.person,
        userId,
        session: hash(sessionId),
        version,
        command,
        issuedAt,
      });
      if (!proof) throw new FactorRequired(challenge);
      return valid(challenge, c[m.duty], proof.signature);
    };
  }
  const operations: OperationalTrust = {
    reference: input.reference,
    openingSheet: pack.sheet,
    forDecision,
    secondFactor: forDecision(),
  };
  return { kind: c.kind, input, target, operations };
}

// Startup never prepares or activates a policy. Missing configuration cannot
// silently give a commissioned employee their unrestricted underlying role.
export async function verifyRuntime(
  db: mongo.Db,
  handoff: Awaited<ReturnType<typeof readMandate>>,
) {
  const p = await installed();
  if (!handoff) {
    ensure(!p?.charter.operations);
    return;
  }
  await handoff.target(db);
  ensure(p && isDeepStrictEqual(p.charter, handoff.input));
  await validateDirectory(p);
  await sitesFor(p);
}
