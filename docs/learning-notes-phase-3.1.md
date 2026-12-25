# Phase 3.1 learning notes

## 21 December 2026 — 3.3 · Why one box can cost exactly KES 100

A supplier sends three pieces for KES 100. Counting each at KES 33.33 loses a cent. First calculate how much value belongs to everything received so far. The cumulative targets are 3,333, 6,667 and 10,000 cents. Subtract the previous target to get 3,333, 3,334 and 3,333 cents. One delivery of all three keeps one physical lot worth 10,000 cents. When stock leaves, the same idea allocates costs from the lot. Older layers still use the prior method.

In Excel, try `=D7*E7`, `=B7-C7-F7` and `=ROUND(H7*(C7+F7)/B7,0)-I7` in F, G and J. Compare with the recorded columns. A workbook models a change. The authorized server owns the actual posting.

Two windows can show 48 pieces still due. A unique delivery note stops the same slip twice. A version check stops two different slips from both taking those 48 pieces. A transaction makes a late serial conflict roll back the earlier line. A verified person identifier catches a maker signing in with a different account. Reconciliation compares the order, movements, layers and balances even after the goods have been issued. Each control solves a different problem.

## 21 December 2026 — 3.2H.5 · What a buyer agreed and what arrived

An approved order for three boxes of 24 is a commitment for 72 pieces. The shelves stay unchanged. A person counting one box prepares a receipt. Only independent posting adds 24 pieces and leaves 48 outstanding. If the supplier later sells boxes of 30, the original factor still explains this delivery.

A lost network response can cause a user to click twice. A request ID lets the server recognize an identical retry. A second person may type the same delivery note with a new request ID. A separate supplier-reference check catches that duplicate. Two different deliveries can still exceed the remaining order, so they must compete for the same outstanding quantity.

In Excel, changing the purchase quantity recalculates the copy. The recorded amount stays beside it for comparison. The database keeps the independently approved terms. This is why the acceptance exercise checked real recalculation as well as formula text.

For three pieces costing KES 100, cumulative targets of 33.33, 66.67 and 100.00 give increments of 33.33, 33.34 and 33.33. Always compare against the original amount. Saving a rate of 33.33 on its own loses a cent. [The proposed receiving tests](phase-3-procurement.md) must follow that cent through issues, transfers and reversals too.

## 21 December 2026 — 3.2H.4, a person can have more than one login

The person who prepared an order still prepared it after replacing their login. An independent verifier privately checks who owns each account. The server compares opaque person references across the order history. It cannot determine real-world identity by comparing names or passwords.

A **version** identifies the decision someone reviewed. A separate counter forces simultaneous database writers to resolve the order of their changes. If withdrawal commits first, approval must recheck current authority. If approval committed first, withdrawal still blocks all later decisions. Neither outcome removes order history.

An access request can change while the policy version stays the same. Refresh both lists. A page reload can also rotate a login session. That is useful for browsing, but only a fresh sign-in followed by independent verification authorizes a sensitive change. The tests exercise the boundary using simulated external proof.

Standard and Compact organize people. The same buyer prepares an order on the same page under either configuration. Keeping authorization at the server lets the business workflow stay simple.

## 21 December 2026 — 3.2H.3R — Count people as well as accounts

Imagine Sam edits an order, changes job and gets a new login. The new account number differs, but Sam still edited the order. A safe reviewer check follows the earlier account back to the person. If ownership is unknown, the decision must wait. The [disposable proof](../backend/test/compact-access.test.ts) exercises both cases.

Compact saves one ongoing person only because requesting access is a proposal. The requester's usual administrator login cannot grant it. An independent reviewer must check the request. Giving two people permission to appoint each other would make a circle. The same risk exists across a longer chain. Pre-verified, fixed responsibilities prevent those invitations.

A transaction gives competing changes a consistent order. A completed approval remains evidence if withdrawal follows. If withdrawal wins, a later approval fails. A test that accepts either outcome must still check that the audit, order state and future denials agree. The [decision paper](purchasing-authorization-design.md) explains which real-world questions a test cannot resolve.

## 21 December 2026 — 3.2H.3 — Why a fresh sign-in matters

A role describes what a person could do. Enrollment says where they may do it, who requested it and who checked it. A session proves which sign-in they are using. For example, a Buyer may have a draft permission while the warehouse request is pending. The server still denies the order list. Approval ends old sessions so an earlier login cannot inherit the new authority.

Suppose two reviewers open request version 1. One approves it, creating version 2. The other still has version 1, so the server asks them to refresh. This is optimistic concurrency control. A separate transaction check handles a withdrawal racing an order change. The competing operations must resolve in a consistent order. In a regression test the audit write fails deliberately. The request stays pending. This is why the permission and its evidence belong in the same transaction.

The browser hides unavailable choices. The API tests deliberately skip navigation and call protected endpoints directly. Those tests show why hiding a button alone cannot enforce access. Human independence still needs private verification by the business.

## 21 December 2026 — Reading the three maintenance results

An exit code only makes sense alongside its command. Here, PLAN and 2 meant that the original catalogue was healthy and the optional storage was absent. PASS and 0 from initialization confirmed a verified change. PASS and 0 from the runtime check confirmed that Inventory could still start and stop safely.

The new collections are empty. The order menu still checks the signed-in person's current permission, approved enrollment and warehouse scope. A successful database upgrade therefore gives no one permission to approve a purchase.

## 21 December 2026 — Why a restored copy matters

A checksum tells us whether the bytes we read match the bytes we saved. Opening the encrypted file and restoring it on a separate database also tests whether we can use those bytes. Comparing each record and index catches an incomplete dump. Rehearsing the same operation there lets us discover a faulty definition before it reaches the source.

MongoDB creates a primary index with each new collection. Three new collections and six explicit indexes therefore increase the total by nine. A transaction commits the group together. If a connection fails during commit, the application may lose the reply even when the server committed successfully. Check the database privately before deciding what to do next.

## 20 December 2026 — Why approval and stock are separate

An order for two boxes of 24 means the supplier is being asked for 48 pieces. It cannot prove that a delivery arrived. Reserving a document number and saving its audit together prevents an audit failure from leaving a numbered order behind. An old approval screen cannot approve new terms because every command checks the version it displayed. A retry key answers a different question, whether the same save already succeeded.

Compare the calculated and recorded columns in the [purchase order review](purchase-order-review.md). A what-if change in Excel can show a different cost without changing the supplier agreement or stock.

## 20 December 2026 — 12.4.6, follow the goods and the money

In [the three-box example](stage-12-owner-walkthrough.md), 72 pieces were agreed. After one delivery, 24 have been counted but none has been posted yet. That distinction prevents someone from selling stock simply because an order was approved. When the receipt is independently verified, the example shows a first cost of 480.00 and a remainder of 960.00. Together they equal 1,440.00. A separate example tax amount explains the different supplier total.

An overlap between today's permissions and yesterday's work is easy to miss. Someone can become a reviewer after making the original request. Today’s role tells us what they may generally do. The immutable participant list tells us whether they may do it for this particular request. The [HTTP rehearsal](../backend/test/purchase-authority.test.ts) checks both ideas using fictional assignments.

## 18 December 2026 — Why a pack setting can be safe on a stocked item

Stock is counted in the base unit. Choosing a box for the next purchase changes a preference. Changing how many pieces a recorded box meant could reinterpret history. The UI separates those actions. The server compares the version you opened with the version it can now save. A conflict means reopen the latest copy. A transaction also prevents half a change if audit writing fails.

Three equal pieces cannot each cost an identical whole number of cents and total 10000 cents. Assign the difference between consecutive cumulative targets, 3333, 6667 and 10000. That gives 3333, 3334 and 3333. [FIFO tests](../backend/test/engine.test.ts) follow those amounts through stock. They deliberately stop before a single combined receipt that cannot carry this exact value.

Role permissions accumulate. A buyer who also has an approver role still has a conflict. A separate reviewed assignment and a current conflict check answer two different questions. Similarly, an alert can be sent without being acknowledged. The monitor rehearsal retries with a stable key so a future recipient can suppress duplicates.

## 18 December 2026 — A cent, a second signature and a retry

**Keep a running target.** A carton costing KSh 100 contains three pieces. After one piece the rounded share is 3,333 cents. After two pieces the target is 6,667 cents. Subtract the 3,333 already recorded and the second share is 3,334. The final piece brings the total to exactly 10,000 cents. The extra cent has a clear home. This is a proposed calculation example. It has no authority to post anything.

**Check the person and the action.** A permission ending in a star covers many actions, including future ones. In the proposed design even an authorized checker must stand aside if they created, edited or submitted this revision. A separate warehouse assignment answers a different question about where they may work. A second signature must come from a different person.

**Make retry safe.** A connection might close after saving but before showing the result. Retrying with the same request reference and unchanged details should return the original number. A transaction ties the counter, claim and audit together. If the operation really failed, all three roll back. A cancelled submission already existed, so its number must remain in history.

**Check the output.** A successful build can leave an old test file in an output directory. Examine the built files in addition to running tests. A marker search is a focused safeguard. Keep the wider release review.

## 18 December 2026 — What changes when a supplier repacks an item?

Imagine that a box used to contain 24 handles. Two and a half boxes represented 60 handles. The supplier now offers a box of 12. A new calculation would give 30. A history screen must still show 60. A snapshot keeps the original numbers together. A version check warns that a draft needs a decision, while a later amendment preserves the earlier agreement.

**Exact units and exact money are different checks.** A pack of three can be counted exactly. If it costs 100 cents, a fixed price of 33 cents per piece loses a cent. Rounding up to 34 overstates the total by two. Compare the extended total with the agreed price before posting. The remaining cent needs a policy and evidence. The existing FIFO engine already preserves recorded cents when issuing stock. That does not decide how a purchase price should enter the ledger.

**A missed job needs an outside observer.** A timer inside the stock check cannot warn anyone if the process never starts. An independent monitor compares the expected time with durable evidence. The tested helper decides when a warning, failure, discrepancy or recovery is due. Hosting and sending the alert are separate responsibilities.

## 18 December 2026 — Reading a conversion without changing history

Think of a unit as a label, and the factor as a property of this item. A carton of lamps and a carton of tiles need different factors. If an old label reads `1 BOX`, keep the original visible while suggesting `BOX`. Never infer a new pack size from the label. A suggestion that duplicates another code needs a human decision.

For a preview of 0.125 packs of eight, multiply 125 by 8 to get 1000. Put the three decimal places back to get 1.000, exactly one base unit. The preview may drop display zeros while the saved factor retains them. Decimal128 supports 34 significant digits. A calculated result can exceed this limit even when both inputs fit. Flag it instead of rounding. A whole base result alone says nothing about whether the supplier sells split packs. A serial-tracked posting also needs an individual serial number for every base unit.

**Why two protections?** The form helps a person choose valid data. The server checks permission independently because a client can request data directly. Keeping report reads separate from write validation makes legacy problems visible without silently repairing them.

**Why count scans?** A clean comparison of an empty or missing ledger can be misleading. Check that storage exists and measure the actual rows read. One item at one location can have hundreds of movements. Count rows inside the snapshot so a retry cannot inflate the totals.

## 18 December 2026 — What changed when categories went live locally?

The new collection holds categories. MongoDB supplies an identity index. A second index prevents duplicate normalized names. That explains why one collection added two indexes. No category records were created and no old items were edited. An older item can appear under **Uncategorized** without adding a field to the saved document.

An exit code belongs to the most recent command. PLAN with 2 described a verified original layout. PASS with 0 after application confirmed the new layout and matching original data. A clean Git checkout tells us which program ran. Runtime health and owner checks show whether it works in use.

## 18 December 2026 — Why the folder prompt disappeared

A hidden prompt protects a password. It also makes it difficult to spot an extra space in a long folder name. The review now discovers the saved folder directly. Its recorded time chooses the candidate. Its checksums and the comparison with the database tell us whether it is safe to use. A successful selection alone authorizes no changes.

## 18 December 2026 — Can I reuse a backup?

An archive checksum verifies the saved file. It cannot tell you whether somebody edited the live catalogue yesterday. The first review compares a restored copy to the live catalogue and saves an encrypted digest of the comparison inputs. Later reviews can check the same file and current records without another restore. A changed digest stops the operation so the owner can investigate.

The collection and its name index belong together. A transaction lets the database commit both or abort both. If the client loses the reply, it cannot tell which happened. The safe step is to inspect the outcome before acting. Review of the original 17 collections confirms the change is still pending. A verified 18 with exactly 49 indexes and unchanged original records confirms success.

## 18 December 2026 — Read a balance export

In **Stock balances**, search for the rows you want and choose **Export this page to Excel**. Click a calculated cell to see its formula in Excel. In a two-row fictional example the first data row is row 7.

| Result | Formula | Check |
| --- | --- | --- |
| Unreserved quantity H7 | `=F7-G7` | 2.5 on hand minus 0 reserved gives 2.5 |
| Value in shillings J7 | `=I7/100` | 12,550 recorded cents gives KES 125.50 |
| Page total J9 | `=SUM(J7:J8)` | KES 125.50 plus KES 48.00 gives KES 173.50 |

Try changing G7 to 2 in a copy. H7 becomes 0.5. The value of stock on hand stays the same because a reservation does not issue stock. Change I7 to 0 and the total falls to KES 48.00. The final row moves with the number of results. Other pages are excluded. A SKU with leading zeroes stays text. Item names beginning with an equals sign must also stay text so they can never introduce a formula.

Keep the workbook private. It contains business information and anyone with the file can change it. Compare it to Inventory before relying on it. The download cannot post a transaction.

## 17 December 2026 — Stock formulas and evidence

**Unit conversion**

Base units = packs × units per pack

3 bundles × 10 pieces per bundle = 30 pieces. Store the code and factor separately. An old conversion requires review before correction. The example does not authorize posting in packs.

**Opening stock**

Opening value in cents = round to whole cents (base quantity × cost per base unit in cents)

2 pieces × 500 cents = 1,000 cents = KES 10.00. Round the total once. For a positive half-cent, round up.

**First in, first out (FIFO)**

- Quantity taken from the oldest available layer = smaller of its remaining quantity and the unfilled issue quantity.
- New layer quantity = previous layer quantity − quantity taken.
- New layer value = 0 when exhausted. Otherwise use the smaller of the previous recorded value and the rounded product of new quantity and unit cost.
- Layer cost issued = previous recorded layer value − new layer value.
- Issue cost = sum of all layer costs issued. Remaining stock value = sum of all remaining layer values for that item and location.

In the fictional recovery test, 10 pieces at KES 1 plus 10 at KES 2 cost KES 30. Issue 12 pieces. The oldest layer supplies ten. The next supplies two.

**Cost issued = (10 × 1) + (2 × 2) = KES 14.**

**Closing value = 30 − 14 = KES 16.** The remaining 8 pieces are worth 1,600 cents. Use recorded values to preserve pennies on fractional transfers and reversals. The item form, opening request and FIFO layers show simple worked examples without changing the stock engine.

**Why check the restored copy?** A checksum answers whether bytes changed. A restore shows whether the archive can be opened and used. Matching each original document and index before and after the rehearsal checks that adding a category catalogue has no stock or supplier side effects. A different collection identity on a different server is expected. A different identity on the same server during the window requires investigation.


## 17 December 2026 — Why categories need both an index and a transaction

If two people type the same name with different spacing, both screens could see an available name. The shared validation normalizes it. MongoDB's unique index decides which save succeeds. The second user can find or reactivate the original group.

Two editors can also open the same record. Each submits the version they saw. After one edit increments the version, the other person must review the newer entry. For assignment, reading an active flag alone leaves a gap before saving the item. Touching that category in the item transaction forces retirement and assignment to resolve in order. A failed audit cancels the whole write. No stock posting is involved.

A branch name is a movable pointer. A commit hash identifies an exact snapshot. Two histories can contain equivalent changes with different hashes after privacy review. Compare the actual behavior and patches before publishing. A fast-forward keeps every previous published commit reachable. A green check on an older commit says nothing about a later one.


## 16 December 2026 — From a saved item to stock on hand

- **Catalogue versus balance.** Registering a board defines what can be counted. A posted movement records how many exist at a specific location. A cost layer records the value available for later FIFO issues. A newly registered item can legitimately have none of those records.
- **Audit history.** A database record can be correct while the screen hides its type. Follow the writer, stored event, serializer, API and label in order. A narrow list of safe event names keeps unexpected content private.
- **Units.** If a pack contains ten pieces, enter BUNDLE in the unit field and 10 in the base quantity field. The form supplies the leading one. A factor of 0.1250 can be displayed exactly because the form preserves the decimal string. A pack and a sheet are different concepts. Do not assume the item should change base units.
- **Existing data.** Read compatibility lets staff view an older code and edit the description. Write validation stops new ambiguous codes. Automatically removing a number from a stored code could change the business meaning.
- **Purchasing precision.** Dividing 100 cents by three gives a repeating decimal. Rounding every piece to 33 cents would lose one cent. Agree how to preserve the original total before accepting this kind of purchase. Item creation, ordering and receiving have different responsibilities.

## 16 December 2026 — Lessons from the reliability follow-up

1. A fast-forward moves the remote branch along its existing history. The private branch and the sanitized branch now have different descendants of the same public parent. Keep the older worktree as history. Never combine it with the published line to silence a divergence warning.
2. A push check tests the pushed branch. A pull-request check exercises the proposed integration in GitHub's PR context. Passing both still leaves live operator and deployment gates.
3. A database transaction protects a group of changes. It cannot infer that two different user records share one rule. Updating the common role version gives both removals one place to conflict. A retry checks whether an administrator remains. Inspect the audit count as well as the final user count.
4. A process can lose its network connection and keep its data. A terminated memory-only process loses its data. Test those events separately. Keeping the local API closed after full process loss prevents silent reuse of a fresh allowance.
5. A fixture that cannot start its test database has not exercised the business assertions. The inspection fixture now gives its disposable process the same startup allowance as the backend suite. Live connection timeouts and every read-only assertion remain unchanged.

## 16 December 2026 — Reading the evidence

- **Publication.** A Git commit records a snapshot and its parents. A later cleanup commit cannot erase a private earlier snapshot. Starting again from the public parent allows independent review while the original worktree preserves every local step.
- **Permissions.** A hidden button is a convenience. A restricted user can still send a request. Direct API tests exercise the Express guard. A protected administrator role and at least one enabled person holding it are different safeguards.
- **Transactions.** Two administrators can each see the other in an earlier snapshot and write separate records. A transaction alone cannot prevent every cross-record race. A common serialization point and concurrent tests need separate design review.
- **Dates.** Nairobi midnight on 1 January corresponds to 21:00 UTC on 31 December. Using the same calendar date at UTC midnight loses the first three local hours. The last included millisecond is 20:59:59.999 UTC on 1 January.
- **Lists.** A cursor is the server's bookmark. Remembering previous bookmarks restores one page at a time. A new search needs new bookmarks. Test accessible labels as a user hears them.
- **Performance.** A smaller entry file can reduce first-load work. Other features download on demand. Measure a cold browser and repeat visits separately before claiming faster task completion.
- **Evidence.** A verified logout proves the tested sessions were revoked. It says nothing about goods received, stock valuation, backup recovery or a hosted deployment. Record each outcome separately.

## Worktrees, workspaces and package links

A Git worktree is a separate checked-out directory and branch that shares Git object storage. It does not share generated files or its `node_modules` layout with the other checkout. npm workspaces link local packages such as `@ims/shared`; TypeScript follows those package links and reads the built declarations from `shared/dist`. If a worktree accidentally resolves the original checkout’s `@ims/shared`, it can compile against stale contracts. Run `npm run doctor` and `npm run build:shared` in the worktree before type checking.

`package-lock.json` pins the dependency graph so `npm ci` can recreate it consistently. Add a dependency through the correct workspace manifest and regenerate the lockfile intentionally. Never fix a missing package by editing generated `node_modules` content.

## Supplier request path

The browser sends requests through `useAuth().authorizedRequest`. Express authenticates the request, `requirePermission` checks the operation, and `validate` parses the shared Zod contract before the route calls a service. The service owns MongoDB reads/writes. Shared contracts keep frontend and backend input rules aligned; backend checks still protect API callers that bypass the UI.

MongoDB indexes enforce rules under concurrency. A service-level “check then insert” alone is unsafe because two requests can both observe no duplicate. The unique partial KRA PIN index is the final authority; each write still records the corresponding audit event in the same transaction.

## Indexes, cursors and audit

Indexes store an ordered lookup structure so common list queries do not scan every supplier. Cursor pagination carries the last sort key and a unique tie-breaker, allowing stable continuation when names or activity timestamps are equal. Audit entries should answer who changed a supplier and which business fields changed without copying full tax/contact details into a long-lived history record.

**Takeaway:** build and test the exact worktree you plan to commit. Local package links and compiled shared declarations are part of the code being verified.

## Creating a supplier across the application layers

The form in `frontend/src/modules/suppliers/pages/SuppliersPage.tsx` collects familiar supplier details and calls the small functions in `frontend/src/modules/suppliers/api/suppliers.ts`. Those functions use the shared schemas from `shared/src/suppliers.ts` before sending requests. Express mounts the module in `backend/src/app.ts`; each route validates input and checks a permission before calling `backend/src/modules/suppliers/service.ts`.

This separation means a user-friendly browser form is not the security boundary. A script or another application could call the API directly, so the backend repeats validation and permission checks. Zod is the common vocabulary for both ends. For example, a KRA PIN is normalized once to uppercase letters and digits so formatting differences do not create duplicate records.

**Takeaway:** the frontend helps a person submit good data; the backend protects the business rule.

## Why the supplier model uses indexes and transactions

MongoDB stores a collection of supplier documents. A database index is an extra ordered structure MongoDB can use to find matching records faster. The supplier indexes in `backend/src/modules/suppliers/model.ts` support name ordering, active filtering and email lookup. The unique partial KRA PIN index applies uniqueness to string values without making every supplier supply a PIN; unlike a sparse index, it also safely ignores legacy null values.

An ordinary duplicate check has a race: two users can check at nearly the same time, both see no match and both attempt to save. The unique index decides which write wins. `createSupplier` and `updateSupplier` also write an audit record in the same database transaction. A transaction groups related writes so either both the supplier change and its history are saved, or neither is.

The migration helper is separate from application startup. Its `--check` path reads supplier rows and index definitions; `--apply` requires an explicitly approved disposable `test_*` database. Legacy rows without normalized keys stop the migration for human review rather than being silently rewritten.

**Takeaway:** indexes protect database-wide rules under concurrency; transactions preserve the relationship between business data and its audit trail.

## Search, cursor pagination and React query state

The list API returns a limited page plus an opaque cursor. `listSuppliers` orders by normalized supplier name and then MongoDB ID. The second field is a unique tie-breaker, so two suppliers with the same name still have a deterministic order. The next request carries the last row's key and ID rather than asking MongoDB to skip an increasingly large number of rows.

React Query keeps separate cached results for the current search, status and cursor. After a save, the page invalidates the supplier list and the open supplier's details/history so the next render fetches current data. Loading, empty and error messages describe what the operator can do next.

**Takeaway:** a cursor is a bookmark in a defined ordering; changing the search or filter should start again from the first page.

## Permissions, audit history and regression tests

`suppliers.read`, `suppliers.create`, `suppliers.update` and `suppliers.activity.read` express distinct actions. The UI hides controls when the signed-in user lacks permission, while backend `requirePermission` middleware is authoritative. This avoids treating a hidden button as access control.

Audit snapshots in the supplier service include the business details needed to understand a change, but keep full tax PIN, address, email, phone and free-form notes out of the audit record. The activity API pages by timestamp and audit ID, because several events can share an identical timestamp.

Tests protect both expected behavior and nearby features. The supplier test cases cover auth, invalid input, duplicate races, search, status, pagination and rollback. Existing inventory and authorization tests are regression checks: they help catch an unrelated change to a shared route, role or API convention.

**Takeaway:** test the edge cases that threaten a business rule, then run the broader suite to detect regressions outside the new module.

## Staging acceptance lesson

During Stage 11 the database held an uppercase KRA PIN while list search built a lowercase prefix. Matching the write and search normalization fixed the operator's lookup. A second issue came from a query selecting fewer fields than the audit serializer expected. Check the actual response fields even when the TypeScript document type compiles. The [acceptance record](stage-11-operational-acceptance.md) explains the regression checks and how to distinguish a local replica-set rehearsal from hosted acceptance.

## Practical exercise

Trace one `Create supplier` action from the button in `SuppliersPage.tsx`, through `createSupplier` in the API file, to the Express route and the service transaction. Then identify which line enforces the user's permission and which MongoDB index prevents a duplicate PIN when two requests arrive together.
