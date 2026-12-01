//! Uploads TimeEntries to Jira as worklogs (POST .../issue/{key}/worklog).
//! Only entries with a jiraKey can be uploaded -- the frontend filters to
//! those and does the started/timeSpentSeconds calculation itself (it
//! already has the date/time helpers this needs, and can read the
//! browser's own timezone offset for an accurate `started` value without
//! this crate taking on a new date/time dependency just for that). This
//! module is a thin, pure network layer plus the one DB write that marks
//! success so the same entry isn't silently re-uploaded next time.

use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::time::Duration;

use crate::jira::{normalize_site_url, truncate};

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WorklogUploadItem {
    pub entry_id: i64,
    pub jira_key: String,
    /// Pre-formatted by the frontend, e.g. "2026-09-18T09:00:00.000+0100".
    pub started: String,
    pub time_spent_seconds: i64,
    pub comment: String,
    /// What this block looked like when sent -- stored afterwards (see
    /// calendar::UploadSnapshot) so a later edit can be detected and applied.
    pub date: String,
    pub start_time: String,
    pub end_time: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WorklogUploadOutcome {
    pub entry_id: i64,
    /// None = uploaded successfully.
    pub error: Option<String>,
}

/// Jira Cloud's v3 API expects worklog comments as Atlassian Document
/// Format, not a plain string -- this wraps one paragraph of plain text
/// into the minimal ADF shape it needs. None (field omitted entirely)
/// for blank notes, since a worklog comment is optional.
fn comment_adf(text: &str) -> Option<serde_json::Value> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(serde_json::json!({
        "type": "doc",
        "version": 1,
        "content": [{
            "type": "paragraph",
            "content": [{ "type": "text", "text": trimmed }]
        }]
    }))
}

/// The bits of a Jira worklog the app keeps hold of.
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WorklogRef {
    pub id: String,
    #[serde(default)]
    pub updated: String,
}

/// A worklog as Jira reports it now -- used to spot edits made in Jira.
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WorklogInfo {
    #[serde(default)]
    pub updated: String,
    #[serde(default)]
    pub started: String,
    #[serde(default)]
    pub time_spent_seconds: i64,
}

fn auth_failure(status: u16) -> Option<String> {
    (status == 401 || status == 403)
        .then(|| "Jira rejected these credentials -- check your Email and API Token.".to_string())
}

/// Adds a new worklog and returns its Jira id (kept so it can be updated later).
pub async fn post_worklog(
    site_url: &str,
    email: &str,
    token: &str,
    item: &WorklogUploadItem,
) -> Result<WorklogRef, String> {
    let site = normalize_site_url(site_url);
    if site.is_empty() {
        return Err("Enter a Jira Site URL first.".to_string());
    }

    let client = Client::new();
    let url = format!("{site}/rest/api/3/issue/{}/worklog", item.jira_key);
    let mut body = serde_json::json!({
        "started": item.started,
        "timeSpentSeconds": item.time_spent_seconds,
    });
    if let Some(comment) = comment_adf(&item.comment) {
        body["comment"] = comment;
    }

    let resp = client
        .post(&url)
        .basic_auth(email, Some(token))
        .header("Accept", "application/json")
        .json(&body)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("Couldn't reach Jira -- {e}"))?;

    let status = resp.status();
    if status.is_success() {
        return resp
            .json::<WorklogRef>()
            .await
            .map_err(|e| format!("Logged the work, but Jira's reply wasn't readable -- {e}"));
    }
    if let Some(msg) = auth_failure(status.as_u16()) {
        return Err(msg);
    }
    let detail = resp.text().await.unwrap_or_default();
    Err(format!(
        "HTTP {status} from Jira while logging work on {} -- {}",
        item.jira_key,
        truncate(detail.trim(), 200)
    ))
}

/// Replaces an existing worklog's time, length and comment (PUT). Only ever
/// called for a worklog this app created and the user confirmed overwriting.
pub async fn put_worklog(
    site_url: &str,
    email: &str,
    token: &str,
    worklog_id: &str,
    item: &WorklogUploadItem,
) -> Result<WorklogRef, String> {
    let site = normalize_site_url(site_url);
    if site.is_empty() {
        return Err("Enter a Jira Site URL first.".to_string());
    }
    let url = format!("{site}/rest/api/3/issue/{}/worklog/{worklog_id}", item.jira_key);
    let mut body = serde_json::json!({
        "started": item.started,
        "timeSpentSeconds": item.time_spent_seconds,
    });
    if let Some(comment) = comment_adf(&item.comment) {
        body["comment"] = comment;
    }
    let resp = Client::new()
        .put(&url)
        .basic_auth(email, Some(token))
        .header("Accept", "application/json")
        .json(&body)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("Couldn't reach Jira -- {e}"))?;
    let status = resp.status();
    if status.is_success() {
        return resp
            .json::<WorklogRef>()
            .await
            .map_err(|e| format!("Updated the worklog, but Jira's reply wasn't readable -- {e}"));
    }
    if let Some(msg) = auth_failure(status.as_u16()) {
        return Err(msg);
    }
    if status.as_u16() == 404 {
        return Err(format!(
            "That worklog on {} no longer exists in Jira, so there's nothing to update.",
            item.jira_key
        ));
    }
    let detail = resp.text().await.unwrap_or_default();
    Err(format!(
        "HTTP {status} from Jira while updating the worklog on {} -- {}",
        item.jira_key,
        truncate(detail.trim(), 200)
    ))
}

/// Permanently removes a worklog from Jira (DELETE). Only ever called for a
/// worklog this app created, after the user ticked it and confirmed. A worklog
/// that's already gone (404) counts as done.
pub async fn delete_worklog(
    site_url: &str,
    email: &str,
    token: &str,
    jira_key: &str,
    worklog_id: &str,
) -> Result<(), String> {
    let site = normalize_site_url(site_url);
    if site.is_empty() {
        return Err("Enter a Jira Site URL first.".to_string());
    }
    let url = format!("{site}/rest/api/3/issue/{jira_key}/worklog/{worklog_id}");
    let resp = Client::new()
        .delete(&url)
        .basic_auth(email, Some(token))
        .header("Accept", "application/json")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("Couldn't reach Jira -- {e}"))?;
    let status = resp.status();
    if status.is_success() || status.as_u16() == 404 {
        return Ok(());
    }
    if let Some(msg) = auth_failure(status.as_u16()) {
        return Err(msg);
    }
    let detail = resp.text().await.unwrap_or_default();
    Err(format!(
        "HTTP {status} from Jira while removing the worklog on {jira_key} -- {}",
        truncate(detail.trim(), 200)
    ))
}

/// Reads a worklog back. `Ok(None)` = it's gone (404).
pub async fn get_worklog(
    site_url: &str,
    email: &str,
    token: &str,
    jira_key: &str,
    worklog_id: &str,
) -> Result<Option<WorklogInfo>, String> {
    let site = normalize_site_url(site_url);
    if site.is_empty() {
        return Err("Enter a Jira Site URL first.".to_string());
    }
    let url = format!("{site}/rest/api/3/issue/{jira_key}/worklog/{worklog_id}");
    let resp = Client::new()
        .get(&url)
        .basic_auth(email, Some(token))
        .header("Accept", "application/json")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("Couldn't reach Jira -- {e}"))?;
    let status = resp.status();
    if status.as_u16() == 404 {
        return Ok(None);
    }
    if status.is_success() {
        return resp
            .json::<WorklogInfo>()
            .await
            .map(Some)
            .map_err(|e| format!("Jira's reply for {jira_key} wasn't readable -- {e}"));
    }
    if let Some(msg) = auth_failure(status.as_u16()) {
        return Err(msg);
    }
    let detail = resp.text().await.unwrap_or_default();
    Err(format!(
        "HTTP {status} from Jira while checking the worklog on {jira_key} -- {}",
        truncate(detail.trim(), 200)
    ))
}

/// One uploaded block's state in Jira, for the overwrite confirmation.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WorklogCheck {
    pub entry_id: i64,
    /// "ok" (Jira still matches what we sent), "edited" (someone changed it
    /// in Jira since), "missing" (deleted in Jira), or "error".
    pub status: String,
    pub detail: Option<String>,
    /// When "edited": what Jira has now.
    pub jira_started: Option<String>,
    pub jira_time_spent_seconds: Option<i64>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worklog_ref_reads_id_and_updated_from_jiras_reply() {
        let r: WorklogRef = serde_json::from_str(r#"{"id":"10042","updated":"2026-11-30T09:00:00.000+0000","self":"x"}"#).unwrap();
        assert_eq!(r.id, "10042");
        assert_eq!(r.updated, "2026-11-30T09:00:00.000+0000");
    }

    #[test]
    fn worklog_info_tolerates_missing_fields() {
        let i: WorklogInfo = serde_json::from_str(r#"{"timeSpentSeconds":3600}"#).unwrap();
        assert_eq!(i.time_spent_seconds, 3600);
        assert_eq!(i.updated, "");
    }
}
