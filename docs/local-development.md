# Independent local operation

## Stage 12.4.1G — Populated database preparation

Use the existing `inventory-category-review` worktree on `work/stage-12-category-review`. Compare the full revision to the approved draft head, require a clean worktree and run doctor. The older checkout at `6cc9ea1` is only for the unchanged pre-category layout. No other setup or first-user command is needed.

**Before the maintenance window.** Keep the existing item and every historical conversion as recorded. Save unrelated work. Stop the Inventory launcher normally in its own terminal. Arrange exclusive local access with other users and close database clients. Leave the shared service running. Use a private interactive Windows PowerShell window. Keep terminal history, logs and all secrets private. Enter the existing application password and selected SKU at hidden prompts only. Never use process arguments or environment overrides for them.

```powershell
Set-Location .worktrees\inventory-category-review
git status --short
git rev-parse HEAD
npm.cmd run doctor
$LASTEXITCODE
npm.cmd run categories:check
$LASTEXITCODE
```

Run these individually from the repository root. Stop on dirty files, unexpected HEAD or doctor failure. Only a PLAN with exit 2 is eligible for the following command. PASS with exit 0 indicates existing storage that requires no new creation. STOP or any other outcome requires investigation.

```powershell
npm.cmd run categories:backup
$LASTEXITCODE
```

The backup command repeats preflight, checks the first administrator and linked audit, verifies the selected active item and its conversion history, and fingerprints every existing collection. It is intentionally limited to this single-user baseline. A changed owner population or missing conversion requires a new review. A complete PASS with exit 0 and the private archive location are both required. Share only the PASS or STOP and exit code. Keep the archive and manifest together under the protected Windows user profile. A copied archive alone cannot be assumed recoverable on another computer. This small-database process uses bounded memory buffers. Stop on size or time limits.

**Protection and verification.** Only the approved application database is dumped. No server accounts, system configuration or unrelated databases are included. The dump contains private application records, including authentication data. The tool checks pinned dump and restore binaries, encrypts with current-user DPAPI, compares encrypted and decrypted SHA-256 checksums, and uses an authenticated single-use local replica in the private folder. Only that replica has its expiry monitor paused to allow exact comparisons. No application is served from the copy. The tool compares sorted raw BSON digests, counts, names, collection options and ordered index definitions. It checks collection identities on each server individually because restore can change them. After rehearsal it verifies that only the manifest and encrypted archive remain and rechecks the source and ledger. A client isolation check is a point-in-time observation. Maintain the quiet window throughout. Any concurrent activity or session expiry can invalidate the result.

**Evidence on 18 December 2026.** The owner obtained PLAN and exit 2 followed by two independent backup runs returning PASS and exit 0. Both rehearsals left the source unchanged. Keep both private archives. This is a recovery checkpoint. There is no persistent category command to run at this stage.

**Approval scope for a later, reviewed live writer**

| Component | Required before | Expected immediately after |
| --- | --- | --- |
| Catalogue including the protected namespace | 17 collections, 47 indexes | 18 collections, 49 indexes |
| Category storage | Absent and no dangling assignment | Empty ordinary `categories` collection. Automatic `_id_` plus ascending, unique `category_name_key` on `nameKey`. No sparse, partial, TTL or custom collation options. |
| Items and conversions | Missing or null category allowed | Same raw documents. No new item index or default assignment. |
| Administrator, locks, sessions, audit and eight default roles | Verified current state | Same raw documents and indexes. No role or database grant changes. |
| Prior protected record, location, supplier, counts, serials, requests, counters, balances, movements and FIFO layers | Captured and reconciled | Same documents, original identities, quantities and valuation. Zero reconciliation differences. |

When the catalogue is later used, category documents have a name, normalized name key, description, active flag, edit version, assignment revision, timestamps and identity. Missing or null `categoryId` continues to mean uncategorized. The backend requires `inventory.categories.read`, plus `inventory.categories.create` to create or `inventory.categories.update` to edit or change status. Assignments require the appropriate item write permission and category read access. Creating storage grants no new permissions.

1. Require a reviewed fallback and successful restoration, private owner sign-off and explicit authorization naming the source, approved revision and two schema operations. There is no persistent apply option in either command.
2. On the change date repeat both checks and produce a fresh verified backup in the same exclusive window. Abort on any drift. Repeat the identity, grants, fingerprint and active-client checks immediately before writing.
3. Create the empty collection once and then the unique index. Never use automatic synchronization, seed roles or edit items. Do not assume the two operations succeed together.
4. Before opening traffic verify the exact table above and repeat readiness. Require PASS and 0, then complete the [runtime and owner walkthrough](stage-12-owner-walkthrough.md). Keep the original backup.
5. **Before any write**, on failure leave the source intact. If preparation was interrupted, treat the private directory as sensitive. Check for a surviving temporary instance, plaintext files and an incomplete archive. Do not use an unverified backup. Review the cause before starting a new window.
6. **Partial or failed upgrade**, keep traffic closed, record only sanitized state and identify exactly what committed. Do not remove the new namespace, retry blindly or assume the legacy runtime accepts it. A corrected forward completion requires a separate reviewed decision. Otherwise restore the verified pre-change archive on an isolated replacement, compare every original record and index, test the compatible application there and obtain explicit cutover approval. Preserve the original source. After business writes, freeze activity and reconcile all later changes before any recovery decision. Never overwrite the original or lose later transactions. A real fallback cutover is still untested.


## Category upgrade review, 17 December 2026

The existing catalogue is populated. Keep the previous verified runtime available. Do not use first initialization, administrator registration or generic startup to upgrade it. Build shared contracts before doctor on a fresh checkout. Doctor checks tooling offline. The new candidate requires the category extension and stops on the old layout.

**Read-only assessment.** With the application stopped and a private maintenance window, the owner can run `npm.cmd run categories:check` in the reviewed worktree. Enter the application password only at the hidden prompt. No URI, credentials, target flags or logs should be shared. Exit 2 means the baseline is compatible and the extension is absent. Exit 0 means ready. Exit 1 requires review. There is no live apply flag.

**Separate approval requested.** First confirm the exact source, existing item and conversion, identities, history, all catalogues and the complete ledger. Verify exclusive access, the existing sealed target profile, application grant, replica, protected namespace, original schema fingerprint, seed events, current administrator and reconciliation. Record counts and protected comparisons privately. Take a consistent encrypted whole-database backup and prove a restore to a separate authenticated target. Compare all records, indexes and valuation. A rehearsal of the early one-record backup alone cannot establish this gate.

After explicit approval, review a separate live writer and rerun the assessment immediately before changes. Create only `categories`, its automatic identity index and the unique `category_name_key` on `nameKey`. The local total would be 18 collections and 49 indexes including the protected namespace. No default category, item rewrite, role seeding or business writes. Repeat the check and compare all pre-existing data, index definitions, supplier records, quantities and value before allowing traffic. Run guarded runtime checks and obtain separate owner acceptance.

**Stop and recovery.** A collection and index can be created in separate steps. On partial creation, conflicting options or changed data, keep writers stopped and compare the preflight and restore. Do not retry setup, drop anything or overwrite the live database. Before any change the prior runtime remains usable. After creation its strict catalogue guard may reject the extension. Require a tested compatible rollback build or separately approved recovery to an isolated replacement with reconciliation of later writes. No automated rollback or persistent upgrade is authorized.


## Read-only item event check

In the reliability worktree, use `node --import tsx backend/scripts/check-item-local.mjs` from private PowerShell. The existing local profile and application password are required. Enter the SKU only at the second hidden prompt. Check `$LASTEXITCODE`. A successful result reports a single linked creation event, active status, number of conversion rows and counts of movements, balances and layers. The check never provides the saved code, factor or item identifiers. It does not start the API or insert audit events. Run while the item is idle because counts are separate reads. Stop on a missing or duplicate event and investigate before any correction. Never initialize, retag or repost inventory to fix an audit display issue.

For the newly published build follow the [Stage 12.5A walkthrough](stage-12-owner-walkthrough.md). Keep the published worktree separate from subsequent development. A missing active administrator on a populated target requires recovery review. A local Redis exit requires a new guarded check, launcher restart and fresh login. Never use setup or a role change to clear these errors. The additional readiness checks are local follow-up work after `072b1ab`.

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
