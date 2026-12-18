# Learning notes — repository and scope reconciliation

## A Git branch is a line of work, not an approval

A branch name points to a commit. A commit is a saved snapshot with a parent. Seeing a feature on a local branch does not mean it has been pushed, accepted or released. A pull request can pass automated CI and still lack real staging acceptance. PR #2 is published and remains draft; MDB and audit/security work remains separate.

**Takeaway:** record branch, exact commit, remote status and acceptance evidence separately.

## A worktree is another checkout of the same repository

`git worktree` checks out multiple branches in separate folders. Commits and refs are shared, but uncommitted edits are local to each folder. That helps keep Phase 2, suppliers and staging security apart, but makes it easy to miss dirty files if only the root is checked.

**Takeaway:** inspect `git worktree list` and each worktree's status before integrating or cleaning anything. Do not commit linked worktree folders as source.

## A test needs its implementation

An audit-history test proves behavior only when its API, serializer, permission checks and fixtures are present. Removing tests without replacement reduces evidence; copying tests without their implementation creates an incomplete feature. Keep implementation, tests and design notes in one reviewable slice.

**Takeaway:** test results are meaningful only for the exact source tree and test set being reviewed.

## Shared authentication state across API servers

An in-memory login counter belongs to one process. With two API servers, a caller can reach another process and get a separate counter. Redis gives both servers one shared counter. Atomic check-and-increment logic prevents concurrent requests from slipping past limits. Fail-closed behavior temporarily blocks sign-in when the shared security service is unavailable rather than silently removing protection.

**Takeaway:** production configuration is part of the feature. Each deployment needs its own private authenticated Redis endpoint, and the app must never log its credential.

## Environment files describe different targets

Render and a VPS are different deployment environments. A Render private-service URL cannot be assumed to work from a Docker network, and a Compose hostname cannot be resolved by Render. Keep development, staging and production endpoints in separate secret stores and templates. Committed examples should contain placeholders only.

**Takeaway:** choose the deployment target, then validate its network, secrets, health checks, backups and rollback as a complete path.

## Separate product code from hosting and neighboring products

Supplier records and purchase orders are Inventory workflows. Backups and monitoring protect them, but are operational infrastructure. Bakery-specific API/web images belong to a Bakery application release even if a shared VPS hosts both. Separate change sets make it possible to review business rules without accidentally changing another application's deployment.

**Takeaway:** shared infrastructure can support multiple products without bundling all product code into one feature release.
