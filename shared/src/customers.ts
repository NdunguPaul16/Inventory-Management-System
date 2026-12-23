import { z } from 'zod';

export const customerKind = z.enum(['individual', 'business']);
const id = z.string().regex(/^[a-f0-9]{24}$/);
export const customerParams = z.strictObject({ id });
const name = z
  .string()
  .trim()
  .min(1, 'Enter a customer name.')
  .max(160, 'Use 160 characters or fewer.')
  .regex(/^[^\p{Cc}\p{Cf}]+$/u, 'Remove hidden characters from the name.')
  .regex(/[\p{L}\p{N}]/u, 'Use a name containing letters or numbers.')
  .transform((value) => value.replace(/\s+/gu, ' '));
export const customerQuery = z.strictObject({
  q: z.string().trim().max(160).default(''),
  type: customerKind.optional(),
  status: z.enum(['all', 'active', 'inactive']).default('active'),
  limit: z.number().int().min(1).max(50).default(20),
  cursor: z
    .string()
    .regex(/^[a-f0-9]{24}\.[a-f0-9]{64}$/)
    .optional(),
});

export const customerSummary = z.strictObject({
  id,
  customerNo: z.string().regex(/^CUS-\d{4}-\d{5,}$/),
  name,
  type: customerKind,
  isActive: z.boolean(),
  version: z.number().int().positive(),
});
export const customerPage = z.strictObject({
  data: z.array(customerSummary),
  meta: z.strictObject({ nextCursor: z.string().nullable() }),
});
export const customerChoice = z.strictObject({
  data: customerSummary.extend({ isActive: z.literal(true) }),
  meta: z.strictObject({}),
});
export type CustomerSummary = z.infer<typeof customerSummary>;
export type CustomerQuery = z.infer<typeof customerQuery>;

export const customerFields = z.strictObject({ name, type: customerKind });
export const customerCreate = customerFields.extend({
  requestId: z.uuidv4().transform((value) => value.toLowerCase()),
});
export const customerProfile = customerSummary.extend({
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export const customerResponse = z.strictObject({ data: customerProfile, meta: z.strictObject({}) });
export type CustomerCreate = z.infer<typeof customerCreate>;
export type CustomerProfile = z.infer<typeof customerProfile>;
export const customerConflict = z.strictObject({ matches: z.array(customerSummary).min(1).max(5) });
