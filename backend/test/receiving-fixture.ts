import { randomUUID } from 'node:crypto';
import mongoose, { Types, type mongo } from 'mongoose';
import request from 'supertest';
import {
  purchasingDuties,
  poPermissions,
  receiptPermissions,
  poOrder,
  type ReceiptAction,
  type ReceiptDraft,
  type PurchaseOrder,
} from '@ims/shared';
import { createApp } from '../src/app.js';
import { silentLogger, unlimitedTestLoginLimiter } from './helpers.js';
import { rehearseOrderStorage } from './order-storage.js';
import { orderStorage } from '../src/modules/purchases/storage.js';
import {
  layout,
  validator,
  storeKeys,
  stores,
  inspectReceiving,
} from '../src/modules/receiving/storage.js';
import {
  StockMovement,
  SerialNumber,
  StockBalance,
  PostingRequest,
  CostLayer,
} from '../src/modules/inventory/engine/models.js';
import { User } from '../src/modules/users/model.js';
import { Role } from '../src/modules/roles/model.js';
import { hashPassword } from '../src/modules/users/service.js';
import { Location } from '../src/modules/inventory/locations/model.js';
import { Supplier } from '../src/modules/suppliers/model.js';
import { Item } from '../src/modules/inventory/items/model.js';

export function disposable(db: mongo.Db) {
  const { credentials, hosts } = db.client.options;
  if (
    !/^test_[a-f0-9]{8}$/.test(db.databaseName) ||
    credentials?.username !== 'fixture_runner' ||
    hosts.length !== 1 ||
    hosts[0]?.host !== '127.0.0.1' ||
    !hosts[0].port ||
    [27017, 27018].includes(hosts[0].port)
  )
    throw Error('Expected authenticated disposable fixture');
}
export async function rehearseReceipts(db: mongo.Db, interrupt?: () => void) {
  disposable(db);
  const state = await inspectReceiving(db);
  if (state === 'ready') return;
  if (state !== 'absent') throw Error('Unexpected receiving storage');
  await db.client.withSession((session) =>
    session.withTransaction(
      async () => {
        for (const k of storeKeys) {
          const c = await db.createCollection(stores(db)[k].collectionName, {
            validator: validator(k),
            session,
          });
          if (layout[k].indexes.length) await c.createIndexes(layout[k].indexes, { session });
          interrupt?.();
        }
      },
      { readConcern: { level: 'local' } },
    ),
  );
  if ((await inspectReceiving(db)) !== 'ready') throw Error('Schema mismatch');
}
export async function warehouse(name = 'Store') {
  disposable(mongoose.connection.db!);
  return Location.create({ name, code: randomUUID(), type: 'WAREHOUSE' });
}
type Line = {
  baseUnit?: string;
  factor?: string;
  qty?: string;
  price?: string;
  batch?: boolean;
  serial?: boolean;
  discount?: string;
  tax?: string;
};
export async function receivingFixture(
  origin?: string,
  options: { reviewerCopies?: boolean } & Pick<
    Parameters<typeof createApp>[0],
    'stockAssignment' | 'commercialReview'
  > = {},
) {
  const db = mongoose.connection.db!;
  disposable(db);
  await rehearseOrderStorage(db);
  await rehearseReceipts(db);
  await Promise.all([
    StockMovement.init(),
    SerialNumber.init(),
    StockBalance.init(),
    PostingRequest.init(),
    CostLayer.init(),
  ]);
  const site = await warehouse(),
    warehouseId = String(site._id);
  const supplier = await Supplier.create({
    name: 'Fictional Hardware',
    nameKey: randomUUID(),
    supportedCurrencies: ['KES'],
  });
  const app = createApp({
    reportTrialAccount: 'fixture_runner',
    stockAssignment: options.stockAssignment ?? (() => 'all'),
    ...(options.commercialReview && { commercialReview: options.commercialReview }),
    logger: silentLogger,
    environment: 'test',
    corsOrigins: origin ? [origin] : [],
    trustedProxyCidrs: [],
    loginLimiter: unlimitedTestLoginLimiter,
    databaseReady: () => true,
    rateLimitReady: () => true,
    auth: {
      accessTokenSecret: randomUUID(),
      refreshTokenSecret: randomUUID(),
      secureCookies: false,
    },
  });
  async function identity(name: string, permissions: string[], systemRole?: 'Owner / Manager') {
    const credentials = { email: randomUUID() + '@example.test', password: randomUUID() };
    const role = await Role.create({
      name: systemRole ?? randomUUID(),
      isSystem: !!systemRole,
      permissions,
    });
    const user = await User.create({
      name,
      email: credentials.email,
      passwordHash: await hashPassword(credentials.password),
      roleIds: [role._id],
    });
    const login = await request(app).post('/api/v1/auth/login').send(credentials).expect(200);
    return {
      id: String(user._id),
      roleId: String(role._id),
      permissions,
      credentials,
      bearer: 'Bearer ' + login.body.data.accessToken,
    };
  }
  const id = () => String(new Types.ObjectId());
  const buyer = await identity('Buyer', [...purchasingDuties.Buyer]),
    reviewer = await identity('Order reviewer', [
      ...purchasingDuties['Independent Reviewer'],
      poPermissions.cancel,
      ...(options.reviewerCopies ? [poPermissions.audit, poPermissions.export] : []),
    ]);
  for (const { id: account, roleId, permissions } of [buyer, reviewer])
    await orderStorage().authority.insertOne({
      _id: account,
      roleId,
      permissions,
      warehouseIds: [warehouseId],
      requestedBy: id(),
      approvedBy: id(),
      requesterRoleId: id(),
      active: true,
      state: 'active',
      version: 2,
      fence: 0,
      previouslyApproved: true,
    });
  async function actor(
    name: string,
    keys: ReceiptAction[],
    person: string = randomUUID(),
    at = warehouseId,
  ) {
    const a = await identity(
      name,
      ['read' as const, ...keys].map((k) => receiptPermissions[k]),
    );
    await stores().grants.insertOne({
      _id: a.id,
      person,
      roleId: a.roleId,
      permissions: a.permissions,
      warehouseId: at,
      verified: true,
      active: true,
      version: 1,
      fence: 0,
      validFrom: new Date(Date.now() - 60000),
      until: new Date(Date.now() + 3600000),
    });
    return { ...a, person };
  }
  const maker = await actor('Receiver', ['prepare', 'submit', 'costs.read']);
  const poster = await actor('Inspector', [
    'review',
    'post',
    'audit',
    'export',
    'reconcile',
    'costs.read',
  ]);
  const controller = await actor('Control', ['reverse', 'audit', 'reconcile', 'costs.read']);
  const api = '/api/v1/purchase-orders';
  const po = (who: Actor, body: object, sub = '') =>
    request(app)
      .post(api + sub)
      .set('Authorization', who.bearer)
      .send(body);
  async function approve(items: Line[] = [{}]) {
    const lines = [];
    for (const {
      baseUnit = 'PCS',
      factor = '24',
      qty = '3',
      price = '100',
      batch = false,
      serial = false,
      discount = '0',
      tax = '0',
    } of items) {
      const item = await Item.create({
        sku: randomUUID(),
        name: 'Handles',
        baseUnit,
        type: 'RAW_MATERIAL',
        unitConversions: [{ unit: 'BOX', baseQuantity: factor }],
        preferredPurchaseUnit: 'BOX',
        allowFractionalPacks: true,
        trackSerial: serial,
        trackBatch: batch,
      });
      lines.push({
        itemId: String(item._id),
        itemUpdatedAt: item.updatedAt.toISOString(),
        unit: 'BOX',
        quantity: qty,
        unitPrice: price,
        discount,
        tax,
      });
    }
    const draft = {
      supplierId: String(supplier._id),
      supplierUpdatedAt: supplier.updatedAt.toISOString(),
      warehouseId,
      warehouseUpdatedAt: (await Location.findById(warehouseId).orFail()).updatedAt.toISOString(),
      expectedDate: '2027-06-15',
      currency: 'KES',
      lines,
    };
    const d = (await po(buyer, { action: 'create', requestId: randomUUID(), draft }).expect(201))
      .body.data.order;
    const sub = '/' + d.id + '/actions';
    await po(buyer, { action: 'submit', requestId: randomUUID(), version: 1 }, sub).expect(200);
    return poOrder.parse(
      (
        await po(reviewer, { action: 'approve', requestId: randomUUID(), version: 2 }, sub).expect(
          200,
        )
      ).body.data.order,
    );
  }
  const cancel = (o: PurchaseOrder) =>
    po(
      reviewer,
      { action: 'cancel', requestId: randomUUID(), version: o.version, reason: 'Withdrawn' },
      '/' + o.id + '/actions',
    );
  return {
    app,
    maker,
    poster,
    controller,
    buyer,
    reviewer,
    identity,
    actor,
    approve,
    warehouseId,
    cancel,
  };
}
export type Actor = { bearer: string };
export function draft(
  o: PurchaseOrder,
  quantity = '1',
  progressVersion = 0,
  inBase = false,
): ReceiptDraft {
  return {
    order: { orderId: o.id, warehouseId: o.warehouse.id, revision: o.revision, version: o.version },
    progressVersion,
    deliveryDate: '2026-01-01',
    deliveryNote: randomUUID(),
    acceptedOnly: true,
    lines: o.lines.map((_, lineIndex) => ({
      lineIndex,
      quantity,
      inBase,
      batch: null,
      serials: [],
    })),
  };
}
