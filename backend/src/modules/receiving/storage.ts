import mongoose, { type ClientSession, type mongo } from 'mongoose';
import { isDeepStrictEqual } from 'node:util';
import {
  z,
  receiptActions,
  receiptPermissions,
  type Receipt,
  type LineProgress,
  type ReceiptCommand,
} from '@ims/shared';
import { AppError } from '../../lib/errors.js';
import type { AuthContext } from '../../middleware/require-permission.js';
import { purchasingActor } from '../purchases/authority.js';
import { governed, receivingDuty, requireActive } from '../purchases/policy.js';
import { inspectOrders } from '../purchases/storage.js';
import { User } from '../users/model.js';
import { Session } from '../auth/model.js';
import { Role } from '../roles/model.js';
import { Location } from '../inventory/locations/model.js';

const objectId = z.string().regex(/^[a-f0-9]{24}$/);
export const grantSchema = z.strictObject({
  _id: objectId,
  person: z.uuidv4().transform((s) => s.toLowerCase()),
  roleId: objectId,
  warehouseId: objectId,
  verified: z.literal(true),
  active: z.boolean(),
  version: z.number().int().positive(),
  fence: z.number().int().nonnegative(),
  permissions: z.array(z.string()).min(1),
  validFrom: z.date(),
  until: z.date(),
});
export type Grant = z.infer<typeof grantSchema>;
export type Progress = { _id: string; version: number; lines: LineProgress[] };
export type Header = { _id: string; note: Receipt; noteKey: string };
export type Change = {
  actor: string;
  person: string;
  grantVersion: number;
  action: ReceiptCommand['action'];
  digest: string;
  requestId: string;
  note: Receipt;
  auditId: string;
};
export function stores(db: mongo.Db = mongoose.connection.db!) {
  return {
    notes: db.collection<Header>('goods_received_notes'),
    history: db.collection<Change>('goods_receipt_revisions'),
    progress: db.collection<Progress>('purchase_fulfillment'),
    grants: db.collection<Grant>('receiving_authorities'),
  };
}
type Layout = { required: string[]; indexes: mongo.IndexDescription[] };
export const layout: Record<keyof ReturnType<typeof stores>, Layout> = {
  notes: {
    required: ['_id', 'note', 'noteKey'],
    indexes: [
      { name: 'grn_number', key: { 'note.number': 1 }, unique: true },
      { name: 'grn_delivery', key: { 'note.supplierId': 1, noteKey: 1 }, unique: true },
      { name: 'grn_site', key: { 'note.order.warehouseId': 1, _id: -1 } },
      {
        name: 'grn_order',
        key: { 'note.order.orderId': 1, 'note.status': 1, 'note.sequence': -1 },
      },
    ],
  },
  history: {
    required: [
      'actor',
      'person',
      'grantVersion',
      'action',
      'digest',
      'requestId',
      'note',
      'auditId',
    ],
    indexes: [
      { name: 'grn_revision', key: { 'note.id': 1, 'note.version': -1 }, unique: true },
      { name: 'grn_retry', key: { actor: 1, requestId: 1 }, unique: true },
    ],
  },
  progress: { required: ['_id', 'version', 'lines'], indexes: [] },
  grants: {
    required: [
      '_id',
      'roleId',
      'warehouseId',
      'person',
      'verified',
      'active',
      'version',
      'fence',
      'permissions',
      'validFrom',
      'until',
    ],
    indexes: [{ name: 'grn_person', key: { person: 1 } }],
  },
};
export const storeKeys = Object.keys(layout) as (keyof typeof layout)[];
export function receivingCollections(db: mongo.Db) {
  return Object.values(stores(db)).map((c) => c.collectionName);
}
export function validator(k: keyof typeof layout) {
  const properties = Object.fromEntries(
    layout[k].required.map((name) => [
      name,
      {
        bsonType:
          name === 'note'
            ? 'object'
            : ['permissions', 'lines'].includes(name)
              ? 'array'
              : ['active', 'verified'].includes(name)
                ? 'bool'
                : ['until', 'validFrom'].includes(name)
                  ? 'date'
                  : ['version', 'fence', 'grantVersion'].includes(name)
                    ? ['int', 'long', 'double']
                    : 'string',
      },
    ]),
  );
  return { $jsonSchema: { bsonType: 'object', required: layout[k].required, properties } };
}
// No runtime setup, index creation or account provisioning.
export async function inspectReceiving(db: mongo.Db) {
  const store = stores(db);
  const definitions = await db
    .listCollections({ name: { $in: receivingCollections(db) } })
    .toArray();
  if (!definitions.length) return 'absent';
  for (const k of storeKeys) {
    const c = store[k];
    const found = definitions.find((d) => d.name === c.collectionName);
    if (
      !found ||
      found.type !== 'collection' ||
      !('options' in found) ||
      !isDeepStrictEqual(found.options, { validator: validator(k) })
    )
      return 'drift';
    const indexes = await c.listIndexes().toArray();
    const expected: mongo.IndexDescription[] = [
      { name: '_id_', key: { _id: 1 } },
      ...layout[k].indexes,
    ];
    if (indexes.length !== expected.length) return 'drift';
    for (const spec of expected) {
      const i = indexes.find((r) => r.name === spec.name);
      if (
        !i ||
        !isDeepStrictEqual(Object.entries(i.key), Object.entries(spec.key)) ||
        i.unique !== spec.unique ||
        Object.keys(i).some((field) => !['v', 'name', 'key', 'unique'].includes(field))
      )
        return 'drift';
    }
  }
  return 'ready';
}

// Receiving is an optional extension of a complete order layout. Never infer readiness
// from the number of namespaces, or treat an interrupted installation as absent.
export async function inspectProcurement(db: mongo.Db) {
  const purchaseState = await inspectOrders(db);
  const receiving = await inspectReceiving(db);
  const receivingState = receiving === 'ready' && purchaseState !== 'ready' ? 'drift' : receiving;
  return { purchaseState, receivingState } as const;
}
export function requireReceipt(value: unknown): asserts value {
  if (!value) throw AppError.forbidden('Current independent receiving authority is required.');
}
export async function scope(auth: AuthContext, session?: ClientSession) {
  const actor = await purchasingActor(auth, session);
  requireReceipt(auth.permissions.includes(receiptPermissions.read));
  const db = mongoose.connection.db!;
  requireReceipt((await inspectReceiving(db)) === 'ready' && (await inspectOrders(db)) === 'ready');
  const store = stores(db);
  const parsed = grantSchema.safeParse(await store.grants.findOne({ _id: actor }, { session }));
  requireReceipt(parsed.success);
  const grant = parsed.data;
  const { warehouseId, permissions, roleId } = grant;
  const policy = await governed(auth, session);
  if (policy) {
    const selection = await requireActive(policy, session);
    const entry = policy.charter.operations?.find((m) => m.account === actor);
    requireReceipt(
      entry &&
        receivingDuty(entry) &&
        entry.role === roleId &&
        entry.person === grant.person &&
        entry.sites[0] === warehouseId &&
        policy.startsAt === grant.validFrom.toISOString() &&
        selection.expiresAt === grant.until.toISOString() &&
        isDeepStrictEqual(entry.permissions, permissions),
    );
  }
  requireReceipt(
    grant.active && grant.validFrom.getTime() <= Date.now() && grant.until.getTime() > Date.now(),
  );
  requireReceipt(
    await Session.exists({
      _id: auth.sessionId,
      userId: actor,
      createdAt: { $gte: grant.validFrom },
    }).session(session ?? null),
  );
  const user = await User.findOne({ _id: actor, isActive: true })
    .session(session ?? null)
    .lean();
  const role = await Role.findOne({ _id: roleId, isSystem: false })
    .session(session ?? null)
    .lean();
  const actions = receiptActions.options.filter((k) => permissions.includes(receiptPermissions[k]));
  requireReceipt(
    user &&
      user.roleIds.length === 1 &&
      String(user.roleIds[0]) === roleId &&
      role &&
      actions.includes('read') &&
      permissions.length === actions.length &&
      role.permissions.length === actions.length &&
      permissions.every((k) => role.permissions.includes(k) && auth.permissions.includes(k)),
  );
  const maker = actions.includes('prepare') || actions.includes('submit');
  requireReceipt(!maker || !actions.some((k) => ['post', 'review', 'reverse'].includes(k)));
  const site = { _id: warehouseId, isActive: true, type: 'WAREHOUSE' as const };
  if (session) {
    const lock = await store.grants.updateOne(
      { _id: actor, active: true, version: grant.version, fence: grant.fence },
      { $inc: { fence: 1 } },
      { session },
    );
    requireReceipt(lock.modifiedCount === 1);
    const update = { $inc: { __v: 1 } },
      opts = { session, timestamps: false };
    requireReceipt(
      (await User.updateOne({ _id: actor, isActive: true }, update, opts)).modifiedCount === 1,
    );
    requireReceipt(
      (await Role.updateOne({ _id: roleId, isSystem: false }, update, opts)).modifiedCount === 1,
    );
    requireReceipt((await Location.updateOne(site, update, opts)).modifiedCount === 1);
  } else requireReceipt(await Location.exists(site));
  return { actor, grant, actions, warehouseId };
}
export type Scope = Awaited<ReturnType<typeof scope>>;
