# Branch scope reconciliation — 2026-12-14

## Focused recovery inventory

**22 December 2026 · 3.3G.** At entry the authoritative branch `work/stage-12-category-review` in `inventory-category-review` was clean at `6f19850`. Compared with the fetched draft PR #2 head `1fbbd6a`, 14 ahead and zero behind. The earlier 12 became 14 when the connected exercise and its record were added. 24 local branches, 11 worktrees, 10 remote branch tips and 50 unique local-only branch commits. None of the 17 protected checkpoint, archive and tooling tips was included.

| Class | Entry inventory | Disposition |
| --- | --- | --- |
| A · product | `45e9822` | Scoped line and order delivery progress, outstanding filter and operator presentation |
| B · controls | `22e7eb6`, `a75d132`, `5abc8e2`, `35a5e0f`, `a84d2c0` | Preserve characterization, compatibility, delegation and historical audit controls together with the later withdrawal fix |
| C · evidence | `9f5d8e6`, `82075fe`, `f396f15`, `ee2d1d0`, `1abb435`, `c02f45e`, `c3e00f0`, `6f19850` | Preserve supplier, PO, FIFO, connected exercise and decision history including unresolved observations |
| D · outside candidate | 36 local-only commits on other lines | Nine patch equivalents on the older reliability line, 22 earlier private development commits, four mixed integration commits and one historical staging record. Preserve originals. No blanket publication or branch cleanup |

The inherited 14 commits touch 54 files. Original red tests are retained as development history. Verify and publish only the corrected descendant. Review every added file, intermediate change, message and author before push. Never push the local namesake branch. [Publication evidence](development-journal.md#focused-security-and-publication-recovery) identifies the reviewed head and CI. Keep `dfstock` as the eventual consolidation target only after a fresh reconciliation, acceptance, verified isolation and explicit owner approval.

### Verified 18-commit fast-forward

GitHub confirmed all 18 commits on the review branch through [6ad1a44](https://github.com/NdunguPaul16/Inventory-Management-System/commit/6ad1a447e1ae290ca9529f64fc32b912726bb8cd). The complete change covers 66 files, 5,121 insertions and 410 deletions. One existing author identity, no merge commit or protected tip, no provider file changes. Review of intermediate changes and disclosure matches found only a fictional test email and a package version resembling an address. The 36 commits outside the candidate stayed local.

| Group | Published commits in order |
| --- | --- |
| Regression protection | [9f5d8e6](https://github.com/NdunguPaul16/Inventory-Management-System/commit/9f5d8e6c4d243a948968bcfd44d0a93d127e3755) · [22e7eb6](https://github.com/NdunguPaul16/Inventory-Management-System/commit/22e7eb6203c8e1ed44ec1e9af0eb29ea614b0f93) · [a75d132](https://github.com/NdunguPaul16/Inventory-Management-System/commit/a75d13226e9c120f9bffbc4d990aff4433451f0f) · [5abc8e2](https://github.com/NdunguPaul16/Inventory-Management-System/commit/5abc8e2db414c542faff95d9b8187cde633282c9) · [82075fe](https://github.com/NdunguPaul16/Inventory-Management-System/commit/82075fe0a0671060f609e8dd194fe01ca2bb844c) |
| Delegated administration and audit preservation | [35a5e0f](https://github.com/NdunguPaul16/Inventory-Management-System/commit/35a5e0f5db0cec01586ed44398bc1e04971243c5) · [f396f15](https://github.com/NdunguPaul16/Inventory-Management-System/commit/f396f1552fd88fb5564123931809809d4a30309e) · [a84d2c0](https://github.com/NdunguPaul16/Inventory-Management-System/commit/a84d2c094831aef1dbbad14ec94d4194510d6b29) · [ee2d1d0](https://github.com/NdunguPaul16/Inventory-Management-System/commit/ee2d1d0f57b527ff1f092e6dab38a888f7a06b65) |
| MVP, receiving visibility and connected acceptance | [1abb435](https://github.com/NdunguPaul16/Inventory-Management-System/commit/1abb43575bb00583d36a6d2e0c6ce8dbfe398183) · [45e9822](https://github.com/NdunguPaul16/Inventory-Management-System/commit/45e9822ff09d46ec5dd06509420debe7ceab5593) · [c02f45e](https://github.com/NdunguPaul16/Inventory-Management-System/commit/c02f45ee8c5ea2d282a0991e386f7b8e32218cf7) · [c3e00f0](https://github.com/NdunguPaul16/Inventory-Management-System/commit/c3e00f036974a7d63a3487431f03cd754649abb3) · [6f19850](https://github.com/NdunguPaul16/Inventory-Management-System/commit/6f19850fcb4a3976ad43ab224566fb868f6b96f4) |
| 3.3G verification and policy | [0026c61](https://github.com/NdunguPaul16/Inventory-Management-System/commit/0026c61d7f96fe3d77cf20db06d3cacd84beb70e) · [ba26fc8](https://github.com/NdunguPaul16/Inventory-Management-System/commit/ba26fc89979b33682e5eb3ce87628f3471f2cc09) · [8e600f4](https://github.com/NdunguPaul16/Inventory-Management-System/commit/8e600f44588e8becc06a3b720a176adf72ee479a) · [6ad1a44](https://github.com/NdunguPaul16/Inventory-Management-System/commit/6ad1a447e1ae290ca9529f64fc32b912726bb8cd) |

## 18 December 2026 — 12.4.5 selective operational checks

At `632b1d3` the published candidate included the base plus 126 commits. The 24 local branches, nine remote branches and 11 worktrees retained the previous boundaries. Three unrelated working directories had 21, one and seven changes. The older local branch sharing the remote candidate name still had 22 exclusive commits. Preserve it and use the exact clean review SHA.

- Reused the [watchdog](../backend/test/reconciliation-watchdog.test.ts) with a fake clock and transport. Rehearsed overlap suppression, timeout, failed delivery, stable retry key, missed start, escalation, discrepancy and clean recovery. Messages contain only the expected time and signal. Durable external scheduling, persistent acknowledgement across restarts, authenticated delivery, bounded retry/backoff, recipient deduplication and an independent delivery-failure alert remain gates. No hosted jobs or messages.
- Extended the existing [isolated benchmark](../backend/scripts/benchmark-stock-reconciliation.mjs). The authenticated synthetic replica reconciled 5,000 balances, 20,000 layers and 100,000 movements with zero differences in 1,903 ms. On 1,000 items, the existing case-insensitive name-or-SKU substring query examined 1,000 documents. An exact SKU used the existing index and examined one. An anchored case-sensitive prefix used it and examined ten for ten matches. This measures illustrative plans and reconciliation, not posting throughput or service capacity. Retain general search. Consider optional precise SKU entry for scanning before adding indexes.
- Leave provider-bound staging scripts, production credentials and unrelated infrastructure out. No scheduler, delivery integration, new database index, branch deletion, blanket merge or live benchmark. Recheck staged acceptance, rollback, CI and deployment isolation before a separately approved base integration.

## 18 December 2026 — Stage 12.4.4 branch review and build safety

Refreshed all 24 local branches, nine remote branches and 11 worktrees against published `ce00d6b`. The candidate contained the base and 117 additional commits. The older local branch with the remote candidate name had 22 exclusive commits and lacked 61 published commits. Three other worktrees retained 21, one and seven changed paths. Prior equivalence decisions remain in force. Exclusive ancestors alone do not establish missing business logic.

| Area reviewed | Disposition and next evidence |
| --- | --- |
| Build verification in Phase 2 security and staging | Recovered the separation check as [read-only tests](../tools/verify-release-build.test.mjs). Run `node --test tools/verify-release-build.test.mjs` after a normal build. Check required entries and known test, prototype and diagnostic markers across the three outputs. The old script built staging, inserted stale files and started a process. None of that is needed for this check. A marker scan cannot prove the absence of every possible secret or establish build provenance. Keep clean CI builds and disclosure review. |
| Scheduled reconciliation | Retain the existing read-only job and independent watchdog. The old runner's internal timers miss a process that never starts. Before activation agree on business timezone, cadence and service owner. Require an external expected-run record, overlap prevention and durable state. Distinguish exit 0, 2 and 1 as clean, discrepancy and execution failure. No scheduler enabled. |
| Delivery and security | Historical alert code couples staging configuration to an external mail provider. Leave it isolated. Approve recipients, sender and provider first. Prove timeout, retry, duplicate suppression and delivery failure separately using a fake transport. Send only aggregate status and use an independent missed-run alert. No credentials, gateway, client address diagnostic, messaging or hosting changes. |
| Performance and operational acceptance | Retain authenticated benchmark and read-role evidence. Do not import old target-specific loaders or seeds. Prior substring search examined the whole sample. Compare exact SKU and prefix plans to the current query on representative fictional data before changing search or indexes. Hosted acceptance, measured alert delivery, recovery ownership and rollback remain open. |

A future base merge needs a clean recheck of the latest candidate and provider triggers, approval of outstanding release gates and separate merge authorization. No historical branch merge or cleanup.

## 18 December 2026 — Selective monitoring recovery from 64f288f

The refreshed release candidate was 109 commits ahead of the base and missing no base commits. All 24 local and nine remote branch comparisons and 11 worktree states were checked. The private branch with the same destination name still held 22 exclusive commits and lacked 53 published commits. Three other checkouts retain the earlier 21, one and seven changed paths. Preserve them. Prior supplier, audit, stock-test, migration and nine equivalent reliability patch findings still apply.

Recovered only the independent decision function from the earlier Phase 2 security work. A scheduler can evaluate the deadline even when a job never starts. The historical implementation coupled thresholds to its deployment runner. The adapted helper takes explicit thresholds, validates timestamps and distinguishes a failed job from ledger differences. Missing and delayed runs are measured from schedule. A clean confirmed result can signal recovery once. The caller owns durable run identity, stored alert status and delivery. No external addresses, historical infrastructure, provider integrations, messages or scheduled tasks were added.

Do not enable monitoring until run state, alert ownership, thresholds, retention, tested delivery and hosted isolation are approved. Next measure representative SKU search plans and verify the remaining hosted gates. Keep the existing synthetic scan evidence. This helper changes neither the scan nor the stock engine. No historical merges or branch cleanup.

## 18 December 2026 — Selective recovery from the published 58ead8c baseline

Refreshed all branches without pruning. Compared 24 local branches, nine remote branches and 11 worktrees. Preserved the 17 other references. At this baseline the candidate contained 99 commits beyond the base and lacked no base commits. The private same-named branch had 22 exclusive commits and lacked 43 candidate commits. All nine extra reliability patches have equivalents by patch comparison. Never publish a private branch by name.

| Source | Decision and evidence |
| --- | --- |
| Earlier supplier, audit and setup branches | The existing supplier, audit and identity changes remain selected. Earlier supplier grants are present in the current role service and frontend permissions. Preserve the original working files. |
| Stock-count and release checkouts | Current tests cover admin self-approval, anonymous stock requests including existing versus missing IDs, and separate human adjustment references. CI already runs the index rehearsal. Retain earlier operational handovers privately. |
| Staging security | Preserve the gateway and provider diagnostics on their own branch. Recover the trusted address test intent through the regular login limiter. Equivalent mapped addresses share a budget. Invalid scoped identities fail closed. No trust list, ingress or environment setting changed. |
| Phase 2 security | Adapt the scan counts and elapsed time to the existing snapshot, scheduled job and isolated benchmark. Avoid the old staging target, email settings and alternative transaction path. Keep normal transaction retries. No additional data access from the HTTP API. |
| Operational and mixed histories | Preserve all originals. No machine profiles, database playgrounds, historical volume targets, unrelated deployment files or checkpoint ancestry are part of this increment. |

Next review scheduler heartbeat and missed-run detection independently of outbound notification delivery. Confirm scheduler ownership and authorized recipients before enabling external alerts. Validate real hosted timing and retention before setting thresholds. The release gates remain hosted acceptance, provider isolation, recovery and rollback evidence, then separate owner merge approval. No base update, cleanup or deployment.

## Purpose and limits

This review began as a Git/source reconciliation and has continued into selective local integration on the existing PR #2 candidate. No branch was merged, rebased, reset, deleted, or pushed. No configured application database was contacted and no migration was run. Automated checks use local tooling and a disposable MongoDB test server. Existing local edits in the root, Phase 2 release, and stock-count worktrees remain untouched.

The product boundary follows `AGENTS.md` and `product-and-learning-guidelines.md`: a React/Express/Mongoose/TypeScript business system with shared Zod contracts, RBAC, audit history and a FIFO ledger. Product work should solve small-business inventory/procurement needs. Hosting, security and backup work can support that product but must remain independently reviewable. Bakery-specific application code is not automatically Inventory functionality.

## Executive finding

The pushed draft PR #2 is product-aligned: it combines Phase 2 stock workflows with Phase 3.1 supplier management and release evidence. Its CI results were recorded as passing at its published head; staging acceptance, production readiness and merge remain unverified/open.

The candidate now includes audit history, authentication failure auditing, Redis-backed login throttling and production credential validation in its local-only history. The local MDB branch remains a mixed bundle; shared VPS operations and Bakery deployment assets stay outside the Inventory candidate. Commit `07f8b94` deleted audit tests/design/migration documents from its own tree, but the matching implementation, tests and design were preserved from published security branches and now pass in this candidate.

## Reconciliation matrix

| Area | Location and evidence | Candidate status | Classification and action |
|---|---|---|---|
| Core authentication, user/role administration, safe first-admin bootstrap | `dfstock` (`cd3670b`); `origin/dfstock` | Present in base of PR #2 | Published baseline. Preserve. |
| Phase 2 FIFO ledger, opening stock, adjustments, transfers, counts, balances, reconciliation and master-data screens | `release/phase-2-stock` (`44601d0`), an ancestor of the candidate; candidate diff includes inventory UI/API/tests | Present in PR #2 | Product-aligned. Code is integrated into candidate; release and operational acceptance remain separate. |
| Supplier CRUD/list/search/status/activity, contracts, backend permissions, audit writes and guarded index preparation | `feature/phase-3-suppliers` (`050cf7d`), also represented in candidate; candidate includes supplier module, UI, tests and docs | Present in PR #2 | Product-aligned. Automated checks are recorded as passing in the Dec 10 journal; staging/manual acceptance remains open. Do not copy duplicate root-checkout supplier files over the candidate. |
| Supplier-index migration checks | Candidate includes `migrate-supplier-indexes` and tests | Present | Keep the dry-run/target guard. No staging or production migration is evidenced. |
| Searchable audit-history API, redaction/serialization, permission checks, frontend history page and UI tests | `feature/audit-history` and `staging/security-audit`; selectively cherry-picked | Present locally on PR #2 candidate in `a596558` and related audit commits; publication pending | Integrated with supplier routes/navigation preserved; full backend/frontend suites now pass after redaction corrections. |
| Audit-history service and API tests | Matching implementation, tests and docs carried together from `staging/security-audit` | Present locally; full backend/frontend suites pass | Commit `07f8b94` deletion was not treated as replacement. Keep code/tests/doc history paired. |
| Authentication failure auditing and safe error behavior | `security/auth-rate-limit` / `staging/security-audit`, selectively cherry-picked | Present locally in `0dbfc54`; publication pending | Legitimate security work. Failure records omit account identifiers and secrets; verification included in auth/audit suite. |
| Login throttling by account and IP; HMAC-derived counter keys; fail-closed behavior | `security/auth-rate-limit`, selectively cherry-picked | Present locally in `bfa8f67`, with tests; publication pending | Legitimate auth protection. No staging-only login UI/diagnostics imported. |
| Shared Redis-backed atomic limiter | `redis-rate-limit-store.ts`; selectively cherry-picked | Present locally; production requires a provisioned authenticated Redis URL and tested fail-closed behavior | Legitimate multi-instance protection. Keep deployment secrets provider-specific; no in-memory production fallback. |
| MongoDB authenticated-URI enforcement and production environment validation | Minimal validator/tests carried from `07f8b94` without mixed infrastructure | Committed and verified in `a283376` | Automated checks pass. Verify actual provider credential formats before promotion. |
| Staging login gateway, client-IP diagnostic, staging isolation/build guards and preview routing | `staging/security-audit` (`3c572f3`) and its ancestors | Absent from candidate | Temporary staging-only tooling. Keep isolated; do not ship diagnostic UI into production. Preserve build-artifact safety gates if required by staging. |
| Phase 2 security/acceptance work | `integration/phase-2-security` (`0c76eeb`); 50 branch-only commits by ancestry versus candidate, although much of the Phase 2 source overlaps | Candidate has equivalent core stock workflows, but not all branch files | Do not merge wholesale. Compare `reconciliation-alert`, `reconciliation-runner/watchdog`, staging isolation, launch-volume harness and read-role verification individually. Operational monitoring may be a valid separate Phase 2 ops change; staging-only controls stay isolated. |
| Stock-count index migration and additional stock-count test/workflow edits | `phase-2/stock-counts` has 25 branch-only commits by ancestry versus candidate; dirty worktree includes CI/package/test edits and migration files. `release/phase-2-stock` worktree has a modified release doc. | Candidate already has the migration, test command, CI step and Admin self-approval/source-reference regression tests. The dirty migration/test copies differ but repeat the same checks; dirty anonymous auth test is covered by candidate parameterized route tests. | Do not duplicate the migration or tests. Candidate copies include additional target guard assertions. Carry only the new factual Phase 2 status: the 27 Nov QA window expired with 0/40 calls; current live permissions remain blocked pending a newly approved window. Preserve the detailed release-worktree runbook locally; redact provider/deployment identifiers before any public publication. |
| Dependency remediation | `security/phase-3-dependency-remediation` through `e28fce8`; candidate stabilization history | Present in candidate history | Product-supporting security work. Preserve evidence; verify current lockfile audit results before release. |
| MongoDB/VPS, Caddy, monitoring, backup and restore stack | MDB branch and untracked root `deploy/`, plus infrastructure docs | Not in PR #2 | Shared operational infrastructure proposal. Keep outside the Inventory feature change set until target, ownership, credentials, restore target, retention and rollback are accepted. Do not discard. |
| Bakery API/web images and Bakery runtime/database settings | MDB branch `deploy/vps/docker/bakery-*`, Bakery env examples and Compose services | Not in PR #2 | Separate application deployment. Outside the current Inventory increment; retain in an independently reviewable Bakery/shared-hosting package if that scope is confirmed. |
| Nexora host provisioning and cross-business infrastructure journal | MDB branch and root untracked docs | Not in PR #2 | Parent-company/operations scope, not Inventory business functionality. Preserve separately. |
| MongoDB playground scripts and `.worktrees/` | Untracked root checkout | Not published | Local scratch/checkout artifacts, not product functionality. Review scripts before use and exclude linked worktree contents from feature commits. |

## Branch and worktree ownership

| Branch/worktree | What it owns | State / boundary |
|---|---|---|
| `dfstock` / `origin/dfstock` | Published base, authentication/admin core | Published baseline. |
| `integration/phase-3.1-release-candidate` / PR #2 | Phase 2 + supplier integration, dependency and release evidence | Eleven local commits ahead of the published PR head: three focused docs commits, six selectively cherry-picked audit/auth commits, and two focused corrective commits. No merge or push. |
| `release/phase-2-stock` | Phase 2 candidate and release gates | Ancestor of PR candidate; worktree has a local modified release document. Preserve it. |
| `phase-2/stock-counts` | Stock-count work and follow-up fixes | Worktree has modified CI/package/tests plus new migration files/docs. Preserve as a distinct Phase 2 change set. |
| `integration/phase-2-security` | Phase 2 staging/security handover | Local docs-only commit ahead of remote; do not merge wholesale. |
| `feature/phase-3-suppliers` / `integration/phase-3-suppliers-candidate` | Supplier implementation on Phase 2 base | Same feature history represented in PR #2. Treat duplicate module copies as alternate worktree content, not independent functionality. |
| `feature/audit-history` and `security/auth-rate-limit` | Audit UI/API and login security changes | Published on staging/security refs but not PR #2. Keep separate pending compatibility review. |
| `staging/security-audit` | Permanent security work plus protected staging-only gateway/diagnostics | Published staging branch with a dirty root checkout. Preserve all local changes; selectively port permanent components only. |
| `integration/mdb-8.3-security` | Production env validation, rate-limit follow-up, VPS deployment and MDB docs | Local-only mixed branch; do not merge wholesale. Split by ownership and validate security changes. |
| `security/phase-3-dependency-remediation` | Dependency updates and Phase 3.1 stabilization | Relevant changes are represented in candidate history. |
| Other setup/layout/admin/security-preview branches | Historical scaffolding or published precursor branches | No batch merge recommended. Inspect only if a missing file or dependency is found in a targeted integration. |

The ancestry counts are not a measure of unique functionality: `release/phase-2-stock` is an ancestor of the candidate, while `integration/phase-2-security` and `phase-2/stock-counts` have divergent histories with substantial duplicate Phase 2 source. `feature/audit-history` has 5 branch-only commits; `security/auth-rate-limit` has 6; `security/preview-withdrawal-test-20261118` has 14; MDB has 4. `fix/phase-1-2-priority-issues`, `fix/vercel-rewrite`, `fix/admin-bootstrap`, `refactor/frontend-backend-layout`, `phase-0/setup`, `security/phase-3-dependency-remediation` and the structural checkpoint are ancestors of the candidate or have no additional candidate-bound work identified in this review. `integration/phase-3-suppliers-candidate` is an earlier supplier candidate. Review the actual path diffs, not these commit counts, before carrying changes.

### Local commit publication audit

At the final checkpoint, **41 commits are reachable locally but not from any remote branch**: 11 commits on the PR #2 candidate, four on `integration/mdb-8.3-security`, one documentation-only Phase 2 security handover commit (`0c76eeb`), and 25 older agent checkpoint commits under `refs/agents/.../checkpoints/turn/*`. The 11 candidate commits comprise four documentation commits, six selectively cherry-picked audit/auth commits whose original patches are published elsewhere, and one focused security correction. The 25 checkpoint snapshots date from Nov 4–6 and include the initial scaffold, workspace restructuring, authentication/admin screens and tests, and deployment/readme corrections. Do not delete these refs; their checkpoint-only content still needs a separate review.

Audit-history and rate-limit changes were already published on separate staging/security refs and are now selectively present in the local candidate history. At final checkpoint the candidate is eleven commits ahead of the PR #2 remote head. All candidate source/docs changes in this reconciliation are committed locally; publication remains pending explicit approval.

The root checkout is on `staging/security-audit` and has modified app/RBAC/export files, untracked supplier files, staging utilities, deployment/docs and Mongo playground scripts. The Phase 2 release and stock-count worktrees are dirty too. These changes were not staged or modified by this reconciliation.

## Security work, individually

| Improvement | Design/evidence observed | Decision |
|---|---|---|
| Login rate limiting | Memory store is for development/test; HMAC-derived account/IP keys; per-IP minute/hour and per-account 15-minute limits; rejects before password verification; generic 429/`Retry-After`; 503 when shared limiter is unavailable. | Keep. Review thresholds and trusted-proxy rules against the candidate deployment chain. |
| Redis-backed counters | Lua checks all buckets before incrementing, giving concurrent requests one atomic decision. Reconnect uses capped delay; production must fail closed. | Keep. Verify live staging outage/recovery and proxy behavior before production. |
| Authentication failure audit | Failure events avoid disclosing account existence; the security branch has auth tests and review docs. | Keep, then align event names, snapshots and redaction with the audit-history model. |
| Audit-history enhancement | Read-only API/UI, permissions, stable cursor pagination and redaction are implemented on audit branch. | Keep as a separate feature slice with implementation and tests together. |
| Audit tests | MDB `07f8b94` deletes two files. Implementation/tests/docs remain on staging/audit branches, but not in MDB or candidate. No replacement in the MDB tree is verified. | Preserve original coverage. Port tests only with matched implementation and verify them there. |
| MongoDB credential enforcement | MDB schema requires parseable production MongoDB URI with user/password, rejects placeholder credentials, and adds environment tests. | Keep after checking supported URI forms, encoded credentials, replica-set settings and all deployment targets. No live DB check was done. |
| Environment validation | MDB adds production requirements for Redis and distinct non-placeholder JWT secrets; tests were added in that branch. | Keep; prove missing/invalid secrets block startup without logging values. |
| Production configuration | Candidate Render blueprint does not declare Redis. Staging blueprint does declare `AUTH_RATE_LIMIT_REDIS_URL`. MDB removes those Render entries while its env schema requires Redis. VPS examples provide Mongo/Redis secret placeholders and Compose includes both services. | Resolve before enabling the limiter on candidate. Render needs an authenticated private Redis URL as a secret; VPS must inject an authenticated URL to its private Redis service. Never reuse endpoints across providers/environments. |

### Audit-test deletion finding

`07f8b94` removes `backend/test/audit-history.test.ts`, `backend/test/audit-index.test.ts`, `docs/audit-history-design.md` and `docs/audit-history-index-migration.md` (504 deleted lines). The MDB tree has no searchable audit read service/UI or replacement suite. Equivalent implementation/tests exist on `staging/security-audit` and `feature/audit-history`, not in MDB. This is a branch-boundary mismatch, not evidence the tests are obsolete. Preserve the audit branch and documents. Integrate and revise them only alongside the exact matching implementation; do not claim replacement until its suite passes.

## Phase 1 master data needed before Phase 3.2 purchase orders

The roadmap/specification show meaningful Phase 1 work outstanding. Items and locations, unit-conversion definitions and replenishment fields have local implementations; the candidate includes them. Broader item/category/unit/currency/tax/customer/payment data is incomplete or not staging-accepted.

**Hard prerequisites for the planned multi-currency PO slice:**

1. Active item records with stable identity, type, base unit and validated purchase-unit conversion; PO lines snapshot the selected unit and conversion.
2. Active supplier record and a rule for supplier-specific currency/lead time where supplied.
3. Receiving location/warehouse selection tied to the location master.
4. Currency catalog with KES as base and an explicit source/effective-date/rate representation. Snapshot the approved rate on the issued PO; never recalculate historical documents using today's rate.
5. Document numbering and approval role/rule for PO issue/approval. Draft and issued/approved documents need distinct permissions and immutability.

**Useful but not blockers for the first PO slice:** item categories and full hierarchical category management, customer groups, payment methods and selling price lists. Tax categories/KRA mappings become required before tax-bearing supplier invoices/eTIMS workflows, not necessarily for creating an untaxed PO. Confirm exact tax behavior before the invoice increment.

Do not start Phase 3.2 in this reconciliation. Close Phase 1 data prerequisites, define line/rate snapshots and approval behavior, and complete supplier and Phase 2 acceptance first.

## Test coverage assessment

| Area | Existing coverage observed | Recorded verification | Remaining gap |
|---|---|---|---|
| Phase 2 inventory/FIFO | Backend engine, opening stock, approvals, transfers, counts, valuation, master data and reconciliation tests; frontend workflow tests; stock-count/supplier index migration test scripts | Phase 2 release notes record a local 205-test suite at an earlier checkpoint. Candidate CI was recorded passing in runs #23/#24 at `3ddac46`; supplier journal separately records 223 full-workspace tests and lint/typecheck/build passing on its feature checkpoint. These are historical results, not reruns here. | Confirm exact counts and passing checks on current PR head; current dirty stock-count changes have not been verified. No staging workflow, volume database, alert, or restore proof is supplied by unit tests. |
| Supplier lifecycle | Backend and frontend API/workflow tests plus index migration tests and doctor coverage | Full candidate workspace: shared 3/3, backend 165/165, frontend 93/93; supplier-index migration 5/5; lint/typecheck/build pass. | Manual staging acceptance remains open for role-specific lifecycle workflows and supplier activity; no staging DB was used. |
| Audit history | API tests cover permissions, filters, UTC boundaries, pagination, redaction, legacy migration and audit-on-read; frontend test exists | Integrated candidate full suite passes: backend 165/165, frontend 93/93. | No live trusted-proxy or staging performance review; production index creation remains a separate gated operation. |
| Login limiter / Redis | Tests cover shared IP/account budgets, concurrency, denied-request auditing, malformed requests and fail-closed behavior | Integrated candidate full suite passes; focused auth/security subset passed 32/32 across audit/supplier/env/limiter suites. | No live Redis outage/recovery, provider connectivity or proxy forwarding verification. Configure per-target secrets and trusted proxy in staging first. |
| MongoDB production env validation | `backend/test/env.test.ts`; checks selectively carried from `07f8b94` | Included in full backend suite (165/165) and focused security subset (32/32). | No live provider credentials/DB connection was used; check Render/VPS URI formats in isolated staging. |
| Staging-only identity diagnostics | backend/frontend diagnostic tests and protected-build checks on staging branch | Exists as staging-specific coverage. | Prove diagnostic code cannot enter production artifacts; do not merge the temporary UI into business screens. |
| Backup, restore and release operations | Shell smoke test and written acceptance steps exist in docs | Earlier notes record a synthetic local dump/restore round trip. | No scheduled/offsite backup proof, real backup account validation, restore to a separate recovery host, alert delivery or rollback rehearsal. |

Current candidate verification results are recorded in the development journal and release handover. Database-backed tests use only the isolated `mongodb-memory-server`; no configured application database or migration was used. Historical staging/CI results remain historical evidence and are not a substitute for live acceptance.

## Operational and release gates still open

- Local candidate automated checks pass at this worktree state; GitHub CI has not run against these unpublished commits. Check CI at the exact pushed head before release.
- Manual staging acceptance remains required for supplier lifecycle, master data, FIFO flows, authorization, audit history and trusted-proxy chain.
- Supplier and stock-count index migrations require target review, duplicate/index preflight and approval. No staging/production apply occurred here.
- Verify least-privilege app, backup and migration accounts; authenticated MongoDB; replica-set transactions; Redis fail-closed recovery; secret rotation and log redaction.
- Verify scheduled backup, off-site retention, monitoring/alert delivery and restore to a separate recovery target. A synthetic local backup smoke test does not prove operational recovery.
- Record Vercel preview API target, Render/VPS target, env-key inventory, DNS/TLS/proxy behavior, production branch and deployment trigger. Keep staging and production isolated.
- Write and rehearse rollback for application image, database/index changes, Redis configuration and secrets. Never roll back by corrupting or rewriting posted FIFO movements.
- Release readiness requires owner acceptance, evidence, rollback and operational gates.

## Recommended integration sequence and proposed commit boundaries

1. **Reconciliation docs** - committed locally in `b8b1527` and `66074f2`; no push.
2. **Phase 2 stock-count carry-forward** - reviewed against candidate; duplicate migration/test implementation was not copied. Retain source worktree and only carry verified deltas.
3. **Audit-history feature** - selectively integrated in `cd97244`, `35a656f`, `a596558`; supplier redaction correction committed in `a283376`.
4. **Authentication hardening** - selectively integrated in `cf3ad11`, `0dbfc54`, `bfa8f67`; production credential checks and tests committed in `a283376`. Excluded staging diagnostic UI.
5. **Deployment-target config** — provider-specific secrets and Redis service in a separate operations change. Keep Render/VPS values isolated; do not promote without accepted architecture and restore/rollback evidence.
6. **Bakery/Nexora package** — keep Bakery app images/runtime and parent-company provisioning outside Inventory feature PR. If deliberately shared, give it separate ownership and release approval.
7. **Phase 3.2** — only after supplier staging acceptance, Phase 2 release gates and Phase 1 PO prerequisites close.

No publication occurred. The existing draft PR #2 is the only proposed Inventory publication target. Review the eleven local commits and retain all isolated staging/MDB worktrees before updating its source branch.
