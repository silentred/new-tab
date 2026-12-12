# Task 2 Evidence Report

## Outcome

- Added pure snapshot comparison, directional confirmation, stale revision/ETag rejection, and disconnect behavior.
- Extended persisted local state with validated binding, backup, and issue metadata while preserving compatibility with local-only state.
- Added the settings Port protocol for preview, bind, cancel, disconnect, and status. Responses contain comparison counts/status only and never credentials or tokens.
- Binding sessions are exclusive across settings Ports, are invalidated by replacement/cancel/disconnect, and use a pause/drain hook (`setSyncPause`) for Task 4 integration.
- Bind re-reads the cloud snapshot and then the latest local state before any push. Pull commits the remote document and local backup atomically. Local edits preserve binding metadata, retain the latest ETag, and set `pending` while bound.
- Failed or uncertain confirmation is not replayed; the background reports the error and performs a fresh GET comparison.

## TDD Evidence

- Initial targeted run failed because `src/binding.ts` did not exist and store validation stripped sync metadata.
- Session regressions then failed because there was no settings Port listener.
- Race regressions failed before their fixes: an edit during the bind GET still allowed one PUT, and two settings Ports could each retain a valid comparison.
- All of those tests pass after the minimal implementation changes.

## Verification

- `pnpm --filter @newtab/extension test` — 24 tests passed, 0 failed.
- `pnpm --filter @newtab/extension typecheck` — passed (`tsc --noEmit`).
- `git diff --check` — passed with no whitespace errors.

## Port Contract

- Requests: `{kind:'preview',candidate}`, `{kind:'bind',direction,session}`, `{kind:'cancel'|'disconnect'|'status'}`.
- Responses: `{kind:'compared',view,session}`, `{kind:'status',base?,enabled,pending,issue?}`, `{kind:'error',code}`.
- Only a Port named `settings` from the extension's exact `settings.html` URL is accepted.

## Notes

- This task exposes the pause/resume hook but intentionally does not implement scheduled or daily synchronization.
- A PUT already issued is allowed to settle, but an invalidated session does not persist its candidate binding or claim that the cloud write was undone.

## Round 1 Review Fixes

- Cancel and Port disconnect now always invalidate the session, including after a PUT has started. The request may settle remotely, but its candidate binding is not persisted or replayed after invalidation.
- A superseding settings Port retains ownership when an earlier request completes.
- Binding persistence uses a guarded store update. If cancellation occurs while `chrome.storage.local.set` is pending, the store restores the captured prior state before releasing its serialized queue, but only when storage still exactly matches the cancelled candidate.
- A newer persisted state is never overwritten by guarded rollback.
- Status storage failures return `{kind:'error',code:'service'}` instead of creating an unhandled rejection.

### Round 1 Regression Evidence

- Red: cancelled PUT caused the superseding bind to fail stale; cancelled pull exposed the new candidate to queued status; failed status reads escaped as unhandled errors.
- Green: targeted binding/store suite passes 14 tests, including cancellation during PUT, cancellation during asynchronous save, newer-state preservation, superseding Port ownership, and structured status errors.
- The explicit binding/cloud/model/store set passes 28 tests. The workspace-wide extension test/typecheck commands are temporarily blocked by another lane's untracked `test/icon.test.ts`, which imports the not-yet-present `src/icon-model.ts`; no Task 2 file depends on that module.
- After that concurrent icon module appeared, the fresh full verification passed: 29 extension tests, 0 failures, and `tsc --noEmit` completed successfully.
