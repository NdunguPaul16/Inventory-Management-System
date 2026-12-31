import { apiSuccessSchema, objectIdSchema, z } from '@ims/shared';
import type { AuthContextValue } from '../../auth/auth-context';

const differenceSchema = z.object({
  itemId: objectIdSchema,
  locationId: objectIdSchema,
  balanceQty: z.string(),
  ledgerQty: z.string(),
  layerQty: z.string(),
  balanceValue: z.number().int().optional(),
  ledgerValue: z.number().int().optional(),
  layerValue: z.number().int().optional(),
});

const reconciliationSchema = z.object({
  quantityOnly: z.boolean().optional(),
  checked: z.number().int().nonnegative(),
  differences: z.array(differenceSchema),
});

export type ReconciliationResult = z.infer<typeof reconciliationSchema>;

export async function runReconciliation(
  request: AuthContextValue['authorizedRequest'],
): Promise<ReconciliationResult> {
  return (await request('/inventory/reconciliation', apiSuccessSchema(reconciliationSchema))).data;
}
