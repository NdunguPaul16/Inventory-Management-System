import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import {
  accessControls,
  purchasingDuties,
  poPermissions,
  receiptPermissions as grn,
  pricingDay,
} from '@ims/shared';
import { validateTarget } from './diagnose-local.mjs';
import { prepareSigned } from '../src/modules/purchases/commissioning.ts';
import {
  readMandate,
  signingText,
  verifyRuntime,
} from '../src/modules/purchases/operating-proof.ts';
import { openingDigest } from '../src/modules/inventory/opening-sheet.ts';
import { User } from '../src/modules/users/model.ts';
import { Role } from '../src/modules/roles/model.ts';
import { hashPassword } from '../src/modules/users/service.ts';
import { Item } from '../src/modules/inventory/items/model.ts';
import { Location } from '../src/modules/inventory/locations/model.ts';

const device = () => {
  const pair = generateKeyPairSync('ed25519');
  return {
    pin: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    sign: (text) => sign(null, Buffer.from(text), pair.privateKey).toString('base64'),
  };
};
const iso = (ms) => new Date(Date.now() + ms).toISOString();
const stock = (...keys) => keys.map((k) => 'inventory.' + k);

export async function prepareDemo(db, owner, exercise) {
  assert.equal(db.databaseName, 'test_ims_preinit_source');
  await validateTarget(db);
  assert.equal(await readMandate(), null);
  const warehouse = async (code) =>
    String((await Location.create({ code, name: 'Sample ' + code, type: 'WAREHOUSE' }))._id);
  const a = await warehouse('MAIN'),
    b = await warehouse('BRANCH');
  const conversions = [{ unit: 'BOX', baseQuantity: '10' }];
  const itemId = String(
    (
      await Item.create({
        sku: 'LATCH',
        name: 'Fictional latch',
        type: 'TRADING_GOOD',
        baseUnit: 'PCS',
        unitConversions: conversions,
        preferredPurchaseUnit: 'BOX',
        allowFractionalPacks: true,
      })
    )._id,
  );
  const day = pricingDay(new Date());
  const sheet = {
    reference: 'OPEN',
    site: a,
    day,
    cutoff: day + 'T21:00:00.000Z',
    lines: [
      {
        itemId,
        sku: 'LATCH',
        unit: 'PCS',
        conversions,
        quantity: '4',
        kes: '8.05',
        totalCents: 3220,
      },
    ],
  };
  const [A, B, C, D] = Array.from({ length: 4 }, () => randomUUID());
  const credentials = {};
  const copies = [poPermissions.audit, poPermissions.export];
  async function member(duty, person, permissions, sites, system) {
    const role = system
      ? await Role.findOne({ name: system, isSystem: true }).orFail()
      : await Role.create({ name: 'Demo ' + duty, isSystem: false, permissions });
    const extra =
      duty === 'stockReviewer'
        ? await Role.create({
            name: 'Demo cost',
            isSystem: false,
            permissions: stock('costs.read'),
          })
        : null;
    const { email, password } =
      duty === 'admin' ? owner : { email: randomUUID() + '@example.test', password: randomUUID() };
    credentials[duty] = { email, password };
    const user =
      duty === 'admin'
        ? await User.findOne({ email }).orFail()
        : await User.create({
            name: 'Demo ' + duty,
            email,
            passwordHash: await hashPassword(password),
            roleIds: [role._id, ...(extra ? [extra._id] : [])],
          });
    return {
      duty,
      person,
      account: String(user._id),
      role: String(role._id),
      ...(extra ? { costRole: String(extra._id) } : {}),
      ...(sites ? { permissions, sites } : {}),
    };
  }
  const sites = [a, b];
  const members = [
    await member('admin', A, ['*'], undefined, 'Admin'),
    await member('coordinator', A, [accessControls.request]),
    await member('accessReviewer', B, [accessControls.review]),
    await member('buyer', C, [...purchasingDuties.Buyer]),
    await member('orderReviewer', D, [...purchasingDuties['Independent Reviewer'], ...copies]),
  ];
  const operations = [
    await member(
      'clerk',
      C,
      stock(
        'opening.request',
        'adjustments.request',
        'transfers.post',
        'counts.freeze',
        'counts.enter',
        'balances.read',
        'locations.read',
        'costs.read',
        'balances.export',
        'valuation.read',
        'reconciliation.read',
        'items.read',
        'counts.read',
        'requests.read',
      ),
      sites,
    ),
    await member(
      'catalogue',
      C,
      [
        ...stock('items.create', 'items.read', 'locations.read'),
        'suppliers.create',
        'suppliers.read',
      ],
      sites,
    ),
    await member(
      'stockReviewer',
      D,
      stock(
        'opening.approve',
        'opening.post',
        'adjustments.approve',
        'adjustments.post',
        'counts.approve',
        'counts.post',
        'requests.read',
        'costs.read',
        'balances.read',
        'reconciliation.read',
        'locations.read',
        'counts.read',
        'items.read',
        'movements.read',
        'layers.read',
      ),
      sites,
      'Owner / Manager',
    ),
    await member('receiver', C, [grn.read, grn.prepare, grn.submit], [a]),
    await member(
      'inspector',
      D,
      [grn.read, grn.review, grn.post, grn.audit, grn.export, grn.reconcile, grn['costs.read']],
      [a],
    ),
  ];
  const mandate = {
    mode: 'compact',
    operations,
    members,
    sites,
    reviewerCopies: copies,
    version: 0,
    until: iso(7200000),
    verifiedAt: iso(-500),
    witness: randomUUID(),
    signatory: randomUUID(),
    ownershipChecked: true,
    separateCredentials: true,
    strongAuthentication: true,
    openingDigest: openingDigest(sheet),
  };
  // All four test devices are ephemeral. No operational keys or identities are accepted.
  const issuer = device(),
    witness = device(),
    coordinator = device(),
    accessReviewer = device();
  const entry = await db.listCollections({ name: 'purchase_authorities' }).next();
  const claim = {
    purpose: 'inventory.operations.v1',
    database: db.databaseName,
    account: 'test_inventory',
    replica: 'test_preinit_source',
    collection: Buffer.from(entry.info.uuid.buffer).toString('hex'),
    kind: 'commission',
    mandate,
    coordinator: coordinator.pin,
    accessReviewer: accessReviewer.pin,
  };
  const signedText = signingText(claim);
  const pack = {
    claim,
    sheet,
    signature: issuer.sign(signedText),
    countersignature: witness.sign(signedText),
  };
  const dir = await mkdtemp(join(tmpdir(), 'ims-fiction-'));
  const path = join(dir, 'exercise.json');
  try {
    await writeFile(path, JSON.stringify(pack), { flag: 'wx', mode: 0o600 });
    process.env.INVENTORY_OPERATIONS_FILE = path;
    process.env.INVENTORY_SIGNER_KEY = issuer.pin;
    process.env.INVENTORY_WITNESS_KEY = witness.pin;
    const signed = await readMandate();
    await signed.target(db);
    assert.deepEqual(await prepareSigned(signed.input.reference), {
      state: 'prepared',
      version: 1,
    });
    await assert.rejects(verifyRuntime(db, null));
    await verifyRuntime(db, signed);
    const account = (duty) => members.find((m) => m.duty === duty).account;
    await exercise({ credentials, keys: { coordinator, accessReviewer }, a, b, itemId, account });
  } finally {
    delete process.env.INVENTORY_OPERATIONS_FILE;
    delete process.env.INVENTORY_SIGNER_KEY;
    delete process.env.INVENTORY_WITNESS_KEY;
    await unlink(path);
    await rmdir(dir);
  }
}
