import { invoke } from "@tauri-apps/api/core";
import type { PaletteSeeds } from "../theme/palettes";

export type Department = "quality_assurance" | "accreditation" | "";

/** Quality Assurance's sub-tasks all live in one Jira project (QDM), so
 * `projectKey` is fixed and searching/importing filters on it. Accreditation's
 * are spread across many Jira projects with different names and keys, so it
 * has no single key (`projectKey` is "") -- its tasks are found through the
 * "Accreditation Delivery" epics instead (see searchQdms in api/qdm.ts and
 * src-tauri/src/qdm.rs), and a Jira key is typed in full rather than as a
 * number after a fixed prefix. `itemLabel` is what the UI calls one of these
 * sub-tasks. `projectName` is the single project's Jira display name, used to
 * fill an Activity's Jira Project automatically -- see
 * jiraProjectNameForDepartment. */
export const DEPARTMENTS: Array<{
  id: Exclude<Department, "">;
  label: string;
  projectKey: string;
  projectName: string;
  itemLabel: string;
}> = [
  { id: "quality_assurance", label: "Quality Assurance", projectKey: "QDM", projectName: "QUASAR Delivery Management", itemLabel: "QDM" },
  { id: "accreditation", label: "Accreditation", projectKey: "", projectName: "", itemLabel: "task" },
];

const DEFAULT_PROJECT_KEY = "QDM";
const DEFAULT_PROJECT_NAME = "QUASAR Delivery Management";
const DEFAULT_ITEM_LABEL = "QDM";

/** Falls back to QDM (the original, pre-department behavior) when
 * department is unset, so existing users who never picked one keep
 * searching/importing exactly as before. "" for Accreditation, which has no
 * single project -- see DEPARTMENTS. */
export function projectKeyForDepartment(department: Department): string {
  return DEPARTMENTS.find((d) => d.id === department)?.projectKey ?? DEFAULT_PROJECT_KEY;
}

/** What the UI calls one imported/linked Jira sub-task: "QDM" for Quality
 * Assurance, "task" for Accreditation (which has no single project key to
 * name them after). */
export function itemLabelForDepartment(department: Department): string {
  return DEPARTMENTS.find((d) => d.id === department)?.itemLabel ?? DEFAULT_ITEM_LABEL;
}

/** An Activity's Jira Project is no longer user-editable -- for Quality
 * Assurance it's always the one project that department uses, computed here
 * rather than stored as a per-Activity override, so it can never drift out
 * of sync with a later department change. "" for Accreditation, whose
 * Activities span many Jira projects. */
export function jiraProjectNameForDepartment(department: Department): string {
  return DEPARTMENTS.find((d) => d.id === department)?.projectName ?? DEFAULT_PROJECT_NAME;
}

/** One weekday's working window in whole hours (0-24). A day with
 * `end <= start` is a day off. */
export interface DayHours {
  start: number;
  end: number;
}

export interface AppSettings {
  displayName: string;
  firstName: string;
  lastName: string;
  /** General profile contact email -- also used as the Jira account email
   * (jiraEmail below) everywhere in the UI; there's no separate input for
   * it anymore, so the two are always saved equal. */
  email: string;
  department: Department;
  themeMode: string;
  customTheme: PaletteSeeds;
  /** Seven entries, Monday first -- see lib/workHours.ts for the weekday
   * indexing helpers every consumer should go through. */
  workHours: DayHours[];
  /** Earliest / latest hour the Timesheet grid always shows (e.g. 6 and 20
   * for an hour either side of a 7-19 day), or -1 for no override, which
   * follows the working hours. The grid still widens to cover working
   * hours and any block outside the range. */
  calendarStartHour: number;
  calendarEndHour: number;
  showWeekends: boolean;
  /** What the Upload to Jira window has ticked when it opens: today and
   * earlier days only ("to_today"), or every day that's ready ("whole_week"). */
  uploadDefault: "to_today" | "whole_week";
  headerStyle: "standard" | "compact" | "hidden";
  showTimerBar: boolean;
  /** Whether the optional Notes tab is shown -- off by default so the main
   * interface stays uncluttered for anyone who doesn't want it. */
  notesEnabled: boolean;
  /** Whether the Tasks (kanban board) tab is shown -- on by default, so an
   * existing install keeps the tab it already uses until it's switched off. */
  tasksEnabled: boolean;
  /** Whether the optional Pomodoro tab is shown, and its tunables. */
  pomodoroEnabled: boolean;
  pomodoroFocusMinutes: number;
  pomodoroShortBreakMinutes: number;
  pomodoroLongBreakMinutes: number;
  pomodoroSessionsBeforeLong: number;
  /** Whether the end-of-session beep plays. */
  pomodoroSound: boolean;
  /** No longer user-editable (see SettingsScreen/OnboardingForm) -- carried
   * through untouched on every save so it can't be broken by accident. */
  jiraSiteUrl: string;
  jiraEmail: string;
  /** The Activity sidebar's drag-to-resize width, shared by Timesheet and
   * Template (the same sidebar content, so one width for both). Kept in
   * sync here (not just component-local state) so it survives switching
   * tabs -- CalendarScreen/TemplateScreen fully unmount when the tab
   * changes, which used to reset it back to the default every time. */
  sidebarWidth: number;
  hasJiraToken: boolean;
  onboardingCompleted: boolean;
}

export type SaveSettingsInput = Omit<AppSettings, "hasJiraToken" | "onboardingCompleted">;

/** Where a Jira Cloud account creates/manages its API tokens -- account
 * level, not tied to a specific site, so this URL is the same regardless
 * of jiraSiteUrl. */
export const JIRA_API_TOKEN_URL = "https://id.atlassian.com/manage-profile/security/api-tokens";

/** firstname.lastname@raildeliverygroup.com -- a double-barreled name part
 * (whitespace-separated, e.g. "Mary Anne") is hyphenated rather than
 * dropped or squashed, so "Mary Anne Smith" becomes "mary-anne.smith@...". */
export function computeDefaultEmail(firstName: string, lastName: string): string {
  const clean = (s: string) => s.trim().toLowerCase().replace(/\s+/g, "-");
  const first = clean(firstName);
  const last = clean(lastName);
  if (!first || !last) return "";
  return `${first}.${last}@raildeliverygroup.com`;
}

export function getSettings(): Promise<AppSettings> {
  return invoke("get_settings");
}

export function saveSettings(input: SaveSettingsInput): Promise<void> {
  return invoke("save_settings", { input });
}

export function completeOnboarding(): Promise<void> {
  return invoke("complete_onboarding");
}

/** For Settings' "Replay Welcome Tour" button -- the caller reloads the app
 * afterward so App.tsx re-reads settings fresh and drops back into the
 * mandatory form, same as a genuinely new install. */
export function resetOnboarding(): Promise<void> {
  return invoke("reset_onboarding");
}

export function verifyJiraCredentials(
  siteUrl: string,
  email: string,
  token: string | null,
): Promise<string> {
  return invoke("verify_jira_credentials", { siteUrl, email, token });
}

export function saveJiraToken(token: string): Promise<void> {
  return invoke("save_jira_token", { token });
}

export function clearJiraToken(): Promise<void> {
  return invoke("clear_jira_token");
}

/** Persists immediately (unlike every other preference here, which waits
 * for Settings' "Save Settings" click) -- see useResizableSidebar.ts. */
export function setSidebarWidth(width: number): Promise<void> {
  return invoke("set_sidebar_width", { width });
}
