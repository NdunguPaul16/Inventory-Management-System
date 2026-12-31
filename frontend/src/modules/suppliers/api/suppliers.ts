import { apiSuccessSchema, supplierCreateSchema, supplierUpdateSchema, z } from '@ims/shared';
import type { AuthContextValue } from '../../auth/auth-context';
type Request = AuthContextValue['authorizedRequest'];
export const supplierSchema = z.object({
  id: z.string(),
  supplierNo: z.string(),
  name: z.string(),
  legalName: z.string().nullable(),
  contactName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  kraPin: z.string().nullable(),
  supportedCurrencies: z.array(z.string()),
  paymentTermsDays: z.number(),
  notes: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Supplier = z.infer<typeof supplierSchema>;
export type SupplierPage = {
  data: Supplier[];
  meta: { hasMore: boolean; nextCursor: string | null };
};
export type SupplierDraft = z.input<typeof supplierCreateSchema>;
export async function listSuppliers(
  request: Request,
  options: { q: string; status: string; cursor?: string; signal?: AbortSignal },
): Promise<SupplierPage> {
  const params = new URLSearchParams({ q: options.q, status: options.status, limit: '25' });
  if (options.cursor) params.set('cursor', options.cursor);
  return request(
    `/suppliers?${params}`,
    z.object({
      data: z.array(supplierSchema),
      meta: z.object({ hasMore: z.boolean(), nextCursor: z.string().nullable() }),
    }),
    { signal: options.signal },
  );
}
export async function getSupplier(request: Request, id: string) {
  return (await request(`/suppliers/${encodeURIComponent(id)}`, apiSuccessSchema(supplierSchema)))
    .data;
}
export async function createSupplier(request: Request, body: SupplierDraft) {
  return (
    await request('/suppliers', apiSuccessSchema(supplierSchema), {
      method: 'POST',
      body: supplierCreateSchema.parse(body),
    })
  ).data;
}
export async function updateSupplier(
  request: Request,
  id: string,
  body: z.input<typeof supplierUpdateSchema>,
) {
  return (
    await request(`/suppliers/${encodeURIComponent(id)}`, apiSuccessSchema(supplierSchema), {
      method: 'PATCH',
      body: supplierUpdateSchema.parse(body),
    })
  ).data;
}
export async function listActivity(request: Request, id: string, cursor?: string) {
  const params = new URLSearchParams({ limit: '25' });
  if (cursor) params.set('cursor', cursor);
  return request(
    `/suppliers/${encodeURIComponent(id)}/activity?${params}`,
    z.object({
      data: z.array(
        z.object({
          id: z.string(),
          at: z.iso.datetime(),
          action: z.string(),
          actorId: z.string().nullable(),
          before: z.unknown().nullable(),
          after: z.unknown().nullable(),
        }),
      ),
      meta: z.object({ hasMore: z.boolean(), nextCursor: z.string().nullable() }),
    }),
  );
}
export async function findDuplicates(
  request: Request,
  values: Record<string, string>,
  excludeId?: string,
) {
  const params = new URLSearchParams(
    Object.fromEntries(
      ['name', 'email', 'phone', 'kraPin'].flatMap((key) =>
        values[key] ? [[key, values[key]!]] : [],
      ),
    ),
  );
  if (excludeId) params.set('excludeId', excludeId);
  return (
    await request(
      `/suppliers/duplicates?${params}`,
      z.object({
        data: z.array(
          z.object({
            id: z.string(),
            supplierNo: z.string(),
            name: z.string(),
            email: z.string().nullable(),
            phone: z.string().nullable(),
            kraPinLast4: z.string().nullable(),
            isActive: z.boolean(),
          }),
        ),
      }),
    )
  ).data;
}
