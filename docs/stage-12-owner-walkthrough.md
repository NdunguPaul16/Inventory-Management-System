# Stage 12.5A — Owner walkthrough

## Stock balances — Excel acceptance on fictional data

Use a disposable catalogue with two or more balances. Do not post stock in the persistent catalogue for this test.

1. With balance read access, search for one location and choose **Export this page to Excel**. Open the XLSX in desktop Excel. Check the SKU, unit, location and amounts against the selected page. Confirm a leading zero in a SKU survives.
2. Inspect H7 and J7 in the formula bar, then check the KES total covers just the exported rows. Follow the [worked example](learning-notes-phase-3.1.md) in a copy. Confirm changing the reserved amount updates the unreserved quantity without changing the FIFO value. Verify Inventory remains unchanged.
3. Repeat on a later page. Confirm an empty search has no export button. Check a user lacking balance read permission cannot open the route or obtain balances from the API. Record any Excel repair prompt or download error as a failure. Keep downloaded files private.

## Stage 12.4.1H — Acceptance after approved category initialization

The owner confirmed the 18 December pre-change comparison (PLAN, exit 2). The persistent change remains pending. Start this walkthrough only after separate execution approval and successful application with unchanged originals. A Git ancestry check confirms which code is present and cannot substitute for the operator result.

Use the existing `inventory-category-review` folder as the single development checkout after the [controlled upgrade](local-development.md). Keep its published revision and clean status in the acceptance record. Until then use only the compatibility checkout below to operate on the old layout. Do not start the category build against an unprepared database.

1. Require `npm.cmd run categories:check` to return PASS and 0 after the approved change. Run `npm.cmd run doctor` and `npm.cmd run dev:check` individually, checking `$LASTEXITCODE` after each. Stop on errors, pending account setup or a different target. The check closes itself.
2. Run `npm.cmd run dev:local` and leave the terminal open. Sign in using the existing account at the local URL. Confirm the existing item is uncategorized with its original unit row and historical audit. Record no private identifiers. Authentication can add security events after baseline comparison.
3. For **write rehearsals** use a separate disposable catalogue with fictional records. Use real persistent data only for separately authorized business changes. In Inventory → Categories create a group, search for it, edit its description and try a duplicate with different case and spacing. Expect a helpful conflict and a single record.
4. On Items choose an unclassified test item. Search the category using the keyboard, select it and save. Verify the label, base unit, category filter, clear filter and uncategorized filter. Reopen and check conversion rows. No balance or stock posting should result.
5. Deactivate the group. Confirm the existing link stays visible, new assignments exclude it, and inactive filtering finds it. Reactivate, clear the test item's assignment and check the uncategorized filter again. No hard deletion.
6. Verify authorized audit labels and assignment changes without category free text. Check restricted users cannot read or change categories through the UI or API. Confirm supplier and stock reconciliation remain unchanged. Repeat desktop, narrow display and keyboard navigation. Sign out.
7. Record build, environment, task, expected and actual result, issue and retest. Keep manual, automated and hosted evidence separate. Protected development previews are unsuitable for authenticated acceptance.


For the original database layout use the reviewed application at `6cc9ea1` in the dedicated compatibility worktree. Its folder name reflects the starting commit. Check the actual HEAD before launch. The later category build requires separate upgrade approval. The follow-up reliability worktree is for isolated tests. The account and initialized data live outside both folders. No setup, restore, first-user command or password change is needed. Keep unsaved work private and leave the old editor untouched. Once the guarded launch succeeds, open a fresh tab. Never sign in through a hosted preview during local acceptance.

## Launch from private Windows PowerShell

**Owner checkpoint on 16 December 2026.** The guarded check passed with exit 0 on `072b1ab`. It closed its temporary session by design. Recheck the new compatible version before starting it.

Preserve any unsaved input privately. Do not submit an ambiguous conversion. In the previous worktree, use `npm.cmd run dev:stop` only if that worktree is serving. Wait for the foreground terminal to confirm closure. The stop command uses a dedicated worktree channel. Never kill a process by port or stop MongoDB. If the previous launcher has already closed, skip that step.

From the repository root, on separate lines, run

```powershell
Set-Location .worktrees\inventory-verified-63031dd
git rev-parse --short HEAD
npm.cmd run doctor
$LASTEXITCODE
```

Require the reviewed revision and a zero exit. Generic runtime variables may be absent in this independent setup. Do not create an environment file to silence a warning. If the target, worktree or operator profile is unexpected, stop.

```powershell
npm.cmd run dev:check
$LASTEXITCODE
```

Type the existing database application password only at its hidden local prompt. Require PASS and 0. On STOP, keep the reason code and exit number and investigate before continuing. Never paste credentials or terminal transcripts into chat.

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

The follow-up item interface is included at `6cc9ea1`. When reviewing it, use the existing record in view mode. An earlier ambiguous conversion may show a review notice. Leave it unchanged pending an explicit decision. In an isolated test catalogue, enter BUNDLE as the conversion unit and 10 as the base quantity when one bundle contains ten pieces. Confirm the preview reads `1 BUNDLE = 10 PCS`. A unit entry of `1 BUNDLE` should now show guidance with no misleading equation.

For remaining tasks record pass, blocked, issue or untested, the screen, width, expected behavior and actual behavior. Include no names, screenshots, tokens or database identifiers. The December 16 original authentication pass remains valid for the earlier build. The complete walkthrough requires separate owner evidence.
