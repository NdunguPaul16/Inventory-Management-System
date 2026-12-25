import { useQuery } from '@tanstack/react-query';
import { poAction, poPermissions, z } from '@ims/shared';
import { useAuth } from '../auth/auth-context';
export const ordersPath = '/purchase-orders';
export function localTime(date: string) {
  return new Date(date).toLocaleString('en-KE', {
    timeZone: 'Africa/Nairobi',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}
export function useOrderAccess() {
  const { user, authorizedRequest } = useAuth();
  return useQuery({
    queryKey: ['purchase-access', user?.id, user?.permissions],
    enabled: !!user?.permissions.includes(poPermissions.read),
    queryFn: async ({ signal }) =>
      (
        await authorizedRequest(ordersPath + '/access', z.object({ data: z.array(poAction) }), {
          signal,
        })
      ).data,
    retry: false,
    gcTime: 0,
    staleTime: 15000,
    refetchOnWindowFocus: true,
  });
}
