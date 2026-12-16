# Phase 1 readiness for purchasing

Reviewed 16 December 2026. This is a dependency assessment. No purchase order implementation, schema changes, pricing decisions or stock posting are authorized by it. The owner visited master data and suppliers without recording purchase or stock transactions.

## What exists

| Area | Verified code and business use | Remaining decision or gap |
|---|---|---|
| Product master | `shared/src/master-data.ts`, item model, service and `MasterDataPage` support SKU, name, type, description, base unit, serial and batch flags, status, replenishment and item-specific conversions. Stock movements restrict identity edits and deactivation. | Category assignment, hierarchical category master, variant attributes, default sales prices, tax and KRA item fields are absent. Categories is a placeholder route with a permission string. There is no category collection, contract or service. Decide whether classification is mandatory before orders. |
| Units | Codes are normalized. Duplicate conversion units and using the base unit as a conversion are rejected. A positive base quantity represents one alternate unit. | No central unit catalogue, supplier pack default, purchase quantity conversion workflow or frozen historical factor. Define precision, fractional and serialized quantities before allowing non-base purchases. Never reinterpret historical movements after a factor changes. |
| Places | Locations have code, name, active state and warehouse, workshop, showroom or in-transit type. Item and location APIs implement list, detail, create and edit with separate read, create and update checks. Stock options are searchable. | No dedicated receiving designation, storage bins or purchase destination policy. Do not infer that every active site may receive. Decide eligible types and whether defaults are required. Recheck on the server. |
| Suppliers and money | Supplier CRUD, lifecycle, search, duplicate suggestions, partial unique normalized PIN, activity, terms and supported currencies exist. The contract validates unique three-letter codes. | No currency catalogue, rate source, effective date, purchase snapshot or foreign-total rounding contract. A code passing syntax does not establish an approved rate. Confirm KES-only versus multi-currency scope and snapshot timing. Retain decimal precision and historical rate evidence. |
| Numbering | `modules/counters` atomically reserves a prefix/year sequence with a Nairobi calendar year and supports a transaction session. Stock workflows already use it. | Numbering settings are a placeholder. Decide approved prefixes, allocation point, cancellation gaps, retry and uniqueness policy. No purchase numbering workflow exists. |
| Purchasing access | The seed gives purchasing staff supplier permissions and `purchasing.*`. The manager has `purchasing.approve`. Existing supplier access is independent. Admin has full access. | The wildcard could include future approvals. Purchasing staff lack explicit item/location read grants. Manager approval does not itself grant supplier access. No purchase command guards, maker/checker policy, threshold settings or approval state model exist. Confirm separation of duties and the minimum lookup data each role needs. |

## Coverage and boundaries

Reviewed the navigation catalogue, protected routes and route gates against Express router mounts, Mongoose collections, shared contracts and the role seed. Existing pages include authentication, system health, users, roles, audit, suppliers, item and location maintenance, stock balances and item detail, opening, transfers, adjustments, counts and reconciliation. The new Overview is a shortcut page. Reporting remains scheduled separately. Direct links to unfinished categories, purchasing documents, workshop, sales, finance, reports and the remaining settings retain placeholders. Hiding them does not grant or deny access.

The API exposes health, login, refresh, logout and current identity, role and user administration, audit search and detail, supplier lifecycle and inventory. Inventory includes item and location options, movements, layers, balances, valuation, requests, approvals, reversals, counts and reconciliation. Valuation has backend functionality despite its reporting page being unfinished. There is no purchase API. The models cover identity, locks, sessions, audit, counters, items, locations, suppliers and ledger, serial, request and count records. Shared contracts cover these implemented workflows. No receipt, purchase order, FX-rate, category, unit-catalogue or purchase approval threshold collection was found.

## Recommended increments for approval

1. **Confirm the purchasing policy first.** Decide role matrix, independent approval, destination eligibility, purchase units, currency scope, numbering and required item fields. Test existing wildcard behavior before designing new permission keys. Include negative direct API cases, inactive references and cross-role access.
2. **Clean up product references.** Agree canonical unit codes and optional category hierarchy. Start with a read-only report of unknown codes, duplicates and orphaned references. Require an approved migration, rollback and audit plan before introducing references. Verify parent cycle and duplicate protection. Keep stocked identity restrictions.
3. **Define conversions and eligibility.** Approve exact base quantity math, supplier eligibility and permitted receiving locations. Test alternate units, partial quantities, serial constraints, inactive sites and immutability. Quantity definition alone must never post stock.
4. **Approve monetary and document rules.** Specify case-normalized codes, dated immutable rate and amount snapshots, KES conversion precision, Nairobi year rollover, concurrent numbering and replay behavior. Test rounding examples and retries on disposable data. Keep missing-rate cases blocked.
5. **Review purchase design separately.** Obtain approval for the contract, transitions, maker/checker enforcement and audit trail. Keep ordering separate from receiving. Only an approved later receiving operation may call the existing transactional FIFO engine. A dashboard, sales prices, advanced reports and customer groups do not need to delay a narrowly approved purchasing design.

No purchase implementation should start until the required choices, data preparation and design are accepted. Existing tests prove current behavior only.

## Stage 12.4 decision sheet — 16 December 2026

Each item is a proposed increment. None of the following schema or policy decisions is in force. Start with an isolated fixture representing a small shop that buys cartons and sells individual units. Retain the current API permission middleware, transaction audit helper, decimal quantity contracts and stock engine. Require read-only compatibility reports and an approved rollback path before altering existing data.

### 12.4.1 — Categories and classification

Reuse the category route and master-data forms. The menu placeholder does not have an API behind it. Recommend optional, flat categories with normalized unique names and inactive status first. Ask whether hierarchy and required classification are necessary. Keep unmatched items discoverable as unclassified. Avoid silently assigning a category. Verify create, rename, case-insensitive duplicates, disabled selection, historical display, unauthorized requests and transactional audit. Add search on the item form only after the reference contract is approved.

### 12.4.2 — Standard units

The item already stores a base code and alternate codes. List observed codes in an isolated copy first and propose a canonical spelling, readable label and fractional policy for each. Ask whether to allow new codes or require a maintained list. Reuse existing normalized codes before considering a second identity system. Show examples such as piece, kilogram and litre. Test ambiguous aliases, case, whitespace, disabled codes and stocked-item restrictions. Reject ambiguous mappings until reviewed. No automated rewriting of historical units.

### 12.4.3 — Buying packs and snapshots

Reuse the positive decimal base quantity per alternate unit. Keep one authoritative conversion on the item unless supplier-specific packaging is approved. Show an equivalent quantity before confirmation. For example, three cartons of twelve pieces represent 36 pieces. Decide when to freeze entered quantity, purchase unit, factor, base unit and exact base quantity. Decide rounding, partial packs and serialized item restrictions. Verify zero, negative and duplicate units, high precision and a later factor change. A saved snapshot must retain the original 36. Conversion alone must never write movements or layers.

### 12.4.4 — Receiving and storage

Keep existing warehouse, workshop, showroom and in-transit types. Ask whether an active warehouse is sufficient initially or explicit receiving and storage permissions per site are necessary. Recommend excluding transit from default receiving. Use the existing server search. Validate destination authorization and active status on each command, including rechecks after selection. Test a disabled site, an ineligible destination, a changed selection and direct requests. Avoid a second location collection or bins until operationally necessary.

### 12.4.5 — Money

Supplier currency codes establish syntax only. Choose KES-only purchasing initially or approve a foreign-currency workflow. KES-only would reject other currencies clearly and need no exchange-rate feed. For foreign purchases approve source, rate direction, effective date, capture point, precision, rounding and correction policy. Propose a dated immutable rate and original and KES amounts. Require examples for exact totals, missing or expired rates, edits, rounding boundaries and historical redisplay. No automatic currency assumption on an existing supplier.

### 12.4.6 — Document numbers

Reuse the existing transactional Nairobi-year counter. Decide prefix, width, annual reset, draft identifiers, allocation moment and treatment of cancellation gaps. Recommend reserving a permanent number at submission with a unique constraint and retry protection, subject to approval. Verify competing requests, replay, aborted transactions, year change at Nairobi midnight and retained cancelled numbers. Do not reserve live numbers in testing.

### 12.4.7 — Purchasing permissions and approvals

Review wildcard grants before defining new protected actions. Agree separate read, draft, submit, approve, reject and cancel rights. Agree the minimum supplier, item and location information each role may see. Decide whether the maker may approve, how a single-owner shop works and whether value thresholds are necessary. Default proposal is independent approval where staffing permits. Never silently exempt an administrator. Test the agreed matrix against the API with unauthorized, stale, inactive, self-approval and concurrent decisions. Audit actor and transition without recording unnecessary private fields.

### 12.4.8 — Acceptance and design gate

Use fictional records and a disposable authenticated replica. For each increment record build, role, task, result and recovery evidence. Compare balances, movements, layers and serial counts before and after master-data tasks. Require zero unexpected changes. Include desktop, narrow display and keyboard operation, error recovery, duplicate handling, authorization denials, concurrent edits, redacted history, backup restoration and operator sign-off. Existing automated stock tests do not accept new business policies.

The owner should first decide optional flat categories and the unit-code policy. Then resolve pack handling and destinations, money and numbering, and authorization. Only after the seven choices are implemented and the eighth gate passes should Stage 12.6 design begin. A later order may reference a receipt, but only an authorized receiving workflow may post stock. Phase 3.2 requires separate approval.
