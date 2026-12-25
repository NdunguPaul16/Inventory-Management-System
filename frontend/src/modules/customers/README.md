# Customers

Use **Sales → Customers** with authorized fictional accounts on a disposable target. The page uses the existing navigation, route permission gate, lazy loading, catalogue search, card and status components. The backend rechecks rights independently. The current operator database has no activation approval.

1. Search by the start of a name or customer number, narrow by type or status and use Previous or Next. Clear restores all statuses. Inactive profiles remain readable.
2. Choose **Create customer**, enter a name and choose **Individual** or **Business**. Expand **Contact details (optional)** only when needed. A customer number is assigned when the server commits the record. Check any match warning. Open the existing customer to use it, or confirm these are different customers after comparing the entries. Opening another profile leaves the form. Changing input requires a new review. Retry a failed connection on the same form. If the page was closed, search first.
3. Choose **View** to verify identity and status. Expand **Record details** for the saved dates. No personal contacts appear in search rows.
4. Choose **Select** on an active customer. The server checks eligibility again. A stale version requires another review. Clear the page selection when finished. This selection is temporary and creates no transaction.
5. With the appropriate grants, **Edit customer** changes name and contacts. Clear a contact only to remove it. The number and type remain fixed. **Deactivate** and **Reactivate** require an additional confirmation. If someone has changed the profile, cancel and reopen it to review their changes.
6. An unavailable directory requires operator review. Do not initialize a database from the frontend or bypass a permission denial.

Simple presentation keeps identity, eligibility and duplicate warnings prominent. Optional record details use standard disclosure. The future shared preference can expand those same authorized details without new endpoints or extra privileges. No local toggle. Standard and Compact use this same route.

Automated UI checks live in [the customer test](../../../test/customers.test.tsx). The [desktop and touch rehearsal](../../../../backend/scripts/customers-browser.test.mjs) uses a built frontend, existing Playwright Core and Edge installation, a loopback-only authenticated disposable replica and synthetic operators. It never uses a live account. See [backend boundaries and activation gates](../../../../backend/src/modules/customers/README.md).
