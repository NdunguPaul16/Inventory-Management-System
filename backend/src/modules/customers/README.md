# Customer architecture and controlled activation proposal

## Scope

TRD-1 uses authenticated disposable data. There is no live installation command. The directory is independent of stock, receivables and fiscal documents. It uses the existing Express authentication, shared [Zod boundary](../../../../shared/src/customers.ts), [Mongoose connection](model.ts), Nairobi document counter and transactional audit service. Typed collection access follows purchasing so registering the module cannot trigger customer creation or index builds.

## Contract and controls

All paths are under `/api/v1/customers`. Every request requires an active session and `customers.read`. Apply the existing general business permission matching rules, including system Admin and authorized module grants. There is no purchasing authority exception, new seed grant or implied privilege from a presentation preference. A create-only credential cannot probe for profiles.

| Method and path | Additional grant | Response and effect |
| --- | --- | --- |
| POST `/search` | None | Read only. Bounded newest-first results with customer number, name, type, active flag, internal reference and version. Name or number prefix, literal metacharacters, type and status. Defaults to active and 20 records. Maximum 50. Cursor is tied to filters and page size. Keep search terms out of URLs |
| GET `/:id` | None | One authorized profile with record dates. Internal retry and actor fields are excluded |
| GET `/:id/selection` | None | Recheck existence and active status. Return a summary without writing. A future sale must validate the ID, current version and eligibility inside its own transaction |
| POST `/` | `customers.create` | New profile returns 201. Retry of a committed operation returns 200 and the same identity. Conflicting reuse returns 409. No invoice or financial side effect |

The client generates a random UUID once per form. The unique creator/request pair prevents duplicate writes. A digest checks the normalized original intent without retaining the original request body. A different actor or request needs a fresh duplicate check. Inside the transaction the existing yearly CUS counter coordinates concurrent creations for that numbering year. Numbering, customer and `customer.create` audit commit or roll back together. A competing first upsert on the year is retried in a fresh transaction. Match review is separate from the database uniqueness guarantee. Never rely on the client to validate a duplicate or reveal a contact to resolve it.

The current disposable workflow collects only the name and individual or business type. A normalized name match across active and inactive records stops the attempted creation and returns up to five authorized summaries. No unique name, phone or email constraint. Treat the hold as a review gate until the owner settles exceptions. Do not rename a customer to bypass review. No contact, group, tax or address fields are accepted. Corrections and status changes require separately approved permissions, optimistic versions, immutable identity and type, soft retirement, reactivation review and redacted audit events. No lifecycle endpoint is enabled in this initial slice.

The immutable foreign key is `_id`. The customer-facing reference is `CUS-YYYY-NNNNN` with at least five sequence digits. The business year follows Africa/Nairobi. No number or identity recycling. Directory responses use no-store. Customer audit snapshots include only status and version. The audit event links actor and entity through their existing identifiers. Inputs, names, addresses and retry material stay out of the event. No customer deletion route.

## Storage proposal for separate owner approval

The authoritative definitions are [model.ts](model.ts). Proposed addition is one empty `customers` collection with the strict validator and the following indexes. The plain collection name alone is insufficient. Missing storage, incompatible options, changed key order or wrong uniqueness must block use. There is no automatic repair.

| Index | Keys | Unique |
| --- | --- | --- |
| `_id_` | `_id` ascending | Yes, automatic |
| `customer_number` | `customerNo` ascending | Yes |
| `customer_request` | `createdBy`, `requestId` ascending | Yes, together |
| `customer_name` | `nameKey` ascending, `_id` descending | No |
| `customer_status` | `isActive` ascending, `_id` descending | No |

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
