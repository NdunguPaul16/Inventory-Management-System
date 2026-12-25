# Customer architecture and controlled activation proposal

## Scope

TRD-1 uses authenticated disposable data. There is no live installation command. The directory is independent of stock, receivables and fiscal documents. It uses the existing Express authentication, shared [Zod boundary](../../../../shared/src/customers.ts), [Mongoose connection](model.ts), Nairobi document counter and transactional audit service. Typed collection access follows purchasing so registering the module cannot trigger customer creation or index builds.

## Contract and controls

All paths are under `/api/v1/customers`. Every request requires an active session and `customers.read`. Apply the existing general business permission matching rules, including system Admin and authorized module grants. There is no purchasing authority exception, new seed grant or implied privilege from a presentation preference. A create-only credential cannot probe for profiles.

| Method and path | Additional grant | Response and effect |
| --- | --- | --- |
| POST `/search` | None | Read only. Bounded newest-first results with customer number, name, type, active flag, internal reference and version. Name or number prefix, literal metacharacters, type and status. Defaults to active and 20 records. Maximum 50. Cursor is tied to filters and page size. Keep search terms out of URLs |
| GET `/:id` | None | One authorized profile with record dates and optional contacts. Internal retry and actor fields are excluded |
| GET `/:id/selection` | None | Recheck existence and active status. Return a summary without writing. A future sale must validate the ID, current version and eligibility inside its own transaction |
| POST `/` | `customers.create` | New profile returns 201. Retry of a committed operation returns 200 and the same identity. Conflicting reuse returns 409. No invoice or financial side effect |
| PATCH `/:id` | `customers.update` | Submit current version, name, phone and email together. An empty contact clears it. No change of type, status or identity |
| PATCH `/:id/status` | `customers.deactivate` | Submit version and desired active state. Preserve retired profiles and allow an explicitly confirmed reactivation |

The client generates a random UUID once per form. The unique creator/request pair prevents duplicate writes. A digest checks the normalized original intent without retaining the original request body. A different actor or request needs a fresh duplicate check. Inside the transaction the existing yearly CUS counter coordinates concurrent creations for that numbering year. Numbering, customer and `customer.create` audit commit or roll back together. A competing first upsert on the year is retried in a fresh transaction. Match review is separate from the database uniqueness guarantee. Never rely on the client to validate a duplicate or reveal a contact to resolve it.

Require a display name and individual or business type. Optional phone and email stay on the authorized profile and write responses. Phone accepts 5–15 digits with ordinary punctuation. It is compared as digits, without assuming a country. Email is trimmed and lowercased. These are matching conventions for the fictional trial. They do not verify identity or deliverability.

On create or edit check active and inactive records by normalized name, email or phone, excluding the edited record. Return up to five most recent match summaries in descending ID order. A clerk must check that this is a different customer. Send the exact reviewed IDs and versions with the next submission. The server recomputes the list and rejects an outdated comparison. No blanket override or uniqueness on names and contacts. The warning is a heuristic. It cannot guarantee a complete identity match across aliases, phone formats, more than five candidates or concurrent edits of different records. Review those limits before commissioning.

Every changed profile increments the version once in the same transaction as its audit event. A stale version gives 409. An identical current update does nothing. Events are `customer.create`, `customer.update`, `customer.deactivate` and `customer.activate`. Status changes cannot modify personal data. A duplicate review confirms distinct identity for that submission only.

The immutable foreign key is `_id`. The customer-facing reference is `CUS-YYYY-NNNNN` with at least five sequence digits. The business year follows Africa/Nairobi. No number or identity recycling. Directory responses use no-store. Customer audit snapshots include only status and version. The audit event links actor and entity through their existing identifiers. Inputs, names, addresses and retry material stay out of the event. No customer deletion route.

## Storage proposal for separate owner approval

The authoritative definitions are [model.ts](model.ts). Proposed addition is one empty `customers` collection with the strict validator and the following indexes. The plain collection name alone is insufficient. Missing storage, incompatible options, changed key order or wrong uniqueness must block use. There is no automatic repair.

| Index | Keys | Unique |
| --- | --- | --- |
| `_id_` | `_id` ascending | Yes, automatic |
| `customer_number` | `customerNo` ascending | Yes |
| `customer_request` | `createdBy`, `requestId` ascending | Yes, together |
| `customer_name` | `nameKey` ascending, `_id` descending | No |
| `customer_phone` | `phoneKey` ascending, `_id` descending | No |
| `customer_email` | `email` ascending, `_id` descending | No |
| `customer_status` | `isActive` ascending, `_id` descending | No |

The change is **one collection and seven indexes including the automatic ID index**. Require exactly the internal ID, number, name, name key, type, nullable phone, nullable phone key, nullable email, status, positive version, creator, request ID and digest, creation and update dates. Reject extra fields. Adding permissions to the catalogue does not assign them. Review existing wildcard holders, including system administrators. Use individual, least-privilege grants. A reader sees contacts. Grant writes separately and require read as a prerequisite. No default editor or status grant to Sales Officer.

The database must retain the existing administrator, users, roles, protected namespaces, audit events, counters, items, historical unit values, suppliers, purchasing and inventory data. Existing counters receive a CUS sequence only on the first approved creation in each year. No historic document update, default role synchronization, client provisioning or customer import belongs to activation.

### Required gates before live setup

1. Confirm customer identity, duplicate exceptions, data minimization, retention, correction and retirement policies. Confirm which staff should see each field. The current Sales Officer role already has read and create. Review inherited access and obtain separate approval for any live change. Decide requirements for unnamed sales, tax identifiers and invoices before use.
2. Recheck the authoritative checkout, offline doctor and exclusive read-only source fingerprint. Inventory must be closed for a controlled operation. Preserve protected records. Do not infer the current counts from historical evidence.
3. Separately implement and verify explicit recognition of the prior and proposed layouts in the inspection, runtime and recovery guards. The existing local launcher does not accept this new collection yet. Preserve rejection of incomplete indexes, unknown namespaces and drift. Do not couple this work to the outstanding receiving mismatch.
4. Require a fresh encrypted Inventory-only backup, checksums, authenticated isolated restore, original record and index comparison, exact rehearsal, rollback rehearsal and private operator confirmation. Record actual baseline plus proposed additions. Stop on drift or another connected client.
5. Subject to separate approval only, create empty validated storage and the approved indexes atomically. Compare every prior record and index, zero customers, unchanged roles and counters, ledger and audit reconciliation. Require guarded runtime, denial and authorized read tests before permission or data commissioning.
6. Abort before commit on error. After an uncertain commit, stop access and inspect read-only. Keep a verified backup and compare the result on an isolated restore. No automatic drop, retry, overwrite or downgrade. Isolate incompatible storage and request a separately reviewed correction or recovery. Once data exists, preserve all references and audit history.

## Extension boundaries

Keep legal and trading names, multiple addresses, groups, credit, document/KYC references and financial policies in their planned modules. Future quotes, sales, returns, statements and invoices refer to stable customer identity. Preserve the actual approved name, billing, tax, price and document facts at issue time. Never reconstruct history from today's editable profile. No guest defaults, automated credit decisions, hard deletes or fiscal assumptions in this directory.
