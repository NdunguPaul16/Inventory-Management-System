import { generateKeyPairSync, randomUUID, sign as signSheet, verify } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { expect, vi } from 'vitest';
import {
  accessControls,
  purchasingDuties,
  poPermissions,
  receiptPermissions as grn,
} from '@ims/shared';
import { createApp, type AppOptions } from '../src/app.js';
import { silentLogger } from './helpers.js';
import { loginRateLimiter, MemoryRateLimitStore } from '../src/modules/auth/rate-limit.js';
import { disposable, rehearseReceipts } from './receiving-fixture.js';
import { rehearseOrderStorage } from './order-storage.js';
import { Role } from '../src/modules/roles/model.js';
import { seedDefaultRoles } from '../src/modules/roles/service.js';
import { configuredStorageReady } from '../src/config/runtime-storage.js';
import { Category } from '../src/modules/inventory/categories/model.js';
import { User } from '../src/modules/users/model.js';
import { hashPassword } from '../src/modules/users/service.js';
import { commission } from '../src/modules/purchases/commissioning.js';
import {
  type Charter,
  type Verification,
  type Assignment,
} from '../src/modules/purchases/policy.js';
import {
  StockBalance,
  StockMovement,
  CostLayer,
  PostingRequest,
  SerialNumber,
} from '../src/modules/inventory/engine/models.js';
import { StockAction } from '../src/modules/inventory/action-model.js';
import { StockCount } from '../src/modules/inventory/count-model.js';
import { openingDigest } from '../src/modules/inventory/opening-sheet.js';
import { Supplier } from '../src/modules/suppliers/model.js';

const inv = '/inventory';
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
const stock = (...actions: string[]) => actions.map((k) => 'inventory.' + k);
const clerkRights = stock(
  'opening.request',
  'adjustments.request',
  'transfers.post',
  'counts.freeze',
  'counts.enter',
  'balances.read',
  'locations.read',
  'costs.read',
);

export async function fixture(
  mode: Charter['mode'] = 'standard',
  prepare?: (input: Charter, sheet: unknown) => Promise<NonNullable<AppOptions['operations']>>,
) {
  const db = mongoose.connection.db!;
  disposable(db);
  expect((await db.command({ connectionStatus: 1 })).authInfo.authenticatedUsers).toHaveLength(1);
  await rehearseOrderStorage(db);
  await rehearseReceipts(db);
  await Category.createCollection();
  await Category.createIndexes();
  await seedDefaultRoles({ initialOnly: true });
  expect(await configuredStorageReady(db)).toBe(true);
  await Promise.all([
    StockBalance.init(),
    StockMovement.init(),
    CostLayer.init(),
    PostingRequest.init(),
    SerialNumber.init(),
    StockCount.init(),
    StockAction.init(),
    Supplier.init(),
  ]);
  const reference = randomUUID();
  const secondFactor = vi.fn<Verification['secondFactor']>(async () => true);
  const options: AppOptions = {
    logger: silentLogger,
    environment: 'development',
    corsOrigins: [],
    trustedProxyCidrs: [],
    auth: {
      accessTokenSecret: randomUUID(),
      refreshTokenSecret: randomUUID(),
      secureCookies: false,
    },
    databaseReady: () => mongoose.connection.readyState === 1,
    rateLimitReady: () => true,
    loginLimiter: loginRateLimiter({
      store: new MemoryRateLimitStore(),
      keySecret: randomUUID(),
      policy: { perIpMinute: 90, perIpHour: 100, perAccountFifteenMinutes: 8 },
    }),
    operations: { reference, secondFactor },
  };
  const api = createApp(options);
  async function identity(name: string, permissions: string[], system?: string) {
    const role = system
      ? await Role.findOne({ name: system, isSystem: true }).orFail()
      : await Role.create({ name: randomUUID(), isSystem: false, permissions });
    const extra =
      system === 'Owner / Manager'
        ? await Role.create({
            name: randomUUID(),
            isSystem: false,
            permissions: ['inventory.costs.read'],
          })
        : undefined;
    const credentials = { email: randomUUID() + '@example.test', password: randomUUID() };
    const user = await User.create({
      name,
      roleIds: [role._id, ...(extra ? [extra._id] : [])],
      email: credentials.email,
      passwordHash: await hashPassword(credentials.password),
    });
    const login = async (server = api) => {
      const r = await request(server).post('/api/v1/auth/login').send(credentials).expect(200);
      return 'Bearer ' + r.body.data.accessToken;
    };
    return {
      account: String(user._id),
      role: String(role._id),
      ...(extra ? { costRole: String(extra._id) } : {}),
      person: randomUUID(),
      login,
      credentials,
      permissions,
    };
  }
  const get = (token: string, path: string, app = api) =>
    request(app)
      .get('/api/v1' + path)
      .set('Authorization', token);
  const post = (token: string, path: string, body: object = {}) =>
    request(api)
      .post('/api/v1' + path)
      .set('Authorization', token)
      .send(body);
  const setup = await identity('Catalogue setup', [
    ...stock('items.create', 'items.read', 'locations.create', 'locations.read'),
    'suppliers.create',
    'suppliers.read',
  ]);
  const catalogue = await setup.login();
  const registrar = prepare
    ? await identity('Catalogue', [
        ...stock('items.create', 'items.read', 'locations.read'),
        'suppliers.create',
        'suppliers.read',
      ])
    : setup;
  const warehouse = async (code: string) =>
    (
      await post(catalogue, inv + '/locations', {
        name: 'Sample ' + code,
        code,
        type: 'WAREHOUSE',
      }).expect(201)
    ).body.data.id as string;
  const a = await warehouse('MAIN'),
    b = await warehouse('BRANCH');
  const conversions = [{ unit: 'BOX', baseQuantity: '10' }];
  const itemId = (
    await post(catalogue, inv + '/items', {
      type: 'TRADING_GOOD',
      name: 'Fictional latch',
      sku: 'LATCH',
      baseUnit: 'PCS',
      unitConversions: conversions,
      preferredPurchaseUnit: 'BOX',
      allowFractionalPacks: true,
    }).expect(201)
  ).body.data.id as string;
  // Keep the short simulated opening window on one Nairobi day even in midnight CI runs.
  const cutoff = iso(90000);
  const day = iso(10800000).slice(0, 10);
  const sheet = {
    reference: 'OPEN',
    site: a,
    day,
    cutoff,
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
  options.operations!.openingSheet = sheet;
  const admin = await identity('System', ['*'], 'Admin');
  if (prepare) {
    const { Session } = await import('../src/modules/auth/model.js');
    await User.updateOne({ _id: setup.account }, { $set: { isActive: false } });
    await Session.updateMany({ userId: setup.account }, { $set: { revokedAt: new Date() } });
    await get(catalogue, inv + '/items').expect(401);
  }
  const author = await identity('Coordinator', [accessControls.request]);
  const control = await identity('Security', [accessControls.review]);
  const buyer = await identity('Buyer', [...purchasingDuties.Buyer]);
  const copies = [poPermissions.audit, poPermissions.export] as const;
  const reviewer = await identity('PO reviewer', [
    ...purchasingDuties['Independent Reviewer'],
    ...copies,
  ]);
  const compact = mode === 'compact';
  const clerk = await identity(
    'Stock clerk',
    compact
      ? [
          ...clerkRights,
          ...stock(
            'balances.export',
            'valuation.read',
            'reconciliation.read',
            'items.read',
            'counts.read',
            'requests.read',
          ),
        ]
      : clerkRights,
  );
  const single = await identity(
    'One site',
    stock(
      'transfers.post',
      'locations.read',
      'balances.read',
      'balances.export',
      'requests.read',
      'counts.read',
    ),
  );
  const manager = await identity(
    'Stock approver',
    stock(
      'opening.approve',
      'opening.post',
      'adjustments.approve',
      'adjustments.post',
      'counts.approve',
      'counts.post',
      'requests.read',
      'costs.read',
      ...(compact
        ? [
            'balances.read',
            'reconciliation.read',
            'locations.read',
            'counts.read',
            'items.read',
            'movements.read',
            'layers.read',
          ]
        : []),
    ),
    'Owner / Manager',
  );
  const observer = await identity(
    'Verifier',
    stock('balances.read', 'valuation.read', 'balances.export', 'reconciliation.read'),
  );
  const receiver = await identity('Receiver', [grn.read, grn.prepare, grn.submit]);
  const inspector = await identity('Inspector', [
    grn.read,
    grn.review,
    grn.post,
    grn.audit,
    grn.export,
    grn.reconcile,
    grn['costs.read'],
  ]);
  const restricted = await identity('Other warehouse', [grn.read]);
  const bind = ({ account, role, person }: typeof clerk) => ({ account, role, person });
  const op = (who: typeof clerk, duty: Assignment['duty'], sites = [a, b]): Assignment => ({
    ...bind(who),
    // Distinct accounts for each duty. Compact reuses people only on the same side.
    ...(compact
      ? {
          person: duty === 'stockReviewer' || duty === 'inspector' ? reviewer.person : buyer.person,
        }
      : {}),
    ...(who.costRole ? { costRole: who.costRole } : {}),
    duty,
    sites,
    permissions: who.permissions,
  });
  const data: Charter = {
    openingDigest: openingDigest(sheet),
    mode,
    version: 0,
    reference,
    witness: randomUUID(),
    signatory: randomUUID(),
    ownershipChecked: true,
    separateCredentials: true,
    strongAuthentication: true,
    verifiedAt: iso(-1000),
    until: iso(7200000),
    sites: [a, b],
    members: [
      { ...bind(admin), duty: 'admin' },
      {
        ...bind(author),
        person: mode === 'compact' ? admin.person : author.person,
        duty: 'coordinator',
      },
      { ...bind(control), duty: 'accessReviewer' },
      { ...bind(buyer), duty: 'buyer' },
      { ...bind(reviewer), duty: 'orderReviewer' },
    ],
    reviewerCopies: [...copies],
    operations: [
      op(clerk, 'clerk'),
      ...(prepare ? [op(registrar, 'catalogue')] : []),
      ...(!compact ? [op(single, 'clerk', [a]), op(observer, 'observer')] : []),
      op(manager, 'stockReviewer'),
      op(receiver, 'receiver', [a]),
      op(inspector, 'inspector', [a]),
      ...(!compact ? [op(restricted, 'receiver', [b])] : []),
    ],
  };
  // Ephemeral fictional witness. The application receives only the attested digest.
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const signature = signSheet(null, Buffer.from(data.openingDigest!), privateKey);
  const verified = (input: unknown) =>
    verify(null, Buffer.from(openingDigest(input)), publicKey, signature);
  expect(verified({ ...sheet, reference: 'OTHER' })).toBe(false);
  const verifier: Verification = {
    db,
    attest: async () => {
      if (!verified(sheet)) throw new Error('Opening evidence changed');
      return data;
    },
    secondFactor,
  };
  const pre = await clerk.login();
  await get(pre, inv + '/balances').expect(403);
  if (prepare) options.operations = await prepare(data, sheet);
  else await commission(verifier, 'commission', 0);
  await get(pre, inv + '/balances').expect(401);
  const coordinator = await author.login(),
    independent = await control.login();
  const proposal = {
    action: 'propose',
    version: 1,
    mode: data.mode,
    buyer: buyer.account,
    orderReviewer: reviewer.account,
    warehouse: a,
    expiresAt: iso(120000),
  };
  return {
    author,
    control,
    data,
    verifier,
    sheet,
    db,
    options,
    secondFactor,
    get,
    post,
    catalogue,
    registrar,
    a,
    b,
    admin,
    coordinator,
    independent,
    proposal,
    buyer,
    reviewer,
    clerk,
    single,
    manager,
    observer,
    receiver,
    inspector,
    restricted,
  };
}
