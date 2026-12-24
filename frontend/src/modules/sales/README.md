# Draft sales · fictional operator exercise

With [pricing enabled](../../../../backend/src/modules/pricing/README.md), start in **Sales → Price lists** as an authorized manager. Set a default price for an exact item and unit, create a named list, add its prices and assign the customer deliberately. Use History to inspect revisions. Retire an entry to stop its use. Check affected assignments before reactivation.

In **Draft sales**, review the suggestion or explicitly acknowledge skipped terms. Missing prices allow authorized manual entry. A different price requires the override grant and a business reason. Use **Refresh price** after a change. Review **Saved details** for the frozen source and **Check readiness** for current blockers. Approval and confirmation are unavailable. No separate preference switch.

The authorized page is **Sales → Draft sales** at `/sales/drafts`. Use the authenticated disposable fixture only. The permanent installation has no sales setup approval.

1. Search by draft number, named customer or customer number. Narrow by individual or business. Only the latest version appears in the directory.
2. Choose **Create draft sale**, find an active customer and add an active stock item. Choose the selling unit before entering its price. Switching units clears the previous price. Review the displayed base quantity, pack conversion, KES line amounts and draft total. A partial pack, fractional serialized item or fraction of a cent must be corrected.
3. Save. A failed connection can be retried on the same form with the same request key. After closing or reloading an uncertain submission, search for it first. A new form is a new operation.
4. Reopen a saved draft, change quantities or items, or correct the price and give a business reason without personal details. Reselect stale items or customers before saving. A competing edit requires reopening the current version. Earlier versions are read-only.
5. Authorized operators can request the latest print or Excel copy. Both say draft and leave tax unassessed. The workbook uses quantity × conversion for stock units, quantity × selling price for each estimate and SUM for the preview total. Columns J–M contain copied saved values. Local cell edits cannot update Inventory. Excel estimates can differ after editing. Never rely on a preview to approve or post a transaction.

Essential fields and warnings remain visible. Saved details, identity evidence, reasons and earlier versions support deeper review. Both presentation experiences will reuse the same page, rights and services when the shared preference exists. No local switch or separate product. Use the latest draft for warehouse availability and an independent [commercial review](../../../../docs/sales-review.md). Only a separately authorized reviewer can inspect estimated financial evidence in the trial. Keep this evidence outside saved drafts and exports.

The [connected rehearsal](../../../../backend/scripts/sales-browser.test.mjs) uses the existing headless Edge and Playwright Core test environment, a built frontend and a private loopback disposable authenticated replica. It checks keyboard and touch, layout, revision review, print rendering and file download. See the [API, policies and activation boundary](../../../../backend/src/modules/sales/README.md).
