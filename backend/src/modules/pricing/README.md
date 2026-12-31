# Selling prices and draft review

**TRD-2B · 23 December 2026 · authenticated fictional trials only.** Managers define a selling price per exact item and selling unit. Operators review it while preparing drafts. No posting, approval, discount, tax or cost computation. The [contracts](../../../../shared/src/pricing.ts), [catalogue writes](catalogue.ts), [selection](resolve.ts) and [draft review](review.ts) are deliberately small. Future quotations, POS and reporting can reuse the same definitions and resolver after approval.

## Access and workflow

All pricing requests under `/api/v1/sales/pricing` require a live authenticated identity with customer and item reads. The additional grants below are exact. No wildcard, role label, purchasing responsibility or interface preference substitutes for a sales grant. No seed or live grants changed.

| POST path | Required grants under sales.pricing | Scope |
| --- | --- | --- |
| /resolve | resolve | One exact customer, stock item, selling unit and KES. Returns the eligible selling price, source, dates, skipped terms and a comparison token |
| /search and /items | read | Current definitions, list memberships and available stock item choices. Filter definitions by label, target, kind or enabled state, then page by 15 |
| / | read + manage | Create a list, assignment or price, or append a revision against its latest ID and version. Activation and retirement use this path |
| /:id/history | read + history | Only versions of that definition, newest first. Actor and submission fields stay private |

- No automatic membership. Named Retail and Wholesale lists share normalized unique names, including retired names. An active assignment connects one customer to one list. Edit it to change lists. A retired list no longer contributes prices. Its assignments remain recorded and may apply again on reactivation. Retire or change assignments separately as needed. History keeps names at revision time, so a renamed list may have earlier labels in linked records. Resolution uses its current name.
- An approved quotation could eventually come first. None is eligible now. Check individual customer, active assigned list, item default, then missing. Match exact item, unit, conversion facts and currency. No automatic pack price or currency conversion. Include the start and optional end Nairobi dates. Disclose skipped retired, future and expired terms. Multiple eligible terms or an incompatible unit snapshot block the result. An enabled entry can be outside its date range.
- [Draft rights](../sales/README.md) still apply. With pricing storage installed, require `sales.pricing.resolve` on save and a fresh per-line selection. The server resolves again in the draft transaction. It compares the current selection, dates, item, customer, unit, conversion and applicable membership via a digest. This detects stale input. Authorization always comes from the session. A different price needs `sales.pricing.override` and a reason. An override requests no automatic approval. A missing price permits authorized manual entry. Retain the separate change reason on revised saved prices.
- Each revision freezes the original and applied cents, selected definition ID and version, effective range, check date, source, list label when applicable, skipped terms, reason and pending approval state. Existing manual versions remain readable. A price manager cannot change a saved draft by editing a list. Audit entries retain actor, entity, action and version metadata only for these changes. Reasons remain on the protected revision. Use neutral business reasons without private details.
- GET `/api/v1/sales/drafts/:id/readiness` rechecks the creator scope, active references, versions, unit compatibility and current pricing when authorized. It distinguishes review required, pricing reviewed and approval required. Existing manual drafts need review. Unsupported discounts and supplied approvals fail validation. Confirmation is always blocked. Margin controls, unassessed tax and fulfillment remain unconditional gates. These checks have no cost input and cannot signal profitability. There is no confirmation endpoint.
- Preserve exact decimal quantities, integer cents and editable draft workbook previews. The [copy workflow](../../../../frontend/src/modules/sales/README.md) checks eligibility and uses the saved applied price. A copy carries no current margin estimate or new authorization.

## Consistency and capacity

The latest revision per stable ID wins before search, filtering or price selection. The small-business trial reads the current catalogue in memory. Every writer proposes the next unique global sequence in a transaction with its audit event. A collision forces a fresh view and validation, with five attempts at most. This serializes competing date intervals and memberships even when the commands use different IDs. A repeated actor and request UUID with an identical payload returns the original result. Changed retries and stale versions conflict. Retire a stale conversion and create fresh terms. No rewrites.

The draft reflects the transaction snapshot. A simultaneous later price change can require review immediately. This is sufficient for a working document. Confirmation would need fresh authority and concurrency controls. Search pages can move as managers edit. Measure catalogue size, latency, write contention and history growth before scale-up. Avoid a second persistent read model until justified.

## Proposed activation only

1. Obtain independent commissioning approval for the [customer catalogue](../customers/README.md), [draft storage](../sales/README.md) and this increment. Review privacy, retention, roles, pricing responsibility, S03, O01, deployment separation and recovery. Prepare a separately reviewed installer and extend the operational schema guards before using either layout. There is no installer or startup repair here.
2. Run doctor. Stop application writers, verify authenticated local target and exclusive access, inspect exact schema, indexes, existing revisions, roles, counters, audit and ledger read-only. Stop on drift. Make a fresh encrypted Inventory-only backup. Verify checksums, isolated restore, exact record comparison, upgrade and failure rehearsal before a new owner decision.
3. For an already commissioned manual draft catalogue, add only **one empty selling_price_revisions collection with four indexes including the default ID**. Use the exact [pricingValidator](model.ts) and replace the draft collection validator with [pricedDraftValidator](../sales/model.ts). It admits optional per-line evidence and Manual, Catalogue, Mixed and Override sources. Preserve every old revision and all five draft indexes. For a newly authorized combined installation, create the draft collection with the final validator directly. From a verified baseline without any of these modules the combined proposal adds three collections and sixteen indexes including their IDs. Never infer the actual baseline from this arithmetic.

| Index | Keys in order | Constraint |
| --- | --- | --- |
| _id_ | _id ascending | Automatic unique |
| pricing_sequence | sequence descending | Unique |
| pricing_identity | id ascending, version descending | Unique |
| pricing_retry | actor ascending, requestId ascending | Unique |

4. Require private operator confirmation at the exact reviewed SHA. Keep service offline throughout the DDL sequence. Treat any partial state as blocked. Verify the validators and every index, zero new entries, exact original documents, unchanged counters, grants and audit, FIFO reconciliation and guarded runtime before reopening. No new role, sample data or live transaction accompanies installation.
5. Abort uncommitted work on failure. If the result is uncertain, stop and compare read-only. Rehearse recovery on a separate restore, obtain explicit recovery approval and prefer completing a verified partial setup. Never blindly retry, drop history or apply a manual-only validator over priced drafts. Retain a compatible reader for saved evidence.
