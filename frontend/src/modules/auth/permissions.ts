import {
  commercialRights,
  pickingPermissions,
  settlementRead,
  settlementRights,
  shiftRights,
  type AuthUser,
} from '@ims/shared';
import type { NavSection } from '../../app/navigation';

/** Mirrors the backend's exact and module-wildcard permission matching. */
export function hasPermission(permissions: readonly string[], permission: string): boolean {
  return permissions.some(
    (candidate) =>
      candidate === '*' ||
      candidate === permission ||
      (candidate.endsWith('.*') && permission.startsWith(candidate.slice(0, -1))),
  );
}

export function canAccess(user: AuthUser, permission?: string): boolean {
  if (permission?.startsWith('shifts.'))
    return (
      user.permissions.includes(permission) &&
      (permission !== shiftRights.read || settlementRead.every((p) => user.permissions.includes(p)))
    );
  if (permission === settlementRights.read)
    return settlementRead.every((p) => user.permissions.includes(p));
  if (permission?.startsWith('receipts.')) return user.permissions.includes(permission);
  if (permission === commercialRights.picking)
    return pickingPermissions.every((p) => user.permissions.includes(p));
  if (
    permission === 'inventory.costs.read' ||
    permission === 'reports.read' ||
    permission === 'inventory.valuation.read' ||
    permission === 'inventory.balances.export'
  )
    return user.permissions.includes(permission);
  if (permission?.startsWith('sales.reviews.') || permission?.startsWith('sales.orders.'))
    return user.permissions.includes(permission);
  if (permission?.startsWith('sales.pricing.'))
    return (
      user.permissions.includes(permission) &&
      hasPermission(user.permissions, 'customers.read') &&
      hasPermission(user.permissions, 'inventory.items.read')
    );
  if (permission?.startsWith('sales.drafts.'))
    return (
      user.permissions.includes(permission) &&
      user.permissions.includes('sales.drafts.read') &&
      hasPermission(user.permissions, 'customers.read') &&
      hasPermission(user.permissions, 'inventory.items.read')
    );
  if (permission?.startsWith('purchasing.receipts.'))
    return (
      user.roles.length === 1 && !user.roles[0]?.isSystem && user.permissions.includes(permission)
    );
  if (permission?.startsWith('purchasing.access.'))
    return (
      user.roles.length === 1 &&
      !user.roles[0]?.isSystem &&
      user.permissions.length === 1 &&
      user.permissions[0] === permission
    );
  if (permission === 'purchasing.orders.read') return user.permissions.includes(permission);
  return !permission || hasPermission(user.permissions, permission);
}

export function visibleNavigation(sections: NavSection[], user: AuthUser): NavSection[] {
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter(
        (item) =>
          canAccess(user, item.permission) &&
          (!item.anyOf || item.anyOf.some((permission) => canAccess(user, permission))),
      ),
    }))
    .filter((section) => section.items.length > 0);
}
