# Inventory inc product and development guidelines

**Owner directive · 22 December 2026.** Build forward, improve continuously and protect completed work. Prioritize the smallest useful, complete business workflow. Small shops, growing teams and established enterprises share one affordable Inventory Inc product. Keep familiar navigation, professional visual hierarchy and Kenyan business conventions. [Current delivery sequence](02-development-phases.md) · [Owner decisions](03-decisions-log.md) · [Regression evidence](stage-11-operational-acceptance.md).

## Designing an ordinary business task

Start with the operator's goal, such as receiving goods or resolving a stock difference. Identify the next decision, what the person must know and which mistakes would be costly. Keep common work short. Use the existing design system, keyboard behavior, status language and responsive layout across modules.

- **Page.** Present a clear task title, primary action, current status and short guidance. Use a summary only when it changes a decision. Put the form, list or workflow first. Offer history, optional details and extra filters on demand. Keep warnings, required tracking, scope and approval state visible.
- **Forms.** Mark required fields, reuse authorized supplier, customer, product and document data, and group optional settings separately. Offer safe, visible dates, sites, recent choices and item units. Check fields early, describe errors beside the field, retain safe entries on recoverable failure and guide focus to the correction. Never silently replace a selection or approved snapshot.
- **Amounts.** Show reviewable quantities, exact conversions, discounts, tax, subtotals, totals and outstanding amounts where relevant. Prefer clearly labelled business currency for new forms. Preserve historical input and import contracts pending a reviewed transition. Confirm consequential postings, not every keystroke. Drafts have no stock or financial effect. Keep editable Excel formulas where applicable alongside the authoritative figures.
- **Lists.** Show the few columns needed to act. Provide scoped search, useful filtering, sorting and bounded pagination where appropriate. Handle loading, empty lists, no matches, permission loss, stale data, errors, retry and success distinctly. Keep item, site, status and action associated on a phone. Avoid internal identifiers and stack traces.
- **Feedback.** Say “Purchase order saved”, “Approval required”, “Check the quantity entered” or “You do not have permission for this action”. Describe the next safe step. A failed submission must not be presented as posted. Preserve retry protections.
- **Navigation and home.** Reuse the implemented task catalogue and permission checks. Show stock work to storekeepers, outstanding deliveries to purchasing, decisions to managers, permitted financial tasks to accountants and suitable oversight to the owner. Offer only real data and actions. A placeholder, invented metric or hidden control cannot establish delivery or security.
- **Benchmark.** Carry forward useful lessons from the baseline Zoho comparison on partial receipts, statuses, efficient lookup, multiple sites, approvals, transaction trails and integration readiness. Require a local business need before adding complexity. Preserve affordable deployment and support.

## One product and two independent choices

Standard Business and Compact Business govern separation of duties across the same modules. Standard remains the default. Compact has isolated evidence only. Simple and Advanced govern presentation. Do not derive one choice from the other.

Design for Simple first. Keep essentials, warnings and a path to every permitted task. Advanced can add authorized filters, context, analysis and configuration. Once the shared control is implemented, eligible users must be able to switch by preference. Both presentations must use identical services, calculations, validation, transactions, approvals and access controls. Apply server scope and redaction before rendering. A view change cannot change identity, warehouse, permissions, active drafts, submitted values or history. A hidden field is still disclosure if sent to an unauthorized browser.

For every current and future module, verify that safe, compliant completion remains possible and all approved capabilities are retained before closing an increment. Document any proposed removal, relocation or significant behavior change and obtain the applicable approval first. Until the shared switch exists, verify the common workflow, keep optional sections reusable and record untested preference behavior.

There is no shared toggle or approved persistence mechanism today. Keep essential and optional sections separable using existing controls. No competing switches, profile field, preference store or broad redesign. A separately authorized pilot must cover invalid preferences, shared devices, logout, changed permissions, warning parity and identical backend denials in both modes.

## Preserve the business engine

- Keep React, Express, MongoDB/Mongoose, shared Zod contracts, authentication, role checks, transactions, audit and FIFO. Search for an equivalent service, component or fixture, check compatibility and extend it only for a demonstrated need. Record consequential decisions. Coordinate shared-service work across streams.
- Preserve verified owner control, exact personally held delegation allowances, protected accounts and ordinary administration. Financial eligibility groups are Business Owner, Admin, Manager and Accountant. Require explicit server permissions for each permitted site, operation and copy. Separate viewing, entry, modification, approval and export. No automatic grants, label-based authorization or live assignments.
- Preserve historical snapshots, exact conversions, whole-cent accounting, allocation, FIFO, independent approvals, replay safety, warehouse scope and reconciliation. Keep unsupported tax and currency cases blocked. Never post stock from a purchase order or edited spreadsheet.
- Tracking follows the product. Distinguish manufacturer lots, internal references, individually identified serials and financial FIFO layers. Where policy permits, a product without a manufacturer number may have a blank or internal reference. Confirm mandatory capture and generation rules before implementation. Never invent past lots.
- Preserve lossless audit handling, read-only historical startup checks and unresolved evidence. The broader startup role reconciliation remains a separate issue. Require a current session for protected access. Administrative resets and activation transitions end affected sessions. Sign-out covers replacements from the same login. Keep other logins and existing self-service password behavior. Further policy changes need approval.

## Change classification and impact

| Class | Decision before work |
| --- | --- |
| A · New functionality | Isolated addition within an approved phase. Show why existing behavior stays intact. |
| B · Non-breaking improvement | Verify compatibility and document it within the approved task. |
| C · Existing functionality | Assess impact first. Obtain owner approval for changes to accepted behavior. |
| D · High risk | Explicit scoped authorization for permission changes, persistent records or migrations, historical cleanup, financial calculations, FIFO, destructive actions or production configuration. Separate these from ordinary feature work. |

Use the highest applicable class. For C or D and before affecting any accepted workflow, record **current behavior, proposed difference, business benefit, dependencies, data and schema impact, API compatibility, security and permissions, regression risk, required tests, safe rollback, MVP effect and approval**. Document unknowns. Do not start consequential work while the decision is pending.

## Usability acceptance

Record Pass, Fail, Untested or N/A with evidence for each applicable question. Explain gaps, the correction and who must decide. Test representative roles on desktop and small screens with fictional data. Include keyboard, focus and assistive-technology checks where applicable.

1. Can a new operator understand the task and identify the primary action?
2. Are essential fields first, required inputs marked and optional detail separated?
3. Are labels, status and recovery instructions understandable without technical knowledge?
4. Are units, currency, calculations and consequences clear before posting?
5. Does the workflow avoid repeated entry and unnecessary navigation or confirmation?
6. Can the operator recover from invalid input, interruption and stale data without duplicate effects?
7. Do controls, feedback and tables remain readable and operable on smaller displays and by keyboard?
8. Can advanced details integrate with a future shared toggle while retaining required warnings and actions?
9. Does the server deny unauthorized operations and restricted data even on direct requests?
10. Do approvals, historical integrity, financial results, stock and audit controls still hold?
11. Does the feature reuse approved patterns and avoid new complexity without a demonstrated benefit?

## Delivery and learning

Use the [per-phase process and reporting rules](../AGENTS.md). A complete task meets approved needs, preserves accepted examples, enforces backend security, proves calculations, passes applicable tests and records usability evidence, limitations and approvals. For each meaningful change document the problem, prior behavior, solution, file and workflow interactions, before/after evidence and a practical lesson in the [journal](development-journal.md) and [learning notes](learning-notes-reconciliation.md). A rendered screen alone does not meet acceptance. Keep local implementation, automatic verification, owner acceptance, publication and release distinct.

## Improvement register

One live register for all workstreams. Update a row in place and cite the dated [acceptance record](stage-11-operational-acceptance.md) or [decision](03-decisions-log.md). Earlier dated records remain evidence. The first 25 IDs come from the baseline audit and remediation plan at `1fbbd6a`. Severity follows the plan, including the O02 escalation. Additional entries are marked separately. Decision references below use **plan** D1–D14, distinct from the project's historical decision numbering.

P0 blocks release of the affected capability. P1 is essential to a usable Trading MVP workflow. P2 is an incremental improvement. P3 is a later enhancement. The original finding severities are retained. Delivery priorities, effort and regression estimates are planning judgments. Priority does not grant authority, close a finding or reduce its severity. Effort is relative remaining work. S means one bounded change, M several connected checks, L multiple increments or operational coordination. Risk concerns regression if changed. Scope each task again before implementation.

| ID · severity | Priority · MVP dependency | Module, improvement and business benefit | Effort / risk | Dependency and approval | Next stage and current status |
| --- | --- | --- | --- | --- | --- |
| S01 · Critical | P0 · administration | Limit delegated grants and protect privileged people to prevent takeover | M / High | D1, D owner binding and assignment review | 2A locally verified. Commissioning blocked |
| O02 · Critical | P0 · startup | Preserve originals and refuse role drift to protect evidence and access | M / High | D2, D separate role and maintenance decisions | 2B history verified. Startup role sync review open. No live migration |
| S02 · High | P0 · all protected work | Stop withdrawn access across devices | M / High | D3, D owner session policy | 3.3G verified four withdrawal requirements. Owner retained self-service behavior and approved same-login logout across rotations. Check operational cutover and in-flight controls before release |
| I01 · High | P0 · tracked stock | Retain physical lot identity across opening, adjustment, count, receipt and issue for recalls | L / High | D5, D capture and custody rules | Controls 3. GRN limited, ordinary inbound gaps observed |
| S03 · High | P0 · stock and reports | Restrict quantities, value, costs, copies and transfer sites to authorized duties | L / High | D4, D exact operation/site matrix | [Internal acceptance failed](stage-11-operational-acceptance.md#stock-and-purchasing-exercise). Balance-only account received value despite valuation denial. [Approved matrix and correction](financial-visibility.md) [verified and published](development-journal.md#trd-2c-financial-visibility) at `6acc4fa` on disposable data. P0 live scope, withdrawal and commissioning evidence still required |
| I02 · High | P0 · opening | Bound opening self-approval to prevent unreviewed loads | M / High | D6, D independent approval and cutoff decision | Controls 3. Exception unresolved |
| F01 · High | P0 · cost entry | Make KES and cents unambiguous to prevent factor-of-100 mistakes | M / High | D7, C display review, D input or math change | Controls 3. Mixed entry conventions confirmed |
| F02 · High | P0 · receipt eligibility | Explain unsupported costs before delivery and refuse unsupported posting | L / High | D8, C compatibility warning, D financial policy | Controls 3 then procurement. Tax refusal retained, FX, matching, credits and landed costs deferred |
| S04 · High | P0 · live purchasing | Verify independent people, sites, second factors and recovery | L / High | D9, D identities, grants and activation | Operations 5. Standard and Compact tested in isolation only |
| O01 · High | P0 · receiving | Recognize exact receipt storage without admitting drift or damaging protected records | M / High | D10, C separate guarded compatibility task, D installation | Compatibility 4. Complete fixture rejected, persistent setup blocked |
| O03 · High | P0 · rollout | Isolate preview routing and prove staging, restore, alerts and rollback | L / High | D11, D providers, costs, backup and live access | Operations 4–5. Hosted acceptance and monitoring unverified |
| I03 · Medium | P1 · stock evidence | Prove serial origin separately from valuation and avoid promising unavailable stock | M / High | D5, C proof, D inventory policy | Controls 3. Serial observation retained. Reservations deferred to sales |
| S05 · Medium | P1 · sensitive copies | Account for denials, sensitive reads and exports with redacted evidence | M / High | D4, D audience, event and retention policy | Controls 3. Client balance saves lack server issuance evidence |
| G01 · Medium | P0 · publication | Protect private history and select the correct SHA | S / High | B review, standing publication gates | Every publication. Preserve private lines and [verify the exact candidate](branch-scope-reconciliation-2026-12-14.md#focused-recovery-inventory) |
| M01 · Medium | P2 · catalogue | Explain identity locks and plan retirement without rewriting history | M / High | D5, C workflow, D lifecycle or data changes | Catalogue follow-up. Locks present, retirement, variants and labels pending |
| M02 · Medium | P1 · shared supplier edits | Detect stale edits so contact details and terms survive concurrent changes | M / High | D12, C version contract, D if schema changes | Supplier follow-up. Version precondition pending |
| T01 · Medium | P2 · related screens | Reuse form feedback and validation to reduce duplication | S / Medium | B proven compatible reuse, C shared behavior | Per touched workflow. Mixed page responsibilities remain |
| T02 · Medium | P1 · release envelope | Measure posting and reconciliation under representative load | M / Medium | D11, B isolated measurements, D index or FIFO changes | Verification 4. Volume, latency and memory targets pending |
| U01 · Medium | P2 · navigation | Expose authorized order and receipt tasks from home to shorten handoffs | S / Low | D13, B within scope or C existing workflow | Product follow-up. Specialist shortcuts missing |
| U02 · Medium | P2 · existing screens | Keep actions tied to readable rows on phones | M / Medium | D13, C existing-table pilot | Existing table overflow remains. Scoped PO and GRN checks fit 320, 390 and 1366 px |
| U03 · Medium | P2 · existing forms | Improve focus, inline help and input recovery to prevent re-entry | M / Medium | D13, B compatible details or C workflow | Product follow-up. Assistive testing open |
| U04 · Medium | P3 · shared experience | Offer eligible detail preferences without changing rights | M / High | D13, separate C pilot, D if persistence or authorization changes | Common receiving and document path verified. Shared toggle absent, preference parity untested |
| R01 · Medium | P1 · operational reports | Distinguish page totals from whole-stock figures and verify cutoff and Excel precision | M / High | D4, S03, C report scope, D cost visibility | Reporting slice. Balance view and valuation API exist, report coverage incomplete |
| P01 · Medium | P1 · end-to-end task | Complete the [Trading MVP](02-development-phases.md#trading-mvp) while retaining all later modules | L / High | D14, classify and authorize each increment | Internal journey exercised, [S03 retested](stage-11-operational-acceptance.md#financial-visibility-verification), commissioning and sign-off pending. Trading work remains |
| D01 · Low | P2 · handover | Point operators to dated evidence so they avoid repeating setup | S / Low | B documentation | This reconciliation updates priorities. Check instructions at every handover |

### Additional work outside the original 25

| ID · severity | Priority · MVP dependency | Module, improvement and business benefit | Effort / risk | Dependency and approval | Next stage and current status |
| --- | --- | --- | --- | --- | --- |
| DEP-1 · High | P0 · publication | Resolve the development dependency advisory for reproducible verification | S / Medium | Separate B dependency task, lock and full audit review | 3.3G resolved GHSA-wp8c-jm64-5g84 with `parse5` 8.1.1. Both audits clean at verification. Recheck future changes |
| REC-1 · Product | P1 · receiving handoff | Find outstanding orders, quantities and units before opening each order | M / Medium | P01, S03, C [approved scope](02-development-phases.md#delivery-progress-in-the-order-picker). No expanded authority | Implemented and [verified locally](stage-11-operational-acceptance.md#delivery-visibility-verification). Connected and browser checks passed. Published through `6ad1a44`. Owner review pending. See [publication evidence](development-journal.md#focused-security-and-publication-recovery) |
| TRD-1 · Product | P1 · customers | Find customers, avoid duplicates and keep document history usable | M / Medium | M02, C navigation, D scoped disposable permissions and storage only | [Implemented for trials](02-development-phases.md#customer-management-proposal). P0 live policy and commissioning pending. P2 match depth and search review. P3 shared presentation integration |
| TRD-2 · Product | P1 · sales and issues | Complete a simple sale and trace one authorized stock issue to its FIFO evidence | L / High | TRD-1, I01, S03, F01, C integration and D rules | [TRD-2A and TRD-2B](02-development-phases.md#draft-sales-and-next-decision) disposable drafts and pricing. [TRD-2D commercial review](sales-review.md) checks stock, estimated FIFO cost, provisional margin and independent decisions on fictional data. [TRD-2D.7](sales-review.md#confirmation-readiness) adds a read-only seller recheck. 7E tax assessment verified on fictional data. 7F [confirmation, withdrawal and history](sales-review.md) implemented on fictional data. [TRD-2E.1](sales-review.md#outstanding-sales-deliveries) adds assigned-site picking previews on disposable records. [TRD-2E.2](sales-review.md#draft-delivery-notes) adds isolated draft preparation, tracking, independent checks and copies. [TRD-2E.3](sales-review.md#controlled-stock-issue) adds scoped fictional posting, FIFO evidence and fulfillment. [TRD-2E.4](sales-review.md#pre-dispatch-delivery-corrections) adds independent fictional pre-dispatch corrections and exact linked restoration. P1 outbound acceptance requires separate approval. P0 downstream clearance, count coordination and recovery commissioning. P2 measure order and delivery history joins before scale. P2 measure cross-seller searches. P0 [financial commissioning](financial-visibility.md), identity, retention and commissioning. P1 live tax, cancellation/replacement and fulfillment gates. P2 measure catalogue and history at scale, review renamed list labels on linked records. P3 team access and shared preference when approved |
| TRD-3 · Product | P1 · returns | Link physical disposition and credits without duplicating stock | L / High | TRD-2, I03, F02, D origin, limits, credit and approval rules | Returns. Planned, customer and supplier detail pending |
| TRD-4 · Regulatory | P0 · commercial invoices | Establish applicable invoice, credit, tax, eTIMS and reconciliation evidence before trading | L / High | F02, owner and qualified regulatory review, D integration and activation | Decide early. No live evidence or provider approval |
| TRD-5 · Product | P1 · essential reports | Reconcile purchases, receipts, quantities, sales, returns and invoice exceptions to source records | M / High | R01, S03, S05, C scope and D financial rights | Incremental verification. Trading reports planned |
| FUT-1 · Product | P3 · later enhancements | Assess role dashboards, mobile scanning, recipe-based manufacturing, expiry and low-stock alerts, catalogue import/export and business intelligence when useful | L / Medium | A per approved module, C or D where existing controls change | Deferred. Reuse existing stock import, exports and role controls |

## Controlled publication and learning records

**22 December 2026.** Follow the [standing publication controls](../AGENTS.md). Start with `npm run doctor` and verify the worktree and baseline. Implement only approved changes, run proportionate tests of new and retained workflows, document decisions and lessons, then commit sanitized changes. Publish the exact reviewed SHA from a clean checkout by normal fast-forward to `integration/phase-3.1-release-candidate` when eligible. Confirm the remote, draft PR #2, both CI events and protected previews. Report the outcome and next recommendation.

Use documented provider evidence while current. Recheck after any material change. If isolation or another gate fails, retain local commits, record the precise blocker and unpublished count, and prioritize recovery. Proceed independently only when safe for security and project integrity. Reconcile and accept the work before separately approving a merge to `dfstock`, the intended consolidation branch. Keep deployment and persistent activation separate. Never accumulate eligible work without a recorded reason.

Keep each milestone's status and passing evidence. Explain why a repeat is necessary, what changed, the affected evidence and the minimum recheck. Run focused regressions during development and complete applicable checks before significant publication. For future Excel calculations use editable formulas where appropriate and preserve authoritative accounting records. Further spreadsheet scope follows category acceptance. Material business rules, live migrations, destructive operations, infrastructure changes, paid services, merger into the base and historical cleanup require separate approval.

After a push, independently confirm the SHA on GitHub, monitor push and PR checks and update the draft PR and journal. Report the business outcome, key files and controls, actual results, local and verified published hashes, links, CI evidence, work still local and why, lessons and next improvements. Keep small usability fixes separate from architectural and business decisions. Publication never authorizes production, merging, live database changes, paid services or changes to hosting.
