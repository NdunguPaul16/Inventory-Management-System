# Independent local operation

## Receiving startup checks · 31 December 2026

The launcher accepts an initialized catalogue with no orders, purchasing alone or purchasing with all four receipt collections. The earlier pre-category planning path stays separate. Startup never installs receipt storage or grants access. The configured API now also refuses missing model storage or changed system roles without trying to repair them. Only its own temporary development replica can initialize itself.

For a catalogue or receiving schema stop, keep business work paused. Check the approved baseline, order definitions and [exact receiving layout](../backend/src/modules/receiving/storage.ts). For a fulfillment stop, compare approved lines, receipt revisions, movements and the quantity and cent totals in an isolated restore. A missing permission is a separate access decision. Do not run setup, enable test mode, grant a wildcard or remove records to clear an error.

The [O01 proof](stage-11-operational-acceptance.md#o01-receiving-storage-verification) uses fictional accounts. To repeat a changed guard from the repository root with the test binary available, use `node --import tsx --test backend/scripts/receiving-compatibility.test.mjs`. Never point the test runner at an operational database.

## 21 December 2026 — Local order storage verified

The owner completed the [local checks](stage-11-operational-acceptance.md) at `841a1dd`. Do not repeat the backup, initialization or administrator setup for routine startup. Use `npm.cmd run dev:local` from the same worktree when you need the existing application. The order menu remains hidden until an approved operator is enrolled. Keep the encrypted recovery point private and retain access to its original Windows profile.

### Completed maintenance procedure for reference

Only the owner-authorized checkout and private Windows terminal can run this operation. Save outstanding work, close the Inventory launcher and other database clients, and leave the shared MongoDB service running. Keep the launcher closed through verification. Never send a credential, database record, screenshot, archive location or checksum to chat or Git.

1. Run `npm.cmd run orders:check` and immediately read `$LASTEXITCODE`. Enter only the existing database application password at the hidden prompt. PLAN and 2 indicate the verified original layout. PASS and 0 indicate the empty extension is already present. In that case skip creation and review the original outcome first. Any STOP requires investigation.
2. Only for PLAN and 2 with explicit approval of the exact clean revision, run `npm.cmd run orders:initialize`. This session checks the original again, makes a fresh encrypted backup, restores it to an isolated primary, compares the full baseline and rehearses the exact statements. Keep the private archive location securely. At the final prompt verify the revision and scope before typing the displayed phrase exactly. Cancel if either differs or another client has connected. Read `$LASTEXITCODE` immediately after completion.
3. Only after confirmed success and 0, use `npm.cmd run dev:check` and read `$LASTEXITCODE`. This checks the protected runtime and closes the session. No business testing, login, grant or enrollment belongs to this maintenance window.

If interrupted, keep the app closed. Preserve the archive. An uncertain commit requires a read-only `orders:check` and comparison with the original evidence before deciding how to proceed. Never retry blindly. See the [recovery procedure](purchase-order-review.md).

The isolation check can recognize connections from the verified database service to its own listener. It requires the operator's own connection and checks both ends of each socket. If another client is reported, review your database tools and launcher. Leave the shared service running.

## 20 December 2026 — Phase 3.2 local boundaries

Keep the existing development checkout. The local launcher accepts the established schema and checks an optional full purchasing layout. It rejects partial layouts and preserves the independent check on the protected collection. The normal development workflow never creates the order collections. Absence of order navigation is expected without approved access. Do not repeat initial setup. Follow the separate gates in the [purchase order review](purchase-order-review.md).

## 18 December 2026 — Review purchasing controls

Use the current review checkout. Run `npm.cmd run doctor` for offline readiness. When authorized to use the existing private runtime, use `npm.cmd run dev:local` and follow the [no-save walkthrough](stage-12-owner-walkthrough.md). No setup, grant change, backfill or category upgrade is needed for purchasing settings. Keep credentials at hidden prompts.

For a separately arranged read-only assignment review, pause business edits and run `node --import tsx backend/scripts/check-local.mjs` from the same root. Check the exit code immediately. Retain the private detailed output locally. The ASSIGNMENTS line contains counts only. Review overlapping wildcards and incompatible responsibilities even if the general readiness check passes. This script never grants authority. See the [rollout plan](procurement-readiness.md).

## Read-only unit check

Use the existing review checkout in a private Windows terminal. After a fresh checkout run `npm.cmd run build:shared` once. Pause business edits, leave MongoDB running, then run `npm.cmd run units:check` and inspect `$LASTEXITCODE`. Enter the existing database password only at the hidden prompt. No restart, backup, account setup or upgrade is needed. The guarded connection disables automatic collection and index creation.

The command checks the target, reads item units by page and compares ordered raw document fingerprints for 12 catalogue, supplier, stock, request, serial and counter collections before and after. It prints aggregate counts only. Exit 0 means the read and comparison succeeded. A nonzero flagged count still requires review in Items. Exit 1 means an incomplete assessment. A concurrent business edit may invalidate the comparison. Check activity before investigating a discrepancy. The check is intentionally outside normal request handling because it reads the full ledger twice. It excludes session, account, audit and system data. It neither repairs nor backs up anything.

## Current local development after category initialization

The owner applied the approved extension at `9047ffc` on 18 December 2026. The post-commit check verified 18 collections, 49 indexes, an empty category catalogue and unchanged original records. Keep both encrypted archives and the private evidence. This authorization was used once. Do not run the historical preparation, comparison, apply, first setup or administrator bootstrap as part of routine development.

Use the existing `inventory-category-review` checkout for the upgraded local profile. From the repository root, run the following commands.

```powershell
Set-Location .worktrees\inventory-category-review
npm.cmd run doctor
```

Use the [existing Windows development profile](#existing-windows-development-profile) and [owner walkthrough](stage-12-owner-walkthrough.md). If this same revision has passed runtime checks in the current session, keep it running. Leave the compatibility checkout and other worktrees intact. Never point the legacy build at this layout.

## Historical procedure — Stage 12.4.1G, completed

The following describes the reviewed change and its recovery plan. Further persistent changes require separate authorization.

Use the clean `inventory-category-review` checkout on `work/stage-12-category-review` at the reviewed revision. Save work, stop only the Inventory launcher and close other clients of this database. Keep MongoDB running and maintain exclusive access. Use private Windows PowerShell. Keep paths, identities, hashes and secrets private.

**Pre-change evidence.** The owner reported PLAN (2) and two successful encrypted backup rehearsals (0 each) on 18 December. The later source comparison also returned PLAN (2). The following commands are retained for reference.

```powershell
Set-Location .worktrees\inventory-category-review
git status --short
git rev-parse HEAD
npm.cmd run categories:review
$LASTEXITCODE
```

Enter only the existing application password at the hidden prompt. The command finds the latest Inventory category backup by the creation time saved in its manifest. Do not paste a path or use the clipboard. An inaccessible archive folder, missing match, invalid timestamp, tied newest time or changed manifest stops the operation. There is no silent fallback to an older archive.

Review makes no source database writes. It verifies the target, single primary, sole grant, exclusive access, roles, owner, audit links, protected namespace, ledger and both archive hashes. The first review restores the selected archive once to an authenticated disposable replica, with expiry paused there. It compares sorted raw document digests, counts and ordered index definitions, checks the administrator and verifies absent category links. A separate private folder holds a Windows user-encrypted digest binding this archive to the original records and source identities at review. Subsequent checks reuse that evidence without another restore. Keep the original folders intact.

- PLAN/2 confirms the original layout and data. Stop pending explicit owner approval.
- PASS/0 means empty storage already exists and originals match. Skip creation.
- STOP/1 or interruption requires review with traffic closed. Preserve incomplete proof folders as sensitive material. Never bypass a mismatch. Review drift before preparing a replacement backup.

Use `categories:check` for schema only and `categories:backup` if there is no usable backup. Windows user protection does not establish cross-machine recovery.

**Approved scope applied on 18 December 2026**

| Component | Required before | Expected immediately after |
| --- | --- | --- |
| Catalogue including the protected namespace | 17 collections, 47 indexes | 18 collections, 49 indexes |
| Category storage | Absent and no dangling assignment | Empty ordinary `categories` collection. Automatic `_id_` plus ascending, unique `category_name_key` on `nameKey`. No sparse, partial, TTL or custom collation options. |
| Items and conversions | Missing or null category allowed | Same raw documents. No new item index or default assignment. |
| Administrator, locks, sessions, audit and eight default roles | Verified current state | Same raw documents and indexes. No role or database grant changes. |
| Prior protected record, location, supplier, counts, serials, requests, counters, balances, movements and FIFO layers | Captured and reconciled | Same documents, original identities, quantities and valuation. Zero reconciliation differences. |

When the catalogue is later used, category documents have a name, normalized name key, description, active flag, edit version, assignment revision, timestamps and identity. Missing or null `categoryId` continues to mean uncategorized. The backend requires `inventory.categories.read`, plus `inventory.categories.create` to create or `inventory.categories.update` to edit or change status. Assignments require the appropriate item write permission and category read access. Creating storage grants no new permissions.

### After explicit execution approval only

1. Require authorization naming the reviewed revision, local source and two operations above. With traffic still closed run `npm.cmd run categories:apply`. Enter the existing database password privately. Automatic selection must resolve to a backup with a valid proof for the current records. Only when authorized type `CREATE EMPTY CATEGORIES` at the confirmation prompt. Check `$LASTEXITCODE`.
2. The writer requires an existing proof and rechecks the source after confirmation. Both operations share a transaction with local read concern and majority acknowledgement. The command checks the empty catalogue, original identities and full original equality after commit. No automatic transaction body retry.
3. Require PASS with exit 0 before the [runtime and acceptance sequence](stage-12-owner-walkthrough.md). Authentication changes sessions and audit records. Once traffic resumes use runtime checks instead of the pre-change fingerprint.

### Rollback and interruption

- Before commit the command requests transaction abort on error. After an interruption keep traffic closed until the server resolves the transaction. Run `npm.cmd run categories:review` with the same backup. PLAN/2 confirms the original layout and data. Use the earlier compatibility build only on that layout. Obtain a renewed decision before retrying a failed change.
- A lost acknowledgement can mean the commit succeeded. PASS/0 confirms the empty extension with unchanged originals. Continue verification without replay. Partial, conflicting, populated or changed layouts require review. Never drop, repair automatically, repeat initialization or reseed.
- After commit, preserve the source and restore to an isolated replacement if recovery is needed. Compare all original records and indexes, check the compatible build, reconcile later writes and obtain separate cutover approval. Never overwrite the original. A replacement service cutover remains untested.


## Read-only item event check

If a new item audit discrepancy needs investigation, run `node --import tsx backend/scripts/check-item-local.mjs` from the current review checkout in private PowerShell. Enter the application password and SKU only at the hidden prompts. Share only sanitized status. This check reads the item and linked audit event without posting stock. Do not use it to edit the historical conversion.

A missing administrator on a populated target requires recovery review. A local Redis exit requires a new guarded check, launcher restart and fresh login. Never use setup or change roles to clear a launch error.

## Existing Windows development profile

Start at the worktree root. Use a private terminal without recording, debugging or screen sharing. The existing database is separately managed. Never use ordinary API startup, a generic bootstrap command, a migration or a restore on an existing database to troubleshoot a local check. Database names ending in `_local` are reserved for guarded startup.

1. Use the locked workspace dependencies. Run `npm.cmd run build:shared` then `npm.cmd run doctor`. The interactive path does not require a generic environment file.
2. Run `npm.cmd run dev:check` and inspect `$LASTEXITCODE`. Enter the database application password only at the hidden prompt. Require PASS and 0. This repeats the profile, loopback primary, grant, schema, audit, reconciliation, Redis and frontend checks. The API serves only health during verification. A failed check is a stop.
3. Run `npm.cmd run dev:local`. Use the address printed by the foreground launcher and sign in with your application identity. Browser reload should preserve a valid session. After signing out, try a protected page. The login screen should return.
4. Use Ctrl+C or `npm.cmd run dev:stop` in another terminal in the same worktree. Wait for closure. Never terminate unrelated processes. Signing keys and temporary Redis counters rotate at startup. MongoDB persists independently.

The Windows operator profile is provisioned separately outside source control. Its random nonce prevents guessing private fields from the public digest. The launcher checks all bytes before using any value. A missing or changed profile stops live access. The profile carries no login password. Restore only an approved copy. A different installation requires a separately reviewed profile and pin. Never derive a new pin from an untrusted file just to pass a check. Do not commit the profile, local paths, screenshots, command transcripts, database dumps or operator identifiers. The digest checks integrity, not the identity of the person running the command.

The portable Windows Redis port is a community build. Verify its release and archive before using `tools/prepare-local-redis.ps1 -Archive $archive` for a new profile. That script checks the pinned archive. The launcher checks individual files, authenticated access, anonymous denial, version, loopback binding, protected mode and disabled persistence. It installs no Windows service. A connection interruption differs from losing this nonpersistent process. The latter ends the runtime and requires a fresh start.

## First administrator and recovery

The existing operator already completed this step. Do not repeat it. Only for an approved, initialized and unused database, close competing clients, require a successful runtime check and run `npm.cmd run admin:local`. The procedure checks the baseline again after input. Name and email are visible. Surrounding email whitespace is removed before validation. Passwords and the exact final confirmation `CREATE ADMIN` are hidden. Use a unique password-manager passphrase of 16 to 1,024 characters, excluding outer spaces for the minimum. Avoid control characters. Invalid inputs retry their own fields. A mismatch repeats the password pair.

The lock, account and redacted event commit together. Require COMMITTED followed by PASS and exit 0. On interruption after the transaction starts, assume it may have committed. Check the account, lock and event privately before any retry. After the first successful login and explicit logout use `npm.cmd run admin:verify` before adding another account. This read-only check follows session replacements and requires revoked sessions and a linked logout. Share only fixed status lines and exit codes.

For recovery, first check the password manager. An authorized second administrator must verify ownership before changing credentials through the authenticated workflow. Check the audit trail and independently confirm session invalidation. If access to the sole administrator is lost, stop for an approved recovery with an encrypted backup and an isolated rehearsal. Never delete the lock or edit password hashes.

## Disposable verification

Use an approved test MongoDB binary and matching version through `MONGOMS_SYSTEM_BINARY` and `MONGOMS_VERSION`, with runtime downloads disabled. Run workspace checks with `npm.cmd test`. With verified portable Redis and Database Tools on Windows, run `node --import tsx --test --test-concurrency=1 backend/scripts/*local.test.mjs` and `npm.cmd run test:recovery`. Tests generate fictional identities and isolated replicas. For optional desktop and mobile emulation supply Playwright Core through a separate test environment and set `IMS_BROWSER_TEST=1` for the test process only. Never post fictional supplier, stock or purchasing data to the operator database.

The maintenance tooling is separate from routine work. Prior initialization required a privately confirmed namespace, encrypted backup, checksum, isolated restoration and a fresh unchanged baseline before any schema operation. Do not use it for an initialized database. Retain recovery evidence privately and verify restore capability independently.
