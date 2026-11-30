import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  clearJiraToken,
  computeDefaultEmail,
  DEPARTMENTS,
  JIRA_API_TOKEN_URL,
  itemLabelForDepartment,
  resetOnboarding,
  saveJiraToken,
  saveSettings,
  verifyJiraCredentials,
  type AppSettings,
} from "../api/settings";
import { Dropdown, DropdownOption } from "../components/Dropdown";
import { FaqSection } from "../components/FaqSection";
import {
  createOutlookCalendar,
  deleteOutlookCalendar,
  listOutlookCalendars,
  updateOutlookCalendar,
  type OutlookCalendar,
} from "../api/outlookCalendars";
import { NumberField } from "../components/NumberField";
import { ThemeSwatch } from "../components/ThemeSwatch";
import { UpdateAvailableModal } from "../components/UpdateAvailableModal";
import { WEEKDAY_LABELS, WEEKEND_LABELS } from "../lib/date";
import { isWorkingDay } from "../lib/workHours";
import { useStickyHeader } from "../lib/useStickyHeader";
import { checkForUpdate, type Update } from "../api/updater";
import { APP_VERSION } from "../version";
import {
  CUSTOM_THEME_ID,
  DARK_THEME_ID,
  DEFAULT_CUSTOM_SEEDS,
  GLASSY_THEME_ID,
  LIGHT_THEME_ID,
  NEBULA_THEME_ID,
  resolveThemeId,
  SOLAR_FLARE_THEME_ID,
} from "../theme/palettes";

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

const HEADER_STYLES: Array<{ id: AppSettings["headerStyle"]; label: string }> = [
  { id: "standard", label: "Standard" },
  { id: "compact", label: "Compact" },
  { id: "hidden", label: "Hidden" },
];

const UPLOAD_DEFAULTS: Array<{ id: AppSettings["uploadDefault"]; label: string }> = [
  { id: "to_today", label: "Days up to today" },
  { id: "whole_week", label: "Whole week" },
];

const START_HOUR_OPTIONS = Array.from({ length: 24 }, (_, i) => i);
const END_HOUR_OPTIONS = Array.from({ length: 24 }, (_, i) => i + 1);
const DAY_LABELS = [...WEEKDAY_LABELS, ...WEEKEND_LABELS];

const SHORTCUTS: Array<{ keys: string; description: string }> = [
  { keys: "Click + drag", description: "Create a time block (or move/resize an existing one)" },
  { keys: "Ctrl / Cmd + click a block", description: "Duplicate that block in place" },
  { keys: "Ctrl / Cmd + drag a block", description: "Duplicate that block to wherever you drop it" },
  { keys: "Shift + click a block", description: "Duplicate that block and open it for editing" },
  { keys: "Double-click a block", description: "Edit its Activity and notes" },
  { keys: "Delete / Backspace", description: "Delete the selected block" },
  { keys: "Escape", description: "Deselect, disarm the current Activity, or close a dialog" },
  { keys: "Right-click", description: "Disarm the current Activity" },
  { keys: "Arrow keys", description: "Nudge the selected block (Timesheet only)" },
  { keys: "Ctrl / Cmd + Z", description: "Undo (Timesheet only)" },
  { keys: "Ctrl / Cmd + Shift + Z (or + Y)", description: "Redo (Timesheet only)" },
  { keys: "Enter in a text field", description: "Save the dialog" },
  { keys: "Shift + Enter in Notes", description: "Insert a newline instead of saving" },
];

type SaveState = "idle" | "saving" | "saved" | "error";
type JiraVerifyState =
  | { kind: "idle" }
  | { kind: "verifying" }
  | { kind: "success"; displayName: string }
  | { kind: "error"; message: string };
type UpdateCheckState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "upToDate" }
  | { kind: "available"; update: Update }
  | { kind: "error"; message: string };

export function SettingsScreen({
  settings,
  onChange,
}: {
  settings: AppSettings;
  onChange: (patch: Partial<AppSettings>) => void;
}) {
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckState>({ kind: "idle" });
  const [jiraTokenInput, setJiraTokenInput] = useState("");
  const [jiraVerify, setJiraVerify] = useState<JiraVerifyState>({ kind: "idle" });
  const teamLabel = itemLabelForDepartment(settings.department);
  const { headerRef, bgRef } = useStickyHeader<HTMLElement>();

  const resolvedThemeId = resolveThemeId(settings.themeMode);

  const setThemeId = (id: string) => onChange({ themeMode: id });
  const setCustomSeeds = (seeds: AppSettings["customTheme"]) => onChange({ customTheme: seeds });

  // Lets each hex field hold a mid-edit string (e.g. backspaced down to
  // "#4C") without that half-typed value ever reaching customTheme (and so
  // the live theme preview) -- only a syntactically complete hex commits.
  // Resyncs whenever customTheme changes from outside a completed edit here
  // (switching themes away and back, Reset to default) -- a change that
  // originated from typing a valid hex below just resyncs to the same
  // value, a no-op.
  const [customColorDrafts, setCustomColorDrafts] = useState<AppSettings["customTheme"]>(settings.customTheme);
  useEffect(() => {
    setCustomColorDrafts(settings.customTheme);
  }, [settings.customTheme]);

  function handleCustomColorChange(key: "appBg" | "panelBg" | "textPrimary" | "accent", value: string) {
    setCustomColorDrafts({ ...customColorDrafts, [key]: value });
    if (HEX_COLOR_RE.test(value)) setCustomSeeds({ ...settings.customTheme, [key]: value.toUpperCase() });
  }

  function handleCustomColorBlur(key: "appBg" | "panelBg" | "textPrimary" | "accent") {
    const draft = customColorDrafts[key];
    setCustomColorDrafts({
      ...customColorDrafts,
      [key]: HEX_COLOR_RE.test(draft) ? draft.toUpperCase() : settings.customTheme[key],
    });
  }

  // A real list now (see outlook_calendars.rs), not a single settings
  // field -- fetched here the same way Activities fetches Projects, rather
  // than folded into the settings object App.tsx already holds, since nothing
  // else on this screen needs to react to it living there.
  const [calendars, setCalendars] = useState<OutlookCalendar[]>([]);
  const [calendarForm, setCalendarForm] = useState<{ mode: "new" } | { mode: "edit"; id: number } | null>(null);
  const [calendarLabel, setCalendarLabel] = useState("");
  const [calendarUrl, setCalendarUrl] = useState("");
  const [calendarError, setCalendarError] = useState<string | null>(null);

  useEffect(() => {
    listOutlookCalendars().then(setCalendars).catch(() => {});
  }, []);

  function openNewCalendarForm() {
    setCalendarForm({ mode: "new" });
    setCalendarLabel("");
    setCalendarUrl("");
    setCalendarError(null);
  }

  function openEditCalendarForm(cal: OutlookCalendar) {
    setCalendarForm({ mode: "edit", id: cal.id });
    setCalendarLabel(cal.label);
    setCalendarUrl(cal.icsUrl);
    setCalendarError(null);
  }

  function cancelCalendarForm() {
    setCalendarForm(null);
  }

  async function saveCalendarForm() {
    if (!calendarForm) return;
    if (!calendarLabel.trim() || !calendarUrl.trim()) {
      setCalendarError("Enter both a name and a calendar link.");
      return;
    }
    try {
      if (calendarForm.mode === "new") {
        const created = await createOutlookCalendar({ label: calendarLabel.trim(), icsUrl: calendarUrl.trim() });
        // React StrictMode can invoke a functional setState updater more
        // than once in dev -- guarding on the id already being present
        // keeps a double-invoke from adding the same freshly created
        // calendar twice (same root cause as ActivitiesScreen's own
        // onProjectCreated guard).
        setCalendars((prev) => (prev.some((c) => c.id === created.id) ? prev : [...prev, created]));
      } else {
        const updated = await updateOutlookCalendar({
          id: calendarForm.id,
          label: calendarLabel.trim(),
          icsUrl: calendarUrl.trim(),
        });
        setCalendars((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      }
      setCalendarForm(null);
    } catch (e) {
      setCalendarError(String(e));
    }
  }

  async function removeCalendar(id: number) {
    await deleteOutlookCalendar(id);
    setCalendars((prev) => prev.filter((c) => c.id !== id));
  }

  // Sends the mandatory form + guided tour back through as if this were a
  // Keeps Email auto-filled as firstname.lastname@raildeliverygroup.com
  // while it's still in sync with the current name -- the moment someone
  // types their own value into Email directly, it stops following further
  // name edits (see the field's own onChange below).
  function handleNameChange(patch: { firstName?: string; lastName?: string }) {
    const nextFirst = patch.firstName ?? settings.firstName;
    const nextLast = patch.lastName ?? settings.lastName;
    const wasAutoEmail =
      settings.email === "" || settings.email === computeDefaultEmail(settings.firstName, settings.lastName);
    onChange(wasAutoEmail ? { ...patch, email: computeDefaultEmail(nextFirst, nextLast) } : patch);
  }

  // One button does both jobs now -- profile/theme/etc. always save, and if
  // there's text in API Token it's also verified and stored in the same
  // click. These used to be two separate buttons (a "Save & Verify" lower
  // down, under the general "Save Settings" at the top); merging Jira into
  // the Profile card made that second button easy to miss entirely, so
  // someone could type a token, click the big "Save Settings" up top, and
  // walk away thinking they were connected when the token was never
  // actually verified or written to the keychain.
  async function handleSave() {
    setSaveState("saving");
    try {
      await saveSettings({
        displayName: `${settings.firstName} ${settings.lastName}`.trim(),
        firstName: settings.firstName,
        lastName: settings.lastName,
        email: settings.email,
        department: settings.department,
        themeMode: settings.themeMode,
        customTheme: settings.customTheme,
        workHours: settings.workHours,
        calendarStartHour: settings.calendarStartHour,
        calendarEndHour: settings.calendarEndHour,
        showWeekends: settings.showWeekends,
        uploadDefault: settings.uploadDefault,
        headerStyle: settings.headerStyle,
        showTimerBar: settings.showTimerBar,
        notesEnabled: settings.notesEnabled,
        tasksEnabled: settings.tasksEnabled,
        pomodoroEnabled: settings.pomodoroEnabled,
        pomodoroFocusMinutes: settings.pomodoroFocusMinutes,
        pomodoroShortBreakMinutes: settings.pomodoroShortBreakMinutes,
        pomodoroLongBreakMinutes: settings.pomodoroLongBreakMinutes,
        pomodoroSessionsBeforeLong: settings.pomodoroSessionsBeforeLong,
        pomodoroSound: settings.pomodoroSound,
        jiraSiteUrl: settings.jiraSiteUrl,
        jiraEmail: settings.email,
        sidebarWidth: settings.sidebarWidth,
      });

      if (jiraTokenInput.trim()) {
        setJiraVerify({ kind: "verifying" });
        try {
          const displayName = await verifyJiraCredentials(settings.jiraSiteUrl, settings.email, jiraTokenInput);
          await saveJiraToken(jiraTokenInput);
          setJiraTokenInput("");
          onChange({ hasJiraToken: true });
          setJiraVerify({ kind: "success", displayName });
        } catch (e) {
          setJiraVerify({ kind: "error", message: String(e) });
        }
      }

      setSaveState("saved");
      setTimeout(() => setSaveState("idle"), 1500);
    } catch (e) {
      setSaveState("error");
      console.error(e);
    }
  }

  async function handleClearToken() {
    await clearJiraToken();
    onChange({ hasJiraToken: false });
    setJiraVerify({ kind: "idle" });
  }

  // Reloading is the simplest way back to App.tsx's very first settings
  // fetch -- it re-reads onboardingCompleted fresh and drops straight into
  // the mandatory form, same path a genuinely new install takes. Existing
  // Profile/Jira/theme settings aren't touched, so the form comes back
  // pre-filled rather than blank.
  // A working day always has end > start (the End dropdown only offers
  // later hours than Start), so the one way to get end <= start is the
  // "Working" checkbox below -- which stores a day off as start == end.
  function setDayHours(index: number, patch: { start?: number; end?: number; working?: boolean }) {
    const current = settings.workHours[index];
    let next = { ...current };
    if (patch.working === false) {
      next = { start: current.start, end: current.start };
    } else if (patch.working === true) {
      next = { start: 9, end: 17 };
    } else {
      next = { start: patch.start ?? current.start, end: patch.end ?? current.end };
      if (next.end <= next.start) next.end = Math.min(24, next.start + 1);
    }
    onChange({ workHours: settings.workHours.map((h, i) => (i === index ? next : h)) });
  }

  function applyMondayToAllDays() {
    const monday = settings.workHours[0];
    onChange({ workHours: settings.workHours.map(() => ({ ...monday })) });
  }

  async function handleReplayTour() {
    await resetOnboarding();
    window.location.reload();
  }

  async function handleCheckForUpdates() {
    setUpdateCheck({ kind: "checking" });
    try {
      const update = await checkForUpdate();
      setUpdateCheck(update ? { kind: "available", update } : { kind: "upToDate" });
    } catch (e) {
      setUpdateCheck({ kind: "error", message: String(e) });
    }
  }

  return (
    <div className="app-shell">
      <header ref={headerRef} className="page-header page-header-sticky">
        <div ref={bgRef} className="page-header-fixed-bg" aria-hidden="true" />
        <h1>Settings</h1>
        <button className="btn btn-accent" onClick={handleSave} disabled={saveState === "saving"}>
          {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : "Save Settings"}
        </button>
      </header>

      <section className="card">
        <h2>Profile</h2>
        <div className="row">
          <label className="field field-inline">
            <span>First Name</span>
            <input
              type="text"
              value={settings.firstName}
              onChange={(e) => handleNameChange({ firstName: e.target.value })}
              placeholder="First name"
            />
          </label>
          <label className="field field-inline">
            <span>Last Name</span>
            <input
              type="text"
              value={settings.lastName}
              onChange={(e) => handleNameChange({ lastName: e.target.value })}
              placeholder="Last name"
            />
          </label>
        </div>
        <label className="field">
          <span>Email</span>
          <input
            type="text"
            value={settings.email}
            onChange={(e) => onChange({ email: e.target.value })}
            placeholder="firstname.lastname@example.com"
          />
        </label>
        <label className="field">
          <span>Department</span>
          <div className="segmented">
            {DEPARTMENTS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={"segment" + (settings.department === opt.id ? " segment-active" : "")}
                onClick={() => onChange({ department: opt.id })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </label>

        <div className="card-subsection">
          <div className="card-subsection-header">
            <h2>Jira Cloud Upload</h2>
            <span className={"jira-status" + (settings.hasJiraToken ? " jira-status-connected" : "")}>
              {settings.hasJiraToken ? "● Connected" : "○ Not connected"}
            </span>
          </div>
          <p className="muted">
            Used to upload time entries directly to Jira, and to import {teamLabel}s by search. Your
            account email above doubles as your Jira account email. Paste a token below, then hit{" "}
            <strong>Save Settings</strong> above to verify and store it -- your API token is kept
            in this machine's OS keychain, never in the database, and never shown again once
            saved.
          </p>
          <label className="field">
            <span>API Token</span>
            <input
              type="password"
              value={jiraTokenInput}
              onChange={(e) => setJiraTokenInput(e.target.value)}
              placeholder={
                settings.hasJiraToken ? "•••••••• (saved -- enter a new token to replace)" : "Paste your Jira API token"
              }
            />
          </label>
          <button type="button" className="link-button" onClick={() => openUrl(JIRA_API_TOKEN_URL)}>
            Get an API token from Atlassian ↗
          </button>
          {settings.hasJiraToken && (
            <div className="row">
              <button type="button" className="btn btn-danger" onClick={handleClearToken}>
                Clear stored token
              </button>
            </div>
          )}
          {jiraVerify.kind === "verifying" && <p className="muted">Verifying…</p>}
          {jiraVerify.kind === "success" && (
            <p className="status status-success">Connected to Jira as {jiraVerify.displayName}.</p>
          )}
          {jiraVerify.kind === "error" && <p className="status status-error">{jiraVerify.message}</p>}
        </div>

        <div className="card-subsection">
          <h3>When uploading to Jira, start with</h3>
          <p className="muted">
            Which days are ticked when the Upload window opens. You can still change the ticks before
            uploading, and there's a one-click "Whole week" button either way.
          </p>
          <div className="segmented">
            {UPLOAD_DEFAULTS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={"segment" + (settings.uploadDefault === opt.id ? " segment-active" : "")}
                onClick={() => onChange({ uploadDefault: opt.id })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="card">
        <h2>Outlook Calendars</h2>
        <p className="muted">
          Add one or more published shared-calendar links -- <strong>Import from Outlook</strong> on
          the Timesheet fetches from all of them at once and merges the results. In Outlook: Calendar
          settings → Shared calendars → Publish a calendar → copy the ICS link.
        </p>

        {calendars.length > 0 && (
          <ul className="outlook-calendar-list">
            {calendars.map((cal) => (
              <li key={cal.id} className="outlook-calendar-row">
                <div className="outlook-calendar-row-text">
                  <span className="outlook-calendar-row-label">{cal.label}</span>
                  <span className="outlook-calendar-row-url muted">{cal.icsUrl}</span>
                </div>
                <div className="row">
                  <button type="button" className="btn btn-secondary" onClick={() => openEditCalendarForm(cal)}>
                    Edit
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => removeCalendar(cal.id)}>
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {calendarForm ? (
          <div className="outlook-calendar-form">
            <label className="field">
              <span>Name</span>
              <input
                type="text"
                autoFocus
                value={calendarLabel}
                onChange={(e) => setCalendarLabel(e.target.value)}
                placeholder="e.g. Work Calendar"
              />
            </label>
            <label className="field">
              <span>Calendar link (.ics)</span>
              <input
                type="text"
                value={calendarUrl}
                onChange={(e) => setCalendarUrl(e.target.value)}
                placeholder="https://outlook.office.com/owa/calendar/.../calendar.ics"
              />
            </label>
            {calendarError && <p className="status status-error">{calendarError}</p>}
            <div className="row">
              <button type="button" className="btn btn-secondary" onClick={cancelCalendarForm}>
                Cancel
              </button>
              <button type="button" className="btn btn-accent" onClick={saveCalendarForm}>
                {calendarForm.mode === "new" ? "Add Calendar" : "Save"}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn btn-secondary" onClick={openNewCalendarForm}>
            + Add Calendar
          </button>
        )}
      </section>

      <section className="card" data-tour="settings-theme">
        <h2>Theme</h2>
        <div className="swatch-grid">
          <ThemeSwatch
            themeId={LIGHT_THEME_ID}
            customSeeds={settings.customTheme}
            selected={resolvedThemeId === LIGHT_THEME_ID}
            onClick={() => setThemeId(LIGHT_THEME_ID)}
          />
          <ThemeSwatch
            themeId={DARK_THEME_ID}
            customSeeds={settings.customTheme}
            selected={resolvedThemeId === DARK_THEME_ID}
            onClick={() => setThemeId(DARK_THEME_ID)}
          />
          <ThemeSwatch
            themeId={GLASSY_THEME_ID}
            customSeeds={settings.customTheme}
            selected={resolvedThemeId === GLASSY_THEME_ID}
            onClick={() => setThemeId(GLASSY_THEME_ID)}
          />
          <ThemeSwatch
            themeId={NEBULA_THEME_ID}
            customSeeds={settings.customTheme}
            selected={resolvedThemeId === NEBULA_THEME_ID}
            onClick={() => setThemeId(NEBULA_THEME_ID)}
          />
          <ThemeSwatch
            themeId={SOLAR_FLARE_THEME_ID}
            customSeeds={settings.customTheme}
            selected={resolvedThemeId === SOLAR_FLARE_THEME_ID}
            onClick={() => setThemeId(SOLAR_FLARE_THEME_ID)}
          />
          <ThemeSwatch
            themeId={CUSTOM_THEME_ID}
            customSeeds={settings.customTheme}
            selected={resolvedThemeId === CUSTOM_THEME_ID}
            onClick={() => setThemeId(CUSTOM_THEME_ID)}
          />
        </div>

        {resolvedThemeId === CUSTOM_THEME_ID && (
          <div className="custom-colors">
            {(
              [
                ["appBg", "Background"],
                ["panelBg", "Panel"],
                ["textPrimary", "Text"],
                ["accent", "Accent"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="field field-color">
                <span>{label}</span>
                <div className="color-picker-preview-row">
                  <input
                    type="color"
                    className="color-swatch-input"
                    value={settings.customTheme[key]}
                    onChange={(e) => handleCustomColorChange(key, e.target.value.toUpperCase())}
                    aria-label={`Choose a custom ${label.toLowerCase()} color`}
                  />
                  <input
                    type="text"
                    className="color-hex-input"
                    value={customColorDrafts[key]}
                    onChange={(e) => handleCustomColorChange(key, e.target.value)}
                    onBlur={() => handleCustomColorBlur(key)}
                    spellCheck={false}
                    maxLength={7}
                  />
                </div>
              </label>
            ))}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setCustomSeeds(DEFAULT_CUSTOM_SEEDS)}
            >
              Reset to default
            </button>
          </div>
        )}
      </section>

      <section className="card">
        <h2>Work Hours</h2>
        <p className="muted">
          Set each day's hours separately. Time outside a day's hours is shaded on the Timesheet and
          Template, and the Summary's expected total uses each weekday's own hours.
        </p>
        <ul className="work-hours-list">
          {DAY_LABELS.slice(0, settings.showWeekends ? 7 : 5).map((label, i) => {
            const hours = settings.workHours[i];
            const working = isWorkingDay(hours);
            return (
              <li key={label} className="work-hours-row">
                <span className="work-hours-day">{label}</span>
                <label className="work-hours-working">
                  <input
                    type="checkbox"
                    checked={working}
                    onChange={(e) => setDayHours(i, { working: e.target.checked })}
                  />
                  <span>Working</span>
                </label>
                {working ? (
                  <div className="work-hours-range">
                    <Dropdown value={hours.start} onChange={(v) => setDayHours(i, { start: Number(v) })}>
                      {START_HOUR_OPTIONS.map((h) => (
                        <DropdownOption key={h} value={h}>
                          {h.toString().padStart(2, "0")}:00
                        </DropdownOption>
                      ))}
                    </Dropdown>
                    <span className="muted">to</span>
                    <Dropdown value={hours.end} onChange={(v) => setDayHours(i, { end: Number(v) })}>
                      {Array.from({ length: 24 - hours.start }, (_, k) => hours.start + 1 + k).map((h) => (
                        <DropdownOption key={h} value={h}>
                          {h.toString().padStart(2, "0")}:00
                        </DropdownOption>
                      ))}
                    </Dropdown>
                  </div>
                ) : (
                  <span className="muted">Day off</span>
                )}
              </li>
            );
          })}
        </ul>
        <button type="button" className="btn btn-secondary" onClick={applyMondayToAllDays}>
          Apply Monday's hours to every day
        </button>
        <label className="field field-checkbox">
          <input
            type="checkbox"
            checked={settings.showWeekends}
            onChange={(e) => onChange({ showWeekends: e.target.checked })}
          />
          <span>Show weekends on the calendar</span>
        </label>

        <h3>Visible hours on the Timesheet</h3>
        <p className="muted">
          By default the Timesheet shows just your working hours. Pick an earlier start and/or later end to
          show extra time either side (for example 08:00 to 18:00 around a 09:00 to 17:00 day). The grid
          always still covers your working hours and any block outside this range.
        </p>
        <div className="work-hours-range">
          <span className="muted">Show from</span>
          <Dropdown
            value={settings.calendarStartHour}
            onChange={(v) => onChange({ calendarStartHour: Number(v) })}
          >
            <DropdownOption value={-1}>Working hours</DropdownOption>
            {START_HOUR_OPTIONS.map((h) => (
              <DropdownOption key={h} value={h}>
                {h.toString().padStart(2, "0")}:00
              </DropdownOption>
            ))}
          </Dropdown>
          <span className="muted">to</span>
          <Dropdown value={settings.calendarEndHour} onChange={(v) => onChange({ calendarEndHour: Number(v) })}>
            <DropdownOption value={-1}>Working hours</DropdownOption>
            {END_HOUR_OPTIONS.map((h) => (
              <DropdownOption key={h} value={h}>
                {h.toString().padStart(2, "0")}:00
              </DropdownOption>
            ))}
          </Dropdown>
        </div>
      </section>

      <section className="card">
        <h2>Optional Features</h2>
        <p className="muted">
          Switch these on or off to keep the interface as lean as you like -- each one is a tab (or, for
          the timer bar, a strip on the Timesheet) that only appears while it's on. Remember to save.
        </p>
        <label className="field field-checkbox">
          <input
            type="checkbox"
            checked={settings.showTimerBar}
            onChange={(e) => onChange({ showTimerBar: e.target.checked })}
          />
          <span>Timer bar -- start/stop a live timer above the Timesheet that logs a block when you stop</span>
        </label>
        <label className="field field-checkbox">
          <input
            type="checkbox"
            checked={settings.tasksEnabled}
            onChange={(e) => onChange({ tasksEnabled: e.target.checked })}
          />
          <span>Tasks -- the kanban board tab (your cards are kept if you switch it off)</span>
        </label>
        <label className="field field-checkbox">
          <input
            type="checkbox"
            checked={settings.notesEnabled}
            onChange={(e) => onChange({ notesEnabled: e.target.checked })}
          />
          <span>Notes -- a scratchpad tab for quick work notes</span>
        </label>
        <label className="field field-checkbox">
          <input
            type="checkbox"
            checked={settings.pomodoroEnabled}
            onChange={(e) => onChange({ pomodoroEnabled: e.target.checked })}
          />
          <span>Pomodoro -- a focus/break timer tab</span>
        </label>
        {settings.pomodoroEnabled && (
          <div className="pomodoro-settings">
            <NumberField
              label="Focus"
              suffix="min"
              min={1}
              max={180}
              value={settings.pomodoroFocusMinutes}
              onCommit={(v) => onChange({ pomodoroFocusMinutes: v })}
            />
            <NumberField
              label="Short break"
              suffix="min"
              min={1}
              max={60}
              value={settings.pomodoroShortBreakMinutes}
              onCommit={(v) => onChange({ pomodoroShortBreakMinutes: v })}
            />
            <NumberField
              label="Long break"
              suffix="min"
              min={1}
              max={120}
              value={settings.pomodoroLongBreakMinutes}
              onCommit={(v) => onChange({ pomodoroLongBreakMinutes: v })}
            />
            <NumberField
              label="Sessions before long break"
              min={1}
              max={12}
              value={settings.pomodoroSessionsBeforeLong}
              onCommit={(v) => onChange({ pomodoroSessionsBeforeLong: v })}
            />
            <label className="field field-checkbox pomodoro-sound">
              <input
                type="checkbox"
                checked={settings.pomodoroSound}
                onChange={(e) => onChange({ pomodoroSound: e.target.checked })}
              />
              <span>Play a sound when a session ends</span>
            </label>
          </div>
        )}
      </section>

      <section className="card">
        <h2>Header Style</h2>
        <div className="segmented">
          {HEADER_STYLES.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={"segment" + (settings.headerStyle === opt.id ? " segment-active" : "")}
              onClick={() => onChange({ headerStyle: opt.id })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      <FaqSection teamLabel={teamLabel} isAccreditation={settings.department === "accreditation"} />

      <section className="card">
        <h2>Keyboard Shortcuts</h2>
        <ul className="shortcut-list">
          {SHORTCUTS.map((s) => (
            <li key={s.keys} className="shortcut-row">
              <span className="shortcut-keys">{s.keys}</span>
              <span className="muted">{s.description}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>Welcome Tour</h2>
        <p className="muted">
          Replays the mandatory setup form and the guided walkthrough of every tab, the same one
          shown on first launch -- your Profile, Jira connection, and other settings stay exactly
          as they are.
        </p>
        <div className="row">
          <button type="button" className="btn btn-secondary" onClick={handleReplayTour}>
            Replay Welcome Tour
          </button>
        </div>
      </section>

      <section className="card">
        <h2>Updates</h2>
        <p className="muted">Currently on v{APP_VERSION}. Checked automatically a few seconds after launch too.</p>
        <div className="row">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleCheckForUpdates}
            disabled={updateCheck.kind === "checking"}
          >
            {updateCheck.kind === "checking" ? "Checking…" : "Check for Updates"}
          </button>
          {updateCheck.kind === "upToDate" && <span className="status status-success">You're up to date.</span>}
          {updateCheck.kind === "error" && (
            <span className="status status-error">Couldn't check for updates -- {updateCheck.message}</span>
          )}
        </div>
      </section>

      {updateCheck.kind === "available" && (
        <UpdateAvailableModal update={updateCheck.update} onDismiss={() => setUpdateCheck({ kind: "idle" })} />
      )}

      {saveState === "error" && (
        <p className="status status-error">Couldn't save settings -- see the console for details.</p>
      )}

      <p className="muted settings-version">QUASAR Timesheet Manager v{APP_VERSION}</p>
    </div>
  );
}
