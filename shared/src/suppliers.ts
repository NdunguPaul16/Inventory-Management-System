import { z } from 'zod';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || undefined)
    .optional();
const kraPin = z
  .string()
  .trim()
  .toUpperCase()
  .transform((value) => value.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^[A-Z0-9]{5,20}$/));
const optionalEmail = z
  .union([z.email().trim().toLowerCase().max(254), z.literal('')])
  .optional()
  .transform((value) => value || undefined);

export const supplierCreateSchema = z.strictObject({
  name: z.string().trim().min(2).max(160),
  legalName: optionalText(200),
  contactName: optionalText(120),
  email: optionalEmail,
  phone: optionalText(40),
  address: optionalText(500),
  kraPin: z
    .union([kraPin, z.literal('')])
    .optional()
    .transform((value) => value || undefined),
  supportedCurrencies: z
    .array(
      z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{3}$/),
    )
    .min(1)
    .max(20)
    .refine((values) => new Set(values).size === values.length, 'Currencies must be unique'),
  paymentTermsDays: z.number().int().min(0).max(365).default(0),
  notes: optionalText(2000),
});

export const supplierUpdateSchema = supplierCreateSchema
  .partial()
  .extend({ isActive: z.boolean().optional(), kraPin: z.union([kraPin, z.literal('')]).optional() })
  .refine(
    (value) => Object.values(value).some((entry) => entry !== undefined),
    'At least one field is required',
  );

export const supplierIdParamsSchema = z.strictObject({ id: z.string().regex(/^[a-f\d]{24}$/i) });
export const supplierListQuerySchema = z.strictObject({
  q: z.string().trim().max(100).default(''),
  status: z.enum(['all', 'active', 'inactive']).default('active'),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(500).optional(),
});
export const supplierActivityQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(500).optional(),
});
export const supplierDuplicateQuerySchema = z
  .strictObject({
    name: z.string().trim().max(160).optional(),
    email: z.email().trim().toLowerCase().optional(),
    phone: z.string().trim().max(40).optional(),
    kraPin: kraPin.optional(),
    excludeId: z
      .string()
      .regex(/^[a-f\d]{24}$/i)
      .optional(),
  })
  .refine(
    (value) => Boolean(value.name || value.email || value.phone || value.kraPin),
    'At least one supplier field is required',
  );

export type SupplierCreateInput = z.infer<typeof supplierCreateSchema>;
export type SupplierUpdateInput = z.infer<typeof supplierUpdateSchema>;
export type SupplierListQuery = z.infer<typeof supplierListQuerySchema>;
export type SupplierActivityQuery = z.infer<typeof supplierActivityQuerySchema>;
export type SupplierDuplicateQuery = z.infer<typeof supplierDuplicateQuerySchema>;
