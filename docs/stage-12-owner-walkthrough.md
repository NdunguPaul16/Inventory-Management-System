# Stage 12.5A — Owner walkthrough

## 20 December 2026 — Purchasing settings accepted

The owner passed all five purchasing settings checks. See the [purchase order review](purchase-order-review.md) for the separate Phase 3.2 walkthrough using fictional users. No authorization, live order or stock transaction was inferred from those settings checks.

## 20 December 2026 — 12.4.6A and E, two different reviews

For the real item controls, use the 12.4.5F no-save exercise immediately below. Report only which checks passed, failed or were skipped. Do not edit any saved item. The [read-only role check](local-development.md) is separate.

For the proposed workflow, open [the fictional three-box walkthrough](http://127.0.0.1:5173/test/design/handoffs.html) in the current development server. No login or database is required for the example. To use a frontend-only server when the app is closed, run `npm.cmd run dev -w frontend -- --host 127.0.0.1 --strictPort` from the review root and close that server afterwards. Use the existing server if already running.

1. Choose **Quote**, then **Review**. Check why a buyer cannot approve their own work and why stock is still zero.
2. Choose **Delivery**. One box contains 24 pieces. All 72 are ordered, 24 are counted and zero are posted.
3. Choose **Stock**. A different person checks the first box. Only now does the illustration show 24 posted. The remaining two boxes represent KES 960.00.
4. Choose **Invoice**. All 72 are posted in the illustration. Compare the delivered cost and the amount payable. Check the hold guidance for a return.

The figures are fixed examples. These buttons move between illustrations. They cannot order, receive, change a balance or authorize payment. This exercise does not establish acceptance of a working purchase-order system.

## Stage 12.4.5F — Try purchasing settings without saving

1. In the [current local app](http://127.0.0.1:5173/inventory/items), sign in privately with permission to create items. Follow [local operation](local-development.md) if the app is closed. Use **Create item** and keep PCS as the stock unit. Leave saved records alone.
2. Under **How do you buy this item?** verify **Follow the stock unit** and that **Allow partial packs** is off. Choose **Add unit conversion**, select BOX and enter 24 as base quantity.
3. In **Search purchase units** enter “Boxes”. Use Tab and Space or tap the BOX choice. **Quantity in BOX** of 2 should give 48 PCS. Try 0.5 and check the whole-pack warning.
4. Select **Allow partial packs**. The same half box now shows 12 PCS. Zero should give a helpful warning. The sample is never saved. Clear the search and switch back to the stock unit.
5. Choose **Cancel**. The item list and any historical unit warning remain as before. No receipt, stock entry or approval is involved. Record any failed step and screen size only. Saving and reopening was tested separately with disposable data.

## Stage 12.4.3F — Optional purchase-unit design feedback

Use the [local design preview](http://127.0.0.1:5173/test/design/units.html) while Inventory is running in the review checkout. The sample uses fictional cabinet handles. It never opens or changes a catalogue record. Try **Boxes** and enter 2.5. Check the result of 60 PCS and the split-pack message. Enter zero to see the field guidance. Use **Reset example** to return to PCS. Only a design decision is being requested. No stock or purchase document is created.

## Stage 12.4.2 — Review units without changing records

1. Use the [current local development checkout](local-development.md). In Items, choose **Review units**. Check that any original ambiguous code and its exact factor appear beside a suggested code. The report includes inactive items. If **Check more items** appears, continue until **Review complete**.
2. Select **Include items without warnings** to see ordinary codes too. Close the report. It never applies suggestions.
3. Open **Create item** without saving. Keep PCS as the base. Choose **Add unit conversion**, type “bundles” and select BUNDLE using arrows and Enter or by tapping it. Enter 10 as the base quantity. Verify **1 BUNDLE = 10 PCS**.
4. Expand **Try a quantity**, enter 0.5 and verify 5 PCS. Check that zero prompts for a positive amount. A sample is private to the form. Choose **Cancel**. No item creation, existing record edits or stock posting are needed.
5. Report only whether each control worked. Keep business data, identifiers, passwords and screenshots private. A successful walkthrough establishes local usability only.

## Stock balances — Excel acceptance on fictional data

Use a disposable catalogue with two or more balances. Do not post stock in the persistent catalogue for this test.

1. With balance read access, search for one location and choose **Export this page to Excel**. Open the XLSX in desktop Excel. Check the SKU, unit, location and amounts against the selected page. Confirm a leading zero in a SKU survives.
2. Inspect H7 and J7 in the formula bar, then check the KES total covers just the exported rows. Follow the [worked example](learning-notes-phase-3.1.md) in a copy. Confirm changing the reserved amount updates the unreserved quantity without changing the FIFO value. Verify Inventory remains unchanged.
3. Repeat on a later page. Confirm an empty search has no export button. Check a user lacking balance read permission cannot open the route or obtain balances from the API. Record any Excel repair prompt or download error as a failure. Keep downloaded files private.

## Stage 12.4.1H — Acceptance after approved category initialization

The owner approved and applied the category extension on 18 December at `9047ffc`. The result confirmed an empty catalogue, 18 collections, 49 indexes and unchanged original records. For new sessions use the [current launch instructions](#launch-from-private-windows-powershell). The following is the one-time acceptance sequence. Do not repeat recorded passes without a relevant change.

1. Require `npm.cmd run categories:check` to return PASS and 0 after the approved change. Run `npm.cmd run doctor` and `npm.cmd run dev:check` individually, checking `$LASTEXITCODE` after each. Stop on errors, pending account setup or a different target. The check closes itself.
2. Run `npm.cmd run dev:local` and leave the terminal open. Sign in using the existing account at the local URL. Confirm the existing item is uncategorized with its original unit row and historical audit. Record no private identifiers. Authentication can add security events after baseline comparison.
3. For **write rehearsals** use a separate disposable catalogue with fictional records. Use real persistent data only for separately authorized business changes. In Inventory → Categories create a group, search for it, edit its description and try a duplicate with different case and spacing. Expect a helpful conflict and a single record.
4. On Items choose an unclassified test item. Search the category using the keyboard, select it and save. Verify the label, base unit, category filter, clear filter and uncategorized filter. Reopen and check conversion rows. No balance or stock posting should result.
5. Deactivate the group. Confirm the existing link stays visible, new assignments exclude it, and inactive filtering finds it. Reactivate, clear the test item's assignment and check the uncategorized filter again. No hard deletion.
6. Verify authorized audit labels and assignment changes without category free text. Check restricted users cannot read or change categories through the UI or API. Confirm supplier and stock reconciliation remain unchanged. Repeat desktop, narrow display and keyboard navigation. Sign out.
7. Record build, environment, task, expected and actual result, issue and retest. Keep manual, automated and hosted evidence separate. Protected development previews are unsuitable for authenticated acceptance.


## Launch from private Windows PowerShell

Use the existing `inventory-category-review` worktree. Preserve the previous compatibility checkout for history only. If the current session is already running, use its local address. Otherwise start in the repository root. Run the commands individually and stop on an unexpected revision or failure.

```powershell
Set-Location .worktrees\inventory-category-review
git status --short
git rev-parse --short HEAD
npm.cmd run doctor
$LASTEXITCODE
npm.cmd run dev:check
$LASTEXITCODE
```

The operator profile supplies the local settings. Generic environment warnings can be expected. Enter the application database password only at the hidden prompt. Require PASS and exit 0. The check closes its temporary runtime. Never share credentials or private records.

### Start the application

Run this command in the verified worktree. Enter the existing database application password at the hidden prompt and leave the terminal open.

```powershell
npm.cmd run dev:local
```

Use the foreground loopback URL, normally [the local application](http://127.0.0.1:5173). Stop if it reports account setup pending. Use the existing application administrator at the sign-in page. A runtime switch rotates signing keys and requires a fresh login.

## Read-only business walkthrough

Authentication and audit viewing can create security events. Do not enter sample records, change permissions or post stock here. Use disposable data for write rehearsals.

1. Confirm Inventory inc on the login screen and in the header area. On Overview, check the setup guidance about locations, units and opening balances. Choose an available shortcut. No invented metrics should appear.
2. Expand and collapse Inventory with Enter and Space. Follow Items and Locations. Review the list or instructions for an empty catalogue. Try a search and clear it. Do not save changes.
3. Use the supplier shortcut, search, clear the filter and check any available page controls. Mark paging untested if there is only one page.
4. Open Roles and compare human-readable descriptions with the permission codes. Avoid changing assignments. Unfinished modules should be absent from the main menu.
5. In Audit history, choose today's Nairobi date for both bounds. Locate the sign-in by label and compare the Nairobi display with UTC. Open no private data in a shared screen.
6. On a desktop, try keyboard-only navigation, browser zoom and the narrow responsive device view. Confirm the drawer receives focus, Escape dismisses it and focus returns. Check for clipping and horizontal scrolling. A phone cannot use the computer's loopback URL. Keep the launcher on loopback. Record physical-device review separately.
7. Sign out, revisit a protected link and verify the login screen. Stop with Ctrl+C in the launcher or `npm.cmd run dev:stop` from the same worktree. Wait for closure.

## Feedback

On 16 December the owner reported a user-friendly interface, successful creation and display of an active raw material, access to its edit controls and an empty balance list. The private read-only check confirmed a linked item creation and no posting. See [the partial acceptance record](stage-11-operational-acceptance.md). The first item is real. Do not repeat item creation or post a test quantity on the operator database.

On the current review checkout, leave the existing item and historical conversion unchanged. For isolated input tests only, enter BUNDLE as the conversion unit and 10 as the base quantity. Verify the preview reads `1 BUNDLE = 10 PCS`. A unit entry of `1 BUNDLE` should show guidance without a misleading equation.

For remaining tasks record pass, blocked, issue or untested, the screen, width, expected behavior and actual behavior. Include no names, screenshots, tokens or database identifiers. The December 16 original authentication pass remains valid for the earlier build. The complete walkthrough requires separate owner evidence.
