import {
  apiSuccessSchema,
  categoryRecordSchema,
  categorySummarySchema,
  type CreateCategoryInput,
  type UpdateCategoryInput,
  ITEM_TYPES,
  LOCATION_TYPES,
  objectIdSchema,
  storedUnitConversionSchema,
  unitReviewPageSchema,
  z,
} from '@ims/shared';
import type {
  CreateItemInput,
  CreateLocationInput,
  UpdateItemInput,
  UpdateLocationInput,
} from '@ims/shared';
import type { AuthContextValue } from '../../auth/auth-context';

type Request = AuthContextValue['authorizedRequest'];

export const itemRecordSchema = z.object({
  id: objectIdSchema,
  sku: z.string(),
  categoryId: objectIdSchema.nullable().optional(),
  category: categorySummarySchema.nullable().optional(),
  name: z.string(),
  type: z.enum(ITEM_TYPES),
  baseUnit: z.string(),
  preferredPurchaseUnit: z.string().nullable().default(null),
  allowFractionalPacks: z.boolean().default(false),
  version: z.number().int().nonnegative().default(0),
  description: z.string().default(''),
  unitConversions: z.array(storedUnitConversionSchema).default([]),
  reorderLevel: z.string().nullable().default(null),
  reorderQty: z.string().nullable().default(null),
  leadTimeDays: z.number().int().nullable().default(null),
  trackSerial: z.boolean(),
  trackBatch: z.boolean(),
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export const locationRecordSchema = z.object({
  id: objectIdSchema,
  code: z.string(),
  name: z.string(),
  type: z.enum(LOCATION_TYPES),
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ItemRecord = z.infer<typeof itemRecordSchema>;
export type LocationRecord = z.infer<typeof locationRecordSchema>;

export async function getUnitPage(request: Request, before: string | null, signal: AbortSignal) {
  const query = before ? '?before=' + encodeURIComponent(before) : '';
  return (
    await request('/inventory/items/unit-review' + query, apiSuccessSchema(unitReviewPageSchema), {
      signal,
    })
  ).data;
}

function queryPath(
  kind: 'items' | 'locations' | 'categories',
  q: string,
  status: string,
  before?: string,
  type?: string,
  categoryId?: string,
) {
  const params = new URLSearchParams({ q, status, limit: '20' });
  if (categoryId) params.set('categoryId', categoryId);
  if (type) params.set('type', type);
  if (before) params.set('before', before);
  return `/inventory/${kind}?${params}`;
}

export async function listItems(
  request: Request,
  q: string,
  status: string,
  before?: string,
  signal?: AbortSignal,
  type?: string,
  categoryId?: string,
) {
  return (
    await request(
      queryPath('items', q, status, before, type, categoryId),
      apiSuccessSchema(z.array(itemRecordSchema)),
      { signal },
    )
  ).data;
}

export async function listLocations(
  request: Request,
  q: string,
  status: string,
  before?: string,
  signal?: AbortSignal,
) {
  return (
    await request(
      queryPath('locations', q, status, before),
      apiSuccessSchema(z.array(locationRecordSchema)),
      { signal },
    )
  ).data;
}

export async function createItem(request: Request, input: CreateItemInput) {
  return (
    await request('/inventory/items', apiSuccessSchema(itemRecordSchema), {
      method: 'POST',
      body: input,
    })
  ).data;
}

export async function updateItem(request: Request, id: string, input: UpdateItemInput) {
  return (
    await request(
      `/inventory/items/${encodeURIComponent(id)}`,
      apiSuccessSchema(itemRecordSchema),
      { method: 'PATCH', body: input },
    )
  ).data;
}

export async function createLocation(request: Request, input: CreateLocationInput) {
  return (
    await request('/inventory/locations', apiSuccessSchema(locationRecordSchema), {
      method: 'POST',
      body: input,
    })
  ).data;
}

export async function updateLocation(request: Request, id: string, input: UpdateLocationInput) {
  return (
    await request(
      `/inventory/locations/${encodeURIComponent(id)}`,
      apiSuccessSchema(locationRecordSchema),
      { method: 'PATCH', body: input },
    )
  ).data;
}

export async function listCategories(
  request: Request,
  q: string,
  status: string,
  before: string | undefined,
  signal: AbortSignal,
) {
  return (
    await request(
      queryPath('categories', q, status, before),
      apiSuccessSchema(z.array(categoryRecordSchema)),
      { signal },
    )
  ).data;
}
export async function saveCategory(
  request: Request,
  change: { id: string; input: UpdateCategoryInput } | { input: CreateCategoryInput },
) {
  const path = '/inventory/categories';
  return (
    await request(
      'id' in change ? path + '/' + encodeURIComponent(change.id) : path,
      apiSuccessSchema(categoryRecordSchema),
      {
        method: 'id' in change ? 'PATCH' : 'POST',
        body: change.input,
      },
    )
  ).data;
}
