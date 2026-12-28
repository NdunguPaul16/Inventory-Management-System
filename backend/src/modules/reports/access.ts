import mongoose from 'mongoose';
import {
  commercialRights as r,
  poPermissions,
  receiptPermissions,
  type reportOption,
  type ReportKind,
  type z,
} from '@ims/shared';
import type { AuthContext } from '../../middleware/require-permission.js';
import { getUserWithRoles } from '../users/service.js';
import { stockSites, type StockAssignment } from '../inventory/visibility.js';
import { orderScope, purchasingActor } from '../purchases/authority.js';
import { scope as receivingScope } from '../receiving/storage.js';
import { allow, isolated, principal, type CommercialTrial } from '../sales/review-access.js';
import { warehouseOptions } from '../sales/warehouses.js';
import { digest } from '../customers/directory.js';

type Option = z.infer<typeof reportOption>;
export type Context = {
  account: string;
  auth: AuthContext;
  assign: StockAssignment;
  trial: CommercialTrial | undefined;
};
export type Access = Awaited<ReturnType<typeof access>>;
export async function access({ auth, assign, trial, account }: Context) {
  const db = mongoose.connection.db!;
  isolated(trial ?? { db, identify: () => undefined, policy: () => ({ version: 1, floorBps: 0 }) });
  allow(account && db.client.options.credentials?.username === account);
  const id = await purchasingActor(auth);
  const directory = await getUserWithRoles(id);
  allow(
    directory?.user.isActive &&
      directory.roles.length === directory.user.roleIds.length &&
      (!directory.user.lockedUntil || directory.user.lockedUntil <= new Date()),
  );
  const perms = directory.roles.flatMap((r) => r.permissions);
  const has = (...needed: string[]) =>
    needed.every((p) => perms.includes(p) && auth.permissions.includes(p));
  const options: Option[] = [];
  let sites: Option['sites'] = [],
    person = '',
    stamp = '';
  let receiptCosts = false,
    orderTerms = false;
  function add(kind: ReportKind, print = false, excel = print) {
    if (sites.length) options.push({ kind, sites, print, excel });
  }
  // Enrollment procedures deliberately accept only their own exact set of rights.
  if (has(poPermissions.read)) {
    const scope = await orderScope(auth);
    allow(scope.actions.includes('read'));
    sites = await warehouseOptions(scope.sites);
    orderTerms = true;
    add('purchases', scope.actions.includes('export'));
  } else if (has(receiptPermissions.read)) {
    const scope = await receivingScope(auth);
    sites = await warehouseOptions([scope.warehouseId]);
    receiptCosts = scope.actions.includes('costs.read');
    stamp = digest(scope.grant);
    add('purchases', scope.actions.includes('export'));
    add('receipts', scope.actions.includes('export'));
  } else {
    const assigned = stockSites(assign(id));
    allow(assigned !== 'all');
    sites = await warehouseOptions(assigned);
    if (has('reports.read', 'inventory.items.read')) {
      const copy = has('inventory.balances.export');
      if (has('inventory.balances.read')) {
        add('stock', copy);
        add('low', copy);
        add('catalogue', copy);
        if (
          has(
            'inventory.valuation.read',
            'inventory.costs.read',
            'inventory.layers.read',
            'inventory.reconciliation.read',
          )
        )
          add('valuation', copy);
      }
      if (has('inventory.movements.read')) add('movements', copy);
      if (trial?.tax && has(r.picking, 'customers.read', 'inventory.balances.read')) {
        const actor = await mongoose.connection.transaction(
          (s) => principal({ auth, assign, trial }, 'picker', s),
          { readConcern: { level: 'snapshot' } },
        );
        person = actor.person;
        stamp = actor.stamp;
        add('sales', has(r.print), has(r.export));
        const owner = has(r.orders, 'sales.drafts.read');
        if (owner) add('orders', has(r.print), has(r.export));
        if (has(r.issued)) {
          add('deliveries', has(r.issuePrint), has(r.issueExport));
          if (has(r.reversalRead)) add('corrections', has(r.reversalPrint), has(r.reversalExport));
          if (has(r.returnRead)) {
            add('returns', has(r.returnPrint), has(r.returnExport));
            add('custody', has(r.returnPrint), has(r.returnExport));
            if (
              has(
                r.reversalRead,
                r.issueCosts,
                r.returnCosts,
                'inventory.costs.read',
                'inventory.movements.read',
                'inventory.reconciliation.read',
              )
            ) {
              const copies = has(
                  r.issuePrint,
                  r.returnPrint,
                  r.reversalPrint,
                  'inventory.balances.export',
                ),
                sheets = has(
                  r.issueExport,
                  r.returnExport,
                  r.reversalExport,
                  'inventory.balances.export',
                );
              add('costs', copies, sheets);
              if (owner && has(r.reportMargin, r.margin, r.evidence))
                add('margin', copies && has(r.print), sheets && has(r.export));
            }
          }
        }
      }
    }
  }
  allow(options.length);
  return {
    options,
    id,
    person,
    orderTerms,
    receiptCosts,
    canTrack: has('inventory.movements.read', 'inventory.layers.read'),
    proof: digest([id, auth.sessionId, perms, stamp, options]),
  };
}
