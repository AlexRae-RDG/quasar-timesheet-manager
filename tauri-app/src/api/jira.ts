import { invoke } from "@tauri-apps/api/core";

/** Transitions a QDM back to "In Progress" in Jira -- see
 * src-tauri/src/jira.rs's transition_issue for how the target transition
 * is looked up (Jira has no "set status" endpoint, only "fire one of the
 * transitions available from the current status"). */
export function reopenJiraIssue(siteUrl: string, email: string, jiraKey: string): Promise<void> {
  return invoke("reopen_jira_issue", { siteUrl, email, jiraKey });
}

/** Transitions a QDM to "Closed" in Jira -- the counterpart of
 * reopenJiraIssue, fired when an Activity with a linked QDM is archived. */
export function closeJiraIssue(siteUrl: string, email: string, jiraKey: string): Promise<void> {
  return invoke("close_jira_issue", { siteUrl, email, jiraKey });
}

export interface WorklogUploadItem {
  entryId: number;
  jiraKey: string;
  /** Pre-formatted, e.g. "2026-09-18T09:00:00.000+0100" -- see
   * lib/date.ts's toJiraStarted, which reads the browser's own timezone
   * offset so this doesn't need a Rust-side date/time dependency. */
  started: string;
  timeSpentSeconds: number;
  comment: string;
  /** What the block looked like when sent -- stored by the backend so a later
   * edit can be detected and applied. */
  date: string;
  startTime: string;
  endTime: string;
}

/** One uploaded block's worklog as Jira has it now -- see check_worklogs. */
export interface WorklogCheck {
  entryId: number;
  /** "ok": untouched in Jira. "edited": changed in Jira since we last saw it.
   * "missing": deleted in Jira. "error": couldn't tell (detail says why). */
  status: "ok" | "edited" | "missing" | "error";
  detail?: string | null;
  jiraStarted?: string | null;
  jiraTimeSpentSeconds?: number | null;
}

export interface WorklogUploadOutcome {
  entryId: number;
  /** null/undefined = uploaded successfully. */
  error?: string | null;
}

/** Uploads a batch of TimeEntries to Jira as worklogs, one per item.
 * Partial failure is expected and handled -- each item gets its own
 * outcome rather than the whole batch succeeding or failing together. */
export function uploadWorklogs(
  siteUrl: string,
  email: string,
  items: WorklogUploadItem[],
): Promise<WorklogUploadOutcome[]> {
  return invoke("upload_worklogs", { siteUrl, email, items });
}

/** Asks Jira how each already-uploaded block's worklog looks now, so the
 * overwrite confirmation can warn about ones edited or deleted in Jira.
 * Read-only. */
export function checkWorklogs(siteUrl: string, email: string, entryIds: number[]): Promise<WorklogCheck[]> {
  return invoke("check_worklogs", { siteUrl, email, entryIds });
}

/** Overwrites the Jira worklog each block was uploaded as with the block's
 * current time and notes. Only call after the user has confirmed. */
export function updateWorklogs(
  siteUrl: string,
  email: string,
  items: WorklogUploadItem[],
): Promise<WorklogUploadOutcome[]> {
  return invoke("update_worklogs", { siteUrl, email, items });
}

/** An uploaded block that was deleted on the Timesheet, whose Jira worklog may
 * still exist -- see list_deleted_uploads. */
export interface DeletedUpload {
  id: number;
  /** null = uploaded before worklog ids were stored, so it can't be matched
   * to a Jira worklog or removed from here. */
  worklogId: string | null;
  jiraKey: string;
  activityName: string;
  date: string;
  startTime: string;
  endTime: string;
  notes: string;
  deletedAt: string;
}

export function listDeletedUploads(startDate: string, endDate: string): Promise<DeletedUpload[]> {
  return invoke("list_deleted_uploads", { startDate, endDate });
}

/** Forgets deleted uploads without touching Jira -- the worklogs stay there. */
export function dismissDeletedUploads(ids: number[]): Promise<void> {
  return invoke("dismiss_deleted_uploads", { ids });
}

/** Asks Jira how each deleted block's worklog looks now (`entryId` in the
 * result is the DeletedUpload id). Read-only. */
export function checkDeletedUploads(siteUrl: string, email: string, ids: number[]): Promise<WorklogCheck[]> {
  return invoke("check_deleted_uploads", { siteUrl, email, ids });
}

/** Permanently removes these worklogs from Jira. Only call after the user has
 * ticked and confirmed them. `entryId` in each outcome is the DeletedUpload id. */
export function deleteWorklogs(siteUrl: string, email: string, ids: number[]): Promise<WorklogUploadOutcome[]> {
  return invoke("delete_worklogs", { siteUrl, email, ids });
}
