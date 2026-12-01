# QUASAR Timesheet Manager -- notes for Claude

Rail Delivery Group's click-and-drag weekly timesheet app with two-way Jira
integration. The live app is **`tauri-app/`** (Tauri v2: Rust + rusqlite
backend, React 19 + TypeScript + Vite frontend). The Python app at the repo
root (`app/`, `app.py`, `tests/`, `packaging/`) is the old version -- leave it
alone. GitHub: `AlexRae-RDG/quasar-timesheet-manager`, branch `main`.

## Keep the docs current (do this with every change)

Whenever behaviour, settings, UI or the release process changes, update **in
the same piece of work**:

1. **This file** -- if a convention, gotcha, command or the project layout changed.
2. **`tauri-app/README.md`** -- the full user/developer docs ("What's new", "Using the
   app", "Project layout"). The root `README.md` is the shorter overview (install,
   update, release steps); update it when install/update/release details change.
3. **The Settings FAQ** (`tauri-app/src/components/FaqSection.tsx`) -- its
   answers are written against how upload/import really behave, so any change to
   uploading, overwriting, warnings, statuses or imports must update the matching
   answers.

Don't wait to be asked, and say in the summary which of these were updated.

## Commands (run from `tauri-app/`)

- Type-check frontend: `npx tsc --noEmit -p tsconfig.json` (a bare `-p ..` checks nothing).
- Rust: `cd src-tauri && cargo check` / `cargo test`.
- Run the real app: `npm run tauri dev` (port 1420). The user often has it running;
  it hot-reloads the frontend and rebuilds Rust on save. Stop it before running
  `cargo check`/`preview_start` if the port or build lock is needed, and relaunch it after.
- Browser-only preview: `npm run dev`, open `http://localhost:1420/?mock=1&onboarded=1`
  (backend mocked by `src/devMock.ts`). Extra flags: `&jira=1` (Jira "connected"),
  `&dept=accreditation`, `&tasks=0`. In the mock, `window.__TAURI_INTERNALS__.invoke(...)`
  can create/update entries; the grid only refetches on week change. Mock Jira keys:
  `QDM-FAIL` upload fails, `QDM-EDITED` / `QDM-GONE` simulate a worklog edited /
  deleted in Jira.
- Scratch data: `QUASAR_DATA_DIR=/tmp/x npm run tauri dev`.

## Conventions and gotchas

- **Settings plumbing**: a new setting needs `AppSettings` + `SaveSettingsInput` +
  `load`/`save` in `src-tauri/src/settings.rs`, `AppSettings` in `src/api/settings.ts`,
  a default in `src/devMock.ts`, and the field passed in **both** `saveSettings` calls
  (`SettingsScreen.tsx`, `OnboardingForm.tsx`). Booleans are stored as "1"/"0".
  Existing-vs-fresh installs are told apart by the `last_run_version` key
  (`seed_fresh_install_defaults`).
- **DB changes**: add the column to `SCHEMA` *and* the `MIGRATIONS` list in `db.rs`.
- **Time entries** snapshot activity name/colour/jira key; `activity_id` is nullable.
  A "No activity" block is `activityId == null && !jiraKey && name === "No activity"`
  (`isBlankEntry`). `UpdateTimeEntry.activityId: null` means "don't touch"; use
  `clearActivity` to remove the activity.
- **Uploading**: `upload_worklogs` POSTs new worklogs and stores `jira_uploaded_at`
  plus a `jira_upload` JSON snapshot (worklog id, ticket, times, notes, Jira's
  `updated`). `update_worklogs` PUTs an existing worklog and is only reached from
  the "Changed since upload" section after a confirmation; `check_worklogs` (GET)
  detects worklogs edited/deleted in Jira. Blocks uploaded before snapshots existed
  can't be updated or removed.
- **Deleting uploaded blocks**: `calendar::delete_time_entry` writes a `deleted_uploads`
  row (worklog id + the *uploaded* time from the snapshot) for any block with
  `jira_uploaded_at`; `create_time_entry` removes it again when undo recreates the block.
  The Upload window lists them under "Deleted since upload" (unticked). Only
  `delete_worklogs` (Jira DELETE) removes a worklog, and only for ones the user ticked
  and confirmed -- `check_deleted_uploads` first warns about ones edited in Jira (default
  "Keep it in Jira"). Nothing else ever deletes a Jira worklog. Rows without a worklog
  id (uploaded before snapshots) can't be removed; the user dismisses a note instead.
- **Archive vs Hide only**: the Edit Activity dialog's `onArchive(closeInJira)` -- Archive
  closes the Jira ticket (best-effort) then `archive_activity`; Hide only skips the close.
  Both set `archived = 1`, which only hides it from `list_activities`. Import from Jira has
  a Hidden tab (`list_all_activities` where `archived`) with Unhide (`unarchive_activity`,
  local only), and hidden tickets' keys are excluded from its importable lists so they
  can't be imported twice. Three screens wire archiving: Activities, Calendar, Template.
- **Jira imports** (`src-tauri/src/qdm.rs`): QDM = Sub-tasks in the QDM project with
  status In Progress / Pipeline / Closed. Accreditation = epics named "Accreditation
  Delivery" -> stories -> your Sub-tasks, plus your Sub-tasks in TISACC, statuses
  Open / In Progress / Pipeline / Closed / Archive. A status name that doesn't
  exist makes Jira reject the whole search. JQL can't walk two hierarchy levels.
- **Update popup**: shows `latest.json`'s `notes` (via the updater plugin's `update.body`).
  Preview it with `?mock=1&onboarded=1&update=1`. The popup only shows notes when the
  *installed* app has this code, so a release's notes first help people updating from it.
- **Windows scale**: `<html>` gets a CSS `zoom` of `1/devicePixelRatio`
  (`lib/windowsScale.ts`). Don't use `vh`/`vw` inside the zoomed root; size modals as
  percentages of `.modal-backdrop`.
- React StrictMode double-invokes state updaters -- keep side effects out of them.
- Per-viewer UI conveniences may use `localStorage` (wrapped in try/catch); anything
  that must persist or that the backend needs goes in settings.
- macOS `sed -i` needs `sed -i ''`.

## Releases

0. Write `release-notes/vX.Y.Z.md`: 3-5 plain, user-facing bullets ("- ..."), no developer
   jargon. The workflow uses it as the Release description **and** as `latest.json`'s
   `notes`, which is what the in-app "Update available" popup shows people. Without the
   file it falls back to commit subjects, which read badly in that popup.
1. Bump the version in `package.json`, `src-tauri/tauri.conf.json`,
   `src-tauri/Cargo.toml` (then `cargo check` to refresh `Cargo.lock`) and
   `src/version.ts`.
2. Commit, push `main`, create an annotated tag `vX.Y.Z`, push the tag.
3. `gh run watch <run id>` (the "Build and release" workflow).
4. The workflow leaves the release as a **draft** -- publish it with
   `gh release edit vX.Y.Z --draft=false` (the updater can't see a draft).
5. Windows users get the in-app update; Mac builds aren't notarized, so Mac users
   download the `.dmg`.

Only commit or release when the user asks. Never commit the untracked `.claude/`,
`Claude outputs/` or `QUASAR-Timesheet-Manager-Windows.zip`. Commit messages end with
the `Co-Authored-By` trailer from the session's attribution instructions.

## Working with the user

- Show UI changes in the running app (or the mock) and let the user try them before
  committing; they commonly iterate on look and wording.
- Say plainly what was tested and what wasn't -- anything that talks to real Jira can
  only be exercised in the mock here.
