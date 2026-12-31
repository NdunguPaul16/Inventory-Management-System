# Phase 2 production release

Review date: 14 December 2026 (EAT).

## Release readiness

| Gate | Status | Evidence or decision needed |
| --- | --- | --- |
| Core Phase 2 staging workflow | Accepted for the tested sequence | The staging handover records FIFO opening, transfer, adjustment and count acceptance at `464368a` on `ims_staging`. Four item/location pairs reconciled with zero differences. |
| Release branch and scope | Reviewed locally | `release/phase-2-stock` starts at the GitHub-verified `dfstock` baseline and contains the stock source patches listed below. The staging candidate's stock route and service logic matches the stock source. |
| Local permission and regression checks | Passed | 213 workspace tests, five migration tests and 91.35% FIFO line coverage. See verification results below. |
| Live staging permissions | Blocked at Gate A | The approved 27 November 2026 EAT window expired with 0/40 calls used. No cases were run. A new window, current deployment/database verification, scoped QA identities, fixtures and baselines are required before starting. |
| Production data and indexes | Pending | Verify the target, inspect current data and indexes, record a recoverable backup and approve the migration window. |
| Exact release SHA CI and production controls | Pending | Approve submission of the release branch for review. Confirm passing CI, production promotion settings, prior deployment IDs and rollback access. |
| Cloud benchmarks, scheduled alerts and independent watchdog | Deferred | Cloud representative-volume acceptance, live Cron, delivered email alerts and an independently scheduled watchdog remain follow-up work. |

The prior tester-reported staging workflow is accepted only for its recorded sequence; it is not production acceptance. Phase 2 remains blocked from production approval pending a newly approved live permissions run, exact-release CI, production index readiness, verified backup/recovery and deployment/rollback controls. See [`phase-2-stock-acceptance.md`](./phase-2-stock-acceptance.md) for the dated acceptance record and remaining gates.

## Branches and change set

- Target `dfstock`: `cd3670b88545126f325bf5d436e05c3b218bed2c`.
- Stock source `phase-2/stock-counts`: `6f0f360657449a7bd9473eefd9cc252328de7c3b`.
- Staging `integration/phase-2-security`: GitHub at `464368a12a3a5cf33c3bcb73633bf6ec80af91aa`.
  Its local worktree includes handover commit `0c76eeb`.
- `staging/security-audit`: GitHub and local branch at `3c572f3`. The main
  worktree holds the uncommitted Phase 3 supplier changes on this branch.
- Candidate `release/phase-2-stock`: local branch in `.worktrees/phase-2-release`.

The candidate includes FIFO workflows, approved opening and adjustments,
transfers, reversals, physical counts, item/location management, stock lookup
and valuation, read-only reconciliation, shared API contracts, frontend stock
screens, audit and role controls, and offline QA. The 24 source patches below
preserve their original order. `git range-diff` matched each patch.

| Stock source | Release commit | Scope |
| --- | --- | --- |
| `921fbf6` | `b9f0004` | Phase 2 stock workflows |
| `c1aa176` | `f40353c` | Correct historical test count |
| `29ef44e` | `010b83e` | Separate local evidence from deployment gates |
| `8e061e7` | `9d869a2` | Reconciliation CLI and approval tests |
| `d45decf` | `8d91ca4` | System role gate for stock approval |
| `fad329c` | `cab40f4` | Stock prerequisites |
| `98aa860` | `891bf65` | Mongoose 9.11.4 |
| `8d805a2` | `62faa73` | Item and location management |
| `32fe9ad` | `72156d5` | Serialize master-data edits with first stock use |
| `ba685c5` | `f34fa5b` | Pagination volume gate |
| `a57a937` | `dfcb1de` | Stock balance pagination and search |
| `3a53371` | `81b3f64` | FIFO layer pagination |
| `c219a04` | `c9bc4a7` | Paged location lookup |
| `3c7547b` | `9b5b949` | Windows compatibility for reconciliation tests |
| `0006cce` | `8394121` | Unit conversions and replenishment |
| `9d8c3ae` | `d1829e0` | Opening-through-count integration test |
| `8b8a412` | `f0f1185` | Staging and stock branch documentation |
| `a3442c7` | `b8ca22a` | Fail-fast workspace CI commands |
| `a4d36f3` | `3ac1943` | Offline reconciliation benchmark |
| `13e13e8` | `8ddf161` | Offline read-role verification |
| `b40fb23` | `42e69da` | Historical stock-only verification |
| `f642061` | `c82ec43` | Reject unrecordable quantities |
| `0f44edb` | `cb5a6a4` | Offline search and pagination benchmark |
| `6f0f360` | `881a27b` | Opening import preview validation |

The release QA and migration commit `9d6a950` adds denial assertions, the migration tool
and its local tests, and the matching CI step. Use
`git log --reverse --oneline cd3670b..release/phase-2-stock` for the full
candidate commit list and `git diff --name-status cd3670b...release/phase-2-stock`
for its exact file manifest.

The feature-only Vercel branch rule `2ca8357`, staging signed-login gateway,
client IP diagnostic, staging rewrites and runtime configuration, disposable
Atlas tooling, monitoring experiments, credentials and local environment files
are excluded. The release keeps the baseline `render.yaml`,
`frontend/vercel.json` and `.env.example`. It carries no Phase 3 supplier
implementation, API registration, shared export or supplier tests.

## Permission checks

The stock request mutation routes gate approval/rejection and posting on the
corresponding permissions and the protected system approver role before lookup.
The request service also scopes lookup to permitted action types. Count routes
check the exact count permission and the same role gate. The system requires
separate count and adjustment approvers and restricts posting to the approver.
The opening-only Admin bootstrap exception applies under the existing
pre-operational-stock rule. Reconciliation requires
`inventory.reconciliation.read` and reads a snapshot.

### Live staging procedure awaiting approval

Use a verified staging URL and `ims_staging`, an existing restricted QA
Storekeeper, and a separate existing system Owner / Manager or Admin. Verify the
roles with `GET /api/v1/auth/me`. Record the deployed SHAs, fixture IDs, actor
roles, request IDs and responses with token and cookie values omitted. Have a
staging operator capture the relevant request/count status, stock ledger
state and related stock audit events before and after denied requests.

| Endpoint under `/api/v1/inventory` | Anonymous | Restricted QA account | Approved positive control |
| --- | --- | --- | --- |
| `POST /requests/:requestId/approve` and `/reject` | 401 | 403 | Approve a pending opening or adjustment as a separate system approver. Use a separate pending fixture for rejection. |
| `POST /requests/:requestId/post` | 401 | 403 | The approving account posts an approved fixture once and repeats the call to verify a single stock posting. |
| `POST /counts/:countId/approve` and `/reject` | 401 | 403 | Approve a pending count as a different system approver from the freezer and counter. Use a separate pending fixture for rejection. |
| `POST /counts/:countId/post` | 401 | 403 | The approving account posts once and verifies the count and resulting movements. |
| `GET /reconciliation` | 401 | 403 | Manager or Admin receives 200 and a reconciliation result. |

Supply a valid reason body for rejection. Use authorized disposable fixtures
in an approved staging window for executable mutation routes. Try the denial
checks with a valid fixture ID and a known-absent ID. Stop on an unexpected
response or state change. Existing authorized staging evidence can support
positive controls if it covers the same deployed revision and operation.
Obtain a scoped QA session through the normal sign-in flow and separate approval
for fixture creation, positive-control stock writes or deployment of a different
staging revision.

## Production index migration

Production startup sets Mongoose `autoIndex: false`. Verify these model
changes on the confirmed production Atlas replica set before serving Phase 2.

| Collection | Key in order | Index name and options |
| --- | --- | --- |
| `stock_counts` | `{ countNo: 1 }` | `countNo_1`, unique |
| `stock_counts` | `{ activeKey: 1 }` | `activeKey_1`, unique and sparse |
| `stock_counts` | `{ status: 1, createdAt: -1, _id: -1 }` | `status_1_createdAt_-1__id_-1` |
| `stock_counts` | `{ itemId: 1, locationId: 1, createdAt: -1 }` | `itemId_1_locationId_1_createdAt_-1` |
| `stock_movements` | `{ postedAt: 1, itemId: 1, locationId: 1 }` | `postedAt_1_itemId_1_locationId_1`, non-unique; review query plan and build capacity separately |

The unique active key enforces one in-progress count per item/location pair;
posted and rejected counts omit it. The unique count number enforces document
identity. The compound indexes support count lists. The movement date index
supports valuation reads and can follow after query-plan review. Existing
inventory indexes must still be verified, especially unique balance item/location,
movement number, action number, serial number, item SKU and location code, plus
the posting request and counter `_id` keys. Missing correctness indexes block
stock writes.

1. Verify Atlas project, cluster/SRV host, replica-set topology, effective
   database `ims`, scoped operator privileges, backup and restore access.
   Record the index catalog, compute/storage headroom and existing reconciliation.
   Use an operator with collection discovery, read and list-index access and
   bounded create-index rights for the apply step.
2. Run scoped read-only preflight with protected `MONGODB_URI`,
   `MONGODB_DB_NAME=ims` and `EXPECTED_PRODUCTION_ATLAS_HOST`.
   `node backend/scripts/migrate-stock-count-indexes.mjs --check` reports how
   many required indexes exist or are missing. If count records already exist,
   check that statuses and item/location links are valid, each active record has
   the correct pair key, terminal records omit it, and the count counter can
   generate the next unique number. The script checks index definitions,
   malformed key values and duplicates. It does not check workflow semantics.
   New optional item fields need no backfill. Keep existing stock actions and
   recorded FIFO amounts, and investigate any discrepancy before rollout.
3. Pause count writes, recheck target and preflight, and run
   `node backend/scripts/migrate-stock-count-indexes.mjs --apply` only under
   separate approval and with
   `STOCK_COUNT_INDEX_MIGRATION_APPROVED=apply-stock-counts-to-ims` in the
   protected operator environment. Monitor the build window and verify zero
   missing indexes with a second `--check` and a catalog review.
4. On incompatible options, invalid data, duplicates, insufficient capacity,
   permission errors or a failed index build, halt rollout. Record what already
   completed, keep those indexes and leave writes paused. Re-run `--check`
   after resolving the cause. Review any repair or index replacement separately.
   Index builds can compete with production workload and a unique build can fail
   if conflicting values exist at commit. [MongoDB index build behavior](https://www.mongodb.com/docs/manual/core/index-creation/)

## Deployment and rollback

1. Review and approve release branch submission, including whether a push would
   trigger a Preview. Run CI against the exact release SHA. Record the current
   production frontend/backend deployment IDs and the rollback operator.
2. Confirm actual Render and Vercel project settings. Arrange to hold Vercel
   production promotion while the new backend is pending. Treat merging as a
   potential deployment trigger until provider controls are verified. Confirm
   production index readiness and backup before approving the `dfstock` merge.
3. With separate deployment authorization, deploy the reviewed backend SHA
   first. Verify health and database connectivity. Deploy/promote the frontend
   from the same reviewed SHA. Check login identity, read-only stock lists,
   restricted-route responses and reconciliation. Production stock writes
   require a separate controlled-write decision.
4. If deployment fails before any new Phase 2 write, restore the recorded
   frontend and backend builds together and rerun health and reconciliation.
   Keep additive indexes. After Phase 2 writes, freeze affected actions and
   review old-code compatibility with counts, `OPENING_BATCH` actions and
   valuation before code rollback. Preserve movements, layers, record IDs and
   audit events. Use a forward fix if the prior version cannot safely handle
   post-release data. Restore a backup only under a separate recovery decision
   accounting for intervening valid transactions.

## Outstanding issues and approvals

The staging adjustment reused a human reference. The supported contract uses
the stock action's ID for posting idempotency, and the local regression checks
that repeated human text with distinct IDs produces distinct, traceable
transactions. Record whether to accept this behavior for release or require a
future uniqueness rule.

The production decision requires the recorded staging QA window and identities,
approval to submit the release branch, exact SHA CI, Atlas preflight and
migration approval, approved `dfstock` merge, coordinated provider deployment
and rollback authorization. Cloud-scale benchmarking, nightly reconciliation
alerts and the independent watchdog stay deferred.

## Local verification

Run on the candidate's code at `9d6a950` with Node 24.14.1 and a local MongoDB
8.2.6 binary. Backend test fixtures used disposable MongoDB.

| Command | Result |
| --- | --- |
| `npm test` | Passed, 3 shared + 126 backend + 84 frontend = 213 tests. |
| `npm run test:stock-index-migration -w backend` | Passed, 5 tests. |
| `npm run test:engine:coverage -w backend` | Passed, 126 backend tests and 391/428 FIFO lines (91.35%), including 90.90% for the engine service. |
| `npm run lint` | Passed. |
| `npm run build:shared` and `npm run typecheck --workspaces` | Passed. |
| `npm run format:check` | Passed. |
| `npm run build` | Passed. Vite warned that the main frontend chunk is 587.74 kB minified (163.66 kB gzip), above its 500 kB warning threshold. |
| `npm ci --include=dev --offline` and `npm ls --workspaces --depth=0` | Passed from the local npm cache. Used the installed MongoDB binary for tests and skipped its install-time download, which had stalled. |

Regression coverage includes FIFO costing, openings and bulk opening,
adjustments, transfers, reversals, counts, rollback, concurrent posting,
idempotency, valuation, permissions, reconciliation and the integrated
opening-to-count route workflow. The permissions suite exercises anonymous
401s and restricted-role 403s at the API, action-type scoping, custom-role
denials and Manager posting. Selected denial cases compare complete persisted
stock, request, count, counter and audit snapshots. The index exercise tests
read-only checks, idempotent apply on a disposable database, uniqueness and
sparse behavior, invalid keys, duplicates and incompatible existing indexes.

The existing stock worktree also passed 45 focused backend tests before the
release tests were extended. Local evidence leaves the live staging and
production data gates pending.
