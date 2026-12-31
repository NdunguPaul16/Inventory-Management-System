import type { RoleRecord } from './api/roles';
import { isPurchasingGrant, KNOWN_PERMISSIONS } from '@ims/shared';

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
  customers: 'customers',
  purchasing: 'purchases',
};

const descriptions = new Map([
  ['inventory.costs.read', 'View FIFO and recorded stock costs'],
  ['purchasing.receipts.costs.read', 'View approved order and receipt amounts'],
  ['inventory.balances.export', 'Export stock balances within existing viewing rights'],
  ['sales.reviews.request', 'Request a commercial review of own draft'],
  ['sales.reviews.review', 'Review another seller’s submitted draft'],
  ['sales.reviews.price', 'Review manual and overridden selling prices'],
  ['sales.reviews.margin', 'Approve a margin exception'],
  ['sales.reviews.belowCost', 'Approve a below-cost exception'],
  ['sales.reviews.evidence', 'Inspect commercial review evidence'],
  ['sales.orders.confirm', 'Confirm independently approved sales at assigned warehouses'],
  ['sales.orders.read', 'View own confirmed sales orders'],
  ['sales.orders.picking', 'Preview outstanding sales and stock at assigned warehouses'],
  ['sales.orders.delivery.read', 'Read draft delivery notes and revisions at assigned warehouses'],
  ['sales.orders.delivery.create', 'Prepare draft delivery notes'],
  ['sales.orders.delivery.edit', 'Revise draft delivery notes'],
  ['sales.orders.delivery.check', 'Independently check delivery readiness without posting'],
  ['sales.orders.delivery.print', 'Print draft delivery notes'],
  ['sales.orders.delivery.export', 'Export draft delivery notes to Excel'],
  ['sales.orders.delivery.release', 'Independently check a delivery for issue'],
  ['sales.orders.delivery.issue', 'Issue stock against a checked delivery'],
  ['sales.orders.delivery.history', 'Read posted deliveries at assigned warehouses'],
  ['sales.orders.delivery.costs', 'Inspect actual delivery costs with stock cost access'],
  ['sales.orders.reversal.read', 'Read delivery correction history'],
  ['sales.orders.reversal.request', 'Request corrections before dispatch'],
  ['sales.orders.reversal.review', 'Independently review delivery corrections'],
  ['sales.orders.reversal.post', 'Restore stock for approved delivery corrections'],
  ['sales.orders.reversal.print', 'Print posted delivery corrections'],
  ['sales.orders.reversal.export', 'Export posted delivery corrections'],
  ['sales.orders.returns.read', 'View customer returns'],
  ['sales.orders.returns.request', 'Request a customer return'],
  ['sales.orders.returns.receive', 'Record returned goods in custody'],
  ['sales.orders.returns.inspect', 'Inspect and classify returned goods'],
  ['sales.orders.returns.review', 'Independently approve customer returns'],
  ['sales.orders.returns.post', 'Post approved customer returns'],
  ['sales.orders.returns.print', 'Print posted customer returns'],
  ['sales.orders.returns.export', 'Export posted customer returns'],
  ['sales.orders.returns.costs', 'Reconcile customer return costs'],
  ['reports.close.read', 'Review the trading day for assigned customers and warehouses'],
  ['reports.close.stock', 'Compare warehouse-wide movements and FIFO value during day review'],
  ['reports.close.export', 'Copy authorized day summaries to print or Excel'],
  ['sales.orders.reports.margin', 'Review provisional margins on your completed sales lines'],
  ['sales.orders.delivery.postedPrint', 'Print posted delivery notes'],
  ['sales.orders.delivery.postedExport', 'Export posted delivery quantities to Excel'],
  ['sales.orders.copy', 'Print confirmed sales orders'],
  ['sales.orders.export', 'Export confirmed sales orders'],
  ['sales.orders.billing.read', 'Check private billing readiness for your assigned sales'],
  ['sales.orders.billing.export', 'Export billing quantities and potential amounts to Excel'],
  [
    'sales.orders.reconciliation.read',
    'Review invoice exceptions for assigned customers and warehouses',
  ],
  ['sales.orders.reconciliation.export', 'Export private invoice reconciliation amounts to Excel'],
  ['sales.orders.credits.read', 'Review fictional credit notes and eligible quantities'],
  ['sales.orders.credits.prepare', 'Prepare and submit fictional credits'],
  ['sales.orders.credits.review', 'Independently approve or reject fictional credits'],
  ['sales.orders.credits.issue', 'Number an approved fictional credit'],
  ['sales.orders.credits.recover', 'Check an existing fictional credit outcome'],
  ['sales.orders.credits.print', 'Print an accepted fictional credit or save a PDF'],
  ['sales.orders.credits.export', 'Export an accepted fictional credit to Excel'],
  ['sales.orders.issuance.read', 'Review fictional invoice history'],
  ['sales.orders.issuance.issue', 'Confirm a fictional invoice after independent review'],
  ['sales.orders.issuance.recover', 'Look up the original fictional invoice outcome'],
  ['sales.orders.issuance.print', 'Print accepted fictional invoices or save a PDF'],
  ['sales.orders.issuance.export', 'Export accepted fictional invoices to Excel'],
  ['sales.reviews.withdraw', 'Withdraw own commercial approval before confirmation'],
  ['sales.drafts.read', 'View own draft sales and selling prices'],
  ['sales.drafts.create', 'Create draft sales'],
  ['sales.drafts.edit', 'Revise own draft sales'],
  ['sales.drafts.price', 'Enter and change draft selling prices'],
  ['sales.drafts.copy', 'Print and export own draft sales'],
  ['sales.pricing.read', 'View selling prices and customer lists'],
  ['sales.pricing.manage', 'Manage prices, lists and customer assignments'],
  ['sales.pricing.history', 'Review earlier selling prices and assignments'],
  ['sales.pricing.resolve', 'Look up the applicable selling price'],
  ['sales.pricing.override', 'Override a draft selling price with a reason'],
  ['customers.read', 'View customers and profile contacts'],
  ['customers.update', 'Edit customer names and contact details'],
  ['customers.deactivate', 'Deactivate or reactivate customers'],
  ['purchasing.access.request', 'Request or withdraw purchasing access'],
  ['purchasing.access.review', 'Review or withdraw purchasing access'],
  ['purchasing.orders.read', 'View orders at the approved warehouse'],
  ['purchasing.receipts.read', 'View deliveries at the approved warehouse'],
  ['purchasing.receipts.prepare', 'Record and correct deliveries'],
  ['purchasing.receipts.submit', 'Submit deliveries for review'],
  ['purchasing.receipts.review', 'Check deliveries and return for correction'],
  ['purchasing.receipts.post', 'Post independently reviewed deliveries to stock'],
  ['purchasing.receipts.reverse', 'Reverse independent unused deliveries'],
  ['purchasing.receipts.export', 'Print and export goods received notes'],
  ['purchasing.receipts.audit', 'Review goods received note history'],
  ['purchasing.receipts.reconcile', 'Check received quantities and values against stock'],
  ['purchasing.drafts.create', 'Create purchase order drafts'],
  ['purchasing.drafts.edit', 'Edit purchase order drafts'],
  ['purchasing.orders.submit', 'Submit purchase orders'],
  ['purchasing.orders.approve', 'Approve independent purchase orders'],
  ['purchasing.orders.reject', 'Reject independent purchase orders'],
  ['purchasing.audit.read', 'Review purchase order history'],
  ['purchasing.orders.export', 'Print and export purchase orders'],
]);
export function permissionLabel(code: string) {
  if (descriptions.has(code)) return descriptions.get(code)!;
  if (code === '*')
    return 'General access except purchase orders and purchasing access management. Excludes goods received.';
  if (code.startsWith('purchasing.') && code.endsWith('.*'))
    return 'Excludes purchase orders and purchasing access management. Excludes goods received.';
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
  return groupPermissions(
    [...KNOWN_PERMISSIONS, ...roles.flatMap((role) => role.permissions), ...additional].filter(
      (k) => !isPurchasingGrant(k),
    ),
  );
}
