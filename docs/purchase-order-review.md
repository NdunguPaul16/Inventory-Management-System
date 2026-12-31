# Purchase order review and controlled activation

## 21 December 2026 — 3.2H.5 · Purchase order business closeout

**Automatically verified in isolation.** Phase 3.2 software and disposable business acceptance are complete within the approved KES scope. Live acceptance and release remain open. The [receiving plan](phase-3-procurement.md) can proceed to an implementation decision independently of persistent Compact adoption.

| Approved requirement | Working behavior and evidence | Outstanding boundary |
| --- | --- | --- |
| KES purchase terms and preferred packs | [Shared pricing](../shared/src/orders.ts) uses exact ratios and integer cents. Fixed discount and explicit tax reconcile. Whole-pack, serialized quantity and unsupported precision checks remain | No automatic tax inference, freight, FX, price rounding or financial activation |
| Supplier, items, warehouse and expected date | Active eligible choices, item-specific conversion, unit preference, site and frozen terms captured server-side. A stale selection forces review | The intended receiving site still requires independent receipt authority |
| Independent authorization | [Both configurations](../backend/test/purchasing-policy.test.ts) run the same order lifecycle. Direct wildcard, wrong-site, maker, expired and revoked access are denied. Historical ownership protects verified replacements | Verified people and second factors in Compact were simulated. Standard remains the operational default |
| First submission and revision control | Draft has no number. First submission reserves a Nairobi-year PO number. Rejection, correction and resubmission preserve the number. A new version blocks stale decisions. Approval freezes terms. Cancellation keeps the evidence | Cancellation remains reserved. Revisit cancellation races before any receipt |
| Transactions and history | [API tests](../backend/test/orders.test.ts) cover concurrent decisions, replay, denied self-approval, audit rollback, denied direct reads and authorized history. Later supplier and item edits do not rewrite the approved snapshot | Operational history authority remains unassigned |
| Stock and finance separation | [Downstream checks](../backend/test/order-effects.ts) compare collection existence and sorted records before and after order work. No incoming stock, FIFO, GRN, invoice, payment or accounting record is created by purchase orders | Physical receipt, matching, valuation and settlement require separate workflows |
| Purchase documents | [Document tests](../frontend/test/orders.test.tsx) cover print status, unauthorized controls, stale-copy refusal, multi-line relative formulas and unchanged reference amounts. [Acceptance](stage-11-operational-acceptance.md) includes desktop Excel and A4 PDF | Exports require an explicit scoped grant. The fictional copy profile is test evidence only |

### Operating gates carried forward

1. **Real roles and identity.** Before any persistent purchasing enrollment, privately approve the actual people, separate credentials, exact duties and active site. Reconcile all prior identity links and conflicts. Do not use the administrator wildcard. Keep cancellation, history and export unassigned without their own decisions.
2. **Persistent Compact deferred.** Preserve the [controlled implementation and recovery design](purchasing-authorization-design.md). Require an independent verifier, a separate commissioning signatory, authenticated evidence, fresh sign-in, strong action-bound second factor, reviewer availability, expiry and independently reviewed replacement. Verify old sessions and assignments cannot revive. Single-owner remains disabled. No default activation, new configuration layers or prerequisite to developing receiving.
3. **Recovery and deployment.** Before separately approved persistent changes, verify the target and baseline, take a fresh private encrypted backup, validate checksums and isolated restoration, rehearse changes and reversal, review session impact and agree stop conditions. Preserve prior H.1–H.2 evidence. Do not rerun initialization. Hosted staging, protected API routing, manual business sign-off and production release remain separate gates.
4. **Business operation.** Only after approved enrollment, confirm live navigation without saving. Require explicit authorization for real transactions. Testing an approval in a disposable replica grants no live authority.

## 21 December 2026 — 3.2H.4, purchasing access walkthrough

Start with [the current authorization procedure](purchasing-authorization-design.md). Use fictional data on the isolated review server. Review the controller proposal and approve each operator separately. Create a KES draft, confirm no number before submission, submit and have another person check the submitted version. Verify no receiving, layer or stock change. Withdraw an operator, confirm stale access is refused and test replacement against the original maker record. A successful walkthrough does not authorize real transactions.

Keep one module set in both configurations. Finish supported business tasks before adding settings. No live sign-ins, identity records or second-factor data belong in this document.

## 21 December 2026 — 3.2H.3R — Review the operating model before provisioning

The [small-business decision paper](purchasing-authorization-design.md) compares Standard, Compact and the unavailable single-owner option. The [offline preview](purchasing-responsibilities.html) contains fictional examples only. The four purchasing accounts plus a separate administrator described below remain the Standard proposal. No real assignment, delegation or activation is approved. Do not combine roles, grant wildcards or use an ordinary admin session to simulate Compact.

## 21 December 2026 — Phase 3.2H.3 — Purchasing access and proposed first enrollment

**Disposable verification only.** The owner approved implementation with fictional identities. The storage and runtime checks below remain accepted. Do not repeat setup. No persistent role or account provisioning, role edits, assignment, order or receiving activity is authorized.

### Proposed local roster for a separate decision

Use four different people with unique individual sign-ins. These are proposed role labels. Identify the holders privately. An existing administrator stays outside the roster. No implicit grant from Admin, an assignment editor, a wildcard or an older purchasing permission. Keep the single-owner exception disabled.

| New dedicated account and role | Only literal permissions | Responsibility |
| --- | --- | --- |
| Purchasing Access Requester | `purchasing.access.request` | Propose operator and warehouse. Withdraw a pending request or active grant |
| Purchasing Access Reviewer | `purchasing.access.review` | Independently verify and approve or decline a request. Withdraw active grants |
| Buyer | `purchasing.orders.read`, `purchasing.drafts.create`, `purchasing.drafts.edit`, `purchasing.orders.submit` | Prepare and submit at the approved warehouse |
| Independent Reviewer | `purchasing.orders.read`, `purchasing.orders.approve`, `purchasing.orders.reject` | Decide orders prepared by others at that warehouse |

One non-system role per account. Leave `purchasing.orders.cancel`, `purchasing.audit.read` and `purchasing.orders.export` unassigned. The two access controllers can see eligible names, duties, request status and active warehouse choices. Neither handles orders. The operator roles alone grant no access to orders.

**Warehouse proposal.** Use the same single existing active `WAREHOUSE` for both operators. Propose code `MAIN` only if privately confirmed by the owner. No live warehouse was looked up. Never assume the first available location, create a substitute or include workshops, transit, showrooms or all warehouses. The access reviewer must match the exact warehouse against the approved scope. The application checks active warehouse membership and ties an approved grant to that location's identifier. The owner-approved list is verified by the access reviewer. There is no company-wide warehouse allowlist in storage.

### Operator procedure after separate authorization

1. Privately verify four independent people and the selected warehouse. Stop for any overlap, shared credentials, unverified identity or missing location. Sign-in checks distinguish accounts. They cannot establish who holds each credential.
2. Review a dedicated, audited provisioning process for **new** accounts and roles before any persistent writes. No startup seeding or grant through ordinary role and user forms. Confirm a protected recovery point and inspect the current baseline before a separately authorized change. Keep the existing administrator unchanged.
3. The requester opens **Purchasing → Purchasing access** and checks the operator and duty. Select the single approved warehouse and choose **Send for review** for each operator. A pending request gives no order access.
4. The access reviewer signs in separately, matches the requester, operator, role, warehouse and approval record, then chooses **Approve access → Confirm approval** or declines. Never resolve uncertainty by guessing. Use the account suffix if names match. Refresh after a conflict. Any change to scope requires a fresh request.
5. Check the security events in Audit history. Each operator signs in afresh. Verify purchase order navigation and allowed actions without saving a draft. Verify both access controllers lack order access. Stop before live orders, exports or receipts.
6. For a mistake or suspected compromise, either control holder selects **Withdraw access → Confirm withdrawal** immediately. Check the resulting status and event independently. If necessary, an authorized user administrator can deactivate the affected identity. Withdrawing access invalidates the operator's sessions. Review any affected pending requests and the prior decisions. Never delete audit records.
7. Restore access only after independent investigation. The requester selects a warehouse and **Request renewal**. A different reviewer checks and decides the new version. A fresh sign-in is required. Reactivation or recovery of a protected identity requires a separately controlled procedure.

Do not bypass a failed audit, identity check or transaction. Refresh and compare the persisted state and audit history before acting again. Escalate ambiguous outcomes to the owner and keep access withdrawn. A rollback removes authority through withdrawal while preserving the order and security history.

## 21 December 2026 — Local storage accepted, access awaiting approval

The owner completed 3.2H.1 and 3.2H.2 at `841a1dd`. The [operator results](stage-11-operational-acceptance.md) confirm the three empty collections and a healthy local runtime. No purchasing access was granted.

### Original proposal before H.3

First review a controlled enrollment and revocation procedure on disposable data. Leave the administrator and existing roles unchanged. Use two different people with separate credentials, each restricted to the same explicitly approved active receiving warehouse for the first review. An assignment editor cannot act as either operator. A person may never approve their own enrollment.

| Proposed duty | Minimum literal grants | Limits |
| --- | --- | --- |
| Buyer | `purchasing.orders.read`, `purchasing.drafts.create`, `purchasing.drafts.edit`, `purchasing.orders.submit` | Prepare and submit. No decisions |
| Independent reviewer | `purchasing.orders.read`, `purchasing.orders.approve`, `purchasing.orders.reject` | Review the exact submitted version. No preparation or submission |

Leave cancellation, activity history and exports unassigned unless the owner separately approves each duty. Verify conflicting roles, stale sessions, deactivation, withdrawal, self-approval and access outside the chosen warehouse using fictional accounts. Require an auditable independent approval for each grant and a tested way to revoke it. If two independent people or a suitable warehouse are unavailable, leave enrollment disabled.

Before any persistent provisioning, privately confirm the two operators, warehouse scope, enrollment reviewer and exact permissions. Obtain separate approval for persistent changes and later for business transactions. Never collect credentials, identifiers or account details in Git.

### 3.2H.1 controlled runner

The owner authorized local storage only, subject to a fresh verified restore, exact preflight and private operator confirmation. The [maintenance commands](local-development.md) are separate from the application, CI and deployment scripts. The December 20 proposal below is the historical baseline. The reviewed runner implements its first four gates. Neither publication nor a rehearsal demonstrates live completion.

The source must still have the approved administrator and role profile, protected namespace, item history, valid categories and reconciled ledger. The runner verifies the entire set of 18 namespaces and 49 indexes. It compares ordered raw BSON, collection names and complete index definitions across hosts. Collection identities must remain unchanged on their own host. It verifies the previously reviewed layout fingerprint before creating anything. Only a fresh, user-protected archive from that process is eligible. Keep the recovery archive and Windows profile available. The local protection is tied to the Windows user and is not an offsite disaster recovery plan.

The same transaction code creates three collections and six named indexes on the restore and, after confirmation, the approved source. MongoDB supplies the three primary indexes. A complete empty installation is a read-only no-op. Partial, changed or populated installations stop. Failure after a commit begins needs explicit reconciliation. No automatic repair, drop, live restore or authority provisioning.

## 20 December 2026 — Phase 3.2 candidate for review

Buyers can prepare a KES order and an independent reviewer can make a decision. A document represents an agreement. Stock only changes in a separately authorized receiving process. The order workflow offers no posting, receipt, payment or invoice command.

## How the pieces fit

The shared contracts in `shared/src/orders.ts` define what the browser may send. A line carries item identity, the version of the catalogue entry, unit, quantity, price and explicit amounts. The server resolves eligibility and rebuilds the supplier, warehouse, item, price and conversion snapshots. It checks them again at submission and approval. A master-data change seen at those checks requires renewed review. The snapshots preserve what the buyer saw. Future receipt and invoice matching contracts reference the approved order, revision, version and warehouse. A delivery line also identifies the line and delivered base quantity. Future receiving must recheck remaining quantities, active site authority, simultaneous receipts and cancellation in a shared transaction before any posting.

Use `/purchasing/orders` with a separately enrolled identity. The authenticated API under `/api/v1/purchase-orders` provides access and choices, a filtered cursor list and detail, creation and versioned actions, scoped history and an audited export snapshot. The ordinary audit reader excludes purchasing documents. An activity entry links the responsible actor and immutable snapshot to its audit event. A successful export request records access, even if someone subsequently closes the browser print dialog.

| Starting state | Permitted transition with authority | Evidence |
| --- | --- | --- |
| New | Save a Draft | Revision 1, unnumbered |
| Draft | Edit, submit or cancel | Editing advances the revision. First submission reserves a number |
| Submitted | Approve, reject for correction or cancel | Decisions check both participation and version |
| Rejected | Edit back to Draft or cancel | Reason stays in history. Resubmission retains the number |
| Approved | Cancel with reason | Terms and approval evidence remain intact |
| Cancelled | None | Number remains reserved |

Every successful command advances the **version**. Changing the terms advances the **revision**. Two people acting on one version cannot both win. A buyer, editor or submitter cannot later decide that order by switching roles. Retrying the same command with the same request ID returns the saved result. Reusing that ID with different terms is a conflict. After an uncertain save, retry unchanged in the same form. After a reload check the list before starting another order.

The first submission increments the existing PO counter for the Nairobi calendar year in the transaction that saves the order, history and audit. At midnight on 1 January the next new submission uses a new year sequence. The display uses at least five digits, for example PO-2026-00001. Aborted transactions consume no number. Cancellation never recycles one.

## Quoted amounts and copies

Use a KES supplier, active item and authorized active warehouse. The preferred unit is the starting choice. Factors belong to individual items. Check whole packs and whole serialized stock quantities. Choose an eligible unit again when correcting stale details. Unit prices and explicit line amounts have at most two decimal places.

- **Stock quantity** = purchase quantity × base units per purchase unit.
- **Gross KES** = purchase quantity × quoted unit price before separately stated tax.
- **Line KES** = gross − fixed line discount + separately stated tax.
- **Order KES** = sum of line amounts.

Use only quotes with known amounts. Do not infer tax from a rate, add tax again to an inclusive price, allocate freight or handle a residual by changing the last line. Obtain explicit policy approval for those cases. The calculator uses exact integer ratios and safe integer cents. It refuses non-cent products and excess discounts. Consider two boxes of 24 at KES 100, KES 3 discount and KES 4 tax. The order represents 48 pieces and KES 201. The stock ledger remains unchanged.

Print via the browser or choose Save as PDF. On the first Excel line, `=E7*F7` gives base quantity and `=E7*I7-J7+K7` gives line KES. Totals use SUM. Column M contains the original line amounts for comparison. The workbook is an editable local copy. Excel has finite precision and the writer rejects unsupported input sizes. Edited cells cannot update Inventory or approve a payment. Use the saved application document as the authority.

## Proposed storage change only

The prior accepted catalogue had 18 namespaces and 49 indexes including the separately preserved namespace. These figures are historical evidence. Verify the current baseline privately before any change. Keep all existing records, roles, users, permissions, indexes and the protected namespace unchanged.

| Collection | Before | Proposed after, empty | Additional named indexes besides the default unique primary key |
| --- | --- | --- | --- |
| `purchase_orders` | Absent | Current snapshot and prior participant IDs | `po_number` unique on order.number for strings only, `po_site_status` on order.warehouse.id, order.status, descending `_id`, `po_site_list` on order.warehouse.id and descending `_id` |
| `purchase_order_revisions` | Absent | One snapshot per action, actor and retry digest | `po_version` unique on order.id and descending order.version, `po_retry` unique on actorId and requestId |
| `purchase_authorities` | Absent | One independently authorized scope per actor | `po_reviewed_role` on roleId |

Expected difference is three collections and nine indexes, giving 21 and 58 if the baseline still matches. All unspecified index directions are ascending. No role seeding, record backfill, new counter document, order or audit write belongs to this change. There is no startup installer. The executable rehearsal uses an authenticated temporary test replica only. Do not repurpose it by weakening its target checks.

### Recovery and approval gates

1. Obtain separate approval for the local schema operation and a fresh protected backup. Pause writers. Check the approved revision, exclusive client, authenticated account, target, writable replica primary, prior namespace fingerprint and exact schema. Verify audit integrity, stock reconciliation, users, categories, items, historical conversions and suppliers. Stop on drift.
2. Create a fresh encrypted Inventory-only backup with private key custody. Verify both checksums and restore to an isolated replica. Compare all records and index definitions with the source. Rehearse the additive plan on that restore and verify source stability. The earlier category rehearsal establishes the method. Its old archive cannot establish a current recovery point.
3. Review a separately gated local runner before use. Require explicit confirmation tied to the backup, exact source and revision. Create only the three empty collections and their declared indexes in one local-read-concern transaction. Recheck exact keys, uniqueness, partial filters, options, emptiness and original data fingerprints before enabling startup. Abort on any pre-commit error.
4. If interrupted or the commit outcome is unknown, keep writers stopped. Inspect first. An unchanged database can be reviewed for a controlled retry. A fully matching empty layout requires postchecks only. Any partial or unexpected state requires investigation. Keep access disabled. Preserve evidence and recover into isolation first. No blind rerun, automatic drop, live overwrite or downgrade to an incompatible launcher. Once business data exists, preserve revisions and audit evidence and plan a forward correction. A live restore needs separate approval.
5. Require separate approval of named roles, independent identities, enrollment reviewer and warehouse scope. Recheck the approved role literals, active status and lack of conflicts. Prepare an independently reviewed provisioning procedure with audit evidence for grants, withdrawals and renewed approval. No general role editor or self-service route can enable purchasing. Verify denials with existing sessions before enabling any live business entry.

## Access design

Each action requires a current active user, an assigned role with the literal grant and an active enrollment for that same role, identity, permission and warehouse. A wildcard alone cannot satisfy this check. An assignment editor cannot act as an order operator. A buyer cannot also approve, reject or cancel. A decision actor must be independent of all current and previous makers. Protected writes also update the enrollment version in their transaction so a concurrent withdrawal conflicts. Relevant account or role edits invalidate the authority. The separate reviewer of an enrollment must be independently validated at provisioning. No live identities have been provisioned by this increment.

| Duty | Literal permissions to review |
| --- | --- |
| All order operators | `purchasing.orders.read` |
| Buyer | `purchasing.drafts.create`, `purchasing.drafts.edit`, `purchasing.orders.submit` |
| Independent reviewer | `purchasing.orders.approve`, `purchasing.orders.reject` |
| Separately authorized cancellation | `purchasing.orders.cancel` |
| Separately authorized history and copies | `purchasing.audit.read`, `purchasing.orders.export` |

## Acceptance walkthrough

Use fictional data in isolation until separate business-write approval. Keep the privileged administrator separate from procurement.

1. Confirm missing authority hides navigation and direct API calls fail. Check that a buyer sees only permitted warehouses and eligible suppliers and items.
2. Prepare the box example by keyboard. Test a forbidden fraction, a serialized fraction and a fraction of a cent. Check that each is explained and blocked. Save valid terms, correct a draft and submit once. Confirm one numbered order, searchable by supplier, SKU and number.
3. Confirm the buyer cannot decide. Return the order with a reason as a different reviewer. Correct, resubmit and verify the same number, new revision, previous terms and rejected stale approval. Approve from a phone. Verify the signature, time, totals and read-only terms.
4. Check scoped activity and audit links. Compare the printable copy and downloaded Excel totals. Change a quantity only in a local copy. Verify the recorded column remains unchanged. Check cancellation with a reason on a separate fictional order.
5. Verify deactivation, withdrawal, changed source records and unauthorized warehouse access. Compare all business records, stock balances, movements, serials, FIFO and financial records before and after. Only the expected order, authorization fence, number, session and audit evidence should change. Record failures without identities or private exports.
