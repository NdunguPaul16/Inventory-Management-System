# Stage 12 product review and verification

16 December 2026. The owner described the screens visited on the original build. This assessment uses those observations and the implementation. No identifying screenshot was copied or published. The candidate retains the navy shell, white content panels, existing forms, API and permission contracts.

## Stage 12.4 and 12.5 changes

| Original problem | Solution and implementation | Before and after verification | Lesson |
| --- | --- | --- | --- |
| Inconsistent product naming and technical paths in the shell | Use Inventory inc in the document title, login and navigation. Resolve page names from the existing catalogue. | Compare `index.html`, `LoginPage` and `AppLayout`. The login and shell use the same identity. | Keep user-facing labels independent of URL structure. |
| A long menu competes with daily tasks | Group the current user's links under real collapse buttons in `AppLayout`. | `layout.test` checks Enter, Space, expansion state and link visibility. Users can fold the inventory group without leaving the page. | Native buttons support keyboards without custom key handling. |
| Future modules look ready | Filter `navigation.ts` to delivered links while retaining guarded placeholder URLs. | Menu tests cover the list and a direct unfinished link. Categories and orders no longer invite work that cannot be saved. | Keep old bookmarks understandable and check access independently. |
| Overview formerly presented a future reporting module | `OverviewPage` offers task shortcuts and conditional stock setup guidance. | A supplier reader gets a direct supplier link without stock prompts or business data requests. No invented totals. | One useful next action can help more than a dashboard of counters. |
| A blank list left users guessing | Use `CatalogEmpty` for suppliers, items and locations. Offer creation guidance only to authorized users and a clear action on a filtered miss. | Supplier tests cover filtered and unfiltered results. A failed search can be cleared in one action. | Distinguish an empty catalogue from an empty search. |
| Separate search controls, confusing supplier paging and abstract conversion factors | Reuse `CatalogSearch`, keep a supplier cursor stack and preview the entered unit equivalence in `MasterDataPage`. | Supplier and master-data tests cover previous-page navigation and readable units. The existing conversion contract still controls validation. | Explain the quantity direction before saving. Do not change historical math. |
| Long stock lists can lead to selection errors | Retain the existing server-backed `StockReferenceSelect` for item and location lookups. No second selector or new download of the catalogue. | Existing stock form tests exercise the selection path. Large-list usability still needs observation. | Reuse a working search before creating another component. |
| Raw grants were difficult to interpret | Use shared role labels beside exact codes in `RolesPage` and `RoleForm`. Surface existing item and location actions in the selector. | Admin tests cover readable checkbox names and existing grants. No grants or role seed changed. | The person assigning access needs both intent and a precise reference. |
| Audit actions required knowledge of internal names | `AuditHistoryPage` adds suggestions and labels with codes, retaining unknown actions. | Audit tests check readable events and filter requests. Stored events remain unchanged. | A friendly label must preserve traceability. |
| A UTC calendar day could omit early Nairobi activity | Translate the local date to inclusive UTC query bounds. Redisplay bookmarked dates in Nairobi. | Frontend request and backend boundary tests cover the year transition and adjacent events. | Translate once. Time zone display and database comparison solve different problems. |
| Mobile navigation could expose hidden controls to a keyboard | Hide the closed drawer, move focus on open, make background content inert, support Escape and return focus on dismissal. | Layout tests exercise the drawer. Verify actual devices and assistive technologies before claiming accessibility acceptance. | Width alone cannot establish keyboard usability. |
| Every visit loaded feature pages upfront | `routes.tsx` and `LazyPages.tsx` defer feature modules through React lazy imports and a loading fallback. | Compare Vite production entry files below. Feature code still loads on first use. | Entry size is measurable. Network latency and task time require separate observation. |
| A single administrator could disable or demote the only active administrator | Reject that update in the user service with HTTP 409. Preserve the user and audit records on rejection. | Direct auth tests check demotion, disable, an inactive alternative and a valid replacement. | Protect access on the server. Separate concurrent administrator updates still require a shared serialization strategy. |

## Priorities after this review

**Essential before expanding access.** Keep administrator changes sequential. Approve and verify a concurrency design before relying on last-administrator protection with multiple administrators. Test role restrictions by direct requests. Complete the [owner and operating checklist](stage-11-operational-acceptance.md) in isolation. Resolve the [purchasing prerequisites](procurement-readiness.md) before any order implementation.

**Recommended for the next walkthrough.** Ask a first-time operator to find a supplier, correct a failed search, explain a unit equivalence, inspect an event spanning midnight and return to the previous supplier page. Use keyboard-only operation and a phone at high zoom. Check for visible focus, retained filters, readable validation and horizontal overflow. Record issues without recording customer data.

**Future decisions.** Consider persistent menu preferences, broader catalogue consolidation, end-to-end latency budgets and analytics only with evidence from users. Keep advanced reporting in Phase 9. No new paid services or runtime packages are required for these interface changes.

## Automated evidence for the candidate

The verification target is the application tree through `61ab408`. Only documentation follows it. Use the [Windows setup guide](local-development.md) for the disposable prerequisites. The browser runner was provisioned separately. No operator credentials, real customer records or production systems were needed.

| Check | Observed result |
| --- | --- |
| `npm.cmd run doctor` | Exit 0 for offline development. The generic runtime environment was intentionally absent. A live operator check is still required before use. |
| `npm.cmd test` | 272 passed in 36 files. Shared 3, backend 173, frontend 96. Repeated after moving the lazy exports. |
| `node --test tools/doctor.test.mjs` | 4 passed. |
| Backend `test:supplier-index-migration` and `test:stock-index-migration` | 5 each passed in isolated fixtures. No shared migrations. |
| `npm.cmd run test:recovery` | 1 passed. Fictional supplier, audit and FIFO records survived the round trip. |
| Windows local scripts with one test file at a time | 20 passed, none skipped. Includes profile rejection, administrator prompts and lifecycle, duplicate prevention, encrypted backup, isolated authenticated restore, initialization and unchanged repeat. Two API processes preserved shared rate limits and recovered after interruption. |
| Edge browser inside the Windows workflow | Passed at 1366 × 768 and emulated touch 390 × 844. Login, Overview, collapse, mobile Escape, supplier shortcut, refresh, search, width checks and logout. This covers selected paths only. |
| Direct API checks | A restricted reader received 403 for users and suppliers. After deactivation the session received 401. Duplicate normalized supplier PIN returned 409. The authorized user edited, searched, deactivated and reactivated a supplier. Four activity entries and audit history were checked for sensitive fields. |
| Type checking, zero-warning lint, format check, production build | Passed after splitting the lazy page exports out of the route configuration. The first lint attempt failed with 12 warnings. No lint suppression or test relaxation. |
| Entry JavaScript size | 613.51 to 484.53 kB, down 21.0%. Gzip 169.46 to 147.91 kB, down 12.7%. These are Vite build sizes, excluding deferred chunks. |
| `npm.cmd audit` and `npm.cmd audit --omit=dev` | Both returned zero known vulnerabilities at review time. This does not establish that every code path is secure. |

Total of 307 distinct passing tests. Focused runs, browser scenarios and repeat runs are included once. Disposable database setup used MongoDB 9.0.9 with automatic downloads disabled. The engineering checks do not revalidate the persistent database or replace hosted CI. For an occasional setup timeout, keep database-heavy rehearsals sequential, record the failing phase and reproduce in isolation before changing test behavior.

## Publication boundary

The reviewed public parent is `62498400c108acf468b7095f8dd6e271618423f7`. Across the original local changes, 20 of 42 paths match exactly. Fourteen other technical paths address operator isolation, startup protection, administrator behavior and coverage. Eight documentation paths carry revised evidence and guidance. The candidate also adds the product review, prerequisite assessment, profile verifier, UI code and tests. Original private working notes remain available locally.

The outgoing review covered commit messages, paths and added lines, including intermediate revisions. It found no retained private profile values, service identifiers, real login data, account screenshots, unrelated applications, backup archives or deployment file changes. Reviewed matches included fictional accounts, generated test credentials, loopback targets, dependency integrity values, binary checksums and public pins for profile and definition checks. Pattern checks reduce risk but cannot prove the absence of every secret. Prior public content and existing author attribution remain in Git history. Keep the private line separate. After explicit approval, recheck the exact draft head and deployment bindings, publish only the reviewed tip by fast-forward to the existing PR branch, verify the remote SHA and monitor both CI runs. Stop for any divergence. No automatic merge or release.
