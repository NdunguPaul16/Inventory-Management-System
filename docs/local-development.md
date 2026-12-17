# Independent local operation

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
