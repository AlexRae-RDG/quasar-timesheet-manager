//! Tauri commands exposed to the frontend.

use crate::activities::{self, Activity, NewActivity, NewProject, Project, UpdateActivity, UpdateProject};
use crate::calendar::{self, NewTimeEntry, TimeEntry, UpdateTimeEntry};
use crate::keychain;
use crate::notes::{self, Note, UpdateNote};
use crate::outlook_calendars::{self, NewOutlookCalendar, OutlookCalendar, UpdateOutlookCalendar};
use crate::settings::{self, AppSettings, SaveSettingsInput};
use crate::tasks::{self, NewTask, Task, UpdateTask};
use crate::templates::{self, ApplyTemplateResult, NewTemplateEntry, TemplateEntry, UpdateTemplateEntry};
use crate::AppState;
use tauri::State;

#[tauri::command]
pub fn get_settings(state: State<AppState>) -> Result<AppSettings, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    settings::load(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_settings(state: State<AppState>, input: SaveSettingsInput) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    settings::save(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn complete_onboarding(state: State<AppState>) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    settings::complete_onboarding(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reset_onboarding(state: State<AppState>) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    settings::reset_onboarding(&conn).map_err(|e| e.to_string())
}

/// Separate from the general save_settings path the same way onboarding's
/// complete/reset are -- a sidebar drag should stick the moment the user
/// lets go, not wait for them to visit Settings and click Save (which
/// every OTHER preference here does wait for). See useResizableSidebar.ts.
#[tauri::command]
pub fn set_sidebar_width(state: State<AppState>, width: i32) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    settings::set_sidebar_width(&conn, width).map_err(|e| e.to_string())
}

/// Verifies Site URL / Email / API Token against Jira's `GET /myself`.
/// `token` is `None` when the user hasn't retyped a new one -- in that case
/// the previously-stored keychain token is used, so re-verifying (e.g.
/// after changing just the site URL) doesn't require re-entering the token.
#[tauri::command]
pub async fn verify_jira_credentials(
    site_url: String,
    email: String,
    token: Option<String>,
) -> Result<String, String> {
    let token = match token {
        Some(t) if !t.trim().is_empty() => t,
        _ => keychain::get_token().ok_or_else(|| "Enter an API Token first.".to_string())?,
    };
    crate::jira::verify_credentials(&site_url, &email, &token).await
}

#[tauri::command]
pub fn save_jira_token(token: String) -> Result<(), String> {
    keychain::set_token(&token)
}

#[tauri::command]
pub fn clear_jira_token() -> Result<(), String> {
    keychain::delete_token()
}

/// Searches for QDMs (Jira Sub-tasks in the QDM project, assigned to the
/// current user) to import as Activities -- Quality Assurance only; see
/// `search_accreditation_tasks` for the Accreditation equivalent. `project_key`
/// is resolved on the frontend (api/settings.ts's projectKeyForDepartment) --
/// see qdm.rs for the JQL and field mapping.
#[tauri::command]
pub async fn search_qdms(
    site_url: String,
    email: String,
    project_key: String,
) -> Result<Vec<crate::qdm::QdmResult>, String> {
    let token = keychain::get_token().ok_or_else(|| "Connect Jira in Settings first.".to_string())?;
    crate::qdm::search_qdms(&site_url, &email, &token, &project_key).await
}

/// Accreditation's equivalent of `search_qdms`: the current user's open and
/// closed sub-tasks under stories in any "Accreditation Delivery" epic,
/// across all Jira projects -- see qdm.rs.
#[tauri::command]
pub async fn search_accreditation_tasks(
    site_url: String,
    email: String,
) -> Result<Vec<crate::qdm::QdmResult>, String> {
    let token = keychain::get_token().ok_or_else(|| "Connect Jira in Settings first.".to_string())?;
    crate::qdm::search_accreditation_tasks(&site_url, &email, &token).await
}

/// Fetches the raw contents of an Outlook/Google "shared calendar" .ics
/// link for the Timesheet's Import from Outlook feature -- done in Rust
/// (not a browser fetch) so an arbitrary external calendar host isn't
/// subject to the webview's own CORS restrictions. Parsing and occurrence
/// expansion happen entirely on the frontend (see src/lib/ics.ts).
#[tauri::command]
pub async fn fetch_ics_calendar(url: String) -> Result<String, String> {
    crate::ics::fetch_ics(&url).await
}

/// Transitions a QDM back to "In Progress" -- used by the Edit Activity
/// panel's "Reopen in Jira" button for an Activity whose QDM was Closed
/// (e.g. imported into Archived) but now needs time logged against it again.
#[tauri::command]
pub async fn reopen_jira_issue(site_url: String, email: String, jira_key: String) -> Result<(), String> {
    let token = keychain::get_token().ok_or_else(|| "Connect Jira in Settings first.".to_string())?;
    crate::jira::transition_issue(&site_url, &email, &token, &jira_key, "In Progress").await
}

/// Transitions a QDM to "Closed" -- fired alongside archive_activity when an
/// archived Activity has a linked QDM, so archiving locally and closing the
/// ticket in Jira stay in sync instead of drifting apart.
#[tauri::command]
pub async fn close_jira_issue(site_url: String, email: String, jira_key: String) -> Result<(), String> {
    let token = keychain::get_token().ok_or_else(|| "Connect Jira in Settings first.".to_string())?;
    crate::jira::transition_issue(&site_url, &email, &token, &jira_key, "Closed").await
}

/// Uploads a batch of TimeEntries to Jira as worklogs -- see worklog.rs.
/// Each item's own started/timeSpentSeconds is pre-computed by the
/// frontend; this just posts them one at a time and stamps
/// jira_uploaded_at (plus a snapshot of what was sent and the new worklog's
/// id) on whichever ones succeed, so a partial failure (e.g. one QDM
/// rejects a worklog) doesn't lose track of the ones that worked.
#[tauri::command]
pub async fn upload_worklogs(
    state: State<'_, AppState>,
    site_url: String,
    email: String,
    items: Vec<crate::worklog::WorklogUploadItem>,
) -> Result<Vec<crate::worklog::WorklogUploadOutcome>, String> {
    let token = keychain::get_token().ok_or_else(|| "Connect Jira in Settings first.".to_string())?;
    let mut outcomes = Vec::with_capacity(items.len());
    for item in items {
        let result = crate::worklog::post_worklog(&site_url, &email, &token, &item).await;
        match result {
            Ok(worklog) => {
                {
                    let conn = state.db.lock().map_err(|e| e.to_string())?;
                    let _ = calendar::mark_jira_uploaded(&conn, item.entry_id, Some(&snapshot_of(&item, &worklog)));
                }
                outcomes.push(crate::worklog::WorklogUploadOutcome {
                    entry_id: item.entry_id,
                    error: None,
                });
            }
            Err(e) => outcomes.push(crate::worklog::WorklogUploadOutcome {
                entry_id: item.entry_id,
                error: Some(e),
            }),
        }
    }
    Ok(outcomes)
}

fn snapshot_of(
    item: &crate::worklog::WorklogUploadItem,
    worklog: &crate::worklog::WorklogRef,
) -> calendar::UploadSnapshot {
    calendar::UploadSnapshot {
        worklog_id: worklog.id.clone(),
        jira_key: item.jira_key.clone(),
        date: item.date.clone(),
        start_time: item.start_time.clone(),
        end_time: item.end_time.clone(),
        notes: item.comment.clone(),
        updated: worklog.updated.clone(),
    }
}

/// Before overwriting, asks Jira what each worklog looks like now so the
/// confirmation can warn about ones edited (or deleted) in Jira since the
/// app last touched them. Read-only.
#[tauri::command]
pub async fn check_worklogs(
    state: State<'_, AppState>,
    site_url: String,
    email: String,
    entry_ids: Vec<i64>,
) -> Result<Vec<crate::worklog::WorklogCheck>, String> {
    let token = keychain::get_token().ok_or_else(|| "Connect Jira in Settings first.".to_string())?;
    let mut checks = Vec::with_capacity(entry_ids.len());
    for entry_id in entry_ids {
        let snapshot = {
            let conn = state.db.lock().map_err(|e| e.to_string())?;
            calendar::upload_snapshot(&conn, entry_id).map_err(|e| e.to_string())?
        };
        let check = match snapshot {
            None => crate::worklog::WorklogCheck {
                entry_id,
                status: "error".to_string(),
                detail: Some("This block was uploaded before updates were supported, so its worklog can't be updated from here.".to_string()),
                jira_started: None,
                jira_time_spent_seconds: None,
            },
            Some(snap) => {
                match crate::worklog::get_worklog(&site_url, &email, &token, &snap.jira_key, &snap.worklog_id).await {
                    Ok(None) => crate::worklog::WorklogCheck {
                        entry_id,
                        status: "missing".to_string(),
                        detail: Some("This worklog no longer exists in Jira.".to_string()),
                        jira_started: None,
                        jira_time_spent_seconds: None,
                    },
                    Ok(Some(info)) if info.updated != snap.updated => crate::worklog::WorklogCheck {
                        entry_id,
                        status: "edited".to_string(),
                        detail: None,
                        jira_started: Some(info.started),
                        jira_time_spent_seconds: Some(info.time_spent_seconds),
                    },
                    Ok(Some(_)) => crate::worklog::WorklogCheck {
                        entry_id,
                        status: "ok".to_string(),
                        detail: None,
                        jira_started: None,
                        jira_time_spent_seconds: None,
                    },
                    Err(e) => crate::worklog::WorklogCheck {
                        entry_id,
                        status: "error".to_string(),
                        detail: Some(e),
                        jira_started: None,
                        jira_time_spent_seconds: None,
                    },
                }
            }
        };
        checks.push(check);
    }
    Ok(checks)
}

/// Overwrites the Jira worklog each block was uploaded as, with the block's
/// current time/length/notes. Only for blocks this app created the worklog
/// for (their id is in the stored snapshot), and only after the user has
/// confirmed. The block's ticket must be unchanged -- a worklog can't move
/// between tickets.
#[tauri::command]
pub async fn update_worklogs(
    state: State<'_, AppState>,
    site_url: String,
    email: String,
    items: Vec<crate::worklog::WorklogUploadItem>,
) -> Result<Vec<crate::worklog::WorklogUploadOutcome>, String> {
    let token = keychain::get_token().ok_or_else(|| "Connect Jira in Settings first.".to_string())?;
    let mut outcomes = Vec::with_capacity(items.len());
    for item in items {
        let snapshot = {
            let conn = state.db.lock().map_err(|e| e.to_string())?;
            calendar::upload_snapshot(&conn, item.entry_id).map_err(|e| e.to_string())?
        };
        let result = match snapshot {
            None => Err("This block has no stored Jira worklog to update.".to_string()),
            Some(snap) if snap.jira_key != item.jira_key => Err(format!(
                "This block was uploaded to {} but is now linked to {}. A worklog can't move between tickets -- edit it in Jira.",
                snap.jira_key, item.jira_key
            )),
            Some(snap) => crate::worklog::put_worklog(&site_url, &email, &token, &snap.worklog_id, &item)
                .await
                .map(|put| {
                    snapshot_of(
                        &item,
                        &crate::worklog::WorklogRef { id: snap.worklog_id.clone(), updated: put.updated },
                    )
                }),
        };
        match result {
            Ok(new_snapshot) => {
                {
                    let conn = state.db.lock().map_err(|e| e.to_string())?;
                    let _ = calendar::mark_jira_uploaded(&conn, item.entry_id, Some(&new_snapshot));
                }
                outcomes.push(crate::worklog::WorklogUploadOutcome { entry_id: item.entry_id, error: None });
            }
            Err(e) => outcomes.push(crate::worklog::WorklogUploadOutcome { entry_id: item.entry_id, error: Some(e) }),
        }
    }
    Ok(outcomes)
}

/// Uploaded blocks deleted here whose worklogs may still be in Jira.
#[tauri::command]
pub fn list_deleted_uploads(
    state: State<AppState>,
    start_date: String,
    end_date: String,
) -> Result<Vec<calendar::DeletedUpload>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    calendar::list_deleted_uploads(&conn, &start_date, &end_date).map_err(|e| e.to_string())
}

/// Forgets deleted uploads without touching Jira (the worklogs stay there).
#[tauri::command]
pub fn dismiss_deleted_uploads(state: State<AppState>, ids: Vec<i64>) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    calendar::dismiss_deleted_uploads(&conn, &ids).map_err(|e| e.to_string())
}

/// Before removing worklogs, asks Jira how each looks now so the confirmation
/// can warn about ones edited in Jira since the app last saw them (and notice
/// ones already gone). Read-only. `entry_id` in the result is the
/// deleted-upload id.
#[tauri::command]
pub async fn check_deleted_uploads(
    state: State<'_, AppState>,
    site_url: String,
    email: String,
    ids: Vec<i64>,
) -> Result<Vec<crate::worklog::WorklogCheck>, String> {
    let token = keychain::get_token().ok_or_else(|| "Connect Jira in Settings first.".to_string())?;
    let mut checks = Vec::with_capacity(ids.len());
    for id in ids {
        let row = {
            let conn = state.db.lock().map_err(|e| e.to_string())?;
            calendar::get_deleted_upload(&conn, id).map_err(|e| e.to_string())?
        };
        let blank = |status: &str, detail: Option<String>| crate::worklog::WorklogCheck {
            entry_id: id,
            status: status.to_string(),
            detail,
            jira_started: None,
            jira_time_spent_seconds: None,
        };
        let check = match row {
            None => blank("error", Some("This block is no longer on the list.".to_string())),
            Some(row) => match row.worklog_id {
                None => blank(
                    "error",
                    Some("This block was uploaded before worklogs could be matched, so it can't be removed from here.".to_string()),
                ),
                Some(worklog_id) => {
                    match crate::worklog::get_worklog(&site_url, &email, &token, &row.jira_key, &worklog_id).await {
                        Ok(None) => blank("missing", Some("This worklog no longer exists in Jira.".to_string())),
                        Ok(Some(info)) if info.updated != row.jira_updated => crate::worklog::WorklogCheck {
                            entry_id: id,
                            status: "edited".to_string(),
                            detail: None,
                            jira_started: Some(info.started),
                            jira_time_spent_seconds: Some(info.time_spent_seconds),
                        },
                        Ok(Some(_)) => blank("ok", None),
                        Err(e) => blank("error", Some(e)),
                    }
                }
            },
        };
        checks.push(check);
    }
    Ok(checks)
}

/// Permanently removes these worklogs from Jira, then forgets them. Only for
/// worklogs this app created (their id was stored at upload), and only after
/// the user has ticked and confirmed them. `entry_id` in each outcome is the
/// deleted-upload id; a failed one stays on the list.
#[tauri::command]
pub async fn delete_worklogs(
    state: State<'_, AppState>,
    site_url: String,
    email: String,
    ids: Vec<i64>,
) -> Result<Vec<crate::worklog::WorklogUploadOutcome>, String> {
    let token = keychain::get_token().ok_or_else(|| "Connect Jira in Settings first.".to_string())?;
    let mut outcomes = Vec::with_capacity(ids.len());
    for id in ids {
        let row = {
            let conn = state.db.lock().map_err(|e| e.to_string())?;
            calendar::get_deleted_upload(&conn, id).map_err(|e| e.to_string())?
        };
        let result = match row {
            None => Ok(()),
            Some(row) => match row.worklog_id {
                None => Err("This block was uploaded before worklogs could be matched, so it can't be removed from here.".to_string()),
                Some(worklog_id) => {
                    crate::worklog::delete_worklog(&site_url, &email, &token, &row.jira_key, &worklog_id).await
                }
            },
        };
        if result.is_ok() {
            let conn = state.db.lock().map_err(|e| e.to_string())?;
            let _ = calendar::dismiss_deleted_uploads(&conn, &[id]);
        }
        outcomes.push(crate::worklog::WorklogUploadOutcome { entry_id: id, error: result.err() });
    }
    Ok(outcomes)
}

#[tauri::command]
pub fn list_projects(state: State<AppState>) -> Result<Vec<Project>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    activities::list_projects(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_activities(state: State<AppState>) -> Result<Vec<Activity>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    activities::list_activities(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_all_activities(state: State<AppState>) -> Result<Vec<Activity>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    activities::list_all_activities(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_project(state: State<AppState>, input: NewProject) -> Result<Project, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    activities::create_project(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_project(state: State<AppState>, input: UpdateProject) -> Result<Project, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    activities::update_project(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_project(state: State<AppState>, id: i64) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    activities::delete_project(&conn, id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_project_collapsed(state: State<AppState>, id: i64, collapsed: bool) -> Result<Project, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    activities::set_project_collapsed(&conn, id, collapsed).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_outlook_calendars(state: State<AppState>) -> Result<Vec<OutlookCalendar>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    outlook_calendars::list(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_outlook_calendar(
    state: State<AppState>,
    input: NewOutlookCalendar,
) -> Result<OutlookCalendar, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    outlook_calendars::create(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_outlook_calendar(
    state: State<AppState>,
    input: UpdateOutlookCalendar,
) -> Result<OutlookCalendar, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    outlook_calendars::update(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_outlook_calendar(state: State<AppState>, id: i64) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    outlook_calendars::delete(&conn, id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_activity(state: State<AppState>, input: NewActivity) -> Result<Activity, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    activities::create_activity(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_activity(state: State<AppState>, input: UpdateActivity) -> Result<Activity, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    activities::update_activity(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn unarchive_activity(state: State<AppState>, id: i64) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    activities::unarchive_activity(&conn, id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn archive_activity(state: State<AppState>, id: i64) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    activities::archive_activity(&conn, id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_time_entries(
    state: State<AppState>,
    start_date: String,
    end_date: String,
) -> Result<Vec<TimeEntry>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    calendar::list_time_entries(&conn, &start_date, &end_date).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_time_entry(state: State<AppState>, input: NewTimeEntry) -> Result<TimeEntry, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    calendar::create_time_entry(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_time_entry(state: State<AppState>, input: UpdateTimeEntry) -> Result<TimeEntry, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    calendar::update_time_entry(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_time_entry(state: State<AppState>, id: i64) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    calendar::delete_time_entry(&conn, id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_template_entries(state: State<AppState>) -> Result<Vec<TemplateEntry>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    templates::list_template_entries(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_template_entry(state: State<AppState>, input: NewTemplateEntry) -> Result<TemplateEntry, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    templates::create_template_entry(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_template_entry(state: State<AppState>, input: UpdateTemplateEntry) -> Result<TemplateEntry, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    templates::update_template_entry(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_template_entry(state: State<AppState>, id: i64) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    templates::delete_template_entry(&conn, id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn apply_template_to_week(state: State<AppState>, week_start: String) -> Result<ApplyTemplateResult, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    templates::apply_template_to_week(&conn, &week_start).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_tasks(state: State<AppState>) -> Result<Vec<Task>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    tasks::list_tasks(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_task(state: State<AppState>, input: NewTask) -> Result<Task, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    tasks::create_task(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_task(state: State<AppState>, input: UpdateTask) -> Result<Task, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    tasks::update_task(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_task(state: State<AppState>, id: i64) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    tasks::delete_task(&conn, id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_notes(state: State<AppState>) -> Result<Vec<Note>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    notes::list(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_note(state: State<AppState>) -> Result<Note, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    notes::create(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_note(state: State<AppState>, input: UpdateNote) -> Result<Note, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    notes::update(&conn, &input).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_note(state: State<AppState>, id: i64) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    notes::delete(&conn, id).map_err(|e| e.to_string())
}
