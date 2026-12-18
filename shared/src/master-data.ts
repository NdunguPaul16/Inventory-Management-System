import { z } from 'zod';
import { objectIdSchema } from './inventory.js';

export const ITEM_TYPES = [
  'RAW_MATERIAL',
  'COMPONENT',
  'FINISHED_GOOD',
  'TRADING_GOOD',
  'CONSUMABLE',
  'SERVICE',
] as const;
export const LOCATION_TYPES = ['WAREHOUSE', 'WORKSHOP', 'SHOWROOM', 'IN_TRANSIT'] as const;

const code = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .transform((value) => value.toUpperCase());
const name = z.string().trim().min(2).max(160);
const nonnegativeQuantity = z
  .string()
  .trim()
  .max(80)
  .regex(/^\d+(?:\.\d+)?$/, 'must be a nonnegative decimal quantity');
export const positiveUnitQuantitySchema = nonnegativeQuantity.refine(
  (value) => /[1-9]/.test(value),
  'must be greater than zero',
);
// Suggestions only. No unit or packaging factor is inferred when a code is selected.
export const COMMON_UNITS = [
  ['PCS', 'Pieces'],
  ['KG', 'Kilograms'],
  ['G', 'Grams'],
  ['L', 'Litres'],
  ['ML', 'Millilitres'],
  ['M', 'Metres'],
  ['SHEET', 'Sheets'],
  ['BAG', 'Bags'],
  ['BOX', 'Boxes'],
  ['CARTON', 'Cartons'],
  ['BUNDLE', 'Bundles'],
  ['ROLL', 'Rolls'],
] as const;

export const unitCodeSchema = code.pipe(
  z
    .string()
    .max(80)
    .regex(
      /^\p{L}[\p{L}\p{M}\p{N}_-]*$/u,
      'Enter a unit code such as BUNDLE without a quantity or spaces. Start with a letter.',
    ),
);
// Stored values predate the stricter input rules. Keep old rows readable without rewriting them.
export const storedUnitConversionSchema = z.strictObject({
  unit: z.string().min(1),
  baseQuantity: positiveUnitQuantitySchema,
});
export const unitConversionSchema = storedUnitConversionSchema.extend({ unit: unitCodeSchema });
const conversions = z
  .array(unitConversionSchema)
  .max(20)
  .superRefine((values, ctx) => {
    const seen = new Set<string>();
    values.forEach(({ unit }, i) => {
      if (seen.has(unit))
        ctx.addIssue({
          code: 'custom',
          message: 'This conversion unit is already listed.',
          path: [i, 'unit'],
        });
      seen.add(unit);
    });
  });

function checkBaseUnit(
  value: {
    baseUnit?: string | undefined;
    unitConversions?: z.infer<typeof conversions> | undefined;
  },
  ctx: z.RefinementCtx,
) {
  value.unitConversions?.forEach(({ unit }, i) => {
    if (unit === value.baseUnit)
      ctx.addIssue({
        code: 'custom',
        message: 'Choose a conversion unit different from the base unit.',
        path: ['unitConversions', i, 'unit'],
      });
  });
}

export const itemUnitsSchema = z
  .object({ baseUnit: unitCodeSchema, unitConversions: conversions })
  .superRefine(checkBaseUnit);

const itemFields = z.strictObject({
  sku: code,
  categoryId: objectIdSchema.nullable().optional(),
  name,
  type: z.enum(ITEM_TYPES),
  baseUnit: unitCodeSchema,
  description: z.string().trim().max(2000).optional(),
  unitConversions: conversions.optional(),
  reorderLevel: nonnegativeQuantity.nullable().optional(),
  reorderQty: positiveUnitQuantitySchema.nullable().optional(),
  leadTimeDays: z.number().int().min(0).max(3650).nullable().optional(),
  trackSerial: z.boolean(),
  trackBatch: z.boolean(),
});
export const createItemSchema = itemFields
  .extend({
    trackSerial: z.boolean().default(false),
    trackBatch: z.boolean().default(false),
  })
  .superRefine(checkBaseUnit);
export const updateItemSchema = itemFields
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .superRefine(checkBaseUnit)
  .refine((value) => Object.keys(value).length > 0, 'at least one field is required');

export const createLocationSchema = z.strictObject({
  code,
  name,
  type: z.enum(LOCATION_TYPES),
});
export const updateLocationSchema = createLocationSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0, 'at least one field is required');

export const masterDataQuerySchema = z.object({
  q: z.string().trim().max(100).default(''),
  status: z.enum(['all', 'active', 'inactive']).default('all'),
  before: objectIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const itemQuerySchema = masterDataQuerySchema.extend({
  type: z.enum(ITEM_TYPES).optional(),
  categoryId: z.union([objectIdSchema, z.literal('uncategorized')]).optional(),
});

export function categoryNameKey(value: string) {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ').toUpperCase();
}
export const createCategorySchema = z.strictObject({
  name: z
    .string()
    .max(500)
    .transform((s) => s.normalize('NFC').trim().replace(/\s+/gu, ' '))
    .pipe(
      z
        .string()
        .min(2, 'Use at least two characters for the category name.')
        .max(100, 'Keep the category name within 100 characters.')
        .regex(/[\p{L}\p{N}]/u, 'Include a letter or number in the category name.'),
    ),
  description: z.string().trim().max(500, 'Keep the description within 500 characters.').optional(),
});
export const updateCategorySchema = createCategorySchema
  .partial()
  .extend({
    version: z.number().int().nonnegative(),
    isActive: z.boolean().optional(),
  })
  .refine(
    ({ name, description, isActive }) =>
      name !== undefined || description !== undefined || isActive !== undefined,
    'Choose a category field to update.',
  );
export const categoryQuerySchema = masterDataQuerySchema.strict();
export const categorySummarySchema = z.object({
  id: objectIdSchema,
  name: z.string(),
  isActive: z.boolean(),
});
export const categoryRecordSchema = categorySummarySchema.extend({
  description: z.string(),
  version: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type CategoryRecord = z.infer<typeof categoryRecordSchema>;
export type CategorySummary = z.infer<typeof categorySummarySchema>;
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type ItemQuery = z.infer<typeof itemQuerySchema>;

export type CreateItemInput = z.infer<typeof createItemSchema>;
export type UpdateItemInput = z.infer<typeof updateItemSchema>;
export type CreateLocationInput = z.infer<typeof createLocationSchema>;
export type UpdateLocationInput = z.infer<typeof updateLocationSchema>;
export type MasterDataQuery = z.infer<typeof masterDataQuerySchema>;
