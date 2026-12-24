# TRD-2A · Sales draft architecture

**TRD-2B extension.** See [price resolution and draft review](../pricing/README.md) for the optional pricing-enabled layout, exact grants, override reasons and read-only readiness assessment. The manual-only commissioning proposal below is the earlier baseline.

## Boundary

Only authenticated fictional trials are authorized. A draft is a versioned working document. Saving it creates no quotation, confirmed order, warehouse allocation, reservation, sale posting, stock movement, FIFO layer, receivable, credit, invoice, payment or accounting entry. It never looks up cost, margins, warehouses or availability. Only the [assessed disposable flow](../../../../docs/sales-review.md) can issue an immutable commercial sales order linked to the exact draft and review. The saved revision remains a draft snapshot. No fulfillment or fiscal posting.

## Access

Each request needs the existing live session, active account and current permissions. Require explicit `sales.drafts.read` plus `customers.read` and `inventory.items.read`. Read includes selling prices and version history. Reuse existing general matching for the two catalogue rights. General sales rights, approval authority and wildcard alone do not enable draft access. Additional draft permissions are exact. No role seeds, live grants or customer contacts are included in this increment.

The [router](routes.ts) creates the scope from the session. The [directory](directory.ts) applies it before selecting a version, grouping records or paginating. Another creator's ID returns the same response as an unavailable draft. A future team policy must resolve a trusted authorized scope and retain the original creator separately from each revising actor. Do not accept an actor, scope, role or owner in the request.

All operations below are under `/api/v1/sales/drafts`. Responses disable browser storage.

| Request | Additional exact grants | Result |
| --- | --- | --- |
| POST `/search` | None | Latest version per draft, then optional name, customer number or draft number prefix and customer type. Stable descending ID pages, 12 by default, up to 40 |
| POST `/items` | None | Search active stock items by SKU or name. Exclude services. Return unit and tracking facts without supplier or financial data. Customer lookup reuses the separately authorized customer summary search |
| GET `/:id` or `/:id/versions/:version` | None | Current or historical snapshot within the authorized scope |
| POST `/` | `sales.drafts.create` and `sales.drafts.price` | Validate every selection and price, assign a number and store revision one with an audit event |
| PATCH `/:id` | `sales.drafts.edit` and `sales.drafts.price` | Require the latest version and a change reason for changed prices or replacing the selling unit. Append a revision |
| POST `/:id/copy` | `sales.drafts.copy` | Request print or Excel for the latest version. Recheck active customer, current item, conversion and total. Log the request before responding |

The copy check protects application-provided copies. Like any readable screen it cannot prevent manual transcription or screenshots. A copy audit records a request, not proof of a printed sheet or saved file.

## Calculations and history

- Only use the selected item's own conversion table. Reuse the pure code resolver and exact base multiplication. No purchase preference or fractional purchase setting affects a sale. Keep unsupported historical values unchanged. Reject ambiguous or invalid units. Whole alternate packs only. Serialized quantities and converted units must be whole. Active stock includes raw materials, components, finished and trading goods and consumables.
- [Line pricing](../../../../shared/src/sales.ts) and [minor-unit arithmetic](../../../../shared/src/sales-math.ts) are shared by browser and API. Positive decimal quantities stay as text with at most 34 significant digits. Price is positive KES per selling unit with at most two decimal places. Integer multiplication preserves the remainder. Reject fractional cents and unsafe amounts. Sum accepted line cents independently. Never trust an incoming factor, base amount, total or discount. Tax is unassessed. No implied zero tax or fiscal eligibility.
- Price entry is manual and provisional. A correction to a saved price requires a reason. Compare selling units and prices by item independently of line order. Consume each old price match once, so one repeated product cannot mask a correction. A new additional line for an already present product can therefore require a reason. No approval or below-cost authority follows. Preserve §8.2 price sources and margin controls as pending prerequisites for confirmation.
- Each version freezes customer ID, number, type, name and version, item ID, update time, SKU, label, unit, conversion, tracking flags, quantity, base quantity, unit and line cents, currency, price source, reason and document total. Prior versions remain readable after a master change. Protected submissions resolve current records inside the transaction. Missing, stale and inactive selections require fresh review. Copying verifies current values against the saved snapshot. An edit with stale selections requires reselection. No locks, reservations or record writes on catalogue rows. A later posting needs its own concurrency and eligibility controls.
- One form uses one request UUID. The actor/request pair identifies an operation. Compare the digest of the normalized payload and target before replay. Retry returns the original saved revision. A changed payload conflicts. The unique draft/version pair arbitrates competing edits. The number, revision and mandatory audit commit together. Snapshot audit fields include version only. Actions are `sale_draft.create`, `sale_draft.edit`, `sale_draft.print` and `sale_draft.export`. The restricted reason stays on the draft.

## Persistent activation proposal · separate approval required

First commission customer storage under its [own approved plan](../customers/README.md). Separately prepare an explicit guarded installer and extend the local inspection, runtime and recovery guards to recognize both exact prior and proposed layouts. Resolve the O01 incompatibility before claiming end-to-end commissioning. No live runner is included here. The shared [readiness helper](../../lib/collection-readiness.ts) checks installed options, keys and uniqueness without installing anything.

The sales-only delta is **one empty `sales_draft_revisions` collection and five indexes including the automatic ID**. The [exact closed BSON validator](model.ts) permits draft status, manual pricing and KES only. Do not create an order collection or a separate number series document during initialization.

| Index | Ordered fields | Unique |
| --- | --- | --- |
| `_id_` | _id ascending | Automatic |
| `draft_version` | id ascending, version descending | Yes |
| `draft_number_version` | number ascending, version ascending | Yes |
| `draft_request` | actor ascending, requestId ascending | Yes |
| `draft_directory` | creator ascending, id descending, version descending | No |

1. Obtain privacy, retention, selling-price visibility, draft authority and operational approval. Determine real document limits and financial rules before any commissioned use. No live assignments by default.
2. Run doctor and inspect the exact authenticated local baseline read-only under exclusive access. Compare the protected namespaces, users, roles, audit, catalogue, customer layout, stock and FIFO. Do not assume historical counts.
3. Make a fresh encrypted Inventory-only backup, verify checksums, restore in isolation and rehearse the layout, rollback and reconciliation on that restore. Stop on any mismatch.
4. After separate explicit approval and private operator confirmation, create only the empty collection and specified indexes atomically. Compare every original record and index. Verify zero drafts, unchanged roles and counters, reconciliation and guarded runtime. No real customer or sale, live grant or test transaction follows from setup. Only an eventual authorized first save consumes a number from the existing SD Nairobi-year counter.
5. Abort before commit on failure. If the result is uncertain, keep the application closed, compare read-only and reproduce on an isolated restore. Do not retry blindly, drop a collection or overwrite history. Obtain separate recovery approval. Keep earlier references and versions intact.

Future team access, walk-in customers, partial packs, persistent warehouse assignment, reservations, cancellation, POS, credit, returns, fiscal documents and accounting remain separate decisions. Neither business authorization configuration changes this scope.

## Disposable commercial review

See the [review walkthrough and guards](../../../../docs/sales-review.md). The latest creator-owned draft can be checked at a scoped warehouse. Reviewers see submitted snapshots only through the dedicated trial endpoints. Existing draft routes remain creator-only. Keep confirmation, fulfillment and persistent commissioning separate.
