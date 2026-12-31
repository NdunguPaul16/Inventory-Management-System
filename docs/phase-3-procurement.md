# Phase 3 procurement

## 22 December 2026 — Finding outstanding deliveries

In **Purchasing → Goods received → Record delivery**, search by order or supplier. Select **Outstanding only** to include orders with goods still due. Clear it to see completed orders too. All these orders remain approved. A purchasing role alone does not grant receiving access.

- **Awaiting delivery** means no posted quantity remains against this order. Drafts and submitted notes do not count.
- **Part received** means some goods have been posted and at least one line is still due. Read each line in its own base unit. Expand the remaining lines for the full breakdown. The numbers match the original order.
- **Fully received** means each line has zero left. A permitted reversal can make quantities due again.

Use Search again to refresh after another person posts or reverses. If progress is unavailable, clear the filter and check the order with an authorized reviewer. Never infer a zero balance. Continue to verify the order details and eligibility before recording anything.

The existing receiving `GET /orders` accepts optional `outstanding=true`. Omit it for all approved orders. Keep the same search and filter when sending `before`. Each result adds `delivery` with `status` and `lines` containing `lineIndex`, `baseUnit` and `outstanding` as decimal text. Unavailable progress returns `null` in the full list and a conflict in filtered results. See [the decision](03-decisions-log.md#delivery-visibility).

## 21 December 2026 — Phase 3.3 · Receiving implementation and proposed storage

**Approved for development and disposable verification only.** This entry supersedes the proposal below for software scope. Persistent migration, role assignment, identity verification, live receiving and rollout remain separate decisions. Keep the [purchase order gates](purchase-order-review.md). Use the same receiving rules for Standard and Compact.

### Operator workflow

1. In Purchasing → Goods received choose **Record delivery**. Search the authorized active warehouse's approved orders by number or supplier. Select the order. Verify supplier, site, revision and pack terms. Posting uses the original snapshot even when the item catalogue changes. An inactive item, service, changed base unit or changed tracking stops the receipt.
2. Enter the supplier's reference and actual delivery date, at most today in Nairobi. Leave undelivered lines blank. Count accepted stock only. Exclude damaged, disputed or rejected goods. Do not record a split batch or combined batch and serial line with missing evidence. Escalate unsupported deliveries. There is one batch field per order line, or one serial per whole serial-tracked piece. Each line index may occur once. Separate orders may contain the same item.
3. Check ordered packs and base quantity, previously posted, remaining before, proposed receipt and remaining after. Partial boxes may be counted as loose base units only where the order permits fractional packs. A sealed pack must arrive whole. Save a draft and submit. No movement, layer, invoice or payment is created. Search and status filters locate previous notes.
4. A different authorized person reviews the exact submitted version. **Return for correction** records a reason. Edit the returned draft and resubmit. **Approve and post stock** requires both review and post permissions and confirmation of the displayed eligible net amount. There is one independent decision. If the order or quantities changed, refresh, edit and resubmit. A failed response can be retried unchanged. A changed request needs a new request ID.
5. Reconcile stock and open version history with the corresponding permissions. A posted version is immutable. Only an independent controller can reverse a whole unused latest delivery with a recorded reason. Reverse from the GRN. A transfer or consumption, dependent later posting, mismatch, previous reversal or generic reversal request blocks the operation. A reversal records compensating movements, restores prior fulfillment and preserves the supplier reference. There is no automatic unwind.
6. Print or save the authorized copy as PDF. Excel estimates use D for quantity and E for the effective factor, including 1 when counting base units. F calculates accepted base, G calculates outstanding and J calculates the cumulative difference in cents. K, M, T and U retain original cents, KES, accepted base and outstanding. The approved factor remains in S. Never post stock from an edited copy. Use print for unsupported Excel precision.

### Contracts, permissions and history

See the [strict commands and quantity functions](../shared/src/receiving.ts), [routes](../backend/src/modules/receiving/routes.ts), [transaction](../backend/src/modules/receiving/service.ts) and [reconciliation](../backend/src/modules/receiving/reconcile.ts). The API root is `/api/v1/goods-received-notes`. GET access, orders, orders by ID, list, detail and scoped history. POST the creation command to the root and subsequent commands to the note's actions endpoint. Export and reconcile are separately audited POST requests. The list and order picker page 20 records at a time. History pages ten versions. The generic audit reader excludes this entity. History returns actor and audit references without person bindings or session credentials.

All keys below are literal suffixes of `purchasing.receipts.`. Proposed assignments require separate commissioning. No default role, wildcard, implicit administrator, Compact or single-owner exception.

| Separate duty | Required | Optional, separately justified |
| --- | --- | --- |
| Receiver | read, prepare, submit | None by default |
| Independent stock reviewer | read, review, post | reconcile |
| Independent controller | read, reverse, reconcile | audit |
| Records or controls | read | export, audit, reconcile as required |

Require one non-system role matching a verified grant, one active warehouse, an active user, live session from the current grant window and distinct verified person IDs across historical accounts. Reject conflicting maker and decision duties. Lock session, grant, account, role and location in the transaction. Item checks and identity locks protect base and tracking fields. Concurrent writes force a fresh authorization check. No general role editor or new provisioning endpoint supplies these permissions. Keep verified identity linkage across renewals, revocations and recovery. Fresh sign-in, second factors, recovery, independent enrollment and withdrawal evidence are prerequisites to any live commissioning.

### Storage comparison and compatibility

The [authoritative definitions](../backend/src/modules/receiving/storage.ts) are explicit raw collections on the existing connection. Runtime checks refuse incomplete or changed layouts. Only the [authenticated test fixture](../backend/test/receiving-fixture.ts) installs them. Each collection has the automatic unique ascending `_id` index. The seven additional indexes below use ascending keys except where marked descending. These are proposals for persistent review.

| Before | Proposed additions | Keys and constraints |
| --- | --- | --- |
| No GRN header | `goods_received_notes` with string `_id`, embedded note and normalized noteKey | unique grn_number on note.number, unique grn_delivery on note.supplierId + noteKey, grn_site on note.order.warehouseId + `_id` descending, grn_order on note.order.orderId + note.status + note.sequence descending |
| No GRN history | `goods_receipt_revisions` with generated `_id`, actor, person, grantVersion, action, digest, requestId, auditId and complete note | unique grn_revision on note.id + note.version descending and unique grn_retry on actor + requestId |
| No receipt tally | `purchase_fulfillment` keyed by string PO ID, version and ordered array of quantity text and assigned cents | `_id` only |
| No receiving grants | `receiving_authorities` keyed by string account ID, person, roleId, warehouseId, verified, active, version, fence, permissions, validFrom and until | grn_person on person, non-unique to support historical accounts |
| PO header with approved order and participants | Optional numeric receiptFence mirrors fulfillment version after a post or reversal. The commercial order and approval revisions stay unchanged | No new index |
| FIFO and movements | Optional extended valuation marker on new cost layers. Use existing original and remaining quantity and cent fields. Optional batch on layer, inbound movement and consumed slices. Serial and posting records use existing collections | No backfill or new index |

If the accepted baseline is still 21 collections and 58 indexes, adding four collections and eleven indexes gives **25 collections and 69 indexes**. Recount at the time of a future proposal. Never infer live counts from test fixtures. No new grant documents, counter values or role edits during installation. The first authorized draft uses the existing GRN number sequence. Normal authorized operations later write counters, audit data and concurrency versions.

MongoDB JSON schema requires the listed fields and top-level BSON types. Note is an object, lines and permissions are arrays, active and verified are booleans, time bounds are dates, version, grantVersion and fence are numeric and other required fields are strings. Strict application contracts enforce nested data, UUIDs, integer cents, versions and safe decimals. Preserve the original reference for display after trimming. The duplicate key uses Unicode compatibility normalization, collapsed whitespace and uppercase while preserving punctuation and leading zeros. Scope is one supplier across orders and sites. New receipts store the original PO identity, revision, version and line index, supplier and warehouse, delivery details, frozen units, prior quantities, net amounts, assigned cents, serial or lot evidence, movement, layer and reversal references. Retain the approved PO snapshot for future invoice matching, import shipment links, returns and landed costs.

### Installation, failure recovery and rollback proposal

1. Obtain separate approval for the exact candidate and target. Hold business writes and close other clients. Verify an isolated writable primary, scoped identity, existing schemas, roles, audit and ledger, including legacy layers and protected records. Confirm no existing or partial receiving storage.
2. Make a fresh private encrypted Inventory-only backup. Verify checksums, restore to an isolated authenticated replica, compare every collection, document and index, and rerun all checks. Rehearse the same additive DDL in one transaction with local read concern. Inject interruption, prove zero residue, then validate successful creation and unchanged original data. Include an extended-layer recovery check. Update the local inspection, launcher and backup allowlists and review a separate guarded live runner before authorizing any persistent change.
3. Recheck exclusive access and the source fingerprint immediately before a separately confirmed write. Create only the four empty collections with validators and their indexes atomically. Compare before and after, including index order and options, zero new documents, unchanged prior records and clean reconciliation. Leave all grants inactive or absent. Preserve evidence and review commissioning independently.
4. If interrupted, keep writes paused. Inspect committed state with fresh reads. Absent means the original baseline still needs verification. A complete matching result requires full comparison before reopening. Partial storage, conflicting references or drift require investigation. Never repair by blind replay, dropping collections or editing history.
5. Before first use, retain empty storage and keep receiving inaccessible. After extended stock exists, old FIFO writers could misprice it. Stop incompatible writers and recover forward on a compatible build. Restore the validated archive to a separate isolated target for comparison. Reconcile all subsequent activity before separately approved cutover. Never overwrite the source or erase later business events.

The following proposal and older milestone notes are preserved as design history.

## 21 December 2026 — Phase 3.3 Goods Receiving · proposed implementation, awaiting approval

**Business outcome.** A storekeeper records what arrived against a specific approved order. A different authorized person checks the delivery and posts stock exactly once. Everyone can explain the remaining order quantity, the stock increase and its KES value. The supplier invoice comes later. This is a plan only. No receiving contract, permission, route, index or posting change is enabled by this document.

Start with one KES purchase order and one approved active receiving warehouse per goods received note (GRN). Support repeated partial deliveries with distinct delivery references. Standard and Compact use the same workflow and module list. Use the existing session, permission, site, person, audit and stock services. Do not require Compact adoption or a general settings redesign.

### 3.3A · Save and review a partial delivery

Start with the smallest usable workflow. From the approved order choose **Record delivery**, enter the supplier's delivery note reference and actual delivery date, then enter only the quantities accepted at the warehouse. Show SKU, item, ordered packs, factor, base unit, previously posted, remaining before and remaining after. Make the warehouse explicit and restrict it to the order's active site. Show the original conversion even when today's preferred pack differs. Explain conflicts inline and preserve unsaved inputs. Recheck the order after a stale version response. A draft, preview or submission has zero stock effect.

- Extend [the existing order references](../shared/src/orders.ts) with strict Zod input and response schemas. Use order ID, approved revision, approved version, warehouse ID and original line index. Repeated SKUs are distinct lines. Accept the supplier reference, date, accepted quantity in the ordered unit, batch and serial evidence, request ID and expected GRN version. Reject client-supplied costs, conversion factors, permissions, actors and stock results. Resolve all facts on the server.
- Derive accepted base quantity by exact multiplication using the approved factor. Respect the original partial-pack, serial and batch rules. Stop on ambiguous historical units, changed base or tracking meaning, inactive records, stale versions, excess precision, zero, negative or excessive quantities. Never substitute today's factor. A changed pack can be reviewed against the frozen conversion. A changed stock identity must stop posting.
- Display outstanding base quantity as approved base quantity less net posted base quantity. Exclude drafts, rejected and returned proposals. Reject repeated line indices or aggregate their lot splits before comparing. Keep damaged or disputed goods outside accepted stock. Do not silently accept an over-delivery or close a short delivery.
- Proposed storage for review is a GRN header with embedded line and lot snapshots in `goods_received_notes`, an immutable change history and one fulfillment record per approved order with versioned line totals. Retain item ID, ordered and base units, factor, quoted amounts, accepted quantities, charges, exact cost, lot, serial, receipt, posting and audit references. Keep the approved PO and its revisions unchanged. Derive unreceived, partial and received progress separately from approval state.
- Propose unique constraints on supplier plus normalized delivery reference, issued GRN number, GRN plus revision and order fulfillment identity. Preserve original reference text and leading zeros. Propose trimming, case folding and collapsing internal whitespace, retaining punctuation. Reserve the delivery reference once and return the existing note on an identical retry. Reject the same note against another order or warehouse until a multi-order policy is approved. Never reuse the original reference on reversal. Distinguish duplicate deliveries from repeat button clicks using the existing idempotency mechanism with actor, request ID and payload fingerprint. Review supplier reference reuse and GRN numbering rules before enabling them.
- Under the existing authenticated purchase-order API, propose scoped open-line lookup, GRN list, details, draft save and versioned actions. Reuse the order document, search, pagination, form errors, empty and loading states, Nairobi display, keyboard controls and mobile layout. Add no supplier invoice, payment or posting action to purchase orders.

**First demonstration on fictional data.** An order for 3 boxes of 24 has 72 pieces outstanding. Save a draft for 1 box. Outstanding stays 72 and stock stays unchanged. The independent reviewer can see the delivery reference and compare 24 accepted with 72 outstanding. A second account outside the warehouse cannot view or change it. The order price and factor survive catalogue changes.

### 3.3B · Independent review and safe posting

Propose the business sequence Draft → Submitted → independently reviewed and Posted. Allow return for correction with a mandatory reason and new revision. The review and post decision should be one explicit confirmation of the exact submitted version. Present the quantities, KES values, serials, lots and stock effect. Posted documents are immutable. No default privileges. Confirm whether an additional separate final poster is required before changing this sequence.

- Propose literal duties for reading, preparing, submitting, returning, posting, reversing and exporting receipts. Check session, active user, assigned permission, current authorization version and warehouse on the backend at each protected action. A PO grant never grants stock authority. The poster must be independent of all receiving makers, editors and submitters across accounts. Require verified independence or deny the decision. No wildcard, administrator or single-owner bypass. Keep the existing purchasing separation intact. Use fictional profiles only until independently commissioned.
- Model the transaction after [the stock engine's existing batch and retry path](../backend/src/modules/inventory/engine/service.ts). One transaction and one posting request cover **all** lines. Do not call standalone `postIn` once per line. Recheck the approved order and authorization, serialize against cancellation and other receipts on the same order, then conditionally advance the GRN and fulfillment versions. Cancellation must consult the same lock and refuse posted quantities. Recalculate outstanding amounts inside the transaction. A simultaneous cancellation or last-quantity claim cannot also win.
- Post one incoming GRN movement and FIFO layer per actual receipt slice, preserving item, location, stock quantity, assigned value, source, posting time and lot identity. Update balances, serial state, counters, fulfillment totals, stable movement references and transactional audit evidence together. A failure on any line, stock assertion or audit write leaves no partial posting. A retry after a lost response returns the existing result. A changed payload with the same key conflicts.
- Serial tracking requires whole accepted pieces and the exact number of distinct serials. Reject duplicates across lines or existing stock and guard concurrent claims. The catalogue batch flag alone cannot identify a lot. Propose explicit lot references on movements and layers with supplier, item and batch identity. Require unique line/lot evidence, exact lot sums and one lot per serial where both apply. Carry identity through issues, transfers and reversal. Block unsupported tracking combinations rather than dropping evidence. No expiry or FEFO policy is assumed.
- Record creation, edits, submission, return, posting, export and authorized reversal with server actor, time, version, original terms, permitted reason and linked document identifiers. Redact sensitive data and enforce scoped history access. Preserve independent audit access. Never expose receipt details through an ordinary unscoped audit response.

### 3.3C · Preserve every cent through FIFO

Use exact decimal quantities and integer KES cents. Only an agreed **stock-eligible** line amount can be allocated. The PO total may include recoverable tax. Carry the approved cumulative residual method forward without assuming freight, tax classification, FX, percentage discounts or invoice differences. Under unresolved cost treatment, block posting with an explanation. Never treat the entire payable as a stock amount by default.

For confirmed stock value T cents, ordered base quantity Q and cumulative net accepted quantity q, the target is **ROUND(T × q ÷ Q, 0)**. Assign the new target less the previously assigned cents. Use exact integer ratios for this non-negative calculation and verify half-cent ties against the agreed convention. Track approved components independently and reconcile them to the authorized total. A final delivery reaches exactly T. Do not round a per-piece price and multiply it back.

| Delivery | Cumulative pieces of 3 | Target cents | New layer value | Outstanding |
| --- | ---: | ---: | ---: | ---: |
| First | 1 | 3,333 | KES 33.33 | 2 |
| Second | 2 | 6,667 | KES 33.34 | 1 |
| Third | 3 | 10,000 | KES 33.33 | 0 |

**Critical design gate.** One delivery of all three must also carry exactly 10,000 cents. The current ordinary inbound contract accepts an integer unit cost. The internal recorded-total option for transfers and reversals alone is insufficient. Partial issues still calculate the remaining value using a unit rate. Propose an explicit extended-value GRN layer with a frozen quantity/value basis and cumulative consumption targets. Review original and remaining value, movement cost, partial slices, transferred residuals, reversals, report projections and compatibility with old layers before changing the engine. Never split a physical lot to force a price fit. Until verified, reject unrepresentable receipts. Retain [the cost and ledger examples](procurement-readiness.md).

### 3.3D · Reconcile, export and hand off

- Reconcile posted amounts less authorized reversals by PO version and line against open quantities and GRN references. Reconcile GRN movements to their created layers, serial and lot evidence, and existing movement/layer/balance checks by site and item. Subsequent consumption reduces remaining value, not original receipt value. Any mismatch blocks acceptance.
- Route corrections through a receipt-aware independent reversal with reason, reference to the original posting and its exact amounts. Prevent generic stock reversal from bypassing receipt totals. Reject double reversal, already consumed or transferred stock and later dependent receipts unless a separately approved unwind is possible. Reverse affected balances, layers, serials, fulfillment and audit together. No destructive edits or undocumented adjustments.
- Provide permission-checked print and Excel copies with local editable formulas beside recorded server amounts. Suggested columns B through K are ordered base, prior posted base, accepted packs, frozen factor, accepted base, outstanding, eligible line cents, prior assigned cents, calculated new cents and recorded new cents. Example row 7 uses `=D7*E7`, `=B7-C7-F7` and `=ROUND(H7*(C7+F7)/B7,0)-I7`. Validate positive ordered quantities and safe export precision. Preserve historical values as independent comparison columns. Protect text cells from formula injection. Verify recalculation and totals on a disposable copy. Spreadsheet edits never post inventory.
- Preserve the [future matching reference](../shared/src/orders.ts) for approved PO version, receipt IDs, line references, currency, accepted quantities, reversals and invoice comparison. Keep shipment, invoice, returns, payments, landed-cost revaluation and matching execution in subsequent increments. Do not write financial events in the receiving rehearsal.

### Exit checks and release boundary

1. Demonstrate staged acceptance of 24 then 48 pieces, rejected over-receipt, simultaneous final claims, cancellation races, duplicate supplier notes, identical and altered retries, stale grants and cross-warehouse denial. Exercise the same rules under Standard and disposable Compact.
2. Verify failed and retried multi-line posting, duplicate serials, incorrect lot totals, fractional packs, edited master data, unsupported precision, exact residuals across split and combined receipts, partial issues, transfers, reversal and zero differences in reconciliation. Include unchanged legacy stock, invoice, payment and accounting data.
3. Verify scoped document history, printable GRN, desktop and mobile controls, keyboard flow, recalculated Excel copies and real audit rollback. Run the workspace and security gates and publish independently reviewable commits to the existing draft.
4. Keep database installation separate from development. Review exact proposed collections, validators, indexes, backfill needs and compatibility first. For any later authorized persistent change require a fresh encrypted backup, verified isolated restore, migration and rollback rehearsal, access review and explicit owner permission. Stop writes on ambiguity and reconcile before retry. Preserve posted history. No live rollout is part of this plan.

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
