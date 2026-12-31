import { OverviewPage } from '../modules/dashboard/pages/OverviewPage';
import type { RouteObject } from 'react-router';
import { PlaceholderPage } from '../components/PlaceholderPage';
import { SystemStatusPage } from '../modules/dashboard/pages/SystemStatusPage';
import { LoginPage } from '../modules/auth/pages/LoginPage';
import { ProtectedRoute } from '../modules/auth/components/ProtectedRoute';
import { PermissionGate } from '../modules/auth/components/PermissionGate';

import { AppLayout } from './AppLayout';
import { PLACEHOLDER_ROUTES, SYSTEM_STATUS_PATH } from './navigation';
import {
  UsersPage,
  RolesPage,
  StockBalancesPage,
  ItemStockPage,
  StockCountsPage,
  StockTransfersPage,
  StockAdjustmentsPage,
  OpeningStockPage,
  StockReconciliationPage,
  MasterDataPage,
  CategoriesPage,
  CustomersPage,
  DraftSalesPage,
  PickingPage,
  ReportsPage,
  ReceiptsPage,
  ShiftsPage,
  PricingPage,
  SuppliersPage,
  OrdersPage,
  ReceivingPage,
  AccessPage,
  ResponsibilitiesPage,
  AuditHistoryPage,
} from './LazyPages';

export const routes: RouteObject[] = [
  { path: '/login', element: <LoginPage /> },
  {
    element: <ProtectedRoute />,
    children: [
      {
        path: '/',
        element: <AppLayout />,
        children: [
          { index: true, element: <OverviewPage /> },
          { path: SYSTEM_STATUS_PATH, element: <SystemStatusPage /> },
          {
            path: '/settings/purchasing-responsibilities',
            element: (
              <PermissionGate anyOf={['purchasing.access.request', 'purchasing.access.review']}>
                <ResponsibilitiesPage />
              </PermissionGate>
            ),
          },
          {
            path: '/purchasing/access',
            element: (
              <PermissionGate anyOf={['purchasing.access.request', 'purchasing.access.review']}>
                <AccessPage />
              </PermissionGate>
            ),
          },
          {
            path: '/purchasing/grns',
            element: (
              <PermissionGate permission="purchasing.receipts.read">
                <ReceivingPage />
              </PermissionGate>
            ),
          },
          {
            path: '/purchasing/orders',
            element: (
              <PermissionGate permission="purchasing.orders.read">
                <OrdersPage />
              </PermissionGate>
            ),
          },
          {
            path: '/finance/shifts',
            element: (
              <PermissionGate permission="shifts.read">
                <ShiftsPage />
              </PermissionGate>
            ),
          },
          {
            path: '/finance/receipts',
            element: (
              <PermissionGate permission="receipts.history">
                <ReceiptsPage />
              </PermissionGate>
            ),
          },
          {
            path: '/reports/trading',
            element: (
              <PermissionGate
                anyOf={['reports.read', 'purchasing.orders.read', 'purchasing.receipts.read']}
              >
                <ReportsPage />
              </PermissionGate>
            ),
          },
          {
            path: '/sales/picking',
            element: (
              <PermissionGate permission="sales.orders.picking">
                <PickingPage />
              </PermissionGate>
            ),
          },
          {
            path: '/sales/drafts',
            element: (
              <PermissionGate permission="sales.drafts.read">
                <DraftSalesPage />
              </PermissionGate>
            ),
          },
          {
            path: '/sales/price-lists',
            element: (
              <PermissionGate permission="sales.pricing.read">
                <PricingPage />
              </PermissionGate>
            ),
          },
          {
            path: '/sales/customers',
            element: (
              <PermissionGate permission="customers.read">
                <CustomersPage />
              </PermissionGate>
            ),
          },
          {
            path: '/purchasing/suppliers',
            element: (
              <PermissionGate permission="suppliers.read">
                <SuppliersPage />
              </PermissionGate>
            ),
          },
          {
            path: '/inventory/categories',
            element: (
              <PermissionGate permission="inventory.categories.read">
                <CategoriesPage />
              </PermissionGate>
            ),
          },
          {
            path: '/inventory/items',
            element: (
              <PermissionGate permission="inventory.items.read">
                <MasterDataPage kind="items" />
              </PermissionGate>
            ),
          },
          {
            path: '/inventory/locations',
            element: (
              <PermissionGate permission="inventory.locations.read">
                <MasterDataPage kind="locations" />
              </PermissionGate>
            ),
          },
          {
            path: '/settings/users',
            element: (
              <PermissionGate permission="users.read">
                <UsersPage />
              </PermissionGate>
            ),
          },
          {
            path: '/audit',
            element: (
              <PermissionGate permission="audit.read">
                <AuditHistoryPage />
              </PermissionGate>
            ),
          },
          {
            path: '/settings/roles',
            element: (
              <PermissionGate permission="roles.read">
                <RolesPage />
              </PermissionGate>
            ),
          },
          {
            path: '/inventory/balances',
            element: (
              <PermissionGate permission="inventory.balances.read">
                <StockBalancesPage />
              </PermissionGate>
            ),
          },
          {
            path: '/inventory/items/:itemId/stock',
            element: (
              <PermissionGate permission="inventory.balances.read">
                <ItemStockPage />
              </PermissionGate>
            ),
          },
          {
            path: '/inventory/counts',
            element: (
              <PermissionGate permission="inventory.counts.read">
                <StockCountsPage />
              </PermissionGate>
            ),
          },
          {
            path: '/inventory/reconciliation',
            element: (
              <PermissionGate permission="inventory.reconciliation.read">
                <StockReconciliationPage />
              </PermissionGate>
            ),
          },
          {
            path: '/inventory/transfers',
            element: (
              <PermissionGate permission="inventory.transfers.post">
                <StockTransfersPage />
              </PermissionGate>
            ),
          },
          {
            path: '/inventory/opening-stock',
            element: (
              <PermissionGate anyOf={['inventory.opening.request', 'inventory.requests.read']}>
                <OpeningStockPage />
              </PermissionGate>
            ),
          },
          {
            path: '/inventory/adjustments',
            element: (
              <PermissionGate anyOf={['inventory.requests.read', 'inventory.adjustments.request']}>
                <StockAdjustmentsPage />
              </PermissionGate>
            ),
          },
          // Each later phase swaps its placeholders for real pages.
          ...PLACEHOLDER_ROUTES.map(({ path, label, phase, permission }) => ({
            path,
            element: (
              <PermissionGate permission={permission}>
                <PlaceholderPage title={label} phase={phase} />
              </PermissionGate>
            ),
          })),
          { path: '*', element: <PlaceholderPage title="Page not found" phase={0} /> },
        ],
      },
    ],
  },
];
