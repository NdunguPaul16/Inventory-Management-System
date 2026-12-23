import { Types } from 'mongoose';
import type { AuditEvent, AuditEventDetail } from '@ims/shared';
import { unitCodeSchema } from '@ims/shared';
import type { AuditLogDoc } from './model.js';

const OBJECT_ID = /^[a-f\d]{24}$/i;
const SAFE_ACTIONS = new Set([
  'purchase.policy.commission',
  'purchase.policy.recover',
  'purchase.policy.transition',
  'purchase.policy.propose',
  'purchase.policy.approve',
  'purchase.policy.decline',
  'purchase.policy.suspend',
  'purchase.policy.withdraw',
  'purchase.access.requested',
  'purchase.access.reviewed',
  'purchase.access.declined',
  'purchase.access.enrolled',
  'purchase.access.withdrawn',
  'purchase.access.renewed',
  'audit.history.read',
  'auth.login',
  'auth.login.failed',
  'auth.refresh',
  'auth.logout',
  'user.bootstrap',
  'user.create',
  'user.update',
  'user.delegation.grant',
  'user.delegation.revoke',
  'role.seed',
  'role.seed.sync',
  'role.create',
  'role.update',
  'pricing.create',
  'pricing.revise',
  'pricing.retire',
  'pricing.activate',
  'pricing.override',
  'sale_draft.create',
  'sale_draft.edit',
  'sale_draft.print',
  'sale_draft.export',
  'customer.create',
  'customer.update',
  'customer.activate',
  'customer.deactivate',
  'supplier.create',
  'supplier.update',
  'category.create',
  'category.update',
  'category.activate',
  'category.deactivate',
  'item.create',
  'item.update',
  'location.create',
  'location.update',
  'stock.count.freeze',
  'stock.count.enter',
  'stock.count.approve',
  'stock.count.reject',
  'stock.count.post',
  'stock.post.in',
  'stock.post.out',
  'stock.reverse',
  'stock.action.request',
  'stock.action.approve',
  'stock.action.reject',
  'stock.action.post',
]);
const SAFE_ENTITIES = new Set([
  'purchase_policy',
  'purchase_authority',
  'audit_history',
  'authentication_attempt',
  'user',
  'role',
  'session',
  'stock_movement',
  'category',
  'item',
  'location',
  'stock_count',
  'stock_action_request',
  'selling_price',
  'sale_draft',
  'customer',
  'supplier',
]);
const SENSITIVE_KEY =
  /password|hash|token|secret|cookie|authorization|credential|email|phone|address|request|body|session/i;
const BOOLEAN_FIELDS = new Set(['isActive', 'isSystem']);
const NUMBER_FIELDS = new Set(['failedLoginCount', 'quantity', 'availableQuantity', 'resultCount']);
const SUPPLIER_NUMBER_FIELDS = new Set(['paymentTermsDays']);
const SUPPLIER_TEXT_FIELDS = new Set(['supplierNo', 'supplierName', 'kraPinLast4']);
const DECIMAL_FIELDS = new Set(['unitCost', 'totalCost']);
const ID_FIELDS = new Set(['itemId', 'locationId', 'sourceLocationId', 'destinationLocationId']);
const DATE_FIELDS = new Set(['lockedUntil']);
const CONTAINER_FIELDS = new Set(['changes', 'values']);

function safeIdentifier(value: unknown): string {
  const text = String(value ?? '');
  return OBJECT_ID.test(text) || text === 'unidentified' || text === 'list' ? text : '[redacted]';
}

function safeField(key: string, value: unknown, depth: number): unknown {
  if (SENSITIVE_KEY.test(key)) return undefined;
  if (BOOLEAN_FIELDS.has(key)) return typeof value === 'boolean' ? value : undefined;
  if (key === 'hasContactDetails') return typeof value === 'boolean' ? value : undefined;
  if (SUPPLIER_TEXT_FIELDS.has(key)) {
    if (key === 'kraPinLast4' && value === null) return null;
    if (typeof value !== 'string') return undefined;
    if (key === 'supplierNo') return /^SUP-[A-F\d]{24}$/.test(value) ? value : undefined;
    if (key === 'kraPinLast4') return /^[A-Z\d]{4}$/.test(value) ? value : undefined;
    return value.length <= 160 ? value : undefined;
  }
  if (key === 'supportedCurrencies' && Array.isArray(value))
    return value.length <= 20 &&
      value.every((item) => typeof item === 'string' && /^[A-Z]{3}$/.test(item))
      ? value
      : undefined;
  if (SUPPLIER_NUMBER_FIELDS.has(key))
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 365
      ? value
      : undefined;
  if (NUMBER_FIELDS.has(key))
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  if (DECIMAL_FIELDS.has(key)) {
    const text = String(value);
    return /^-?\d{1,16}(?:\.\d{1,8})?$/.test(text) ? text : undefined;
  }
  if (ID_FIELDS.has(key)) {
    const text = String(value);
    return OBJECT_ID.test(text) ? text : undefined;
  }
  if (DATE_FIELDS.has(key)) {
    const date = value instanceof Date ? value : typeof value === 'string' ? new Date(value) : null;
    return date && !Number.isNaN(date.valueOf()) ? date.toISOString() : undefined;
  }
  if (key === 'roleIds' && Array.isArray(value)) {
    return value
      .slice(0, 20)
      .map(String)
      .filter((id) => OBJECT_ID.test(id));
  }
  if (key === 'permissions' && Array.isArray(value)) {
    return value
      .slice(0, 250)
      .filter((item) => typeof item === 'string' && /^(?:\*|[a-z]+(?:\.[a-zA-Z*]+)+)$/.test(item));
  }
  if (key === 'filterNames' && Array.isArray(value)) {
    return [
      ...new Set(
        value.filter((item) =>
          ['entity', 'entityId', 'user', 'action', 'from', 'to'].includes(String(item)),
        ),
      ),
    ].slice(0, 6);
  }
  if (
    key === 'status' &&
    typeof value === 'string' &&
    ['PENDING', 'APPROVED', 'REJECTED', 'POSTED', 'IN_STOCK', 'ISSUED'].includes(value)
  )
    return value;
  if (key === 'source' && (value === 'cli' || value === 'startup')) return value;
  if (
    key === 'reason' &&
    typeof value === 'string' &&
    /^(?:unknown_account|inactive_account|locked_account|invalid_password|account_unavailable|credentials_changed)$/.test(
      value,
    )
  )
    return value;
  if (CONTAINER_FIELDS.has(key) && depth < 3) return safeRecord(value, depth + 1);
  return undefined;
}

/** Unknown and personal fields are omitted, including in older migrated Mixed payloads. */
export function safeRecord(value: unknown, depth = 0): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 3) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      const safe = safeField(key, item, depth);
      return safe === undefined ? [] : [[key, safe]];
    }),
  );
}

export function serializeAuditEvent(record: AuditLogDoc): AuditEvent {
  const action = SAFE_ACTIONS.has(record.action) ? record.action : '[redacted]';
  const entityType = SAFE_ENTITIES.has(record.entityType) ? record.entityType : '[redacted]';
  return {
    id: String(record._id),
    at: record.at.toISOString(),
    action,
    entityType,
    entityId: safeIdentifier(record.entityId),
    actorId: record.actorId instanceof Types.ObjectId ? String(record.actorId) : null,
    summary: action === 'auth.login.failed' ? 'Unsuccessful sign-in attempt' : `Recorded ${action}`,
  };
}

function statusSnapshot(value: unknown) {
  if (!value || typeof value !== 'object') return {};
  const { isActive, version } = value as Record<string, unknown>;
  return {
    ...(typeof isActive === 'boolean' ? { isActive } : {}),
    ...(typeof version === 'number' && Number.isSafeInteger(version) && version >= 0
      ? { version }
      : {}),
  };
}

export function serializeAuditDetail(record: AuditLogDoc): AuditEventDetail {
  if (record.entityType === 'purchase_authority' || record.entityType === 'purchase_policy') {
    const version = record.metadata?.version;
    return {
      ...serializeAuditEvent(record),
      before: {},
      after: {},
      metadata:
        typeof version === 'number' && Number.isSafeInteger(version) && version > 0
          ? { version }
          : {},
    };
  }
  if (record.entityType === 'sale_draft' || record.entityType === 'selling_price') {
    const revision = (value: unknown) => {
      const { version } = statusSnapshot(value);
      return version === undefined ? {} : { version };
    };
    return {
      ...serializeAuditEvent(record),
      before: revision(record.before),
      after: revision(record.after),
      metadata: {},
    };
  }
  if (record.entityType === 'customer') {
    return {
      ...serializeAuditEvent(record),
      before: statusSnapshot(record.before),
      after: statusSnapshot(record.after),
      metadata: {},
    };
  }
  if (record.entityType === 'category') {
    const { nameChanged, descriptionChanged } = record.metadata ?? {};
    return {
      ...serializeAuditEvent(record),
      before: statusSnapshot(record.before),
      after: statusSnapshot(record.after),
      metadata: {
        ...(typeof nameChanged === 'boolean' ? { nameChanged } : {}),
        ...(typeof descriptionChanged === 'boolean' ? { descriptionChanged } : {}),
      },
    };
  }
  const snapshot = (value: unknown) => {
    const fields = safeRecord(value);
    if (
      record.entityType === 'item' &&
      (record.action === 'item.create' || record.action === 'item.update') &&
      value &&
      typeof value === 'object'
    ) {
      const { preferredPurchaseUnit, allowFractionalPacks } = value as Record<string, unknown>;
      const unitChanged =
        (record.before?.preferredPurchaseUnit ?? null) !==
        (record.after?.preferredPurchaseUnit ?? null);
      const splitChanged =
        (record.before?.allowFractionalPacks ?? false) !==
        (record.after?.allowFractionalPacks ?? false);
      if (splitChanged && typeof allowFractionalPacks === 'boolean')
        fields.allowFractionalPacks = allowFractionalPacks;
      if (
        unitChanged &&
        (preferredPurchaseUnit === null ||
          (typeof preferredPurchaseUnit === 'string' &&
            unitCodeSchema.safeParse(preferredPurchaseUnit).data === preferredPurchaseUnit))
      ) {
        fields.preferredPurchaseUnit = preferredPurchaseUnit;
      }
    }
    if (
      record.entityType === 'item' &&
      value &&
      typeof value === 'object' &&
      'categoryId' in value &&
      typeof value.categoryId === 'string' &&
      OBJECT_ID.test(value.categoryId)
    )
      fields.categoryId = value.categoryId;
    return fields;
  };
  return {
    ...serializeAuditEvent(record),
    before: snapshot(record.before),
    after: snapshot(record.after),
    metadata: safeRecord(record.metadata),
  };
}
