# Phase 2 stock acceptance and reconciliation operations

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
