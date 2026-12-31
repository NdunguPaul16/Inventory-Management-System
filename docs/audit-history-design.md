# Audit history and preservation

## 22 December 2026 — Stage 2B · Historical evidence contract

### Investigation at f396f15

The old stock schema in `server/src/engine/models.ts` at `44907f5^` used `audit_log`, ObjectId event, actor and target identifiers, string action and entity type, a Date and mixed `details`. The target lookup index was not unique. [Unified events](../backend/src/modules/audit/model.ts) use `audit_logs`, a unique default `_id`, string entity IDs, optional actor, before, after and metadata. Entity, actor and time indexes support queries. None proves content equivalence.

[Previously](../backend/src/modules/audit/migrate.ts) startup iterated the source outside each transaction. It reused the ID in an upsert, set fields only on insert, then deleted the source unconditionally within that transaction. A matched ID bypassed every content check. Even a successful transaction could therefore lose the actor, action, timestamp, target, cost metadata or business reference. A subsequent run could not recover the source. Earlier events could commit before a later error. The remaining source was the only progress marker. Counting then dropping an empty collection also left a late-write race.

[Startup](../backend/src/index.ts) previously called the migration after model and category preparation, before role seeding and readiness, on every restart. [Audit reads](../backend/src/modules/audit/read-service.ts) use the existing event ID and time for detail and pagination. [Supplier activity](../backend/src/modules/suppliers/service.ts) filters by entity and string target. User and role changes use the same collection. Authorized readers see the [redacted projections](../backend/src/modules/audit/serialize.ts). No separate general audit export was found. Never compare a redacted projection to decide preservation.

### Equivalence rules

- Read stored BSON without converting numeric types to ordinary JavaScript numbers. Verify the raw decode/encode round trip. Only a complete, supported source can move. Preserve the ObjectId event ID, optional ObjectId actor, exact action, entity type and Date down to the millisecond. Only a legacy target ObjectId becomes its hexadecimal string. Preserve existing string targets exactly. Map `details` to `metadata`. Retain before and after context if present. Treat ambiguous mappings, unsupported fields or shapes as unresolved.
- Compare every field including optional presence, nested business references and context. Missing is distinct from null and from an empty object. Arrays retain order and length. Plain document key order is insignificant at every depth. Strings, booleans, nulls, ObjectIds, Dates and supported numeric BSON representations keep their types and values. Different numeric types do not silently compare equal. Refuse uncertain equivalence.
- Use direct typed comparison and independent byte checks. A digest identifies evidence and assists verification. A matching digest or ID alone never authorizes removal.

### Preservation, retry and startup

The owner selected a private, lossless source copy for moves including equivalent duplicates. A separate native `audit_migration_evidence` collection keeps the original BSON outside the public history and records unresolved conflicts. The default unique key is sufficient. Neither a new application model nor a public recovery endpoint is needed. Protect access, retention, storage capacity and backups at least as strictly as the original history. No ordinary logger receives event contents or account identifiers.

Process one event per transaction. Re-read the source inside the transaction and check the destination by the same ID. Insert only if absent and the mapping is supported. Verify the complete stored destination and original archive before moving a source. Conflicting or unsupported events stay in place. Commit a pending record before reporting the conflict. Keep the first detection time, attempt, identity and differing fields. Retries must preserve pending evidence and finish no conflicted move. A failed batch can have an already verified prefix. Resume from remaining records. Never drop a namespace after a count. Retire an empty namespace by non-overwriting rename and check for late writes.

Startup checks audit readiness without writes. Existing unresolved evidence, remaining legacy work or unexpected retired records withhold readiness. The operator must investigate privately. An explicit decision and separate recovery and environment review are required before any future persistent action. The existing strict local catalog checks do not yet authorize evidence or retired namespaces. This work grants no authority to commission those changes.

### Operating limits and recovery

The [comparison](../backend/src/modules/audit/event-content.ts) supports BSON Int32, Long, Double, Decimal128, binary data and the types above. A BSON timestamp is distinct from an event Date. Unrecognized types, both payload names together, unknown top-level fields and ambiguous decoding leave work pending. An omitted actor is valid. A supplied actor must be an ObjectId. Optional context nulls remain explicit. Exact source bytes include field order even when an existing destination has a different document key order.

The [transfer](../backend/src/modules/audit/migrate.ts) is an internal function. There is no startup job, public route or live command. Each transaction uses a primary snapshot and majority acknowledgement. The evidence key uses the record kind and SHA-256 of the projected BSON identity. Verification checks the actual archived bytes. A source ID with an incompatible existing archive stops for review. Only an absent destination can be inserted. Driver retries handle transient transactions. A competing unique ID can cause up to two additional attempts with fresh reads. A different unique constraint, transaction error or unverifiable write stops the operation. An uncertain acknowledgement requires inspection before retry.

The first pending event stops the run. A later run refuses pending evidence even if the legacy collection has disappeared. Other unexamined rows may remain. A pending record retains the shared event ID, collection names, safe field names or reason, attempt identifier, first detection time and available content digests. The two collections retain the conflicting originals. There is no automatic resolution. A reviewer must account for both versions and obtain a separate decision before changing either.

Only after the event loop can the empty source be renamed to `audit_log_retired_<collection UUID>` without replacing any target. The runner verifies the identity, checks for a reappearing source and blocks on populated retired storage. This metadata step is separate from the event transactions. A restart only checks readiness, including legacy work and unresolved evidence. It does not finish an interrupted rename. Other application initialization, such as model preparation, is outside this audit gate.

Before any future persistent proposal, require exclusive maintenance access, a verified backup and isolated restore of all namespaces, an approved storage and index inventory, sufficient space and access controls for original unredacted bytes. Protect these records from external changes or expiry. The application's ordinary audit permissions do not grant access to the private collection. Database-level isolation and retention still require operational review. A snapshot cannot prevent independent external writers from replacing existing destination data. The evidence envelope may exceed the BSON size limit for a near-limit source. A failed write must leave its source in place.

If interrupted, keep writers stopped. Inspect source, unified events, pending rows, archives and retired names privately. Compare all original bytes and typed mappings against the protected backup in isolation. Preserve committed work. Authorize a retry only for demonstrably incomplete work under the same reviewed policy. Escalate any mismatch for recovery review. Never restore over a live history or roll back to a build that moves pending events on startup. The runner cannot reconstruct events already lost before this change.

## Original read-module design

**Status:** Implemented locally on `feature/audit-history`, based on the authentication-security
commits. This implementation has not been pushed, merged, or deployed. The design below remains
the contract; a 20,000-row disposable-database index rehearsal and the production migration/rollback
steps are recorded in [the index migration plan](audit-history-index-migration.md). Production query
plans and rate limits still need review before release.

## Existing foundation

- The write service stores events in the append-only `audit_logs` collection with `at`,
  `actorId`, `action`, `entityType`, `entityId`, and optional `before`, `after`, and `metadata`.
  The legacy `audit_log` migration preserves older records.
- The backend already has `audit.read` in its permission vocabulary. Admin has `*`;
  Owner / Manager and Viewer / Auditor have `audit.read`. Storekeeper does not.
- The frontend already has an Audit navigation link at `/audit`, currently a protected
  placeholder. The project specification calls for `GET /audit-logs` and a searchable page.

## Read-only API

1. Add `GET /api/v1/audit-logs` and optionally `GET /api/v1/audit-logs/:id`. Both must use
   backend `requirePermission('audit.read')`; do not add mutation routes.
2. Validate query parameters with shared Zod contracts: `entity` (entity type), `entityId`,
   `user` (actor or affected user ID), exact `action`, UTC `from` and `to`, `limit` (default
   50, maximum 100), and an opaque `cursor`. Reject invalid IDs, dates, reversed ranges,
   oversized limits, and unsupported filters with `400`. Default to the last 30 days while
   allowing an explicit older range.
3. Sort by `(at DESC, _id DESC)` and return a cursor made from both values, so events with
   the same timestamp are neither skipped nor repeated. Return `{ data, meta: { nextCursor,
   hasMore } }`; avoid an expensive total count. Add a matching `(at, _id)` index and review
   query plans for the existing entity and actor indexes. A `user` filter should match
   either `actorId` or a user-target event's `entityId`, since failed login events have no
   authenticated actor.
4. List rows should return only ID, UTC ISO timestamp, action, entity type and ID, optional
   actor ID, and a safe summary. The optional detail route may return a redacted diff. Never
   serialize Mongoose `Mixed` `before`, `after`, or `metadata` directly to the client.
5. Record each audit-history read with the authenticated reader and filter *names*, result
   count, and record ID when applicable. Do not record raw query text. If this read-audit
   write fails, do not release the audit data.

## Data protection and access

- Use an allowlisted response serializer plus recursive read-time redaction. The existing
  write-time sanitizer does not prove that older migrated records are safe to expose.
  Suppress passwords, hashes, tokens, secrets, cookies, request bodies, and unknown fields;
  mask personal fields such as email in list summaries. Show only approved diff fields in
  the detail view.
- Keep `audit.read` as the backend authority and use the same permission for frontend
  navigation and the page gate. The existing role matrix deliberately includes Manager and
  Viewer / Auditor. If authentication-security events should be Admin-only, first approve
  a separate permission such as `audit.security.read` and a role migration; do not silently
  narrow the existing `audit.read` grant.
- Return `401` without a session and `403` without `audit.read`. Never rely on the hidden
  navigation item as the access control.

## React screen

- Replace the `/audit` placeholder with a page under `frontend/src/modules/audit/`, using
  the existing `PageHeader`, `Card`, `PermissionGate`, and authenticated API helper.
- Show newest events first in a responsive table: time, action, affected entity, and
  authenticated actor when present. Display times in `Africa/Nairobi` with the UTC ISO
  timestamp available in a tooltip or detail view. An absent actor means unverified or
  system-originated activity, not the affected user.
- Provide date range, action, entity type/ID, and actor/affected-user filters. Keep filters
  in the URL, reset the cursor when they change, and use server-side Next/Previous paging.
  Include loading, empty, validation-error, access-denied, and retry states. A detail panel
  shows only the server's redacted diff. Do not add export or edit controls in this phase.

## Acceptance checks for the later implementation

- Admin, Manager, and Viewer / Auditor can read; Storekeeper and unauthenticated callers
  receive `403` and `401` respectively, including direct API requests.
- Filtering, UTC boundaries, and cursor paging remain stable when timestamps are equal or
  new events arrive between pages.
- Legacy records and intentionally planted secret fields never reveal credentials or raw
  personal data through list or detail responses.
- Reading audit history itself creates a safe audit event; an audit-write failure releases
  no history. No POST, PATCH, or DELETE audit-history route exists.
