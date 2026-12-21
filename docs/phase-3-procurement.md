# Phase 3 procurement — supplier increment

## 21 December 2026 — Phase 3.2H.3 — Controlled operator access

The [four-role proposal and withdrawal procedure](purchase-order-review.md) are implemented for disposable testing. Keep persistent provisioning, warehouse approval and real order acceptance separate. No cancellation, history, export or receiving assignment is included.

## 20 December 2026 — Purchase order increment

The [implementation and owner guide](purchase-order-review.md) supersedes the earlier supplier-only scope for the development candidate. Protected decisions are implemented. Operational enrollment and real orders remain gated. The supplier, catalogue and FIFO modules keep their existing responsibilities. Further procurement modules remain unstarted.

## 20 December 2026 — 12.4.6, review before order development

The existing supplier service and item preferences remain the starting point. Disposable runtime evidence already covers the supplier lifecycle, authentication recovery and item settings. Preserve that evidence. Business acceptance, actual assignment review and protected hosted staging are separate. The [workflow example](stage-12-owner-walkthrough.md) is a review aid. No purchase order has been implemented. An approval would authorize specific terms only. Receiving, inventory posting, matching and settlement require separately scoped work. See the [decision sheet](procurement-readiness.md).

## 16 December 2026 — Local candidate status

Supplier maintenance is implemented. The owner visited the list. The complete supplier lifecycle still needs a fictional-data walkthrough. Local improvements add permission-aware guidance, clearing a search and returning one cursor page at a time. See [acceptance](stage-11-operational-acceptance.md) and the [Phase 1 gap analysis](procurement-readiness.md). No purchase order work has started.

## Earlier publication at `4bc82da`

Supplier management was in draft PR #2 at `4bc82da`, including the PIN search and supplier activity corrections from `ea6237f`. Both GitHub CI runs passed on publication. The [Stage 11 acceptance record](stage-11-operational-acceptance.md) tracks the candidate. Phase 2 release gates remain open in [the Phase 2 release handover](phase-2-production-release.md).

## Supplier lifecycle and API

Suppliers receive an immutable public identity derived from their MongoDB ObjectId (`SUP-<24 uppercase hex characters>`). They can be created, edited, deactivated and reactivated; normal application operations never permanently delete a supplier. Future PO creation must reject inactive suppliers while continuing to display them on historical purchasing documents.

The API uses `suppliers.read`, `suppliers.create`, `suppliers.update` and `suppliers.activity.read`. Backend permission middleware remains authoritative. Endpoints are `GET /api/v1/suppliers` (bounded search/status/cursor), `GET /api/v1/suppliers/:id`, `GET /api/v1/suppliers/:id/activity`, `GET /api/v1/suppliers/duplicates`, `POST /api/v1/suppliers` and `PATCH /api/v1/suppliers/:id`. Writes and their audit records share a MongoDB transaction. No supplier operation writes stock movements or changes FIFO valuation.

Supplier name, email and phone are searchable and used for potential duplicate warnings, but are not unique. KRA PIN is normalized to uppercase alphanumeric text with spaces and hyphens removed. When supplied, it is protected by a unique partial index on string values; documents with no PIN or a legacy null value do not collide. Before creating that index on an existing database, inventory duplicate normalized PINs and stop for a reviewed data correction. Never auto-merge suppliers or alter purchasing history.

Audit snapshots retain supplier identity, name, status, currencies, terms, a KRA PIN suffix and whether contact details exist. They omit full PIN, address, email, phone and free-form notes. Detailed supplier reads require `suppliers.read`; activity reads require the narrower activity permission.

## Index and migration requirements

The model indexes normalized names for ordering, active status/name for filtered ordering, and email/phone keys for searchable contact prefixes. The KRA PIN index is unique only for string values, so an absent or legacy null PIN does not block another supplier.

Indexes support normalized-name ordering and filtering, exact normalized PIN uniqueness, and non-unique email lookup. Production disables Mongoose automatic index creation, so indexes must be reviewed and applied through a separate, target-validated migration. `backend/scripts/migrate-supplier-indexes.mjs` refuses an apply unless the database name uses the disposable `test_*` convention, the URI uses a loopback-only MongoDB host matching an explicit expected host, and the explicit `apply-to-disposable-test-db` token is present. Dry run reports duplicate PINs, legacy rows that need reviewed normalized keys, and incompatible indexes before any apply. No migration was run against staging or production.

## Outstanding acceptance

- Keep the verified opening-stock and Redis recovery evidence. Reopen these checks if their dependencies or behavior change.
- Run hosted business and security acceptance on the protected staging route in an authorized QA window.
- Phase 2 production readiness remains unverified; do not claim this increment or Phase 2 is production-ready.

See [Phase 3.1 stabilization and integration handoff](phase-3.1-stabilization.md)
for the dependency advisory review, remediated versions, refreshed test-count
comparison, prepared GitHub pull request, and the still-pending staging checklist.
