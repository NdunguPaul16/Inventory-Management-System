# Trading MVP · Warehouse readiness and commercial review

## Scope

Start from the [financial visibility matrix](financial-visibility.md). A saved draft remains a draft. A review cannot hold stock or determine future posted cost. Keep the operational selection outside the saved revision, printed draft, workbook and pricing directory. Both presentation experiences share the same saved facts, permissions and backend. The common path is testable today. A separate preference switch is outside this increment.

## Check the warehouse

1. Open the latest version of your own draft. Use the existing customer, item and selling-price workflow. A draft reader with exact `inventory.balances.read` can see assigned active fulfillment warehouses. If there is one eligible warehouse it is selected. If there are several, choose one explicitly. A missing assignment cannot confer access, including for an administrator. A workshop, showroom or in-transit location is ineligible.
2. Choose **Check available stock**. Rows compare combined base-unit demand for the item against on-hand less reserved at that warehouse. Four boxes of ten pieces need 40 pieces. If 41 are present and two already reserved, 39 are available. Combining repeated lines prevents both lines claiming the same available stock. Different item quantities are never combined.
3. Changing warehouses removes the prior result. Reopen the latest version after an edit. A successful check gives no custody, financial permission or promise about subsequent availability.

[Draft endpoints](../backend/src/modules/sales/routes.ts) use the authenticated creator. GET `/api/v1/sales/drafts/:id/warehouses` returns only eligible site IDs, codes and labels. POST `/api/v1/sales/drafts/:id/availability` accepts a warehouse ID and version. The [service](../backend/src/modules/sales/warehouses.ts) checks the server's assignment and reads the saved lines, active warehouse and quantity fields together at a database snapshot. Neither request accepts a creator, an assignment or a price. Both have private, no-store responses. Test roles are fictional.

## Policy decisions

- Estimate the selected warehouse's eligible FIFO consumption without mutation. Use the posting engine's order by receipt time and layer ID. Preserve the remaining cents for ordinary layers and cumulative residual allocation for extended-cost layers. Zero recorded cost and missing evidence are different. Only posted consumption and reversals can establish actual cost.
- For positive net proceeds, profit equals proceeds less estimated acquisition cost. Gross margin divides that profit by proceeds. Markup divides by acquisition cost and is undefined at zero cost. A sale of KES 100 against KES 80 estimated cost illustrates the distinction. Gross profit is KES 20, gross margin is 20% and markup is 25%. The older specification's cost multiplier represents markup. At a zero threshold the two policies give the same approval boundary.
- Trial proposal for owner decision. Compare each line and the complete draft in exact cents before formatting. Use a configurable initial gross margin floor of 0%, half-up percentage display to two places, KES only, provisional pre-tax prices and no discounts. Review manual and overridden prices and retain the override reason. Require separate exception authority below floor and independent below-cost approval. Pricing evidence must be current.
- A seller should receive a neutral workflow outcome without amounts, indicators of how close a price is to a threshold, or reviewer-only evidence. Proposed review limits are one request for a draft revision at a site and three distinct attempts per 15 minutes per verified person and customer/item across accounts. Include repeated lines once per item. Do not make editing and checking a price a cost oracle.

## Review design for owner decision

| Proposed exact grant | Scope |
|---|---|
| `sales.reviews.request` | Current owned draft and selected authorized warehouse. Require current catalogue and pricing rights. |
| `sales.reviews.review` | Independent reviewer within the same assigned site. Only submitted revisions are eligible. |
| `sales.reviews.price` | Required for an overridden or manually supplied price, retaining the reason and original source. |
| `sales.reviews.margin` | Required for an exception to the approved floor at line or order level. |
| `sales.reviews.belowCost` | Additional authority for a loss. Never infer this from approval, owner or purchasing privileges. |
| `sales.reviews.evidence` | Reviewer-only estimates, cost slices, gross profit and margin within the authorized warehouse. Require explicit inventory cost access for layer information. No general audit, draft or export exposure. |
| `sales.orders.confirm` | Reserved for separate approval. No active route or transaction. |

Proposed controls for a disposable review store include an append-only request and decision history, a unique request for the actor, revision and site, one terminal decision, and an atomic rate-limit record per verified person and customer/item. Reject a second account belonging to the author as a reviewer. Recheck both parties, current role and warehouse grants and bound evidence before any decision. Record only safe action, reference and revision in general audit. A failed audit must roll back the decision. Keep protected evidence in dedicated review history under separate access control.

Bind the saved ID and version, customer and product versions, base and selling units, quantities, price definition and assignment versions, original and applied prices, exception reasons, policy version, site, balance version, FIFO allocation and tracked stock eligibility. Preserve a stable link to the actual reviewer and expiry. A changed basis invalidates use without deleting the historical decision. Do not accept client-supplied eligibility or use a previous decision as a bearer credential. Review expiry after 15 minutes is a proposal.

## Explicit gates before any confirmation

Keep the confirmation operation absent. Obtain separate owner decisions on the tax basis, tax-inclusive or exclusive pricing, applicable rates, exemptions, evidence, rounding, invoice timing, fiscal integration, corrections and offline handling. Document the applicable regulatory review and prove it with fixtures. No tax or invoice policy can be inferred from the KES amounts.

Propose a separate annual SO sequence at the Nairobi business date and one immutable accepted order per draft. Review numbering, sequence gaps, idempotency and the Draft → Submitted → Independently reviewed → Confirmed lifecycle before implementation. Changes must invalidate review. Define withdrawal, cancellation and post-confirmation corrections separately. Confirmation must recheck session, reviewer, scope, draft, active parties, exact conversions, pricing, availability, cost and approvals in a race-safe transaction. It cannot create reservations, issues, invoices, receivables, payments or accounting entries.

Live scope requires verified account-to-person bindings, least-privilege grants, explicit all-site authorization, active warehouse lifecycle, strong authentication, recovery, revocation, auditing and independent commissioning. Preserve the normal launcher's denial when assignment evidence is unavailable. Plan persistent review schema, retention, access control, backup, isolated restore, migration and rollback under separate approval. Withhold a release on failure. No fallback to unrestricted access.

After approval and confirmed-order acceptance, plan one protected stock fulfillment exercise. Bind the exact accepted lines, selected location, traceable lots or serials, remaining quantities, independent posting duty and idempotency key. Recheck physical availability and reconcile actual FIFO slices against stock and the ledger. Review any variance from the estimate. Reservation, partial fulfillment, returns and fiscal documents require separate business decisions.
