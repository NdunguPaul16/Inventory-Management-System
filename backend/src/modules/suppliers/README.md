# Supplier management module

This module owns supplier identity, master data, soft deactivation, duplicate checks and supplier activity history. It does not create purchase orders or stock movements.

## Request flow

`routes.ts` applies the suppliers permission and shared Zod validation before calling `service.ts`. The service derives a stable `SUP-<ObjectId>` identity, normalizes search keys, uses bounded keyset pagination, and writes supplier changes plus minimized audit snapshots in one MongoDB transaction. `model.ts` defines supporting indexes, including a partial unique index for supplied KRA PIN values. The frontend uses these same shared contracts.

## Permissions and lifecycle

- `suppliers.read`: list, details and duplicate candidates.
- `suppliers.create`: create a supplier.
- `suppliers.update`: edit, deactivate or reactivate a supplier.
- `suppliers.activity.read`: read the compound-paginated audit history.

Suppliers are never permanently deleted through the normal API. Future purchase order creation must reject inactive suppliers for new orders while preserving them on historical records.

## Index preparation

Production does not create indexes automatically. `backend/scripts/migrate-supplier-indexes.mjs --check` inspects a matching non-production SRV target without writes. `--apply` is restricted to an explicitly named local `test_*` database and requires `SUPPLIER_INDEX_MIGRATION_APPROVED=apply-to-disposable-test-db`. The tool refuses legacy records needing normalized-key backfills, duplicate normalized PINs and incompatible named indexes. It never auto-merges suppliers or drops/replaces indexes.

Run module tests from the repository root with `npm.cmd exec --workspace @ims/backend -- vitest run test/suppliers.test.ts`. The index preparation tests use `npm.cmd run test:supplier-index-migration -w @ims/backend` and a disposable MongoDB Memory Server.
