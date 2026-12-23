import { apiSuccessSchema, balanceSchema, z } from '@ims/shared';
import type { AuthContextValue } from '../../auth/auth-context';

export { decimalSchema } from '@ims/shared';
const balancesResponseSchema = apiSuccessSchema(z.array(balanceSchema));
export type BalanceRecord = z.infer<typeof balanceSchema>;

export const BALANCE_PAGE_SIZE = 20;

export async function getBalances(
  request: AuthContextValue['authorizedRequest'],
  signal?: AbortSignal,
  options: {
    itemId?: string;
    locationId?: string;
    locationCode?: string;
    q?: string;
    before?: string;
    limit?: number;
    exportPage?: boolean;
  } = {},
): Promise<BalanceRecord[]> {
  const params = new URLSearchParams({ limit: String(options.limit ?? BALANCE_PAGE_SIZE) });
  if (options.itemId) params.set('itemId', options.itemId);
  if (options.locationId) params.set('locationId', options.locationId);
  if (options.locationCode) params.set('locationCode', options.locationCode);
  if (options.q) params.set('q', options.q);
  if (options.before) params.set('before', options.before);
  const path = `/inventory/balances${options.exportPage ? '/export' : ''}?${params}`;
  return (await request(path, balancesResponseSchema, { signal })).data;
}

// Keep inactive snapshots out of the next visit and ask the server again on focus.
export const stockReadOptions = { gcTime: 0, staleTime: 0, refetchOnWindowFocus: true } as const;
