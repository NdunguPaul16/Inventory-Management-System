import { useQuery } from '@tanstack/react-query';
import { receiptActions, receiptPermissions, z } from '@ims/shared';
import { useAuth } from '../auth/auth-context';
export const grnPath = '/goods-received-notes';

export function useReceiptAccess() {
  const { user, authorizedRequest } = useAuth();
  return useQuery({
    queryKey: ['receiving-access', user?.id, user?.permissions],
    enabled: !!user?.permissions.includes(receiptPermissions.read),
    queryFn: async ({ signal }) =>
      (
        await authorizedRequest(grnPath + '/access', z.object({ data: z.array(receiptActions) }), {
          signal,
        })
      ).data,
    retry: false,
    gcTime: 0,
    staleTime: 15000,
    refetchOnWindowFocus: true,
  });
}
