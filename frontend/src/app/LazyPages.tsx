import { lazy } from 'react';
export const ReceiptsPage = lazy(() => import('../modules/finance/ReceiptsPage'));
export const ShiftsPage = lazy(() => import('../modules/finance/ShiftsPage'));
export const ReportsPage = lazy(() => import('../modules/reports/ReportsPage'));
export const ReceivingPage = lazy(() => import('../modules/receiving/ReceivingPage'));

export const UsersPage = lazy(() =>
  import('../modules/users/pages/UsersPage').then((module) => ({ default: module.UsersPage })),
);
export const RolesPage = lazy(() =>
  import('../modules/roles/pages/RolesPage').then((module) => ({ default: module.RolesPage })),
);
export const StockBalancesPage = lazy(() =>
  import('../modules/inventory/pages/StockBalancesPage').then((module) => ({
    default: module.StockBalancesPage,
  })),
);
export const ItemStockPage = lazy(() =>
  import('../modules/inventory/pages/ItemStockPage').then((module) => ({
    default: module.ItemStockPage,
  })),
);
export const StockCountsPage = lazy(() =>
  import('../modules/inventory/pages/StockCountsPage').then((module) => ({
    default: module.StockCountsPage,
  })),
);
export const StockTransfersPage = lazy(() =>
  import('../modules/inventory/pages/StockTransfersPage').then((module) => ({
    default: module.StockTransfersPage,
  })),
);
export const StockAdjustmentsPage = lazy(() =>
  import('../modules/inventory/pages/StockAdjustmentsPage').then((module) => ({
    default: module.StockAdjustmentsPage,
  })),
);
export const OpeningStockPage = lazy(() =>
  import('../modules/inventory/pages/OpeningStockPage').then((module) => ({
    default: module.OpeningStockPage,
  })),
);
export const StockReconciliationPage = lazy(() =>
  import('../modules/inventory/pages/StockReconciliationPage').then((module) => ({
    default: module.StockReconciliationPage,
  })),
);
export const MasterDataPage = lazy(() =>
  import('../modules/inventory/pages/MasterDataPage').then((module) => ({
    default: module.MasterDataPage,
  })),
);
export const CustomersPage = lazy(() => import('../modules/customers/CustomersPage'));
export const DraftSalesPage = lazy(() => import('../modules/sales/DraftSalesPage'));
export const PickingPage = lazy(() => import('../modules/sales/PickingPage'));
export const SuppliersPage = lazy(() =>
  import('../modules/suppliers/pages/SuppliersPage').then((module) => ({
    default: module.SuppliersPage,
  })),
);
export const ResponsibilitiesPage = lazy(() =>
  import('../modules/purchases/ResponsibilitiesPage').then((m) => ({
    default: m.ResponsibilitiesPage,
  })),
);
export const AccessPage = lazy(() =>
  import('../modules/purchases/AccessPage').then((m) => ({ default: m.AccessPage })),
);
export const OrdersPage = lazy(() =>
  import('../modules/purchases/OrdersPage').then((m) => ({ default: m.OrdersPage })),
);
export const AuditHistoryPage = lazy(() =>
  import('../modules/audit/pages/AuditHistoryPage').then((module) => ({
    default: module.AuditHistoryPage,
  })),
);

export const CategoriesPage = lazy(() =>
  import('../modules/inventory/pages/CategoriesPage').then((m) => ({ default: m.CategoriesPage })),
);
export const PricingPage = lazy(() => import('../modules/pricing/PricingPage'));
