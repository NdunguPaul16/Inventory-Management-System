# Phase 2 stock acceptance and reconciliation operations

## O05B.2 supervised commissioning decision

31 December 2026. **Hold persistent changes and Day 1.** The earlier 21/58 inspection and Excel templates are historical evidence. A fresh private check, a signed register per site and independently demonstrated recovery are separate requirements. Use this section ahead of older launcher descriptions. No deployment or merge is included.

### Start, check and stop

Work in the clean inventory-category-review checkout. Use a fresh PowerShell, run `npm.cmd run doctor` and verify its revision against the authorized release candidate. Build shared contracts if absent. Close old training windows first.

| Task | Operator action | Interpretation |
| --- | --- | --- |
| Identify the local application | Run `npm.cmd run dev:status` in another terminal. | Read-only check of the frontend on 5173, its forwarded health route and the direct API on 4000. Exit 2 needs investigation. A closed listener and a mismatched checkout have different remedies. |
| Check the private launcher only | Run `npm.cmd run dev:check` when stopped. Use the hidden prompt. | Health checks finish and the process exits. A browser tab left behind can subsequently show offline. |
| Keep normal local access open | Only in an approved private window, run `npm.cmd run dev:local` and leave the terminal open. Use the printed loopback address, normally http://127.0.0.1:5173. | Check status again. Inspect the owning terminal on a mismatch. If source changed restart under supervision. Never enter demo data here. Access still depends on storage, roles and signed authority. |
| Finish normal access | Sign out, then Ctrl+C in that launcher or `npm.cmd run dev:stop` from the same worktree. | Wait for the shutdown message. Leave the shared database running. Never delete a marker or kill an unknown process. |
| Isolated exercise | On the prepared Windows profile use the already verified Edge, Playwright Core, MongoDB test binary and pinned Redis runtime. Run the commands below. | No private password prompt. Random loopback ports, temporary authenticated replica, ten separate sign-ins. No operational configuration. Refuse debug logging and external database or signing inputs. |

```powershell
$env:NODE_PATH = Join-Path $env:TEMP 'ims-stage11-browser-tools/node_modules'
npm.cmd run demo:check
npm.cmd run demo:local
```

The first exercise runs unattended and closes. For the owner walkthrough use the second command. Only use the Edge windows marked **FICTIONAL**. Select one duty in the terminal at a time. The trainer controls every window in this artificial exercise. Never reproduce that arrangement for employees. Use invented information only, keep windows open, then enter **q** and wait for closure. The training session ends automatically after 40 minutes. Start afresh after an interruption. Do not run a second exercise against the same session.

### Guided owner walkthrough

After training the normal ports were closed and the worktree session marker had no responding pipe. A marker records the launcher that should answer a stop request. It cannot keep the application running. On the next supervised start the launcher checks exclusive ownership and rechecks a disconnected marker before replacing it. Leave live, malformed or ambiguous markers for investigation. A source revision check identifies the launcher, not the operator's authority.

1. Begin with Stock clerk (6). Find the sample latch in stock balances. Match Main 3 PCS at KES 30.00 and Branch 5 PCS at KES 42.20. Switch Simple → Advanced → Simple using the radio controls or arrow keys. Reconcile both locations and look for zero differences. Review opening, transfers, adjustments and counts without saving.
2. Select Catalogue (3). Locate the sample supplier, products and locations. Check creation controls. Existing item edits and site setup belong to separately authorized administration. Review categories and the audit, user and role directories using the fictional Admin (10). Admin alone cannot run warehouse tasks.
3. With Buyer (4) find the independently approved order for 1 box of 10 and 6 PCS outstanding. With order reviewer (5) inspect its history and authorized copies. Never total boxes and pieces as separate lines of the same receipt.
4. With Receiver (8) inspect the partial receipt without cost. With Inspector (9) compare 0.4 box to 4 PCS and KES 40.00 and inspect receipt reconciliation. With Stock reviewer (7) trace movement and layer evidence. A quantity-only result cannot attest financial equality.
5. Coordinator (1) and Access reviewer (2) are separate security duties. Inspect the prepared responsibilities and enrollments. The exercise signs its scripted approvals with four ephemeral test keys. No live second factor or owner exception. Do not change or suspend assignments during the walkthrough.
6. Use the [module matrix](#o05b1-visibility-audit) to review the remaining implemented modules. Trading customer, pricing, sales and dispatch, returns, reporting, invoice and credit simulations, day close, receipts and cashier shifts have separate trial evidence. Do not initialize them in the pilot or interpret an advertised link as access. Fiscal submission, funds transfer, accounting, full POS, manufacturing and remaining roadmap work keep their existing gates. Mark each task observed, restricted, failed or skipped. Record owner and employee walkthroughs separately.

### Module checklist for the supervised review

Record the date, duty, mode, outcome and any unexpected access privately. Skip a restricted task rather than changing permissions. Only the training windows have fictional duties.

| Walkthrough group | Where to look and what to verify | Scope |
| --- | --- | --- |
| Identity and system | Sign-in, Overview, System status, Users, Roles and Audit history. Check an actor, event and time. Sign out at the end. | Existing guarded functions. The trainer opens authenticated sessions. Manual sign-in and sign-out remain separate owner evidence. |
| Catalogue and stock | Items, Categories, Locations, Suppliers, Balances → item detail, Opening stock, Transfers, Adjustments, Counts and Reconciliation. Trace both warehouse legs against source and layer value. | Implemented, role and site restricted. No approval to post on the original database. |
| Purchasing | Purchasing responsibilities, Access, Orders and Goods received. Compare approved, received and outstanding units, print and export only with the appropriate duty. | Implemented. MAIN only for the signed fictional example. Procurement at BRANCH remains blocked. |
| Sales | Customers, Price lists, Draft sales and Picking. In separate trading evidence trace price review, order confirmation, delivery, correction and return through their parent workflow. | Simulated or restricted. No trading storage or commercial trial providers added to this exercise. |
| Commercial and reporting | Review invoice readiness, copies, issuance, credits and close through the separate fictional sales evidence. Check Trading reports, Customer receipts and Shifts there. | Trial only. Operational assignments cannot be combined with trial providers. No live fiscal, banking or ledger authority. |
| Future work | Supplier settlement, advanced POS, manufacturing, workshop, imports, full finance, regulatory integrations, KYC, documents and analytics. | Preserve the roadmap. A planned entry or placeholder does not count as a working task. |

### Approval sequence and stopping rules

1. Approve named custodians, independent key access, destination, retention and real monitoring routes separately. Run the [backup and recovery drill](#backup-monitoring-and-recovery) with a tagged, isolated Inventory-only copy and simulated device loss. Log actual delivery and acknowledgment by both people. Include revocation, evidence checks, reconciliation and owner release in elapsed time. Require **at most 120 minutes** and **at most 15 minutes** of proven loss. Current Windows account protection alone cannot establish alternate access. Never store the recovery key with the archive.
2. Freeze edits, close application clients, leave MongoDB running and run `npm.cmd run pilot:check` privately. Require exact target, historical accounts and audit, no unexplained differences, matching 21/58 including definitions, no conflicting clients and an unchanged fingerprint. Rehearse the exact plan against a newly restored approved copy. Any drift reopens review.
3. Seek separate storage-only approval bound to the exact checkout, scope, copy and expiry. Use the four validators and seven secondary keys in the table below plus four native unique indexes. Require 25/69, zero new documents, identical original records and prior definitions. A live executor still requires review. The training installer accepts only its own temporary target. Abort before commit on mismatch. On ambiguous outcome inspect first. Retain committed storage disabled and investigate on a separate restore. Never drop or overwrite the source.
4. With Inventory closed run `npm.cmd run pilot:label` and enter the SKU privately. Match the original creation audit, exact raw-material identity, PCS, one historical conversion, no conflicting purchase settings, no orders, prior stock or pending stock evidence. Check the actual product name and version privately. Only after separate approval use the versioned edit to replace the prefixed label with BUNDLE at the same factor 10. Independently compare every other field, one new update audit and original snapshots. Stop on drift. Never rewrite historical orders or layers.
5. Approve the two active sites and the [four-person roster](#operational-authorization-contract) with the [exact duty limits](#decisions-in-execution-order). Use separate credentials A 2, B 1, C 4, D 3. Verify actual people, current roles, conflicts, scope, expiry, recovery, distinct factors and trusted key custody privately. Approve MAIN procurement only. Both sites are required for transfers. Remove temporary setup access before activation. Verify fresh sessions and denial after suspension and withdrawal. Rebind to new collection identities after any recovery.
6. Reconcile the [two opening registers](#opening-evidence) to signed physical counts and source costs. Require every line, conversion, formula, base quantity and exact cent extension independently checked. No default amounts. Approve each site separately. One witnessed sheet per mandate, fresh verification and separate posting review per site. Keep tracked and ambiguous items on hold until eligible. No automatic import.
7. Approve the dated [five-day shadow schedule](#o05c-and-o05d-gates) separately. At each close require signed independent register, movement, balance, FIFO, purchasing and audit comparisons across both sites. Zero unexplained unit or cent differences, duplicates or missing events. Suspend affected activity on uncertainty, preserve references, reconcile from the original register, verify recovery and obtain explicit restart consent. Require five accepted days and owner and employee sign-off before a separate cutover decision. The existing stock register remains authoritative throughout.

## O05B.1 commissioning decision

31 December 2026. **Hold live activation, opening stock and Day 1.** This decision
supersedes the implementation gaps in the original O05 proposal below. Keep the
stock register authoritative. Continue using the existing review worktree. A
checkout or a passing test does not change the already-running launcher.

### Decision sequence

| Gate and approval | Permitted action only after that approval | Evidence required to progress |
| --- | --- | --- |
| Recovery rehearsal and custody | Confirm a primary and second authorized custodian, independent key recovery, private off-device destination, retention and alert recipients. Approve any costs separately. | Simulate loss of the original device. Restore a tagged, encrypted Inventory-only copy elsewhere, compare original checksums and ledger evidence, invalidate restored sessions, prove the two-hour and 15-minute limits and both recipients' acknowledgments. |
| Storage only | Freeze clients, obtain a fresh unchanged private preflight and restore, rehearse the exact write on that isolated copy, separately approve the storage transaction in the table below. | Start at 21/58. Add only four empty collections and eleven indexes including four native indexes. End at 25/69 with exact validators, named indexes and no changed historical data. No accounts, permissions, policy or opening. |
| Catalogue correction | Verify the single private item, its version, no movements or related pending business decisions, and the original conversion before granting an authorized editor a separate change window. | Use the existing versioned item edit to change only the quantity-prefixed label to BUNDLE. Preserve factor 10, PCS, SKU, tracking, preferences and all other fields. Compare one new item.update audit before/after and unchanged balances, layers and prior audits. On mismatch, conflict or stock history, stop. Never rewrite history. |
| Warehouses and identities | Approve exact warehouse IDs, roster, credentials, role contents, financial visibility and withdrawal procedure privately. No initial grant through an Admin wildcard. | Review MAIN and BRANCH as active warehouses. Verify setup-only access removed and its sessions revoked. Recheck every role and both independent people outside the operating directory. |
| Private authorization | Independently witness the exact time-limited package. Approve preparing the policy as a separate operation. Confirm no live clients. | Check the prepared version and audit. Sign in fresh. A proposes, B independently approves. Repeat separately for each purchase enrollment. Verify old-session denial, issuer and witness custody, warehouse restrictions, live verifier, suspension and recovery drill. |
| Opening batches | Approve the signed Main and Branch registers separately with exact quantities, KES source costs, item IDs and cutoffs. No amounts have been accepted. | Match each complete site register to a separate mandate. Verify the first site after switching. Keep expired, duplicated, disputed, serialized, batch or fractional-cent exceptions on hold. Never infer an opening from a missing balance. |
| Shadow start, then cutover | Approve the dated five-day window separately. Preserve the existing daily exercise schedule and stopping rules below. | Both sides sign every daily quantity, value and audit comparison. Owner and employees complete the walkthroughs. Require a separate explicit decision after five accepted days before the application can become authoritative. |

**Storage failure drill.** The fixture-only transaction uses local read concern,
majority commit durability and the shared validator and index definitions. Interrupt
after all four DDL steps and compare the original snapshot. In a future guarded live
runner, bind approval to the precise revision, backup fingerprint, target and exclusive
window. Inspect an uncertain outcome before any retry. Leave a committed extension
disabled on failure, retain the original and use a separate restore for analysis.
There is no live receiving migration command in this increment.

**Recovery evidence card.** Retain the latest committed reference before loss,
last proven recoverable reference and its timestamp, detection and isolation time,
restore completion, session revocation, reconciliation completion, both acknowledgments
and owner release time. Measure elapsed time from loss through independent sign-off.
RPO is the gap from loss back to the latest proven recoverable point. A completed
copy alone proves neither. Use the retention and five-minute monitoring schedule
below. At ten minutes of lag alert both custodians. Stop if the next check could
breach 15 minutes or if evidence, decryption or the second copy is unavailable.
Reconcile all entries since the recovered point to the existing register. A restored
collection can have a new UUID. Do not reuse the original authorization package
on a replacement database. Require independent recovery and renewed binding first.

### Operational authorization contract

The existing ten sign-ins remain the Compact proposal. Use A's two credentials, B's
one, C's **four** including dedicated catalogue, and D's three as listed below.
The setup-only identity is outside this roster and must be deactivated before use.
C's catalogue assignment permits only inventory.items.read, inventory.items.create,
inventory.locations.read, suppliers.read and suppliers.create. It cannot edit prior
master data, set up warehouses or post stock. Items and suppliers are shared master
data. Site-specific stock still requires its own authorization. The proposal
assumes no unreviewed, overlapping legacy roles. Inspect those separately. Ordinary
administrator catalogue maintenance remains a separate existing capability.

To reduce sign-in effort now, use the new Overview tasks and distinct duty labels.
A later **one identity with one active duty** proposal would require fresh verification
on switch, revoking the previous session, clearing cached screens, an audited
active-duty grant and person-level conflict checks across accounts and history.
Do not pool permissions. Four people still need independent approval and external
witnessing. No role switch, shared credential or one-person exception is approved.
Simple and Advanced are presentation choices only.

**Private handoff for a future approved operator.** Keep the file and keys out of
source control, browser storage and logs. Use an access-controlled encrypted
location outside all checkouts. Restrict environment management to the deployment
custodian. Keep independent public pins in INVENTORY_SIGNER_KEY and
INVENTORY_WITNESS_KEY, separate from INVENTORY_OPERATIONS_FILE. The file has claim,
signature, countersignature and an optional private sheet matching the signed digest.
Use the exact UTF-8 serialization returned by signingText in operating-proof.ts.
Both external signers must independently inspect the parsed content. Use canonical
base64 Ed25519 SPKI public keys and detached signatures. Four distinct keys are
required including the two controller devices. The application holds no private keys.

Bind purpose inventory.operations.v1, local database, sole application account,
replica, purchase authority collection UUID, kind and charter version, separate
coordinator and reviewer keys and the mandate without its derived reference.
The private mandate lists verified people, current account and role IDs,
permissions, sites, prior ownership checks and expiry. Preparation requires proof
at most five minutes old. The signed installer reuses the commissioning transaction
and a reference derived from the signed bytes. This writes a prepared policy,
history and session invalidation, increments the existing concurrency versions
and can retire superseded identities during approved recovery. Review affected
accounts before recovery or transition. It never creates roles or employees.

The local operations:plan command is a private non-writing signature, storage,
target and version check. A plan is not a grant. The separate operations:prepare
entry point requires the exact reference at an interactive terminal. **Do not
execute it during development.** It cannot activate the prepared policy.
The signed launch requires matching installed policy, audit, directory and sites.
With no configured trust an uncommissioned installation retains the guarded
catalogue experience. Missing trust on a commissioned directory stops readiness.
Restart under supervision for package changes. Suspend access immediately on
device loss or suspected compromise. Removing a file is not immediate revocation.

For non-emergency decisions, sign in within five minutes. Check the exact action
on the independent device against the authorized site, account and policy version.
Return only the one-time detached signature within 60 seconds. A changed action,
session, account or version needs fresh evidence. Use the existing emergency
suspension and withdrawal paths if a device is lost. Obtain a new witnessed
package and re-enroll after containment. No production provider or live keys are
configured. Production activation remains excluded.

## O05B.1 visibility audit

31 December 2026. Baseline df4b22f. Compared the published navigation, AppLayout,
Overview, Express mounting, storage checks and owner-supplied read-only preflight.
Visibility below describes reachable code for the indicated permissions. It is
not a fresh sign-in to the owner's session. No live operational workflow is cleared.

| Implemented area | Prior test evidence | Baseline interface and actual dependency |
| --- | --- | --- |
| Login, sessions, Overview, users, roles, audit | Workspace and local navigation | Available to eligible users. Overview offers selected shortcuts. No duty switch. |
| Items, categories, locations, suppliers | Workspace and disposable pilot | Directory links use existing grants. An administrator can manage master data. Warehouse creation, supplier entry and historical edits still need operating approval. |
| Balances, opening, transfers, adjustments, counts, reconciliation | O02–O05 disposable | Stock links may appear from role permissions even with no site grant. The server rejects access. Movements and layers are reached through balance detail. Standalone reporting placeholders are not equivalent. |
| Purchasing responsibilities, enrollment, orders, print and exports | O02–O05 disposable | Order storage present. Both launchers pass null trust. Exact duties and approved site missing. A wildcard cannot commission purchasing. |
| Goods receiving, inspection, posting, evidence, correction | O01–O05 disposable | Neither receiving storage nor authority present. Requires the complete four-collection extension, trusted assignments and independent inspection. |
| Customers, price lists and draft sales | Trading regression suites | A permission can advertise a page before storage is commissioned. No trading storage in the inspected stock baseline. |
| Sales review, confirmation, picking, delivery, return, invoice, credit and day close | Fictional trading acceptance | Exact grants, connected screens and trial services. Nested actions are not missing top-level links. No live fiscal path. |
| Trading reports, customer receipts, shifts | TRD-4, 6 and 7 trials | Trial-only access. Stock-specific reconciliation and authorized copies remain separate. |
| Remaining roadmap | Planned or gated | No additional readiness inferred from placeholders. All phases 0–10 remain in scope. |

The previous session answered a read-only probe. A simulated abrupt exit left a valid
marker and no listener. Before correction both replacement launchers failed. The
launcher now serializes ownership within the profile and checkout, requires a
definite missing endpoint and rechecks the marker. Ambiguous, malformed and
responding owners stay untouched. Never stop by process ID or remove a live marker.

## O05 commissioning proposal

31 December 2026. **Hold commissioning.** [O05 evidence](stage-11-operational-acceptance.md#o05-operating-evidence) supports planning only. Use two warehouse aliases, 20–30 active SKUs and 20–50 movements per working day as planning assumptions. Confirm actual sites, people, custody, quantities and dates privately. The original register remains authoritative, including during every shadow day. No installation, enrollment, live opening, shadow operation or cutover is authorized here.

### Decisions in execution order

1. **Prove operational trust in isolation first.** Both shipped launchers explicitly supply `operations: null`. The existing commissioning writer requires an isolated test database. Development route checks can exercise a verified reference but the simulated factor and temporary signer cannot authenticate employees. Separately review an offline signed, version-bound commissioning path and a trusted runtime reference, fresh second-factor challenge and exact private sheet loader. No HTTP trust input, debug bypass or test mode on operational data. Demonstrate expiry, denial on loss of verification, stale session revocation, identity recovery, independent re-enrollment and the real launcher under fault in an isolated clone before any activation. Validate warehouse scope and matched cost copies from both presentation modes. Keep trial-only reporting off the critical path.
2. **Prove recovery and freeze the baseline.** Complete the custody drill below. Under a separately authorized window stop clients, retain the shared service, rerun `npm run pilot:check` privately and compare against the approved private inventory. A PASS describes a stable before/after comparison, not exclusivity. Investigate any drift. Take a fresh encrypted Inventory-only copy, verify plaintext and archive checksums privately, restore isolated and compare raw records, protected namespace, IDs, options, indexes, roles, audit, fulfillment, movements, layer quantities and cents. Rehearse the precise change there. No unattended retry.
3. **Separate storage-only approval.** If the expected purchasing layout is still present, propose one guarded transaction adding only the four empty collections below with exact validators from [receiving storage](../backend/src/modules/receiving/storage.ts). Each gets its native unique `_id` index. Four plus seven secondary indexes take 21 collections and 58 indexes to 25 and 69. Verify exact names, key order, uniqueness, validators, zero new documents and byte-equivalent existing records and definitions. Never recreate a ready layout. Stop on partial installation, any mismatch or ambiguous commit and inspect before deciding recovery. No grant, old record rewrite, catalogue fix or business transaction in this step.
4. **Separate site and identity approval.** Verify or create only the approved active `WAREHOUSE` sites MAIN and BRANCH. Map stable IDs privately. Start with purchase orders and delivery notes at MAIN only, transfer to BRANCH with both legs matched. A Branch opening needs a Branch sheet. It does not grant Branch procurement. Rehearse and approve a separate selection and site-specific receiving accounts before direct Branch purchases. Enroll only the reviewed named accounts, role sets and durations below. Verify new sessions, profile restrictions, denials, assignments, history and withdrawal after activation. Keep onboarding and stock writes separate.
5. **Separate opening and pilot decisions.** Review the signed physical registers and exact source evidence. Require specific approval for both site batches and a dated shadow window. Close a site to changes until its opening agrees. Never infer a zero or amount from the empty ledger. Keep cutover under its own later decision.

| Empty collection | Secondary keys in order, ascending unless marked descending |
| --- | --- |
| goods_received_notes | unique grn_number on note.number, unique grn_delivery on note.supplierId and noteKey, grn_site on note.order.warehouseId and _id descending, grn_order on note.order.orderId, note.status and note.sequence descending |
| goods_receipt_revisions | unique grn_revision on note.id and note.version descending, unique grn_retry on actor and requestId |
| purchase_fulfillment | none beyond _id |
| receiving_authorities | nonunique grn_person on person |

### Proposed duties and access

Four independently verified people in Compact can cover the following operational sides using separate, personal credentials per account. The verified signatory and witness must be two further distinct people outside the binding history. Check the entire retained history, including replacement accounts. Standard keeps administration and coordination with different people. No shared passwords, wildcard operating rights or single-owner approval. Both configurations retain the full product.

| Person | Separate account duties | Proposed limits |
| --- | --- | --- |
| A | Existing verified system administrator and separate coordinator | Preserve the administrator and verify ownership. Coordinator only requests access. No stock, purchasing or independent approval through Admin. |
| B | Access reviewer | Review access only. Check A's proposals, exact duty, site and expiration. Never prepare or approve a business transaction. |
| C | Buyer, stock clerk, MAIN receiver | Buyer reads, creates, edits and submits orders. Receiver reads, prepares and submits deliveries without costs. Clerk reads both sites, items, balances, requests, counts and costs, requests opening and adjustments, posts transfers and freezes and enters counts. Subject to explicit financial approval, read valuation, reconcile and export both sites for independent checking. |
| D | Independent order reviewer, stock reviewer, MAIN inspector | Review orders with read, approve, reject, history and copy access. Inspector reads, reviews, posts, reconciles and obtains authorized receipt history, costs and copies. Stock reviewer reads requests, counts, sites, items, balances, movements, FIFO layers and costs, approves and posts openings, adjustments and counts and reconciles quantities. Scope the pinned Owner / Manager profile and separate cost-only grant to those exact operations. Deny valuation export to this profile. |

The working proposal uses nine distinct bound logins (A two, B one, C three, D three), including the existing Admin only if independently verified. With C's separate catalogue login that is ten in normal use, subject to owner review. Keep the setup identity and its removal evidence separate. Require D to compare each source and export to the underlying authorized site movements and remaining FIFO layers. A quantity-only summary omits value-only differences. For the audit trail require independent read-only review by an authorized control holder outside the stock duty, with the actor, time, reference and outcome for every posting. Test exact access before activating it. Never grant a stock account unrestricted audit read.

Propose a separate limited catalogue login for C for item and supplier read/create and location read only. Limit location creation to separate supervised site setup. Test the precise roster including catalogue duties, removal of setup access and all cross-account denials before approving it. Exclude cancellation, grant delegation, unrestricted edits and unrelated rights. Require D to independently rebuild the closing values from signed sources and compare C's controlled export to the authoritative register. If an independent in-app valuation reader is required, add a fifth verified observer outside those four sides with just balance read/export, valuation and reconciliation at both sites. Never reuse a preparer as observer.

Record ownership, credential custody and independent factor enrollment privately. Bind a dated shift to the charter and an earlier or equal expiry. Propose then independently approve the selection, request and independently approve the exact PO enrollments, verify receiving projections and require fresh login. Suspend on loss of a device, identity or assignment. Withdraw, revoke sessions, verify denials, preserve prior bindings, reproof independently and require a fresh reviewed mandate before resuming. No automatic rollover.

### Opening evidence

Use a separate private workbook per site. Both quantities and valuations are pending. Collect a unique uppercase reference, Nairobi date and cutoff, preparer and independent counter, source cost document, exact SKU, current base unit and conversions, positive physical quantity and positive KES per base unit. Keep original evidence and signed, read-only versions outside source control. A spreadsheet is a preparation aid. Verify the final private sheet against immutable site/item IDs, exact conversions, quantities and integer-cent extensions before independent signature. Reject any fraction of a cent, duplicated line or reference, prior request or activity, changed unit, expired window, service, inactive, batch or serial item. Hold ambiguous historical labels for separate audited correction and recheck. Preserve existing conversions.

Use one exact complete batch per site (up to 100 lines). Bind MAIN first, verify C's request against the full sheet, D reviews and posts once, reconcile quantities, layer cost and audit. Withdraw and check revoked sessions. Independently re-attest BRANCH under a new reference and current version, approve again and sign in again. Recheck MAIN after BRANCH. Do not reuse an opening for later additions. Use approved PO receipts or a documented independently reviewed adjustment. For uncertain responses look up the original reference and ledger first.

Read the field denomination before entry. KES 8.05 is 805 cents. Use KES on orders and the opening KES option, or whole cents on the opening cents option and cents-based imports, positive adjustments and count surplus cost fields. Compare totals to source evidence before approval. Never combine unlike units or authorize a changed price from an Excel recalculation.

### Backup, monitoring and recovery

Proposed limits are at most 120 minutes to restore and reconcile and 15 minutes of loss. Off-device encryption and a second custodian remain unverified. Require two authorized custodians, separately recoverable keys and access logs. Propose encrypted nightly Inventory-only snapshots retained for 30 days and continuous recoverable transaction history with encrypted off-device checkpoints at least every five minutes for seven days. Confirm feasibility, isolation and retention approval first. No access to unrelated application data. A nightly dump alone misses the loss target.

Measure latest **verified recoverable** point each five minutes. Alert primary and alternate on missed checkpoints, backup or copy failure, replica or Redis failure, authentication anomalies, stalled audit, storage drift, reconciliation error and low capacity. Verify actual delivery and acknowledgment. Warn at ten minutes of lag. Suspend affected entries immediately on unavailable protection, unknown recovery point or any forecast breach. Exercise monthly and before commissioning. Time detection and isolation (15 minutes), recovery to a clean isolated target (60), revocation and independent register checks (30), decision and communication (15). Prove both limits with tagged committed transactions and a simulated loss of the original device.

On uncertainty stop writes, preserve logs and copies, withdraw authority and revert to the authoritative register. For an aborted installation verify the prior layout. After commit retain additive storage in a disabled state pending review. Never drop collections or overwrite the source. Restore separately, quarantine restored credentials and sessions, apply current revocations, verify latest committed point and compare every document since that point. Resolve uncertain references before any approved replay. Retain the failed original, require independent sign-off and explicit approval for any replacement, corrective entry or restart.

### O05C and O05D gates

| Working day after separate approval | Controlled exercise and evidence |
| --- | --- |
| 1 | Match catalogue, supplier and both sites. Compare both independently approved opening batches, their cost layers and signed originals. |
| 2 | Match approved MAIN orders, partial GRNs, delivery references and outstanding line units. Verify one receipt per delivery, no stock from an order alone. |
| 3 | Match additions, both transfer legs and independently justified adjustments to source documents. Explain all FIFO allocations in cents. |
| 4 | Freeze the counted scope, recount independently, investigate discrepancies before any separately authorized correction and check history. |
| 5 | Rebuild both closing registers, open PO quantities and remaining layers. Compare authorized printouts and Excel re-computation, verify recovery and owner and staff walkthroughs. |

Each day C prepares, D independently compares and the owner records the decision before the next day. Per SKU, site and base unit, opening plus net receipts and inbound transfers less outbound transfers plus signed adjustments and count corrections must equal closing on hand. Verify reservations separately. Check movement chronology, remaining FIFO quantity and cents, source values, delivery references, linked approvals and audit completeness. Transfers cancel across sites. Keep original exports and use separate editable copies. Stop affected activity on any unexplained variance, duplicate, missing evidence or failed control. Investigate from the original documents before resuming.

Require five signed daily comparisons with zero unexplained units or cents, zero duplicates or unmatched transfers, every relevant transaction traced to source, authorization and audit, complete site balances, successful recovery within both limits, and recorded owner and employee walkthroughs. Obtain separate owner acceptance before cutover. No pilot day has been run.

## Operational O02 commissioning gates

[Disposable evidence](stage-11-operational-acceptance.md#operational-o02) supersedes the earlier site and enrollment implementation gaps below for the rehearsal only. Keep historical audit findings O02 and O03 separate. The actual operating database and register have not changed.

1. **O03 rehearsed** — one privately attested opening sheet for Main in the two-site exercise. The branch started empty. Compare the day, site, cutoff, paper reference, conversions, count and exact KES evidence. Restrict the pilot to verified untracked items. A different verified person checks the sheet, approves and posts the same request. Resolve an uncertain response against the original identifier first. Rejection preserves history. Block competing requests and earlier activity even after a reversal. Keep the historical pack issue open pending private review.
2. **O04 rehearsed** — [recover this same close](stage-11-operational-acceptance.md#coordinated-o03-and-o04). The exercise demonstrated a point-in-time copy under quiescence and a simulated local alert path. Obtain separately approved recovery time, loss limits, independent sign-off, retention, current revocation evidence and real notification delivery before any operational use.
3. **Before commissioning** — approve the specific roster, duty combinations, verifier, second factor, copy custody, distinct named sites, opening window, cost evidence and recovery authority. Verify real identity ownership and fresh credentials privately. Confirm service isolation, backup retention, startup volume, monitoring, incident response and revocation. Review the pinned system approver and separate cost-only right, never grant a broad role as the pilot shortcut. Independently rehearse the exact launcher with its intended identity service. Authorize any installation, commissioning or live changes separately.
4. **Shadow operation** — request separate approval for the five comparison days below. Reconcile quantities and KES, receipt references, outstanding deliveries, both transfer legs and audit evidence daily. Stop on mismatch, missing review, unknown access, failed backup or unresolved duplicate. Keep the existing register authoritative until a separate cutover decision.

### Recovery and stop procedure

1. On uncertain posting, missing alert, unexpected access, balance drift or loss of connectivity, pause writes and keep the register authoritative. Record the incident time, site, document and last independently verified close privately. Never retry with a new source reference.
2. If connectivity returns, retrieve the original request and compare approval, posting key, movements and audit links. A completed request must return its recorded result. A pending request needs independent review. Escalate expired, inconsistent or ambiguous cases. Do not roll back a business event by deleting records.
3. For a proposed recovery, isolate the target from clients and integrations. Verify backup origin, encryption, checksums, supported schema, indexes and all original records. Compare every register line, FIFO slice, reserve, movement, purchase, outstanding quantity and export page against independent evidence. Never overwrite the original. Quarantine an incomplete restore and investigate the difference.
4. Before opening access, invalidate restored sessions and reconcile permissions with an independent list of withdrawals since capture. A historical role or token cannot establish current authority. Review all documents after the backup against the register. Obtain independent sign-off on incident time, snapshot time, last matched document, any missing history, recovery duration, notification acknowledgement and tested rollback. Keep the target closed if any check fails.
5. Seek separate authority to restore service. A rehearsal does not authorize replacing live data, enrolling staff, transferring business ownership to the system or beginning the [five shadow days](#five-day-shadow-schedule).

## Receiving compatibility decision · 31 December 2026

[O01 verification](stage-11-operational-acceptance.md#o01-receiving-storage-verification) closes the software recognition defect on authenticated disposable replicas. Purchasing remains usable without receiving. An incomplete receiving installation stops business startup. Nothing was installed on an operational database. The last approved persistent evidence remains 21 collections and 58 indexes. The existing register remains authoritative.

**Operational O02 follow-up.** The fictional trial combined both sites with independent purchasing, receiving and stock duties. The copy checks used explicit fictional grants. See the commissioning gates above.

Next, combine opening safeguards with clear KES versus cents entry and independent quantity and value close on one signed fictional sheet. Keep unverified pack labels and tracked goods out until their individual gates pass. Combine backup, isolated restore, monitoring and recovery timing into one readiness exercise. Retain separate approvals for storage, identities, opening, five shadow days and cutover.

## Operational decision · 30 December 2026

**Fictional rehearsal passed. Persistent commissioning is blocked.** The register in current use remains authoritative. The owner approved this assessment and one supervised fictional rehearsal. The five comparison days, real data entry and switching registers each need separate authorization. No Finance, POS, Manufacturing or GL rollout is required.

### One-day evidence

The [repeatable pilot](../backend/test/stock-pilot.test.ts) uses the [existing scenario](../backend/test/stock-purchasing-scenario.ts), authenticated HTTP logins, a separate temporary replica and explicit site lists. A catalogue clerk registered one trial supplier and three items and duplicate checks ran. A stock clerk requested openings, a different system manager approved and posted them. Buyer and reviewer were separate, as were receiving preparer and poster. A separate valuation reader checked both sites. Fixtures provision authority directly and use a test login limiter. This is supervised engineering evidence, without staff, live enrollment or provider acceptance.

| SKU and warehouse | Expected pieces before count | Physical | Surviving FIFO calculation in cents | Closing KES |
| --- | ---: | ---: | --- | ---: |
| LATCH · Store | 4 + 4 + 6 − 7 = 7 | 7 | 7 × 1,000 | 70.00 |
| LATCH · Riverside | 7 | 6 | 3 × 805 + 3 × 1,000 | 54.15 |
| HINGE · Store | 5 + 2 = 7 | 7 | 5 × 249 + 2 × 1,234 | 37.13 |
| BOLT · Store | 3 | 3 | 3 × 1,200 | 36.00 |
| HINGE and BOLT · Riverside | 0 each | 0 each | Two separate zero counts | 0.00 |

Opening KES 80.65 plus receipts 100.00 plus authorized adjustment 24.68 less counted shortage 8.05 = **KES 197.28**. Store 143.13 plus Riverside 54.15 agrees. Transferring seven latches moved 4 × 805 + 3 × 1,000 = 6,220 cents in each direction. The missing piece used the oldest slice at the destination. An independent reviewer authorized the variance. Zero unexplained differences across six SKU/site pairs. Ten movements each had a matching directional audit event and actor. Product, supplier, action and count posting events were checked separately.

The first order attempt returned 409 because first-use locking had advanced the warehouse timestamp. The regression now requires a stale selection to fail and reloads the current warehouse and product before saving. Approval changed no stock. One box of ten became four pieces on the first receipt and six on the second. Outstanding went from ten to six to zero. Both notes reconciled. Duplicate delivery references, self-posting and transfer without both sites failed. Replaying approved actions and the transfer created no additional movements.

The order and two notes each rendered on one A4 page in offline Edge using the application print components with the authorized fictional API responses. Checked supplier, reference, product, quantities, residuals, KES 100/40/60 and layout. Physical print and owner sign-off remain open. Excel 16 opened the four real export formats. Unsaved edits recalculated the purchase from 100 to 200, the two receipt projections from 40 and 60 to 50 each, and the stock page from 197.28 to 197.29. Original comparison cells retained their values during these edits but these sheets are **unlocked**. Keep server snapshots authoritative and reconcile every page. The balance export covers one page only. These are temporary exercises, never orders for supply.

The final pilot regression additionally used the existing in-memory encrypted snapshot helper. It rejected altered ciphertext and verified a restore on a second temporary authenticated replica. All six positions, both schema inspections and six count posting events matched. This is an isolated restore check, not a live backup.

### Shortest commissioning path

| Priority | Current evidence | Required evidence or owner decision |
| --- | --- | --- |
| P0 · storage O01 | The original 25/69 launcher rejection is resolved on disposable data. The [compatibility test](../backend/scripts/receiving-compatibility.test.mjs) covers 18/49, 21/58, 25/69 and malformed layouts, including drift at equal counts. | Keep persistent installation gated by step 2. Never enable test mode, initialize on startup or edit permissions to make a check pass. |
| P0 · sites S03 | [Application wiring](../backend/src/app.ts) accepts a trusted stockAssignment. Neither index.ts nor dev-local.mjs supplies one. [Stock routes](../backend/src/modules/inventory/routes.ts) reject an absent scope. Item, location and supplier routes have their own permissions. | Authorize trusted non-test assignments with verified identity, exact active site IDs, expiry, withdrawal and fresh session checks. Deny wildcards, stale assignments, partial transfer access and missing data. Rehearse both sites under the intended launcher without test hooks. |
| P0 · access | PO and GRN routes are mounted. The policy review adapter, commercial trial, experience trial and trading reports require test mode. Ordinary dedicated PO enrollment exists. Exact standard duties exclude PO export and history. The fixture adds those rights and cancellation outside normal enrollment. Receiving grants are fixture-provisioned. | Approve a non-test enrollment, withdrawal and copy path. Verify people across aliases, second factor, account recovery and revocation. No fixture imports, direct role edits, hidden wildcard grants or Compact activation. Use ordinary scoped balances, reconciliation and validated copies for this pilot. Keep the trading reports adapter isolated. |
| P0 · opening I02 | Approved action replay is safe. A new request has its own identity. A repeated human sheet reference is insufficient protection. The wildcard bootstrap exception permits initial self-approval before operational movements. | Reject wildcard opening access in the pilot. Require independent sign-off, a frozen dated sheet, unique load identity, no prior movement for that pair, explicit cutoff and closed opening window. Prove duplicate submissions and concurrent openings cannot double post before authorizing a live opening. |
| P0 · tracking I01/I03 | GRN records lots and serials. FIFO transfer carries origin layer date, value and batch. Ordinary opening, inbound adjustment and surplus count lack equivalent lot capture. Serial checks include duplicates, locations and count membership. Physical serial custody alone does not prove which FIFO slice was costed. | Start with untracked products only. Exclude unresolved historical pack labels. Require a separate traceability decision and proof across inbound, count, transfer and reversal before tracked business stock. |
| P0 · monetary units and audit | Order price is KES per purchase unit. Opening, import, inbound adjustment and count surplus use whole cents per base unit. Balances display KES. Entry of 805 means KES 8.05. A cost-blind actor can lack the amounts needed for review. | Require unambiguous KES and cents previews, authorized independent cost comparison before posting and signed original sheets. Check audit linkage, actor separation, permission loss, stale counts and rollback. A quantity-only reconciliation hides value-only differences. Require a valuation-authorized close. |
| P0 · recovery | Existing order backup and isolated restoration, source checks and the encrypted disposable trading-day recovery test remain valid within their scopes. No claim about current persistent readiness, off-device recovery or a real outage. | Before persistence, obtain read-only target inventory, explicit change window, quiesce writers, fresh encrypted Inventory-only backup and checksum, independent off-device restore, key recovery, retention, tested notification and agreed maximum loss and recovery time. Compare raw records, validators, indexes, authorities and ledger after restore. |

### Separate approvals in order

1. **Engineering only.** The O01 guard passed on disposable replicas. Seek approval for the remaining assignment, opening, cost review, authorized copies and enrollment corrections above. Demonstrate them against a non-test configuration on fictional data. No database installation follows from this decision.
2. **Storage only.** After a fresh read-only comparison and successful restoration rehearsal, approve one named local target, exact reviewed commit, window and operator. Only if 21/58 still matches and all four stores are absent, propose empty goods_received_notes (four secondary indexes), goods_receipt_revisions (two), purchase_fulfillment (none) and receiving_authorities (one). Four automatic primary indexes give eleven additional indexes overall. Use [exact definitions](../backend/src/modules/receiving/storage.ts), one reviewed transaction, post-commit comparison and newly compatible runtime checks. Stop on drift or unknown outcome. No account, role, seed, historical record or stock change in this step.
3. **Identity only.** Sign off named real people privately, verified person bindings, named source A and destination B, expiry, recovery and revocation drill. Separate control of enrollment from business approval. Never treat this table as a grant script. Each code below is a required capability or proposed separately reviewed extension. Deny everything else.

| Duty | Scope and exact access for review |
| --- | --- |
| Catalogue | suppliers.read, suppliers.create, inventory.items.read, inventory.items.create, inventory.categories.read and inventory.locations.read. Approve new categories or warehouse setup separately. Catalogue is shared. |
| Enrollment | Separate dedicated purchasing.access.request and purchasing.access.review identities. Neither is the target. |
| Buyer at A | purchasing.orders.read, purchasing.drafts.create, purchasing.drafts.edit, purchasing.orders.submit |
| Reviewer at A | purchasing.orders.read, purchasing.orders.approve, purchasing.orders.reject. Keep purchasing.orders.cancel, purchasing.audit.read and purchasing.orders.export unassigned pending a reviewed copy path. |
| Receiving at A | Dedicated purchasing.receipts.read, .prepare and .submit. Separate inspector with purchasing.receipts.read, .review, .post, .costs.read and .reconcile. Exact cost access is mandatory to post and reconcile. Review .audit and .export separately for named evidence readers. No .reverse by default. One active non-system role bound to one warehouse, limited dates and a fresh session. |
| Clerk | inventory.requests.read, inventory.opening.request during opening only, inventory.adjustments.request, inventory.counts.read, inventory.counts.freeze and inventory.counts.enter at approved sites. Limit inventory.transfers.post to the named A/B mover. |
| Independent stock approver | System stock-approver check plus inventory.requests.read, inventory.counts.read and the approve/post pair for inventory.opening, inventory.adjustments and inventory.counts at assigned sites. Approver posts the same request. Review the full seeded role and exact cost rights before assignment. No automatic grant of the broad role. |
| Close reviewer | inventory.balances.read, inventory.balances.export, inventory.reconciliation.read and inventory.valuation.read at A and B. For detailed investigation separately authorize inventory.movements.read, inventory.layers.read and inventory.costs.read. Never infer these from Admin. |

4. **Five shadow days only.** Approve dates, people, sites, supplier, SKUs, cost source, opening sheet, permitted transactions, copy custody, stop authority and daily Nairobi cutoff. Keep the original register authoritative. Do not trade in a test environment. No invented variances, deliberate duplicates or negative tests in operational data.
5. **Cutover only.** Require five complete signed closes with no unexplained quantity or cent differences, no duplicate effects, resolved incidents, witnessed recovery and explicit acceptance before changing the authoritative register.

### Five-day shadow schedule

| Day | Supervised focus | Required evidence in addition to daily close |
| --- | --- | --- |
| 1 | Verify products and supplier. Independently count opening at A and B once. | Signed cutoff, cost basis, units, prior movement check and every opening reference |
| 2 | Compare authorized orders and partial receipts when they occur. | PO revision, pack snapshot, slip, GRN, outstanding quantity, remaining cents |
| 3 | Complete receipts and compare authorized transfers. | Both legs, same cents, lot exclusions, source layer dates and physical arrival |
| 4 | Check adjustments, independent counts, exceptions and recovery ownership. | Reasons and review links, stale count resolution, no repeated opening |
| 5 | Repeat full count and compare cumulative register and FIFO values. | Independent reviewer, signed incident list, owner decision or extension |

Use actual approved activity only. Mark missing scenarios as unobserved and extend comparison if needed. Each evening freeze writers at the agreed time, account for all other movements, export every page under current rights and complete one row per SKU, base unit and site including zeros. Record dated reviewer initials in the private register only.

| Day/site/SKU/unit | Opening | Receipts | In | Out | Signed adjustments and count | Expected | Physical | Book | Layer quantity | Movement / layer / book cents | Difference and reason | References | Prepared / reviewed / time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Blank daily record | | | | | | | | | | | | | |

Expected = opening + posted receipts + inbound transfers − outbound transfers + signed adjustments and posted count variances. Never count a correction twice. Independently compare signed movement value with remaining FIFO layer cents and book value. If recovery, scope, evidence or arithmetic fails, suspend affected writers, retain the signed register and investigate original request IDs before any retry. Preserve committed records. Restore only in isolation and seek explicit authorization for recovery or cutover.

## 30 December 2026 · Stock and Purchasing operational pilot proposal

Historical proposal. The decision above supersedes the rehearsal status. The commissioning gates still apply.

**Awaiting separate operational approval.** No live enrollment, connection, storage change or transaction has been made for this pilot. Keep the existing stock register authoritative during rehearsal and any shadow comparison. The pilot does not depend on enabling customer payments, POS or general-ledger posting.

### Readiness and scope

Proposed first cohort for owner review: one business, two explicitly named internal warehouses for transfers, one supplier and three to five representative items. Run one supervised fictional day, then request authorization for five consecutive shadow trading days with independent close review. Do not infer warehouse, staff or product identities from old screenshots. Exclude unresolved conversion labels, unsupported batch or serial behavior and ambiguous valuations until checked.

| Gate | Evidence required before live entry | Stop condition |
| --- | --- | --- |
| Target and recovery | Record exact release, isolated target and owner, limited database account, transaction support and authentication. Inspect current counts, index definitions, audit and stock read-only. Prove encrypted Inventory-only backup, checksums, isolated restore, off-device recovery and retention. | Wrong site, schema drift, untested restore, missing access controls or unknown writers |
| Operational authorization | Verify real people and aliases privately, independent account protection, second factor, recovery, withdrawal and session revocation. Assign exact duties only after separate sign-off. Document buyer, order reviewer, receiving operator, independent stock poster, count reviewer and authorized cost reader. | Shared login, owner exception, wildcard dependence, inaccessible site or ability to approve own work |
| Application paths | Verify operational stock assignments at both sites. The commercial trial, purchasing review adapter and trading reports in backend/src/app.ts are test-only. Do not use test mode for operations. Prove the authorized non-test purchasing path and stock reconciliation and copy controls. | Missing operating path or ability to expose another site's commercial values |
| Receiving | Check order storage and all four receiving stores against backend/src/modules/receiving/storage.ts, including goods_received_notes, goods_receipt_revisions, purchase_fulfillment and receiving_authorities. The earlier empty order installation did not commission receiving. Confirm valid dates and fresh sessions. | Missing storage or index, unresolved fulfillment difference or inactive authority. Request a separate reviewed change before initialization. |
| Operations | Name the daily reviewer, incident contact, recovery owner, privacy controls for printed sheets, expected alerts, missed-run detection, offline fallback and reconciliation deadline. Confirm hosted isolation separately if proposed. | Missing monitoring, unreconciled differences, unauthorized disclosures or unknown posting outcome |

### Supervised rehearsal and daily sheet

1. **Register** the supplier and products. Check duplicates, category, base unit, historical conversion, legal receipt units, tracking and permitted lookup. Record who verified the conversion.
2. **Open** with an independent count, signed cost basis and cutoff. Check for earlier movements before opening. Never post opening quantities twice. Record reference, quantity and value by item and location.
3. **Order** in approved purchase units. Obtain independent approval and compare the printable order with the protected original values in Excel. Verify that approval alone leaves stock unchanged.
4. **Receive** a partial delivery against the order and then the remainder. Check actual delivery reference, discrepancy reason, destination, conversion snapshot and batch or serial evidence. Verify a duplicate is blocked. Compare printed goods received notes, ordered, delivered and outstanding quantities, FIFO layer value and audit references.
5. **Move and adjust** a controlled quantity between approved sites. Confirm equal outbound and inbound transfer value. Use a reason and independent controls for an adjustment. Check negative-stock protection on disposable data only.
6. **Close** in Nairobi time. Record date, site, SKU, base unit, opening, receipts, transfers in and out, signed adjustments, observed closing count, system quantity, layer quantity, layer cents, balance cents, variance, references, preparer, reviewer and sign-off time. For this limited scope, expected closing = opening + posted receipts + transfers in − transfers out + signed adjustments. Track approved reversals once with their original sign inverted. Reconcile each base unit separately. Compare movement totals to the surviving layer and balance values. Require zero unexplained differences at both sites.
7. **Retain** authorized printable records and editable Excel comparisons. Verify formula recalculation without changing originals. Compare quantities and cents to the signed register daily. Any other business movement during the window must be independently accounted for before sign-off.

### Failure recovery and decision

Pause affected writers, preserve evidence and use the existing register if a check fails. Determine whether an interrupted request committed using its original reference before any retry. Escalate unresolved differences. Correct only through approved compensating workflows. Restore only to a separate environment, reconcile and seek explicit cutover authority. Never erase the ledger or repeat opening stock to fix a difference.

Owner decision required before starting: confirm target and date window, sites, people and duties, permitted data and actions, backup and restore proof, reconciliation deadline, permitted copies and stop authority. A successful shadow period requires all daily sign-offs, independently verified opening and closing values, no unexplained differences or duplicate effects, and a tested fallback. Switching the system of record requires a separate go-live decision.

## Recovered historical evidence and retest scope, 17 December 2026

The preserved 25 November staging handover records a separate approver posting opening stock, a transfer retaining FIFO value, a valued adjustment and a posted zero-variance count. Reconciliation of four item and location pairs reported zero differences. The tester verified the four required count indexes. This is historical functional acceptance for that sequence only. Recheck the current version independently.

The other local release notes add a useful retest procedure. Record the exact candidate, isolated target, approved fictional fixtures and separate operator and approver roles. Before mutation capture balances, layer quantities and costs, movement totals, request state and audit event counts. Prove that anonymous and unauthorized calls cannot reveal or mutate requests. Exercise opening, transfer, adjustment, count approval and posting with duplicate submissions and a rejection. Compare quantities, whole-cent totals and surviving layers, link each action to its audit event and run read-only reconciliation. Stop on drift, retain sanitized evidence and follow the approved recovery plan. Seek sign-off with the exact target and time window before any hosted exercise.

Keep the representative-volume run, reconciliation timing, scheduled job, delivered alerts, independent missed-run detection, backup recovery, production permissions and rollback gates open. Do not infer operational acceptance from a local fixture. The original handover and release worksheets remain in their source branches and worktrees.


This is a staging checklist for the local Phase 2 implementation. It does not
authorise a deployment, database change, scheduled job or production access.
Use a disposable replica-set database for any volume test; never use production
`ims` for acceptance testing.

## Local evidence

From the repository root, install dependencies and run:

```text
npm ci
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
npm run test:engine:coverage -w backend
```

The FIFO coverage gate is 90% of engine lines. Automated tests cover concurrent
OUT, idempotency, transaction rollback, fractional transfer/reversal value
conservation, controlled stock actions, serial counts and reconciliation. The
API-level workflow test also carries a fractional approved opening through a
Storekeeper transfer and count, separate Admin approval, posting and a clean
read-only reconciliation in one disposable in-memory replica set. This verifies
the combined route sequence locally; staging acceptance remains separate. The
compiled `reconcile:stock` job is tested against an in-memory replica set for a
clean ledger, a one-cent difference and missing database configuration. Local
results do not establish deployed behavior or representative-volume performance.

On 2026-11-20, the stock review branch's
`backend/scripts/benchmark-stock-reconciliation.mjs` created a disposable local
in-memory replica set with the agreed launch baseline: 1,000 SKUs, 5 locations,
5,000 balances, 20,000 FIFO layers and 100,000 historical movements. The
read-only reconciliation checked all 5,000 balances and found zero differences
in two runs (3,934 and 3,857 ms). Peak Node.js process RSS was 467 and 511 MiB,
respectively; this excludes the MongoDB process. The script inserts synthetic
consistent records directly and
measures neither posting throughput nor Atlas/Render performance. Its three
sample page queries examined 50 balance documents, 4 FIFO layer documents and
50 movement documents. This is preliminary local evidence, **not** the
15-minute staging acceptance result or a basis for choosing Cron memory alone.
To repeat it, build the backend, set `MONGOMS_SYSTEM_BINARY` to an already
installed local MongoDB binary and run
`node backend/scripts/benchmark-stock-reconciliation.mjs` from the repository
root. The script creates its own database and does not read a deployed URI.

On 2026-11-21, the synthetic fixture kept those same totals but placed 75
layers at one item/location pair, offset by 71 pairs with three layers. This
exercised a 50-layer first page and a distinct 25-layer second page. SKU search
returned five balances, and location search returned two distinct 50-row pages.
Two local runs reconciled all 5,000 balances with zero differences in 2,405
and 2,259 ms; peak Node.js RSS was 453 and 511 MiB. The FIFO pages used the
`itemId_1_locationId_1_receivedAt_1__id_1` index and examined 50 and 25
documents. The SKU substring lookup scanned all 1,000 item documents, while
its five-balance result used the item/location index. The first location
balance page examined 250 documents using `_id_`. These are local query-plan
and correctness observations, not evidence of Atlas latency, concurrent users
or an approved staging run. Substring item search should be remeasured if the
catalog grows materially beyond the agreed 1,000-SKU baseline.

The separate `backend/scripts/verify-reconciliation-read-role.mjs` check passed
locally on 2026-11-20: an authenticated in-memory MongoDB user with only
`read@ims_staging` ran the compiled reconciliation job and was denied a stock
write. This establishes a feasible least-privilege database role for the job;
actual staging Atlas privileges and host isolation still need verification.

## Branch and deployment boundary

`phase-2/stock-counts` descends directly from `dfstock` and is the stock-code
review branch. Its `frontend/vercel.json` disables automatic Git deployments for
that exact branch so a push for CI cannot create a Preview that routes to the
production backend. Confirm both connected Vercel projects still use `frontend`
as their Root Directory and verify no Preview was created after any approved
push. This checked-in rule does not suppress other branch names.

The separate local `integration/phase-2-security` branch combines Phase 2 with
staging-only authentication and a staging API rewrite for compatibility tests.
It must **not** be merged wholesale into `dfstock`. Stage Phase 2 by reviewing
its merge into `staging/security-audit` only after the signed-login gateway's
backend-first rollout and rollback controls are approved. Promote stock code to
`dfstock` from the stock review branch after staging acceptance, CI and a
separately approved production release sequence.

## Prerequisites for staging acceptance

1. Review the local item and location management prerequisite before staging.
   It provides permission-gated create, list, search, edit and status routes,
   matching screens, and transactional audit records. Stocked identities cannot
   be changed or deactivated. The first inbound posting serializes with an
   overlapping identity or status edit. Confirm the seeded role permissions
   after rollout and create only disposable staging master data with separate
   approval. Item-level conversion definitions and replenishment fields are
   available locally, but posting still requires base-unit quantities. The
   broader Phase 1 item fields, categories and unit catalog remain pending.
2. Preserve the decided stock approval policy: every adjustment and count
   variance needs a **different Manager or Admin** approver, regardless of
   amount. No stock-specific threshold changes approval authority. The broader
   Phase 1 settings module is still pending for other business settings.
3. Confirm a dedicated staging MongoDB replica set, database name and least
   privilege account. Keep credentials out of commands, logs and source control.
4. Review the local Mongoose `9.11.4` dependency commit before integration.
   Local installation and tests do not establish the deployed dependency version.
5. Use the agreed launch baseline of 1,000 SKUs, 5 locations, 20,000 FIFO
   layers and 100,000 historical movements, with a 15-minute maximum for
   nightly reconciliation. Record actual staging results before acceptance.
6. Review the local stock-balance cursor pagination and server-side search with
   representative data before staging acceptance. The balances page requests
   one page at a time and resolves an exact location-code filter independently
   of the current page; item detail loads additional locations on demand from
   its stock and FIFO tabs.
7. Review FIFO layer pagination with representative data. The item detail page
   requests 50 layers at a time in receipt order, using the last layer ID as its
   cursor; staging performance and completeness remain unverified.

## Stock workflow acceptance

In staging, use disposable items, locations and users. Record request IDs and
HTTP statuses without recording credentials. Test Admin, Manager and
Storekeeper separately:

- Opening stock import creates FIFO layers only after request, approval and
  posting. A Storekeeper cannot create, approve or post opening stock.
- An adjustment request cannot be approved by its requester. A separate
  authorised user approves and posts it; a rejected request cannot post.
- Transfer preserves source FIFO dates and total recorded cents across
  locations. Reversal carries the original recorded cost.
- A count freezes the book snapshot, accepts quantity or serial entry, needs
  separate approval, and posts a variance through FIFO. A concurrent stock
  change invalidates the frozen count without partial posting.
- A restricted user receives `403` from protected API routes, including
  reconciliation, regardless of frontend navigation. A custom role granted an
  approval permission is still denied stock approval, rejection and posting.
- A read-only reconciliation finds zero differences after the approved
  sequence, and detects a deliberately introduced discrepancy in a **disposable**
  database. Do not alter historical or production records to create drift.

## Nightly reconciliation gate

The built backend exposes `npm run reconcile:stock -w backend`. It requires an
explicit `MONGODB_URI` and `MONGODB_DB_NAME`; its source is
`backend/src/jobs/reconcile-stock.ts`. Run it from the repository root with an
environment scoped to the intended database. A scheduler must invoke the
command nightly and alert an operator on **either** nonzero exit:

| Exit | Meaning | Operator action |
|---|---|---|
| `0` | Snapshot comparison found no differences | Retain a timestamped success record |
| `1` | Configuration, connection or job failure | Investigate the job; do not assume stock is reconciled |
| `2` | One or more balance differences | Review the permission-gated reconciliation details; do not auto-repair |

Before enabling a schedule, verify the scheduler's database identity, secret
handling, run overlap policy, timeout and alert destination in staging. Test
all three exit paths and a delivered alert without exposing connection data.
If the scheduled job causes an issue, disable **only that staging schedule** and
use the existing manual reconciliation endpoint while investigating. The job
does not repair stock. Production scheduling requires separate approval.

## Representative-volume acceptance

On the disposable staging database, create the agreed volume through approved
posting APIs, then run the reconciliation command while other posting traffic
is controlled. Record item/location count, movement count, elapsed time, peak
resource use, exit code and differences. Verify a single committed snapshot is
used so concurrent postings do not cause false drift. Do not use these data or
measurements as a reason to change production capacity without review.

Phase 2 release remains pending until the master-data prerequisite is reviewed
and integrated, staging workflow checks, scheduled alert delivery and the
representative-volume result are recorded. Passing local tests alone is not a
release decision.
