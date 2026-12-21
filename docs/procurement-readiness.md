# Phase 1 readiness for purchasing

## 21 December 2026 — 3.2H.5 · Ready for a receiving implementation decision

The [approved-order review](purchase-order-review.md) closes isolated purchasing acceptance. Use the [Phase 3.3 plan](phase-3-procurement.md) for new work. Carry forward the exact cumulative allocation examples below. Preserve whole-cent PO validation while reviewing extended-cost layers and lot evidence for receiving. Earlier pricing options remain historical proposals unless expressly approved. Independent operational commissioning stays separate from functional development.

## 21 December 2026 — Local order storage and runtime accepted

The [local maintenance results](stage-11-operational-acceptance.md) close 3.2H.1 and H.2. The next decision is whether to prepare the [independent enrollment and withdrawal procedure](purchase-order-review.md) on fictional identities. The existing administrator remains outside purchasing. Persistent access, order transactions, hosted acceptance and receiving are still gated.

## 20 December 2026 — Phase 3.2 development candidate

The owner approved KES, automatic Nairobi-year numbering, configurable packs, independent approval, active warehouse scope, partial deliveries through future receiving, exact values and historical copies. Five purchasing settings checks passed. The original wildcard exposure is recorded in [acceptance](stage-11-operational-acceptance.md). No operator has been enrolled by this work.

The [order contracts, transition table and approval plan](purchase-order-review.md) supersede the earlier proposal for the implemented scope. No charge allocation, implicit tax policy, rounding override, single-owner exception, receipt or invoice feature. Staging, storage activation, individual grants and manual acceptance remain separate decisions. The decision sheets below preserve prior analysis.

## 20 December 2026 — 12.4.6F, owner decision sheet

**Readiness verdict.** The local development candidate is ready for a business review. Purchase orders remain outside the application. This sheet uses the current Stage 12.4.6 plan. The earlier historical topic numbered 12.4.6 dealt with numbering only.

| Decision before implementation | Recommended first scope | Evidence or unresolved condition |
| --- | --- | --- |
| Item readiness | Use the existing active item and its exact eligible pack. Snapshot quantity, base unit, factor, tracking and current version. Allow the base unit without a conversion. | The earlier unit and category walkthroughs stand. Confirm the [preferred pack exercise](stage-12-owner-walkthrough.md) separately. Hold ambiguous alternate units without correcting the source. |
| People | A buyer and a different independent checker for every submitted revision. No implicit administrator or single-owner override. Separate warehouse counting from stock posting. | Review the aggregate report privately. A zero exit on the general inspection alone does not certify eligibility. Missing, inactive or conflicting assignments need explicit review. |
| Money | KES only. Owner-approved two-decimal charges, one discount, confirmed tax classification, cumulative freight and partial receipt targets. | Approve the examples below. Hold non-representable unit rates pending an extended-value receipt design. Do not silently round a posting rate. |
| Supplier and delivery | Active supplier supporting the selected currency. Require an active authorized warehouse. Preserve supplier, destination and terms on the revision. | Test restricted lookups, deactivation and concurrent scope changes before enabling. No supplier contact from approval. |
| References | Temporary draft ID. Reserve PO-YYYY-NNNNN at first submission in the Nairobi calendar year, preserve it through revisions and never recycle a cancelled number. | Prior counter rehearsal retained. Future real document uniqueness, version, audit, replay and uncertain-commit behavior still need verification. |
| Scope | First consider preparation, submission, independent decision and cancellation of unreceived commitments. Separately authorize later receipt, posting and financial integration. | No Phase 3.2 commands, schema, live policy or deployment authorized. |

### Proposed screen and exception map

| View | Operator sees | Decision and recovery |
| --- | --- | --- |
| Work list | Search by reference and supplier. Show status, destination, remaining quantities and next responsible role. | Filter by assignment and scope on the server. Distinguish nothing assigned, no matches, failure and forbidden. |
| Prepare | Supplier, active destination, searchable items, unit, quantity, conversion, KES quote and reviewed charges. | Keep draft input on errors. Recheck active references and version. Freeze the submitted revision and number atomically. |
| Review | Read-only terms, participant conflicts and changes since the preceding revision. | An independent checker can decide that revision once. Require reasons for rejection and cancellation. A revised proposal needs a fresh decision. Never silently resend or auto-approve. |
| Open commitment | Supplier confirmation reference, due quantity and any holds. | Record ordering separately from approval. Cancel only an unreceived remainder, with a reason and preserved history. Never remove posted receipts. |
| Later delivery | Ordered, counted, posted and outstanding amounts shown separately. | Hold excess, damaged, duplicate or disputed quantities. No stock effect from a count. Only a separately verified posting may change FIFO. |
| Later matching | Approved amount, receipts, invoice differences and linked credits. | Hold unresolved returns or charge differences. Payment and statutory reporting remain external. |

Use [the fictional walkthrough](stage-12-owner-walkthrough.md) for discussion. All figures and roles appear together only for demonstration. A live receiver must not acquire access to financial details through this design. Retain editable formulas for applicable exports, with approved historical values clearly identified.

**Acceptance before a future implementation decision.** Record owner feedback on the pack controls, inspect actual grants privately, agree the decisions above and approve a separate design scope. Before activation, exercise role revocation during commit, simultaneous edits, duplicate requests, replacement revisions, cancellation after partial receipt, transactional audit failure and zero ledger impact on ordering. Resolve hosted staging, protected API routing, backup freshness, release and rollback separately. Never merge historical branches to close an acceptance gap.

## 20 December 2026 — 12.4.6D, who can make a decision

**Recommend independent review for every value initially.** Keep the existing eight-role delta and rollback plan below. Do not treat general administration, a job title, a wildcard or an approval amount as independent authorization.

| Decision | Who may act in the proposal | Hold and remedy |
| --- | --- | --- |
| Prepare and submit | Enrolled buyer with the exact action | Missing information, inactive master data or changed terms require review. |
| Approve, reject or cancel | A separately enrolled checker who never prepared that revision | Anyone who created, edited or submitted it is excluded. Current buyer and role or user administration capabilities also conflict. Assign a different reviewer. |
| Count | Site-authorized receiver at the approved active warehouse | Unknown site, excess, damage or missing serials stop the affected quantity. |
| Post | A different site-authorized poster | Exclude everyone who counted that receipt even after reassignment. A duplicate reference returns to the original receipt for review. |
| Check invoice | Entitled accounts reviewer | Hold discrepancies. Payment remains a separate decision. |

**Small teams.** A single owner may review examples and, once approved for development, prepare drafts. Keep final decisions blocked until an independent eligible person exists. Do not create a second identity for the same person. Defer thresholds and exceptions. Account management alone cannot grant enrollment.

**Evidence limits.** The fixture uses real authenticated HTTP and disposable users and roles. It explicitly supplies prior participants, site access and enrollment. A user can lose a grant while a sign-in is still current. The next request must recheck the user and combined permissions. A future command also needs atomic checks against changes between authorization and commit, durable enrollment revocation and immutable participants per revision and receipt. Test those races before activation. Never publish the raw assignment list.

## 20 December 2026 — 12.4.6C, cost decisions for review

**Recommendation for the first increment.** Use only explicit KES quotes, active supplier support for KES, positive exact quantities and agreed two-decimal component amounts. Preserve the unrounded quantity and pack factor. Calculate monetary targets with integer ratios and cent bounds. Hold unsupported currency, unsupported precision, ambiguous charges, over-receipt and unexplained differences for review. These are [test examples](../shared/test/purchase-cost.test.ts). No tax rate, tax entitlement or live posting policy is determined here.

| Fictional three-box quotation | Proposed formula | KES |
| --- | --- | ---: |
| Pack extension | ROUND(3 × 500, 2) | 1,500.00 |
| Discount | ROUND(1,500 × 5%, 2) | 75.00 |
| Net line | Gross − one agreed discount | 1,425.00 |
| Delivered stock cost | Net + 15 freight + 0 non-recoverable tax | 1,440.00 |
| Same supplier invoice | Delivered cost + 120 separately identified recoverable tax | 1,560.00 |
| First box, 24 pieces | ROUND(1,440 × 24 / 72, 2) | 480.00 |
| Remaining two boxes | 1,440 − 480 | 960.00 |

These figures assume an exclusive quote, freight billed on the same invoice and reviewed tax classifications. Keep supplier and carrier obligations separate when invoices differ. Require the finance reviewer to confirm inclusive prices, tax classification, rounding order and credit treatment before activation. No calculated tax rate or exchange rate. Preserve editable calculations and distinguish frozen inputs in any later workbook.

**Rounding and charges.** Propose nearest cent with positive half ties upward on extension, then on one percentage discount in hundredths of a percent. Alternatively take one agreed fixed deduction, capped at gross. Never accept both. At a half-cent edge, half of 2.01 becomes 1.01, then a 50% discount is 0.51. Owner review must resolve invoice differences before proceeding. For shared freight use frozen line sequence and cumulative share of discounted net value. Each line takes the current rounded cumulative target less the previous target. Allocating 1.00 across three equally weighted lines gives 0.33, 0.34 and 0.33. Zero-value lines receive zero and an entirely zero basis stops allocation. Do not reallocate on display sorting, cancellation or later catalogue changes.

**Unresolved posting boundary.** The example yields exactly 20.00 per piece. An indivisible 100.00 three-piece lot still needs a separately approved extended-value design. Preserve the authoritative agreed total, receipt lineage and original cost for reversals. Do not alter the current cost engine or activate any new policy.

## 18 December 2026 — 12.4.5A–C and F, approved item settings

This entry supersedes the earlier design-only status for item preferences. Purchasing documents, approval and financial rules remain proposals.

| Layer | Before | Current development candidate |
| --- | --- | --- |
| Stored item | Stock unit and conversion rows | Two optional fields. `preferredPurchaseUnit` holds a normalized eligible alternate or null. `allowFractionalPacks` holds a boolean. Absence means follow stock and disallow split packs. No default is written by reading. |
| API | Existing item creation and update permissions | Same endpoints and permissions. Item output includes effective settings and `version` from the document's version key, zero if missing. Send the current version with settings. A configured conversion edit also needs it. Re-read on conflict. |
| Operator | A pack could be defined without choosing how to buy | [Item form](../frontend/src/modules/inventory/pages/PurchaseFields.tsx) searches the item's choices and checks exact sample quantities. Reconfirm or clear when changing the selected conversion. No automatic alias mapping. |
| Stock and history | Stock identity locks and transactional item events | Locks retained. A preference-only update can reference an existing pack even after first stock use. It cannot redefine that pack. Only changed settings appear in the item-specific audit projection. The preview never posts or saves the example quantity. |

No migration, additional index, collection or mandatory rewrite. No new lookup by purchasing field. The transaction reads an item by its existing identifier. Other applications must use the same concurrency guard before editing units. Roll out compatible API and UI together. On a rollback freeze item edits, preserve new fields and history, and keep a compatible server-side guard until a corrected build passes stale edit, audit and stock checks. An older server may ignore a preference when changing a conversion.

[No-save walkthrough](stage-12-owner-walkthrough.md) and [automated evidence](stage-11-operational-acceptance.md) are separate from live acceptance. No permission activation, order posting or new valuation follows from a settings save.

## 18 December 2026 — 12.4.5E — Proposed receipt valuation, approval required

**Decisions for the owner.** Start with KES, non-negative prices in integer cents and exact decimal quantities. Agree one landed line value before allocating it. Propose rounding the exact positive extended price once to the nearest cent, half up at a tie. Apply agreed discount cents once. Add allocated freight and non-recoverable tax cents once. Exclude recoverable tax from inventory. Keep quoted gross, discounts, freight, each tax treatment and landed total separately. Percentage discounts, invoice-level freight basis and tax rounding order require explicit accounting review. Do not infer them from a supplier total. Block unsupported currencies, negative results, unsafe amounts, excess precision and unresolved differences. Changes after approval require a revision. No new financial policy is enabled.

**Calculation.** In the [test fixture](../shared/test/purchase-cost.fixture.ts) quantities are exact integer ratios. For the approved total T in cents and base quantity Q, target at cumulative accepted quantity q is ROUND(T × q / Q, 0) for non-negative amounts. Each receipt takes that target less the previous assigned cents. Keep the unreceived remainder open. When q equals Q the target is exactly T. Never multiply a rounded average price back into Q. Reverse the recorded cost and allocations. Do not recalculate them from today's pack. Use the same cumulative principle with a stable approved order for any shared charge once its basis is agreed.

| Disposable example | Receipt valuation and result |
| --- | --- |
| KES 100.00 for three pieces | Separate one-piece receipts take 3333, 3334 and 3333 cents. Sale consumes the oldest piece. The transfer preserves 3334 cents at the destination. A return there takes that recorded cost. Reversing the return and sale restores 10000 cents. |
| Four packs at KES 25.00 less 2.00 discount plus 5.00 freight and 1.00 non-recoverable tax | Allocate 10400 cents over 1.5 base units in three halves. They take 3467, 3466 and 3467 cents. Four fractional FIFO issues exhaust exactly 10400 cents and leave zero quantity. The example starts with agreed charge amounts. |

**Integration gate.** Current inbound posting uses an integer cost per base unit. The [engine rehearsal](../backend/test/engine.test.ts) accepts only slices representable exactly that way. One lot of three pieces for 10000 cents fails before posting. Do not split a physical lot artificially or round away the cent. Recommend a separately reviewed receipt-only path carrying an authoritative extended value into a layer with residual value tracking and an exact original allocation reference. Review effects on serials, batches, partial issues, transfers, reporting and reversals before any change. Existing FIFO return behavior consumes available stock at that site. It does not guarantee a supplier-specific original receipt. Hold unmatched returns until a source-link and credit policy is approved.

**Later transaction boundary.** Only a separately authorized receipt poster may bind an accepted slice to a reviewed line and destination. Guard cumulative quantity, cents and version against concurrent acceptance. Enforce unique receipt identity as well as request replay protection. Commit receipt state, original allocation, movement, layers, balances, request and event together or abort them all. The tests verify duplicate requests, changed-payload conflicts, double reversal denial, a late transaction abort, retry and reconciliation. No permanent receipt model, purchase command, invoice integration or stock posting from settings or approval.

## 18 December 2026 — 12.4.5D — Proposed role change set, disabled

The eight current seeds below come from [role service](../backend/src/modules/roles/service.ts). This table specifies the complete delta for purchasing. Keep every unlisted permission and existing assignment unchanged. A grant in this proposal requires a second, independently reviewed enrollment for the actor, action and scope. No implicit enrollment for system roles. There is no active order API.

| Role | Before, relevant grants | Proposed delta after separate approval |
| --- | --- | --- |
| Admin | `*` | Keep administrative access. Ignore wildcards on all new purchasing actions and `inventory.receipts.post`. Add nothing. |
| Owner / Manager | `purchasing.approve` | Remove that key. Add `purchasing.orders.read`, `purchasing.orders.approve`, `purchasing.orders.reject`, `purchasing.orders.cancel`, `purchasing.audit.read`, `purchasing.reports.read`. |
| Purchasing Officer | `purchasing.*`, separate supplier grants | Replace only the wildcard with `purchasing.orders.read`, `purchasing.drafts.create`, `purchasing.drafts.edit`, `purchasing.orders.submit`. |
| Storekeeper | No purchasing keys. Deliveries are separate. | Add scoped `purchasing.orders.read` and `purchasing.goods.receive`. |
| Accountant | `finance.*`, `reports.*` | Add `purchasing.orders.read`, `purchasing.audit.read`, `purchasing.reports.read`. |
| Workshop Supervisor | No purchasing keys | No change. |
| Sales Officer | No purchasing keys. Sales receipts are separate. | No change. |
| Viewer / Auditor | General reporting and audit access | No change. No access to protected purchasing details. |
| Existing custom roles | May contain literal, legacy or wildcard keys | Preserve every stored role pending individual review. No automatic enrollment. |
| Optional new independent approver | Absent from seeds | Separately reviewed read, approve, reject and cancel keys exactly as above. |
| Optional independent poster | Absent from seeds | Only scoped `purchasing.orders.read` and `inventory.receipts.post` for this function. |

**Read before changing anything.** The existing [local inspector](../backend/scripts/check-local.mjs) now reports anonymous counts for system drift, custom approval exposure, inactive accounts, broken assignments, literal, wildcard and legacy authority, conflicting duties and assignment administration. Each user is counted across the union of all their roles. Counts overlap and include inactive accounts so reactivation cannot conceal a conflict. A clean general check does not certify independent authority. Obtain and review a private snapshot in each intended environment before approving an exact per-role and per-user manifest. Never publish the manifest. Current inspection is a preparation tool, not a migration.

**Rollout under separate authorization**

1. Leave all new commands disabled. Resolve drift and missing roles, confirm two independent operators, freeze assignment changes and old application startup, then verify an encrypted backup and isolated restore. Compare role IDs, flags, exact grants and user references to the approved manifest. Abort on any mismatch.
2. Ship versioned defaults, startup and bootstrap seeding, local role checks and migration together. Name-based seed synchronization can otherwise undo the change. Reject older startup versions. Independently manage enrollment with audited dual control outside generic role and user editing. Block protected grants through those editors. Invalidate enrollment on an incompatible assignment or account change and require fresh review. Never accept a client-supplied exception.
3. Rehearse first. Apply only the authorized delta with transactional before-state predicates, retained IDs, one version marker and linked audit evidence. Verify a repeat is a no-op. Refresh sessions and re-resolve active users and the full role union on each request and at commit. Separately approve enrollment. Leave the single-owner override disabled.
4. Require positive and negative HTTP tests for every key, site and role, a buyer with an extra role, self-assignment then removal of administration, former makers, stale sessions, revocation races, grant changes during a decision, transaction failure, restart and replay. Approval, rejection and cancellation must deny creators, editors, submitters, anyone with those current capabilities and anyone able to create or edit users or roles. Keep review independent even after a maker changes job. Verify no stock effect.
5. On failure keep commands off, freeze grant writes, revoke new enrollment and invalidate sessions. Roll back only matched changed grants and seed/check versions from the reviewed preimage in a compensating audited transaction. Stop on intervening edits. Recheck assignments, denials, startup, audit and ledger consistency. Preserve later records and all events. Never rely on a blanket database restore.

The disposable [HTTP gate](../backend/test/purchase-authority.test.ts) exercises real user updates and role lookup against simulated enrollment. A generic editor can currently assign an extra role. This rehearsal rejects the self-grant even after the administrator drops their original role. A durable independent enrollment mechanism, role-write interlocks, revocation and migration remain unimplemented approval gates.

## 18 December 2026 — 12.4.4F — Small-business workflow and acceptance plan

This is a review plan. The earlier topic numbers below are historical. No workflow screen, purchase command, finance integration or persistent configuration is enabled.

| Step and priority | Business action and minimum control | Acceptance check before enabling |
| --- | --- | --- |
| 1. Requisition — recommended | Record an internal request and purpose when a separate requester exists. Let a small shop start with a draft. | Optional references survive submission. A request alone creates neither commitment nor stock. |
| 2. Preparation — essential | Buyer chooses active supplier, eligible location, item, pack and exact KES quote. Show base quantities, prices and calculation warnings. | Duplicate, stale, invalid, over-precision and unauthorized references fail. Missing preference uses base. |
| 3. Submission — essential | Freeze the proposed revision and reserve its permanent number atomically. | A retry returns the same reference. A changed request or stale draft conflicts. No stock change. |
| 4. Decision — essential | Independent approval or rejection of that exact revision. Record actor, time and reason. | Two simultaneous decisions yield one winner. A maker, stale actor or replaced revision is refused. No stock change. |
| 5. Supplier confirmation — recommended | Record the external reference, promised date and discrepancies before delivery. Sending instructions is a separate action. | Changed terms go back for review. No automated supplier contact. |
| 6. Receiving — essential before physical intake | A site-authorized receiver counts a partial or full delivery, captures required tracking and flags damage or excess. | Match approved outstanding base quantity. Refuse replay, excess and duplicate serials. Hold discrepancies. Counting creates no ledger entry. |
| 7. Independent posting — essential before stock release | A different authorized person verifies the count, site and valuation. Only the later receiving service can request existing FIFO posting. | All movements, layers, balances, serials, receipt status and audit commit once or all roll back. Reconcile both value and quantity. |
| 8. Invoice matching — essential manual check, automation future | Accounts compares supplier invoice, approved terms and posted receipts. | Reject duplicate invoices, missing receipts and unapproved variances. Hold disputed amounts. |
| 9. Settlement — future integration | Keep payment approval, bank settlement and general ledger external initially. Record a traceable reconciliation reference only after approval. | No payment from order approval or receipt. Match supplier statement to accepted invoices and credits. |
| 10. Exceptions and history — essential | Retain rejection, cancellation, outstanding quantities, returns and revision history with reasons. Controlled return automation and advanced reports can follow. | Cancel only unreceived obligations. Hold physical returns until an authorized linked stock reversal and credit process is available. Preserve original numbers, costs and approvals. |

**Release order.** First agree the item and currency rules, destination responsibilities, numbering point and separation of duties. Then authorize a separately scoped schema and existing-role migration review with backup, rehearsal and rollback. A later Phase 3.2 design must still be approved. Test every command over authenticated HTTP and under conflicting writes. Verify zero movements on preparation, submission, decisions and cancellation. Keep posting and invoice/payment integrations in their own later increments.

**Operator experience.** Reuse searchable selectors and readable calculation previews. Show the stock equivalent, pricing unit, open balance and next permitted action. Give a specific reason for each blocked action. Preserve editable formulas in future spreadsheet calculations and label frozen approved quantities and money separately. No export changes.

## 18 December 2026 — 12.4.4E — Permanent references and amendments

**Proposal.** Give the future draft an immutable internal ID. At first successful submission, reserve PO-YYYY-NNNNN using the existing nextDocumentNumber with the same transaction session. Five digits are a minimum. Capture server submission time once per logical attempt. Use Africa/Nairobi calendar year even when UTC is still in December. Keep the number through rejection, resubmission, cancellation, amendments and year boundaries. Do not issue another number at approval. Display a separate revision suffix. A void remains searchable with actor, time and reason. A supplier-facing replacement must link back to the void.

**Future transactional contract.** Recheck the current actor, draft state, revision and validated source. Enforce a unique assigned number, a unique document/revision pair and a unique request key scoped to actor and operation. Exclude unnumbered drafts from number uniqueness. Compare the server-canonical payload digest and resource on replay. Return the original result for identical content only after authorization. Reject changed input or a stale transition. Compare-and-set the draft version so even a different key cannot submit the same revision twice. The number, request result, immutable terms and event must commit together. Abort on any failed step. A competing first counter upsert can require a bounded fresh transaction. Never retry an individual increment inside an aborted transaction. Resolve an uncertain commit through the stored request record.

**Evidence.** Preserve original item identity, entered unit and quantity, captured base, factor and exact result, source version, split and tracking rules, supplier, site, currency, price, cost components, actor and timestamps. Never recompute approved lines from current catalogue data. Lock decisions to the revision and its digest. An amendment appends a linked revision, reason and changed terms. Prior approval applies only to the earlier version. Require a fresh independent decision before supplier release. Preserve received lines and account for open commitments before changing outstanding quantities. Audit events must use explicit redacted projections. Limit detailed prices to entitled viewers.

**Test limits.** The [reservation rehearsal](../backend/test/purchase-numbering.test.ts) creates disposable claims using a fictional prefix. Five competing retries produce one number and event, six distinct keys yield unique numbers, replay survives year change and a deliberate abort leaves no trace. Separate audit examples retain a cancelled number, original 48-piece calculation, revised 24-piece example and distinct decisions. This is evidence of available primitives. No live sequence, purchasing schema, permanent immutability enforcement, recovery from a real network outage or order workflow is claimed.

## 18 December 2026 — 12.4.4D — Receiving destinations

Reuse Location, its identifier, status and type. Initially require the exact receiving grant, an independently approved assignment to the destination, and a current active WAREHOUSE. The future transaction must bind this identifier to the approved revision, verify outstanding quantities and recheck destination and actor scope during posting. Protect against a concurrent deactivation or reassignment with a version guard. The current stocked-location lock does not cover a never-used warehouse. Never accept status, authority or type from a submitted form.

A successful location lookup, stock view or delivery grant alone confers no receiving authority. Reject unknown, unassigned, inactive and in-transit targets. Return the same denial for nonexistent and inaccessible destinations. A changed destination requires renewed review. The receiving operator records a count only. Require a separate, site-authorized poster and the inventory receipt posting grant. The [decision tests](../backend/test/purchase-authority.test.ts) send authenticated requests with fictional site assignments and look up actual Location documents in the disposable database. A successful decision has no stock effect.

Consider workshops and showrooms later only with explicit receiving controls, physical custody and stock count responsibilities. Manufacturing is not a current location type. Model a plant's controlled intake as an eligible warehouse with a later authorized transfer into production before proposing another type. No new location fields or grants.

## 18 December 2026 — 12.4.4C — Proposed purchasing authority

**Finding.** The production permission matcher treats both a global wildcard and the Purchasing Officer's purchasing wildcard as sufficient for a new purchasing approval key. Owner / Manager has an older approval string. There is no live order handler. The seed can restore system grants during setup. A future rollout requires an explicit, reviewed change to seed definitions, stored assignments, lookup grants and role administration together. Do not rename one permission and assume that fixes the wildcard.

| Proposed role | Read | Create / edit | Submit | Approve / reject | Cancel | Receive | Post | Audit / reports |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Purchasing Officer | Yes | Yes | Yes | No | No | No | No | No |
| Approver | Yes | No | No | Yes | Yes | No | No | No |
| Storekeeper | Limited | No | No | No | No | Yes | No | No |
| Accounts | Yes | No | No | No | No | No | No | Yes |
| Administrator | No | No | No | No | No | No | No | No |
| Owner | Yes | No | No | Yes | Yes | No | No | Yes |
| Independent inventory poster | Limited | No | No | No | No | No | Yes | No |

These are functions, not new role seeds. Initially an independently authorized second store employee could handle posting. Do not give the receiver that authority for the same receipt. Limited read means destination, item, allowed remaining quantities and references only. Return only necessary active supplier, item and warehouse lookup fields to an authorized buyer. Do not broaden general catalogue, valuation or audit access.

**Exact grants.** Use `purchasing.orders.read`, `purchasing.drafts.create`, `purchasing.drafts.edit`, `purchasing.orders.submit`, `purchasing.orders.approve`, `purchasing.orders.reject`, `purchasing.orders.cancel`, `purchasing.goods.receive`, `inventory.receipts.post`, `purchasing.audit.read` and `purchasing.reports.read` individually. Reject unknown actions. No legacy alias, prefix wildcard or implicit administrator bypass. Check a current authenticated user, a literal grant and an independently reviewed assignment. Prevent any role or user administrator from granting themselves a protected function, including through a second role. Require separate authorization and audit of grant changes. No arbitrary existing custom role should acquire these rights when the keys are introduced.

**Independent approval.** Derive the creator, every material editor and submitter from the stored revision, never the request. None may approve, reject or cancel that revision, even through another role. Include checks for allowed state, stale version, scope and remaining obligations just before committing. A buyer may request withdrawal. Only a separate checker can cancel outstanding commitments. No received quantity disappears. Preserve rejection or cancellation reason and actor. See [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) and [transaction controls](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html).

**Single-owner exception remains off.** If separately approved, bind it to one verified owner, expiring dates, specified amounts and organization. Require fresh authentication, a visible conflict warning, justification, a distinct audited override event and periodic independent review. No form flag or wildcard can activate it. Receiving and posting remain independent unless separately reviewed.

**Evidence boundary.** The [HTTP probe](../backend/test/purchase-authority.test.ts) uses actual authentication, database-backed role resolution, role and user routes and an isolated policy fixture. The reviewed assignments and revision participants are test data. A success means the request would qualify for that gate. No business command is executed. Durable entitlements, concurrent changes, scoped output projections, deployment and live permissions remain future verification gates.

## 18 December 2026 — 12.4.4B — Proposed KES cost policy, owner decision required

Only the [fictional allocation test](../shared/test/purchase-cost.test.ts) uses this proposal. Keep the existing posting boundary closed to purchasing. A passing allocation example does not establish an accounting policy.

**Quote and valuation.** Start with KES only and require an eligible supplier supporting KES. Keep currency explicit on every price and revision. Parse a nonnegative decimal purchase-unit price with at most two decimal places directly into integer cents. Reject exponents, excess places and unsafe cent totals. Keep quantities as decimal text. For each positive extended line multiply the exact purchase quantity by the quoted cents using integer ratios. Propose nearest cent with halves upward only at the extended line boundary. Example, half a pack quoted at 101 cents yields 50.5 cents, proposed as 51. Require explicit agreement on that rounded total and any invoice variance. Do not round the pack factor or the base price. Reject negative totals and require review of free goods. Future currencies need an explicit minor scale, original amount, KES equivalent, rate, source and timestamp, plus separate approval.

**Partial receipts.** Fix T as agreed landed line cents and Q as agreed base quantity. Scale all quantities to a common integer denominator. Serialize acceptances in committed receipt order per line. Let q be cumulative accepted quantity.

- Cumulative cents = floor((2 × T × q + Q) ÷ (2 × Q)).
- New slice = cumulative cents less the amount previously assigned.
- Outstanding = T less cumulative cents. At q = Q the target equals T exactly.

| Pieces accepted so far | Cumulative KSh | This receipt KSh | Outstanding KSh |
| --- | ---: | ---: | ---: |
| 1 of 3 | 33.33 | 33.33 | 66.67 |
| 2 of 3 | 66.67 | 33.34 | 33.33 |
| 3 of 3 | 100.00 | 33.33 | 0.00 |

At the same cumulative quantity the target is identical across batch sizes. Individual slices depend on order. Reject excess, repeated or stale submissions before allocation. Persist receipt identity, accepted quantities, previous and new targets and the precise assigned cents atomically. An interrupted retry must replay its original result. Cancelling unreceived units releases only the open commitment. Never capitalize the balance onto an earlier receipt automatically.

**Components and correction.** Propose subtracting explicitly agreed line discounts and adding approved freight and nonrecoverable tax. Keep recoverable tax and payables separate. Confirm classification, timing, discount basis and document-level apportionment with the owner and accountant. No tax rates assumed. For shared charges consider a separately approved stable line order and cumulative allocation by net merchandise value. Block zero weight, unknown components or invoice differences pending review. Later changes need linked adjustments. Reverse the exact stored slice once, with its original references. For a partial return subdivide that slice's original cost by cumulative returned quantity, cap at the original and retain previous credits. Never reprice a return using current item settings. Block already consumed or transferred quantities until the stock reversal path can reconcile them.

**FIFO gate.** Current inbound valuation uses integer cents per base unit. A rounded flat rate cannot represent every slice. The fixture proves mathematical conservation only. Keep unrepresentable receipts blocked until a separate ledger design can safely preserve the assigned extended cents through every partial issue, return, transfer and reversal. Require received less reversed value to match net issued and remaining value across affected layers, with transfers cancelling across locations. Never pass purchase totals through the engine's internal reversal override. No stock code changes here.

## 18 December 2026 — 12.4.4A — Item settings for decision

The following proposals consolidate the older 12.4.4–8 topics further down this page. All new examples run in test files. No field or endpoint is enabled.

| Existing items collection | Proposed optional change | Meaning when missing |
| --- | --- | --- |
| baseUnit and unitConversions with decimal text | preferredPurchaseUnit, String or null, unitCodeSchema on explicit non-null input | Follow base at factor 1. Explicit null clears preference. |
| No pack split setting | allowFractionalPacks, Boolean only, no type coercion | False. Every alternate is whole unless the item expressly allows splitting. |

No default write, mass update, index, supplier override, conversion row change or extra collection. A base choice can be cleared to null. Keep the existing measured base quantity rules. The split flag applies to all alternate units for one item. A shop needing both a sealed carton and a divisible roll on the same item should keep the flag off until a finer policy is approved.

**Future write path.** Add these optional fields to ItemDoc, the Mongoose schema, shared create/update and read contracts, public projection and an explicitly typed item audit projection together. Accept only existing item editors with server authorization. Omitted patch fields retain previous settings. Validate merged values in the transaction. Resolve only a unique valid code on that active item using existing trim, uppercase and NFC normalization. Reject an invalid explicit choice, require reselection on deletion and review historical codes privately. Permit unrelated edits without rewriting untouched legacy rows. Retain current stocked identity restrictions. Recommend permitting a preference-only change for future drafts with a recorded actor and before/after values. Review split eligibility independently.

**Compatibility.** Use the existing exact decimal preview limits. Serialized receipts require positive whole safe base counts and one trimmed, case-normalized, distinct, nonempty serial per piece, plus a registry conflict check inside the future transaction. Revalidate source version, factor, status, serial and split settings against the server when submitting and deciding. Require a reviewed revision for changed inputs. Lock or conditionally update the authoritative version in the transaction to close races. An update timestamp alone is insufficient. Approved history must use its captured terms. A later incompatibility blocks receiving for review.

**Rollback if later approved.** Deploy compatible readers before writers. On failure suspend preference writes and dependent actions, retain saved settings and history, and restore the prior compatible reader only after verifying it preserves unknown fields. Block full-document replacements and edits that could invalidate a hidden preference. Verify samples, audit trail and stock reconciliation before resuming. Never remove values or rewrite snapshots as a rollback shortcut. No rollback operation is required for the test-only proposal.

## 18 December 2026 — Stage 12.4.3F, review the proposed controls

With the existing local launcher running, open [the fictional unit preview](http://127.0.0.1:5173/test/design/units.html). This development fixture under `frontend/test/design` uses the existing card, badge, colours, item-specific resolver and exact preview. No application route, sign-in, save action, API call, draft order or browser storage is involved. It is excluded from the production entry.

1. The first choice follows the stock unit. Search for boxes by label or code and select BOX using a pointer or keyboard. Only active conversions for this sample are available.
2. Enter 2.5 and check the exact result of 60 PCS. The advisory message calls out the split pack. Zero and excess precision display an inline explanation. Clear the search with **Show all units** after an unmatched query. **Reset example** restores the stock unit.
3. On a narrow screen, the calculation sits below the choices. Use the tab order from search to the radio group, quantity and reset. Users can move within the radio group using arrow keys. Validation is associated with the field and the result is announced.

**Proposed integration after approval.** Place a single optional control under item conversions. Show the current base and selected factor, including an unavailable state for stale data. Show permitted viewers the existing setting, and restrict changes to authorized editors with server-side checks. A changed factor should display both quantities and require a fresh decision. Never let this screen post stock. Keep Excel exports and their editable formulas separate from the authoritative result.

## 18 December 2026 — Stage 12.4.3E, cost decision before receiving

**Existing behavior.** The ledger expects non-negative safe integer cents per base unit. Inbound value uses decimal quantity times unit cents with half-up whole-cent rounding. On issue the consumed value is the previous layer value less its new remaining value. The final slice takes the remainder. Transfers and reversals preserve recorded cents. An internal recorded total for these operations is not an approved pack-price override.

| Fictional example | Exact result | Implication |
| --- | --- | --- |
| 120 cents per pack of 3 | 40 cents per base unit | Directly representable for a whole pack. |
| 100 cents per pack of 3 | 33 cents each with 1 cent left | Flat 33 gives 99. Flat 34 gives 102. Neither conserves 100. |
| Half a pack at 101 cents | 50.5 cents | A split price requires a total-rounding rule as well as a quantity rule. |
| Existing stock layer of 0.5 units at 101 cents per unit | 51 recorded cents | Three issues of 0.1, 0.2 and 0.2 must exhaust exactly 51 cents. This is a stock regression, not a purchasing price policy. |

**Recommendation awaiting approval.** Start with KES and whole-cent prices. Only permit automatically valued receipts when the unit price divides exactly into integer base-unit cents and the extended receipt value is exactly representable. Block unsupported fractions and residuals with a clear explanation. Never silently round a unit price or discard cents. Recheck quantity, value, currency, duplicates and prior accepted receipts in one transaction. Require total issued plus remaining layer value to reconcile to the accepted receipt.

**Alternative requiring financial sign-off.** If indivisible amounts are essential, approve one authoritative line total and an explicit rounding point. Consider cumulative proportional allocation using exact integer ratios. At each partial receipt, allocated cents equal the rounded cumulative target less cents already allocated. Fix the final cumulative target at the agreed total. For 100 cents over three equal parts, nearest-cent cumulative targets of 33, 67 and 100 would give 33, 34 and 33. This needs a defined ordering, replay-safe residual records and reconciliation through FIFO, returns and cancellations. No allocation or rounding policy has been activated.

**Boundary.** Unit selection, a quote, draft confirmation and any future order approval have no stock effect. A future receiving service alone may request a stock transaction after explicit approval of its rules. Do not turn a discrepancy into an automatic adjustment.

## 18 December 2026 — Stage 12.4.3C–D, exact samples and revision evidence

The non-persistent preview resolves one unit on the selected item, then reuses the shared exact multiplier. For 0.125 of an eight-piece pack the result is exactly one piece. A fractional alternate is identified separately even if it yields a whole serial quantity. Integer multiplication with an explicit decimal scale avoids binary floating point. Positive plain decimal inputs have the current 80-character and 34-significant-digit preview limits. Reject a product that needs rounding. These are compatibility checks. The approved purchasing scale and split rules remain open.

**Proposed policy for owner review.** Start with whole packaging units such as cartons unless an item is expressly marked splittable. Support measured fractions for mass, length and volume where the item permits them. A label alone cannot distinguish a sealed container from loose material. Do not impose a blanket decimal-place cap before checking actual stock and supplier precision. Every serialized receipt still needs whole base units and one distinct serial per unit. An arithmetic preview is never permission to split or receive.

| Evidence field | How to preserve it |
| --- | --- |
| Item ID, SKU and serial requirement | Copy scalar values from the selected authoritative item. Preserve identity through later renames. |
| Entered unit and quantity | Store the selected canonical code and exact decimal quantity text. Retain scale, including trailing zeros. |
| Base unit, approved factor and base quantity | Capture the selected item factor and exact calculated result once. Use 1 for the base. Do not look up a live pack size when displaying history. |
| Conversion source version | The rehearsal uses item update time plus a comparison of identity, active state, selected factor, base and serial flag. A descriptive edit can therefore trigger a conservative review. A future durable version must be server-controlled and transactionally compared. An update time alone cannot prevent concurrent edits. |
| Price per purchase unit and currency | Copy original plain decimal text and a validated three-letter code. This tests syntax only. No price acceptance, minor-unit rounding, supplier eligibility, exchange rate or payable amount is inferred. |

**Revision protocol for future approval.** A draft must be re-read against the selected source in the submission transaction. If a factor changes, disappears, becomes ambiguous or inactive, display the old and proposed results side by side and require a reviewed revision. Recheck the authoritative price, currency and eligibility independently. After approval, display the original snapshot even if the catalogue changes. An amendment gets a new revision linked to its predecessor, with a reason, actor, timestamp and fresh approval. Never update an approved line in place. Frozen objects in these tests guard against accidental mutation in memory only. Permanent enforcement, transaction conflicts, indexed uniqueness, audit projections, authorization and receipt replay controls are future design gates.

**Example.** At 24 PCS per BOX, 2.50 BOX gives 60 PCS. At a later factor of 12, the revised example gives 30 PCS. The original still shows 60 PCS. This is a fictional source change and does not relax the existing lock on stocked items.

## 18 December 2026 — Stage 12.4.3A–B, minimum configuration

**Scope.** The purchasing functions in shared code are pure, non-persistent calculations. No purchase document, permission, route, receipt, new index or item field is introduced. The existing catalogue stays authoritative.

| Reuse today | Smallest useful next decision |
| --- | --- |
| Active item, SKU, base unit, item-specific decimal factors and serial/batch flags | Start with the base unit. Optionally remember one preferred code per item after approval. Keep quantities and prices as strings in a preview. |
| Active supplier, payment terms and unique three-letter currency codes | Recommend KES initially, only for suppliers supporting it. No inferred exchange rate. Confirm price scale, treatment of tax, discounts and freight before valuation. |
| Active locations and type | Recommend active warehouses as the first receiving option, subject to owner agreement. Do not infer permission from visibility. |
| Existing role middleware and transactional audit service | Explicit buyer lookups, submitter and independent approver permissions. The existing Purchasing Officer wildcard matches approval, while item and location reads are missing. Manager approval alone grants no supplier access. Resolve these grants and the single-owner policy before any protected purchase action. |
| Nairobi-year counters | Reserve a unique permanent number transactionally at submission if approved. Keep voided numbers traceable. No new counter service or live sequence allocation. |
| Integer-cent FIFO and transaction-bound stock actions | Keep receipt independently authorized. A preference, preview, draft or approval has no path to post stock. Reuse idempotent posting only in a separately approved receiving phase. |

**Proposed preference.** Omit the preference or store null to follow the base at factor 1. An explicitly stored invalid choice must stop for review. An alternate must match exactly one selectable conversion on this item after trimming, case normalization and Unicode composition. An alias is never a match by suggestion. Preserve the existing factor text. An unrelated historical warning does not block the base. A duplicate matching code, collision with the base, inactive item, retired reference or invalid factor cannot be newly selected. Alternate activation is only a test input today. Existing item conversion rows have no active flag.

**Approval gate.** If persistence is desired, add one optional item code, no default rewrite and no new lookup index. Revalidate the final item plus preference together on create or edit. Require deliberate reselection or clearing before removing a referenced conversion. Preserve the stocked identity lock. Use item read and update permissions and transactional audit with approved typed fields. Decide whether changing only the preference on stocked items is allowed. An independent conversion version is a separate design choice. No supplier-specific pack sizes or registry are needed for the proposed first release.

## 18 December 2026 — 12.4.2A–B unit review and catalogue choice

**Recommendation for this phase.** Extend the existing suggestions, including ROLL, and keep package sizes on each item. A box may contain 10 pieces for one item and 24 for another. Even a familiar code is insufficient evidence for changing a stored factor. The review preserves the original strings, flags a possible spelling or quantity prefix and separately checks whether following a suggestion would create a conflict. A custom code alone is never a fault.

| Question | Shared suggestions, selected for this increment | Managed registry, deferred for approval |
| --- | --- | --- |
| Daily work | Search a short list by code or label. Enter a custom code on the item. | Authorized staff maintain shared labels, aliases and available codes. |
| Uniqueness | One entry per suggested code. Existing writes trim and uppercase. No repeated alternates or alternate equal to the base. Review also compares Unicode NFC without rewriting. | Unique normalized key including inactive records. Review historical collisions before importing. Resolve aliases explicitly. |
| Access and history | Existing item read, create and update grants. The existing transactional item audit and limited public fields remain in force. No global unit writes. | Separate read and maintenance grants with audited create, edit, retire and reactivate operations. Retain references, hide retired choices for new assignments and prohibit hard deletion. |
| Cost | No new service, deployment requirements, global data or migration. Updating the suggestion list needs a code release. | Needs collection, indexes, conflict handling, administration, recovery, permission review and compatibility tests. Useful when several teams need one controlled vocabulary. |

**Approval gates.** Before a registry, decide who owns codes, uniqueness across custom units, how to handle retired units and how to preserve old labels. Before any automatic conversion, agree pack fractions per item, approved serial handling, exact input limits and historical snapshots of source quantity, source unit, factor and base result. Conversion arithmetic alone cannot authorize a stock posting. No preferred packaging, purchase order, automatic normalization or new inventory rule is introduced.

**What the report means.** Items → Review units reads active and inactive items, 25 at a time, independent of list filters. Load remaining pages before treating the counts as catalogue totals. Each page is current when read. Concurrent changes can affect a multi-page review. The local comparison checks for changes across the full scan. Counts of distinct codes reflect trimmed, uppercase NFC text before applying any suggestion. Aliases are possibilities, never automatic mappings. A quoted original preserves spaces, case and decimal zeros. Verify ambiguous packs against the supplier label before considering any correction. Existing stock history continues to lock identity and conversions.

## 18 December 2026 — Next owner review after local initialization

The empty category catalogue is in place locally at `9047ffc`. Existing items stayed uncategorized. Keep the category lifecycle independent of stock posting and use the [operational record](stage-11-operational-acceptance.md) for the acceptance scope.

**Proposed Stage 12.4.2, pending review.** Begin with a read-only unit and conversion report. Compare existing item codes with the shared suggestions. Show the original text beside any proposed correction and flag unclear quantity prefixes, duplicates, invalid factors and base-unit collisions. Do not rewrite existing rows, change stock units or post movements. Restrict item data to authorized viewers. Acceptance requires unchanged item and ledger snapshots, exact fractional examples and a clear empty state.

Next agree pack defaults, fractional and serialized quantities and frozen conversion factors. Identify permissible receiving locations. Settle currency and exchange-rate snapshots, rounding and numbering before defining purchasing permissions and independent approval. Review the purchasing wildcard before granting new actions. The [decision table below](#what-exists) remains the basis for those decisions. No purchase-order implementation is authorized.

## Owner review — 12.4.1 to 12.4.3, 16 December 2026

On 17 December the owner approved category implementation and disposable verification. The separate local initialization was approved and completed on 18 December. Managed units and purchasing rules still need decisions. Preserve existing alternate unit rows.

### 12.4.1 — Optional flat categories

**Implemented and automatically verified on isolated replicas.** One optional category per item and a flat list without parents. Existing items remain unclassified. The first release does not need hierarchy, cascading edits, accounts or taxation by category. An optional 500-character description helps staff distinguish similar groups. It stays out of audit snapshots.

| Proposed record | Fields and guardrails |
| --- | --- |
| Category | Existing MongoDB identity, display name, normalized name key, active flag, timestamps and version. Trim, collapse repeated spaces and case-normalize the key. A unique index covers both active and inactive names. Offer reactivation on conflict. |
| Item | Optional category reference by ID. Missing or null means uncategorized. Omission on PATCH leaves it alone. Explicit null clears it. No backfill or default category. Category changes cannot affect movement history, quantity, valuation or SKU. |

The Categories page supports search, cursor paging and status. Items has searchable assignment and filters for all, uncategorized and one category. Show a retained inactive assignment clearly. Disable new assignments to inactive categories. Referenced records must remain readable. Support renaming, deactivation and reactivation without hard deletion. Historical documents that require a label should retain their own approved snapshot.

Use list, detail, create and PATCH under `/api/v1/inventory/categories`, with strict shared Zod schemas. Require `inventory.categories.read` and the corresponding `.create` or `.update` for writes. Assignment needs item create or update plus category read. Preserve the eight default roles. Existing matching wildcards include these permissions. Item readers without category access cannot see or filter on references. A new assignment increments a separate internal revision on the active category within the item transaction. This makes deactivation and assignment compete for the same document without making the public edit version stale every time an item is assigned. Skip the check on unchanged references.

The new collection has its own identity and unique name index. No new item index or rewrite is required initially. Measure filter performance before adding indexes. Keep the original pinned initialization separate. The candidate requires an explicit category readiness check before use.

The mutation transaction writes category creation, editing and status events. Item events store the previous and resulting assignments. Audit details expose only typed category versions, flags and validated references. Concurrent edits, retirement races, missing links, duplicate names, restricted users, rollback and the separate upgrade were tested. See [operational evidence](stage-11-operational-acceptance.md).

### 12.4.2 — Unit code catalogue

**Shared suggestions retained.** PCS, KG, G, L, ML, M, SHEET, BAG, BOX, CARTON, BUNDLE and ROLL are searchable by code and label. Both fields still support custom codes such as PACK-2. No code prescribes a pack quantity. A registry is a separate owner decision.

If a managed registry is needed, use one unique immutable normalized code, display label, active flag, timestamps and version per unit. Keep existing item code strings as references. Avoid parallel IDs or a global conversion table. Only authorized catalogue maintainers may register, relabel or retire codes. Deny new uses of inactive codes and keep old rows readable. Require exact permission and audit contracts as for categories. A read-only inventory of distinct codes, aliases and legacy entries must precede any enforcement. Group potential aliases for manual review. Never rewrite PCS into SHEET or remove a numeric prefix based on appearance. Keep the server's stocked-item identity guard. A future migration requires independent approval, a tested restore, explicit mappings and reconciliation.

### 12.4.3 — Purchasing configuration and conversion evidence

**Decision requested.** Default the proposed optional preferred purchase unit to the base code when absent. A non-base preference must reference exactly one conversion on the same item. Reuse the item's existing factor. Defer supplier-specific pack overrides. Do not let a preference redefine stock identity. For an unambiguous example, one BUNDLE containing 10 PCS means that 2.5 BUNDLE would equal 25 PCS only where partial packs are permitted.

Proposed future snapshot fields are the item reference, entered unit and quantity, base code, factor, calculated base quantity, source version, purchase-unit price and currency. Display a draft preview and revalidate against the current version at submission. A changed factor requires explicit review. Preserve submitted values through approval and receiving. If a correction is needed, create a reviewed revision. Never recompute old documents from a new factor.

Accept plain decimal strings and use the existing decimal implementation. Proposed ceiling is 34 significant digits for stored Decimal128 quantities with no silent rounding. Use exact multiplication before checking representability, including products that exceed the current helper's working precision. Reject unsupported precision and non-whole serial quantities. Agree fractional pack rules per business unit. For partial receipts convert using the frozen factor, track cumulative accepted base quantities and reject excess or duplicate receipts. Require serial and batch checks at receiving. Test 0.125 × 8, mixed partial receipts, replay, stale packs, inactive units, oversized products and fractional serial quantities.

The FIFO engine currently expects integer KES cents per base unit. A pack total of 100 cents for three pieces cannot be divided evenly. Require an approved allocation and reconciliation policy before supporting such receipts. Do not round the per-piece cost and lose the remainder. No financial rule is implemented by this proposal. Ordering, approval and cancellation must create zero stock movements and zero FIFO layers. Only a future authorized receiving transaction may call the stock engine.

### Separate future review — spreadsheet catalogue exchange

Reuse the file limits, CSV parsing and lazy Excel reader in `frontend/src/modules/inventory/opening-import.ts`. Extract common parsing only when a second workflow is approved. Keep the catalogue template and validators separate from opening quantities and costs. Require preview, per-row issues, duplicate handling, formula-safe export, permissions, idempotent writes and audit. A catalogue import must never invoke opening-stock posting.

Reviewed 16 December 2026. This is a dependency assessment. No purchase order implementation, schema changes, pricing decisions or stock posting are authorized by it. The owner visited master data and suppliers without recording purchase or stock transactions.

## What exists

| Area | Verified code and business use | Remaining decision or gap |
|---|---|---|
| Product master | Item data covers SKU, name, type, description, base unit, serial and batch flags, status, replenishment and item-specific conversions. Stock movements restrict identity edits and deactivation. | Flat categories and optional assignment are provisioned locally. Hierarchy, variants, default prices, tax and KRA fields remain deferred. Classification is optional. |
| Units | Codes are normalized. Duplicate conversion units and using the base unit as a conversion are rejected. A positive base quantity represents one alternate unit. | No central unit catalogue, supplier pack default, purchase quantity conversion workflow or frozen historical factor. Define precision, fractional and serialized quantities before allowing non-base purchases. Never reinterpret historical movements after a factor changes. |
| Places | Locations have code, name, active state and warehouse, workshop, showroom or in-transit type. Item and location APIs implement list, detail, create and edit with separate read, create and update checks. Stock options are searchable. | No dedicated receiving designation, storage bins or purchase destination policy. Do not infer that every active site may receive. Decide eligible types and whether defaults are required. Recheck on the server. |
| Suppliers and money | Supplier CRUD, lifecycle, search, duplicate suggestions, partial unique normalized PIN, activity, terms and supported currencies exist. The contract validates unique three-letter codes. | No currency catalogue, rate source, effective date, purchase snapshot or foreign-total rounding contract. A code passing syntax does not establish an approved rate. Confirm KES-only versus multi-currency scope and snapshot timing. Retain decimal precision and historical rate evidence. |
| Numbering | `modules/counters` atomically reserves a prefix/year sequence with a Nairobi calendar year and supports a transaction session. Stock workflows already use it. | Numbering settings are a placeholder. Decide approved prefixes, allocation point, cancellation gaps, retry and uniqueness policy. No purchase numbering workflow exists. |
| Purchasing access | The seed gives purchasing staff supplier permissions and `purchasing.*`. The manager has `purchasing.approve`. Existing supplier access is independent. Admin has full access. | The wildcard could include future approvals. Purchasing staff lack explicit item/location read grants. Manager approval does not itself grant supplier access. No purchase command guards, maker/checker policy, threshold settings or approval state model exist. Confirm separation of duties and the minimum lookup data each role needs. |

## Coverage and boundaries

Reviewed the navigation catalogue, protected routes and route gates against Express router mounts, Mongoose collections, shared contracts and the role seed. Existing pages include authentication, system health, users, roles, audit, suppliers, categories, item and location maintenance, stock balances and item detail, opening, transfers, adjustments, counts and reconciliation. The new Overview is a shortcut page. Reporting remains scheduled separately. Direct links to unfinished purchasing documents, workshop, sales, finance, reports and the remaining settings retain placeholders. Hiding them does not grant or deny access.

The API exposes health, login, refresh, logout and current identity, role and user administration, audit search and detail, supplier lifecycle and inventory. Inventory includes item and location options, movements, layers, balances, valuation, requests, approvals, reversals, counts and reconciliation. Valuation has backend functionality despite its reporting page being unfinished. There is no purchase API. The models cover identity, locks, sessions, audit, counters, items, categories, locations, suppliers and ledger, serial, request and count records. Shared contracts cover these implemented workflows. No receipt, purchase order, FX-rate, unit-catalogue or purchase approval threshold collection was found.

## Recommended increments for approval

1. **Confirm the purchasing policy first.** Decide role matrix, independent approval, destination eligibility, purchase units, currency scope, numbering and required item fields. Test existing wildcard behavior before designing new permission keys. Include negative direct API cases, inactive references and cross-role access.
2. **Clean up product references.** Agree canonical unit codes and preserve optional flat categories. Start with a read-only report of unknown codes, duplicates and orphaned references. Require an approved migration, rollback and audit plan before introducing references. Check duplicate protection for the flat catalogue. Only a future hierarchy would need cycle detection. Keep stocked identity restrictions.
3. **Define conversions and eligibility.** Approve exact base quantity math, supplier eligibility and permitted receiving locations. Test alternate units, partial quantities, serial constraints, inactive sites and immutability. Quantity definition alone must never post stock.
4. **Approve monetary and document rules.** Specify case-normalized codes, dated immutable rate and amount snapshots, KES conversion precision, Nairobi year rollover, concurrent numbering and replay behavior. Test rounding examples and retries on disposable data. Keep missing-rate cases blocked.
5. **Review purchase design separately.** Obtain approval for the contract, transitions, maker/checker enforcement and audit trail. Keep ordering separate from receiving. Only an approved later receiving operation may call the existing transactional FIFO engine. A dashboard, sales prices, advanced reports and customer groups do not need to delay a narrowly approved purchasing design.

No purchase implementation should start until the required choices, data preparation and design are accepted. Existing tests prove current behavior only.

## Historical Stage 12.4 decision sheet — 16 December 2026

The original topic numbers below predate the 18 December review. Use sections 12.4.4A–F above for the current recommendations, remaining gates and evidence. No policy has been activated.

Each item is a proposed increment. None of the following schema or policy decisions is in force. Start with an isolated fixture representing a small shop that buys cartons and sells individual units. Retain the current API permission middleware, transaction audit helper, decimal quantity contracts and stock engine. Require read-only compatibility reports and an approved rollback path before altering existing data.

The three detailed decisions above cover categories, units and purchasing conversions. The following steps remain dependent on those choices.

### 12.4.4 — Receiving and storage

Keep existing warehouse, workshop, showroom and in-transit types. Ask whether an active warehouse is sufficient initially or explicit receiving and storage permissions per site are necessary. Recommend excluding transit from default receiving. Use the existing server search. Validate destination authorization and active status on each command, including rechecks after selection. Test a disabled site, an ineligible destination, a changed selection and direct requests. Avoid a second location collection or bins until operationally necessary.

### 12.4.5 — Money

Supplier currency codes establish syntax only. Choose KES-only purchasing initially or approve a foreign-currency workflow. KES-only would reject other currencies clearly and need no exchange-rate feed. For foreign purchases approve source, rate direction, effective date, capture point, precision, rounding and correction policy. Propose a dated immutable rate and original and KES amounts. Require examples for exact totals, missing or expired rates, edits, rounding boundaries and historical redisplay. No automatic currency assumption on an existing supplier.

### 12.4.6 — Document numbers

Reuse the existing transactional Nairobi-year counter. Decide prefix, width, annual reset, draft identifiers, allocation moment and treatment of cancellation gaps. Recommend reserving a permanent number at submission with a unique constraint and retry protection, subject to approval. Verify competing requests, replay, aborted transactions, year change at Nairobi midnight and retained cancelled numbers. Do not reserve live numbers in testing.

### 12.4.7 — Purchasing permissions and approvals

Review wildcard grants before defining new protected actions. Agree separate read, draft, submit, approve, reject and cancel rights. Agree the minimum supplier, item and location information each role may see. Decide whether the maker may approve, how a single-owner shop works and whether value thresholds are necessary. Default proposal is independent approval where staffing permits. Never silently exempt an administrator. Test the agreed matrix against the API with unauthorized, stale, inactive, self-approval and concurrent decisions. Audit actor and transition without recording unnecessary private fields.

### 12.4.8 — Acceptance and design gate

Use fictional records and a disposable authenticated replica. For each increment record build, role, task, result and recovery evidence. Compare balances, movements, layers and serial counts before and after master-data tasks. Require zero unexpected changes. Include desktop, narrow display and keyboard operation, error recovery, duplicate handling, authorization denials, concurrent edits, redacted history, backup restoration and operator sign-off. Existing automated stock tests do not accept new business policies.

The owner should review the category upgrade and the unit-code policy. Then resolve pack handling and destinations, money and numbering, and authorization. Only after the seven choices are implemented and the eighth gate passes should Stage 12.6 design begin. A later order may reference a receipt, but only an authorized receiving workflow may post stock. Phase 3.2 requires separate approval.
