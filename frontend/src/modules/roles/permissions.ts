import type { RoleRecord } from './api/roles';

/** Known permissions from current routes and seeded roles; backend remains authoritative. */
const KNOWN_PERMISSIONS = [
  '*',
  'users.read',
  'users.create',
  'users.update',
  'roles.read',
  'roles.create',
  'roles.update',
  'dashboard.read',
  'reports.read',
  'reports.*',
  'inventory.categories.read',
  'inventory.categories.create',
  'inventory.categories.update',
  'inventory.items.read',
  'inventory.items.create',
  'inventory.items.update',
  'inventory.locations.read',
  'inventory.locations.create',
  'inventory.locations.update',
  'inventory.balances.read',
  'inventory.layers.read',
  'inventory.movements.read',
  'inventory.reconciliation.read',
  'inventory.counts.read',
  'inventory.counts.freeze',
  'inventory.counts.enter',
  'inventory.counts.approve',
  'inventory.counts.post',
  'inventory.requests.read',
  'inventory.opening.request',
  'inventory.opening.approve',
  'inventory.opening.post',
  'inventory.adjustments.request',
  'inventory.adjustments.approve',
  'inventory.adjustments.post',
  'inventory.movements.reverse.request',
  'inventory.movements.reverse.approve',
  'inventory.movements.reverse.post',
  'inventory.transfers.post',
  'inventory.valuation.read',
  'suppliers.read',
  'suppliers.create',
  'suppliers.update',
  'suppliers.activity.read',
  'purchasing.*',
  'purchasing.approve',
  'boms.*',
  'production.*',
  'customers.read',
  'customers.create',
  'sales.read',
  'sales.quotes.create',
  'sales.orders.create',
  'sales.invoices.create',
  'sales.approve',
  'deliveries.create',
  'deliveries.read',
  'receipts.create',
  'finance.*',
  'settings.read',
  'audit.read',
] as const;

const MODULE_NAMES: Record<string, string> = {
  '*': 'Full access',
  users: 'Users',
  roles: 'Roles',
  dashboard: 'Dashboard',
  inventory: 'Inventory',
  suppliers: 'Suppliers',
  purchasing: 'Purchasing',
  boms: 'Bills of materials',
  production: 'Workshop',
  customers: 'Customers',
  sales: 'Sales',
  deliveries: 'Deliveries',
  receipts: 'Receipts',
  finance: 'Finance',
  reports: 'Reports',
  settings: 'Settings',
  audit: 'Audit',
};

export interface PermissionGroup {
  name: string;
  permissions: string[];
}

const verbs: Record<string, string> = {
  read: 'View',
  create: 'Create',
  update: 'Edit',
  request: 'Request',
  approve: 'Approve',
  post: 'Post',
  freeze: 'Freeze',
  enter: 'Enter',
};
const subjects: Record<string, string> = {
  'inventory.balances': 'stock balances',
  'inventory.layers': 'FIFO cost layers',
  'inventory.movements': 'stock movements',
  'inventory.movements.reverse': 'stock reversals',
  'inventory.counts': 'stock counts',
  'inventory.requests': 'stock requests',
  'inventory.categories': 'product categories',
  'inventory.items': 'items',
  'inventory.locations': 'locations',
  'inventory.valuation': 'stock valuation',
  'inventory.opening': 'opening stock',
  'inventory.transfers': 'stock transfers',
  'inventory.adjustments': 'stock adjustments',
  'inventory.reconciliation': 'stock reconciliation',
  'suppliers.activity': 'supplier activity',
  audit: 'audit history',
  roles: 'roles',
  users: 'users',
  suppliers: 'suppliers',
  purchasing: 'purchases',
};

export function permissionLabel(code: string) {
  if (code === '*') return 'Full access to all modules';
  const parts = code.split('.');
  const action = parts.pop()!;
  const scope = parts.join('.');
  if (action === '*') return 'All actions in ' + (MODULE_NAMES[scope] ?? scope);
  if (!Object.hasOwn(verbs, action)) return 'Custom permission';
  return verbs[action] + ' ' + (subjects[scope] ?? scope.replaceAll('.', ' '));
}

export function groupPermissions(permissions: readonly string[]): PermissionGroup[] {
  const groups = new Map<string, string[]>();
  for (const permission of [...new Set(permissions)].sort()) {
    const module = permission === '*' ? '*' : permission.split('.')[0]!;
    const name = MODULE_NAMES[module] ?? module;
    const group = groups.get(name) ?? [];
    group.push(permission);
    groups.set(name, group);
  }
  return [...groups.entries()].map(([name, entries]) => ({ name, permissions: entries }));
}

export function permissionChoices(
  roles: readonly RoleRecord[],
  additional: readonly string[] = [],
): PermissionGroup[] {
  return groupPermissions([
    ...KNOWN_PERMISSIONS,
    ...roles.flatMap((role) => role.permissions),
    ...additional,
  ]);
}
