import { z } from 'zod';
import { objectIdSchema } from './inventory.js';
import { nonnegativeQuantity, positiveUnitQuantitySchema } from './unit-values.js';
const id = objectIdSchema.transform((value) => value.toLowerCase());
const version = z.number().int().positive();
export const salesWarehouse = z.strictObject({ id, code: z.string(), name: z.string() });
export const salesWarehouseResult = z.strictObject({ data: z.array(salesWarehouse) });
export const salesAvailabilityInput = z.strictObject({ warehouseId: id, version });
export type SalesAvailabilityInput = z.infer<typeof salesAvailabilityInput>;
export const salesAvailabilityResult = z.strictObject({
  data: salesAvailabilityInput.extend({
    rows: z.array(
      z.strictObject({
        itemId: id,
        sku: z.string(),
        baseUnit: z.string(),
        required: positiveUnitQuantitySchema,
        available: nonnegativeQuantity,
        enough: z.boolean(),
      }),
    ),
  }),
});
