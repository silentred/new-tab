# Task 4 Report

## Outcome

- Added a Manifest V3 new-tab override that builds to a directly loadable `apps/extension/dist/` directory with no remote scripts, content scripts, or host permissions.
- Added the responsive Chinese home UI, grouped site grid, polished empty state, local text tiles, add menus, and accessible site/group controls matching the approved visual direction.
- Added the shared, viewport-centered modal editor for creating, editing, moving, and deleting sites and groups. Non-empty group deletion explicitly confirms its receiving group and never renders an unusable empty destination picker. Validation is inline and stale field errors clear as the user corrects input; failed background saves keep the dialog and entered values open; Esc and successful saves restore focus.
- Subscribed the home page to `chrome.storage.onChanged`, then performed the initial read, applying only non-decreasing revisions.

## Test-first evidence

1. Added `apps/extension/test/build.mjs` before production files.
2. Ran `pnpm --filter @newtab/extension exec node test/build.mjs` from `apps/extension`.
3. Observed the expected RED result: `ENOENT: no such file or directory, open 'dist/manifest.json'`.
4. Implemented the build and UI, then observed the smoke test pass.

## Verification

- `pnpm --filter @newtab/extension typecheck && pnpm --filter @newtab/extension build && pnpm --filter @newtab/extension smoke` — passed; Vite produced `dist/newtab.html`, `dist/background.js`, local CSS and local JS assets.
- `pnpm check` — passed: all workspace typechecks, 37 tests, extension build, and Worker dry-run build. Wrangler emitted only its upstream CLI recommendation banner.
- `pnpm --filter @newtab/extension smoke` — passed again against the final build.
- `git diff --check` — passed.
- Parent Chrome 147 check — new-tab override, seeded grid, add/edit/cancel, and two-tab update smoke passed. The resulting screenshot also caught and drove the dialog centering fix.

## Remaining manual check

- Chrome profile interaction testing is intentionally left to the parent as requested. The generated `apps/extension/dist/` is ready for unpacked loading.

## Review follow-up

- The settings control is now rendered only when `chrome.runtime.getManifest().options_page` is registered, so the Task 4 intermediate manifest no longer exposes a dead control. Rejected `openOptionsPage()` calls show an inline, user-visible retry message.
- The bookmark document and revision now live in one snapshot state. Monotonic updates replace that snapshot atomically without calling another setter from inside a state updater.
- Follow-up verification: `pnpm --filter @newtab/extension typecheck`, build, and smoke all passed.
