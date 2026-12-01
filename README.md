# QUASAR Timesheet Manager

A free, self-hosted desktop timesheet for Rail Delivery Group, inspired by Toggl
Track's weekly timeline: click-and-drag time blocking, activities grouped into
colour-coded projects, and Jira integration both ways. Import the tickets assigned
to you from Jira, and send your time back as worklogs, day by day. Everything runs
locally on your machine with no account or server; all data lives in one SQLite
file. The only network calls are to Jira (and to GitHub, to check for updates).

The app lives in [`tauri-app/`](tauri-app/): [Tauri](https://tauri.app/) (a Rust
backend) with a React + TypeScript frontend. It replaced the original
Python/Tkinter app, which still sits in this repo (`app/`, `app.py`, `tests/`,
`packaging/`) but is no longer built or released.

**[`tauri-app/README.md`](tauri-app/README.md) is the full, current guide** to every
feature and to the code. This file covers installing, updating and releasing.
Inside the app, **Settings → FAQ** answers the most common questions about uploading.

## Install and get started

No Python, Terminal, Node or git needed.

1. Open the **[Releases](https://github.com/AlexRae-RDG/quasar-timesheet-manager/releases)**
   page and pick the newest release. The repo is public, so no GitHub account is needed.
2. Download the installer for your computer:
   - **Mac:** `QUASAR-Timesheet-Manager-for-Mac-<version>.dmg`
   - **Windows:** `QUASAR-Timesheet-Manager-for-Windows-<version>.exe`
3. Install it.
   - **Mac:** open the `.dmg` and drag the app into `/Applications`. The first launch
     needs a right-click (or Control-click) → **Open** → **Open**, because the app
     isn't notarized with Apple yet. After that, open it normally.
   - **Windows:** run the `.exe`. SmartScreen may warn about an "unrecognized app" the
     first time. Click **More info** → **Run anyway**.
4. **First launch:** a short setup form asks for your name, your department
   (Quality Assurance or Accreditation) and your Jira connection (site URL, email and
   API token), then a guided tour walks through each tab. All of it can be changed
   later in **Settings**. See below for the API token.

Your data stays on your own computer; nothing is shared between colleagues.

### Getting a Jira API token

The token lets the app import your tickets and upload worklogs as you. The setup form and
**Settings → Jira Cloud Upload** both have a **Get an API token** link.

1. Open `id.atlassian.com/manage-profile/security/api-tokens` and sign in with your
   `raildeliverygroup.atlassian.net` account.
2. Click **Create API token** and give it a label (for example `QUASAR Timesheet
   Manager`).
3. Click **Create** and copy the token straight away. Atlassian only shows it once.
4. Paste it into the app's **API Token** field and save. The app runs a quick
   connection test and tells you whether it worked.

The token is kept in your computer's own secure storage (macOS Keychain, Windows
Credential Manager), never in the timesheet database, and it's never shown again once
saved. Treat it like a password: it acts as you in Jira. To revoke one, click **Revoke**
next to its label on the same Atlassian page, then save a new one in the app.

## What it does

- **Timesheet:** drag out time blocks on a weekly calendar, each linked to an Activity.
  Each day's working hours are marked with start and end lines and hatching outside them,
  and Settings can show extra hours either side. Blocks can also have no Activity at
  all (just a description).
- **Import from Jira:** pull the sub-tasks assigned to you in as Activities (QDM sub-tasks
  for Quality Assurance; Accreditation sub-tasks across many projects).
- **Upload to Jira:** a day-by-day upload window. Tick the days you want, plan ahead and
  leave future days unticked, or send the whole week in one click. Uploading only ever
  adds worklogs; a block you change or delete afterwards can be updated or removed in Jira, but only after you
  tick it and confirm. Warnings appear for days over your working hours or with
  overlapping blocks.
- **Template, Summary, Outlook import:** a recurring weekly template, hour totals by
  project or activity, and import of meetings from a shared calendar link.
- **Optional extras** (off by default on a fresh install): Notes, a Tasks kanban board,
  a Pomodoro timer and a Timer bar. Turn them on in **Settings → Optional Features**.
- **Settings → FAQ:** plain-language answers about what uploading does and doesn't change.

Where your data lives: `~/.jira_timesheet/timesheet.db` (SQLite) on both Mac and Windows,
the same file the old Python app used. Updating the app never touches it, and an older
database is upgraded in place the first time a newer version opens it.

## Updating the app

A few seconds after launch the app checks GitHub for a newer release. On **Windows** it
offers a one-click update that downloads, installs and restarts into the new version.
Choosing **Later** won't ask again until something newer ships, and **Settings →
Updates** can check at any time.

On **Mac** the in-app update isn't available yet (the app isn't notarized), so download
the newest `.dmg` from the Releases page and drag it over the old copy.

## For developers

Requires [Node.js](https://nodejs.org/) 18+ and [Rust](https://www.rust-lang.org/tools/install),
plus Tauri's [platform prerequisites](https://tauri.app/start/prerequisites/) (Xcode Command
Line Tools on Mac; Visual Studio Build Tools and WebView2 on Windows).

```bash
cd tauri-app
npm install
npm run tauri dev
```

- Layout, scratch-data mode (`QUASAR_DATA_DIR`) and the browser-only `?mock=1` preview are
  explained in [`tauri-app/README.md`](tauri-app/README.md).
- Checks: `npx tsc --noEmit -p tsconfig.json` (in `tauri-app/`), and `cargo check` /
  `cargo test` (in `tauri-app/src-tauri/`).
- [`CLAUDE.md`](CLAUDE.md) holds the project conventions and gotchas used when working on
  the code with Claude, including the rule to keep the docs and the Settings FAQ up to
  date with every change.

### Cutting a release

`.github/workflows/release.yml` builds the app on GitHub's macOS and Windows runners
(via [`tauri-apps/tauri-action`](https://github.com/tauri-apps/tauri-action)) whenever a
version tag is pushed.

1. Write `release-notes/v2.9.0.md` (matching the tag): a few plain bullets on what's new.
   The release workflow uses it as the release description and puts it in the in-app
   "Update available" popup. Then bump the version in all four places, which are kept in sync by hand:
   `tauri-app/package.json`, `tauri-app/src-tauri/tauri.conf.json`,
   `tauri-app/src-tauri/Cargo.toml` (then run `cargo check` so `Cargo.lock` follows) and
   `tauri-app/src/version.ts`'s `APP_VERSION`. Commit and push `main`.
2. Tag and push the tag (names must look like `v2.9.0`):

   ```bash
   git tag -a v2.9.0 -m "v2.9.0"
   git push origin v2.9.0
   ```

3. Watch the **Actions** tab (or `gh run watch`). The macOS job builds one universal
   binary for Intel and Apple Silicon; Windows builds the NSIS `.exe` only. A final
   `finalize-release-assets` job then writes the release description (from
   `release-notes/<tag>.md`, or the commit history if there isn't one) and copies it into
   `latest.json` for the update popup, renames the installers so it's obvious which OS each is for, patches
   `latest.json` to match, and drops the redundant `.sig` files.
4. The release is left as a **draft** on purpose, so you can check both installers are
   attached. **Publish it** on GitHub, or run `gh release edit v2.9.0 --draft=false`. The
   in-app updater and the Releases page can't see a draft.

You can also run **Actions → Build and release → Run workflow** without a tag to test the
build. It uploads workflow artifacts instead of a release.

Signing needs the `TAURI_SIGNING_PRIVATE_KEY` repo secret (Settings → Secrets and
variables → Actions), which signs `latest.json` and the update artifacts so the app can
trust what it downloads. It was generated once with `tauri signer generate`; only the
private half is stored (as that secret) and the public half is in `tauri.conf.json`'s
`plugins.updater.pubkey`. If the secret is lost you'd need a new keypair and to update both
places. A local `npm run tauri build` needs the same key in the environment, or
`createUpdaterArtifacts` temporarily set to `false` (fine for local testing, not for
anything given to a colleague).

### The old Python app

The original Python/Tkinter version (`app/`, `app.py`, `tests/`, `packaging/`, the
`Start Free Timesheet.*` launchers and `Update and Reinstall App.command`) is kept for
reference only. It had manual CSV import and export for Jira, which the current app
doesn't. Its documentation was removed from this README; see the git history before
v2.9.0 if you need it.
