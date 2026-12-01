//! TimeEntries data access for the Timesheet (weekly calendar) screen.
//! Project/Activity CRUD lives in activities.rs; this module only reads
//! them (to snapshot onto a TimeEntry -- see resolve_activity_snapshot).

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

/// What was sent to Jira for a block, and the Jira worklog it created -- kept
/// so a later edit can be spotted ("changed since upload") and, if the user
/// confirms, applied to that same worklog instead of adding a second one.
/// Stored as one JSON column. Blocks uploaded before this existed have none,
/// so they can't be updated (only ever left as they are).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UploadSnapshot {
    pub worklog_id: String,
    pub jira_key: String,
    pub date: String,
    pub start_time: String,
    pub end_time: String,
    pub notes: String,
    /// Jira's own `updated` stamp for the worklog as we last saw it -- if it
    /// differs from what Jira reports now, someone edited it in Jira.
    pub updated: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TimeEntry {
    pub id: i64,
    pub activity_id: Option<i64>,
    pub activity_name: String,
    pub jira_key: Option<String>,
    pub color: String,
    pub date: String,
    pub start_time: String,
    pub end_time: String,
    pub notes: String,
    pub jira_project: Option<String>,
    pub issue_type: Option<String>,
    pub jira_uploaded_at: Option<String>,
    pub jira_upload: Option<UploadSnapshot>,
}

/// What a time block with no Activity is called and coloured, until the user
/// gives it one -- a block that's just a date, a time range and a description
/// (Notes), with no Jira key, so it's never uploaded. The frontend recognises
/// one by this name (see isBlankEntry in api/calendar.ts).
pub const NO_ACTIVITY_NAME: &str = "No activity";
pub const NO_ACTIVITY_COLOR: &str = "#868E96";

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NewTimeEntry {
    /// None creates a block with no Activity (see NO_ACTIVITY_NAME) -- also
    /// how undo/duplicate recreate a block whose Activity was since deleted,
    /// via the three optional snapshot fields below.
    pub activity_id: Option<i64>,
    /// Only read when `activity_id` is None: overrides the defaults so a
    /// recreated orphaned block keeps the name/colour/Jira key it had.
    pub activity_name: Option<String>,
    pub color: Option<String>,
    pub jira_key: Option<String>,
    /// Set when undo/redo recreates a block that had already been uploaded
    /// to Jira, so the recreated copy isn't offered for upload (and logged)
    /// a second time. Left out for a genuinely new block or a duplicate.
    pub jira_uploaded_at: Option<String>,
    /// Carried along with `jira_uploaded_at` for the same reason, so a
    /// recreated block can still be updated in Jira afterwards.
    pub jira_upload: Option<UploadSnapshot>,
    pub date: String,
    pub start_time: String,
    pub end_time: String,
    /// Carried over when duplicating a block or recreating one for undo --
    /// omitted (-> "") for an ordinary new block from a drag.
    pub notes: Option<String>,
}

/// Covers move, resize, reassigning to a different Activity, and editing
/// notes. `activity_id: None` means "leave whichever Activity (or lack of
/// one) this entry already has alone" -- a plain move/resize must NOT force
/// an activity_id onto an entry whose Activity was since deleted (a real
/// case in existing data: activities.project_id/time_entries.activity_id
/// use ON DELETE SET NULL, and the entry keeps its own snapshotted
/// name/color regardless). Only `Some(id)` (the Edit panel's Activity
/// dropdown) re-snapshots activity_name/jira_key/color/jira_project/
/// issue_type from that Activity.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTimeEntry {
    pub id: i64,
    pub activity_id: Option<i64>,
    /// true = turn this block into one with no Activity (see
    /// NO_ACTIVITY_NAME), dropping its Jira key. Takes priority over
    /// `activity_id`. A separate flag because `activity_id: None` already
    /// means "leave the Activity alone".
    #[serde(default)]
    pub clear_activity: bool,
    pub date: String,
    pub start_time: String,
    pub end_time: String,
    pub notes: String,
}

const TIME_ENTRY_COLUMNS: &str = "id, activity_id, activity_name, jira_key, color, date, \
    start_time, end_time, notes, jira_project, issue_type, jira_uploaded_at, jira_upload";

fn row_to_time_entry(row: &rusqlite::Row) -> rusqlite::Result<TimeEntry> {
    Ok(TimeEntry {
        id: row.get(0)?,
        activity_id: row.get(1)?,
        activity_name: row.get(2)?,
        jira_key: row.get(3)?,
        color: row.get(4)?,
        date: row.get(5)?,
        start_time: row.get(6)?,
        end_time: row.get(7)?,
        notes: row.get(8)?,
        jira_project: row.get(9)?,
        issue_type: row.get(10)?,
        jira_uploaded_at: row.get(11)?,
        jira_upload: row
            .get::<_, Option<String>>(12)?
            .and_then(|json| serde_json::from_str(&json).ok()),
    })
}

pub fn list_time_entries(
    conn: &Connection,
    start_date: &str,
    end_date: &str,
) -> rusqlite::Result<Vec<TimeEntry>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {TIME_ENTRY_COLUMNS} FROM time_entries
         WHERE date >= ?1 AND date <= ?2
         ORDER BY date, start_time"
    ))?;
    let rows = stmt.query_map(rusqlite::params![start_date, end_date], row_to_time_entry)?;
    rows.collect()
}

fn get_time_entry(conn: &Connection, id: i64) -> rusqlite::Result<TimeEntry> {
    conn.query_row(
        &format!("SELECT {TIME_ENTRY_COLUMNS} FROM time_entries WHERE id = ?1"),
        [id],
        row_to_time_entry,
    )
}

pub(crate) struct ActivitySnapshot {
    pub name: String,
    pub jira_key: Option<String>,
    pub color: String,
    pub jira_project: Option<String>,
    pub issue_type: Option<String>,
}

/// The fields a TimeEntry (or TemplateEntry -- see templates.rs, which
/// reuses this) copies from its Activity (and, through it, the Activity's
/// Project) at write time -- see models.py's TimeEntry docstring on why
/// these are snapshotted rather than looked up live.
pub(crate) fn resolve_activity_snapshot(conn: &Connection, activity_id: i64) -> rusqlite::Result<ActivitySnapshot> {
    conn.query_row(
        "SELECT a.name, a.jira_key, COALESCE(p.color, '#4C6EF5'), a.jira_project, a.issue_type
         FROM activities a LEFT JOIN projects p ON p.id = a.project_id
         WHERE a.id = ?1",
        [activity_id],
        |row| {
            Ok(ActivitySnapshot {
                name: row.get(0)?,
                jira_key: row.get(1)?,
                color: row.get(2)?,
                jira_project: row.get(3)?,
                issue_type: row.get(4)?,
            })
        },
    )
    .optional()?
    .ok_or(rusqlite::Error::QueryReturnedNoRows)
}

pub fn create_time_entry(conn: &Connection, input: &NewTimeEntry) -> rusqlite::Result<TimeEntry> {
    let snap = match input.activity_id {
        Some(id) => resolve_activity_snapshot(conn, id)?,
        None => ActivitySnapshot {
            name: input.activity_name.clone().unwrap_or_else(|| NO_ACTIVITY_NAME.to_string()),
            jira_key: input.jira_key.clone(),
            color: input.color.clone().unwrap_or_else(|| NO_ACTIVITY_COLOR.to_string()),
            jira_project: None,
            issue_type: None,
        },
    };
    let notes = input.notes.clone().unwrap_or_default();

    conn.execute(
        "INSERT INTO time_entries
            (activity_id, activity_name, jira_key, color, date, start_time, end_time, notes,
             created_at, updated_at, jira_project, issue_type, jira_uploaded_at, jira_upload)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, datetime('now'), datetime('now'), ?9, ?10, ?11, ?12)",
        rusqlite::params![
            input.activity_id,
            snap.name,
            snap.jira_key,
            snap.color,
            input.date,
            input.start_time,
            input.end_time,
            notes,
            snap.jira_project,
            snap.issue_type,
            input.jira_uploaded_at,
            input.jira_upload.as_ref().and_then(|s| serde_json::to_string(s).ok()),
        ],
    )?;
    forget_deleted_upload_for(conn, input, snap.jira_key.as_deref())?;
    get_time_entry(conn, conn.last_insert_rowid())
}

pub fn update_time_entry(conn: &Connection, input: &UpdateTimeEntry) -> rusqlite::Result<TimeEntry> {
    if input.clear_activity {
        conn.execute(
            "UPDATE time_entries
             SET activity_id = NULL, activity_name = ?1, jira_key = NULL, color = ?2,
                 date = ?3, start_time = ?4, end_time = ?5, notes = ?6,
                 jira_project = NULL, issue_type = NULL, updated_at = datetime('now')
             WHERE id = ?7",
            rusqlite::params![
                NO_ACTIVITY_NAME,
                NO_ACTIVITY_COLOR,
                input.date,
                input.start_time,
                input.end_time,
                input.notes,
                input.id,
            ],
        )?;
        return get_time_entry(conn, input.id);
    }
    match input.activity_id {
        Some(activity_id) => {
            let snap = resolve_activity_snapshot(conn, activity_id)?;
            conn.execute(
                "UPDATE time_entries
                 SET activity_id = ?1, activity_name = ?2, jira_key = ?3, color = ?4,
                     date = ?5, start_time = ?6, end_time = ?7, notes = ?8,
                     jira_project = ?9, issue_type = ?10, updated_at = datetime('now')
                 WHERE id = ?11",
                rusqlite::params![
                    activity_id,
                    snap.name,
                    snap.jira_key,
                    snap.color,
                    input.date,
                    input.start_time,
                    input.end_time,
                    input.notes,
                    snap.jira_project,
                    snap.issue_type,
                    input.id,
                ],
            )?;
        }
        None => {
            conn.execute(
                "UPDATE time_entries
                 SET date = ?1, start_time = ?2, end_time = ?3, notes = ?4, updated_at = datetime('now')
                 WHERE id = ?5",
                rusqlite::params![input.date, input.start_time, input.end_time, input.notes, input.id],
            )?;
        }
    }
    get_time_entry(conn, input.id)
}

/// Deletes a block. If it had already been uploaded to Jira, its worklog is
/// still there afterwards, so a `deleted_uploads` row remembers it -- the
/// Upload window then offers to remove it from Jira (never automatically).
pub fn delete_time_entry(conn: &Connection, id: i64) -> rusqlite::Result<()> {
    if let Ok(entry) = get_time_entry(conn, id) {
        if let (Some(uploaded_at), Some(jira_key)) = (&entry.jira_uploaded_at, &entry.jira_key) {
            // What's in Jira is what was last uploaded, not necessarily what
            // the block says now -- use the snapshot when there is one.
            let (worklog_id, date, start, end, notes, updated) = match &entry.jira_upload {
                Some(s) => (
                    Some(s.worklog_id.clone()),
                    s.date.clone(),
                    s.start_time.clone(),
                    s.end_time.clone(),
                    s.notes.clone(),
                    s.updated.clone(),
                ),
                None => (
                    None,
                    entry.date.clone(),
                    entry.start_time.clone(),
                    entry.end_time.clone(),
                    entry.notes.clone(),
                    String::new(),
                ),
            };
            conn.execute(
                "INSERT INTO deleted_uploads
                    (worklog_id, jira_key, activity_name, date, start_time, end_time, notes,
                     jira_updated, uploaded_at, deleted_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, datetime('now'))",
                rusqlite::params![
                    worklog_id,
                    jira_key,
                    entry.activity_name,
                    date,
                    start,
                    end,
                    notes,
                    updated,
                    uploaded_at,
                ],
            )?;
        }
    }
    conn.execute("DELETE FROM time_entries WHERE id = ?1", [id])?;
    Ok(())
}

/// An uploaded block that was deleted here, whose worklog may still be in Jira.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DeletedUpload {
    pub id: i64,
    /// None = uploaded before worklog ids were stored, so it can't be matched.
    pub worklog_id: Option<String>,
    pub jira_key: String,
    pub activity_name: String,
    pub date: String,
    pub start_time: String,
    pub end_time: String,
    pub notes: String,
    /// Jira's `updated` stamp as of the last upload/update (for edit detection).
    pub jira_updated: String,
    pub uploaded_at: Option<String>,
    pub deleted_at: String,
}

fn row_to_deleted_upload(row: &rusqlite::Row) -> rusqlite::Result<DeletedUpload> {
    Ok(DeletedUpload {
        id: row.get(0)?,
        worklog_id: row.get(1)?,
        jira_key: row.get(2)?,
        activity_name: row.get(3)?,
        date: row.get(4)?,
        start_time: row.get(5)?,
        end_time: row.get(6)?,
        notes: row.get(7)?,
        jira_updated: row.get(8)?,
        uploaded_at: row.get(9)?,
        deleted_at: row.get(10)?,
    })
}

const DELETED_UPLOAD_COLUMNS: &str =
    "id, worklog_id, jira_key, activity_name, date, start_time, end_time, notes, jira_updated, uploaded_at, deleted_at";

pub fn list_deleted_uploads(
    conn: &Connection,
    start_date: &str,
    end_date: &str,
) -> rusqlite::Result<Vec<DeletedUpload>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {DELETED_UPLOAD_COLUMNS} FROM deleted_uploads
         WHERE date >= ?1 AND date <= ?2 ORDER BY date, start_time, id"
    ))?;
    let rows = stmt.query_map([start_date, end_date], row_to_deleted_upload)?;
    rows.collect()
}

pub fn get_deleted_upload(conn: &Connection, id: i64) -> rusqlite::Result<Option<DeletedUpload>> {
    let mut stmt = conn.prepare(&format!("SELECT {DELETED_UPLOAD_COLUMNS} FROM deleted_uploads WHERE id = ?1"))?;
    let mut rows = stmt.query_map([id], row_to_deleted_upload)?;
    rows.next().transpose()
}

/// Forgets these deleted uploads (their Jira worklogs are left alone).
pub fn dismiss_deleted_uploads(conn: &Connection, ids: &[i64]) -> rusqlite::Result<()> {
    for id in ids {
        conn.execute("DELETE FROM deleted_uploads WHERE id = ?1", [id])?;
    }
    Ok(())
}

/// A block that had been uploaded is back (undo of its delete), so its worklog
/// is no longer orphaned -- drop the matching `deleted_uploads` row.
fn forget_deleted_upload_for(conn: &Connection, input: &NewTimeEntry, jira_key: Option<&str>) -> rusqlite::Result<()> {
    if input.jira_uploaded_at.is_none() {
        return Ok(());
    }
    if let Some(snap) = &input.jira_upload {
        conn.execute(
            "DELETE FROM deleted_uploads WHERE worklog_id = ?1 AND jira_key = ?2",
            rusqlite::params![snap.worklog_id, snap.jira_key],
        )?;
    } else if let Some(key) = jira_key {
        conn.execute(
            "DELETE FROM deleted_uploads WHERE id = (
                SELECT id FROM deleted_uploads
                WHERE worklog_id IS NULL AND jira_key = ?1 AND date = ?2 AND start_time = ?3 AND end_time = ?4
                ORDER BY id DESC LIMIT 1)",
            rusqlite::params![key, input.date, input.start_time, input.end_time],
        )?;
    }
    Ok(())
}

/// Stamps jira_uploaded_at after a successful worklog upload (see
/// worklog.rs) -- deliberately not bundled into update_time_entry, since
/// this is a one-way marker set by the upload flow itself, not something a
/// normal edit should ever touch.
pub fn mark_jira_uploaded(
    conn: &Connection,
    id: i64,
    snapshot: Option<&UploadSnapshot>,
) -> rusqlite::Result<()> {
    let json = snapshot.and_then(|s| serde_json::to_string(s).ok());
    conn.execute(
        "UPDATE time_entries SET jira_uploaded_at = datetime('now'), jira_upload = ?2 WHERE id = ?1",
        rusqlite::params![id, json],
    )?;
    Ok(())
}

/// What was last sent to Jira for this block, if it's updatable.
pub fn upload_snapshot(conn: &Connection, id: i64) -> rusqlite::Result<Option<UploadSnapshot>> {
    Ok(get_time_entry(conn, id)?.jira_upload)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        conn.execute_batch(crate::db::SCHEMA).unwrap();
        conn
    }

    fn new_entry(activity_id: Option<i64>) -> NewTimeEntry {
        NewTimeEntry {
            activity_id,
            activity_name: None,
            color: None,
            jira_key: None,
            jira_uploaded_at: None,
            jira_upload: None,
            date: "2026-11-23".to_string(),
            start_time: "09:00".to_string(),
            end_time: "10:00".to_string(),
            notes: Some("Quick catch-up".to_string()),
        }
    }

    fn snapshot() -> UploadSnapshot {
        UploadSnapshot {
            worklog_id: "10042".to_string(),
            jira_key: "QDM-1".to_string(),
            date: "2026-11-23".to_string(),
            start_time: "09:00".to_string(),
            end_time: "10:00".to_string(),
            notes: "Quick catch-up".to_string(),
            updated: "2026-11-23T10:05:00.000+0000".to_string(),
        }
    }

    fn uploaded_entry(conn: &Connection, with_snapshot: bool) -> TimeEntry {
        let mut input = new_entry(None);
        input.jira_key = Some("QDM-1".to_string());
        let e = create_time_entry(conn, &input).unwrap();
        mark_jira_uploaded(conn, e.id, with_snapshot.then(snapshot).as_ref()).unwrap();
        get_time_entry(conn, e.id).unwrap()
    }

    #[test]
    fn deleting_an_uploaded_block_remembers_its_worklog() {
        let conn = conn();
        let e = uploaded_entry(&conn, true);
        // Move it after uploading: what's in Jira is still the snapshot's time.
        update_time_entry(
            &conn,
            &UpdateTimeEntry {
                id: e.id,
                activity_id: None,
                clear_activity: false,
                date: "2026-11-24".to_string(),
                start_time: "13:00".to_string(),
                end_time: "14:00".to_string(),
                notes: "Moved".to_string(),
            },
        )
        .unwrap();
        delete_time_entry(&conn, e.id).unwrap();
        let rows = list_deleted_uploads(&conn, "2026-11-01", "2026-11-30").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].worklog_id.as_deref(), Some("10042"));
        assert_eq!(rows[0].date, "2026-11-23");
        assert_eq!(rows[0].start_time, "09:00");
        assert_eq!(rows[0].jira_updated, "2026-11-23T10:05:00.000+0000");
    }

    #[test]
    fn deleting_a_block_that_was_never_uploaded_remembers_nothing() {
        let conn = conn();
        let mut input = new_entry(None);
        input.jira_key = Some("QDM-1".to_string());
        let e = create_time_entry(&conn, &input).unwrap();
        delete_time_entry(&conn, e.id).unwrap();
        assert!(list_deleted_uploads(&conn, "2026-01-01", "2026-12-31").unwrap().is_empty());
    }

    #[test]
    fn an_old_upload_without_a_snapshot_is_remembered_as_unmatched() {
        let conn = conn();
        let e = uploaded_entry(&conn, false);
        delete_time_entry(&conn, e.id).unwrap();
        let rows = list_deleted_uploads(&conn, "2026-11-01", "2026-11-30").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].worklog_id, None);
        assert_eq!(rows[0].end_time, "10:00");
    }

    #[test]
    fn undoing_the_delete_forgets_the_deleted_upload() {
        let conn = conn();
        let e = uploaded_entry(&conn, true);
        delete_time_entry(&conn, e.id).unwrap();
        assert_eq!(list_deleted_uploads(&conn, "2026-11-01", "2026-11-30").unwrap().len(), 1);
        let mut back = new_entry(None);
        back.jira_key = Some("QDM-1".to_string());
        back.jira_uploaded_at = e.jira_uploaded_at.clone();
        back.jira_upload = e.jira_upload.clone();
        create_time_entry(&conn, &back).unwrap();
        assert!(list_deleted_uploads(&conn, "2026-11-01", "2026-11-30").unwrap().is_empty());
    }

    #[test]
    fn undoing_the_delete_of_an_old_upload_forgets_it_too() {
        let conn = conn();
        let e = uploaded_entry(&conn, false);
        delete_time_entry(&conn, e.id).unwrap();
        let mut back = new_entry(None);
        back.jira_key = Some("QDM-1".to_string());
        back.jira_uploaded_at = e.jira_uploaded_at.clone();
        create_time_entry(&conn, &back).unwrap();
        assert!(list_deleted_uploads(&conn, "2026-11-01", "2026-11-30").unwrap().is_empty());
    }

    #[test]
    fn dismissing_forgets_without_touching_anything_else() {
        let conn = conn();
        let a = uploaded_entry(&conn, true);
        let b = uploaded_entry(&conn, false);
        delete_time_entry(&conn, a.id).unwrap();
        delete_time_entry(&conn, b.id).unwrap();
        let rows = list_deleted_uploads(&conn, "2026-11-01", "2026-11-30").unwrap();
        dismiss_deleted_uploads(&conn, &[rows[0].id]).unwrap();
        let left = list_deleted_uploads(&conn, "2026-11-01", "2026-11-30").unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].id, rows[1].id);
        assert!(get_deleted_upload(&conn, rows[0].id).unwrap().is_none());
    }

    #[test]
    fn marking_uploaded_stores_the_worklog_snapshot() {
        let conn = conn();
        let e = create_time_entry(&conn, &new_entry(None)).unwrap();
        assert_eq!(e.jira_upload, None);
        mark_jira_uploaded(&conn, e.id, Some(&snapshot())).unwrap();
        let after = get_time_entry(&conn, e.id).unwrap();
        assert!(after.jira_uploaded_at.is_some());
        assert_eq!(after.jira_upload, Some(snapshot()));
        assert_eq!(upload_snapshot(&conn, e.id).unwrap(), Some(snapshot()));
    }

    #[test]
    fn editing_an_uploaded_block_leaves_its_snapshot_alone() {
        // The snapshot is what lets a later edit be recognised as a change,
        // so a normal edit must never touch it.
        let conn = conn();
        let e = create_time_entry(&conn, &new_entry(None)).unwrap();
        mark_jira_uploaded(&conn, e.id, Some(&snapshot())).unwrap();
        let edited = update_time_entry(
            &conn,
            &UpdateTimeEntry {
                id: e.id,
                activity_id: None,
                clear_activity: false,
                date: "2026-11-24".to_string(),
                start_time: "09:00".to_string(),
                end_time: "11:00".to_string(),
                notes: "Longer".to_string(),
            },
        )
        .unwrap();
        assert_eq!(edited.jira_upload, Some(snapshot()));
        assert!(edited.jira_uploaded_at.is_some());
    }

    #[test]
    fn a_recreated_block_can_carry_its_snapshot_across() {
        let conn = conn();
        let mut input = new_entry(None);
        input.jira_uploaded_at = Some("2026-11-23 10:00:00".to_string());
        input.jira_upload = Some(snapshot());
        let recreated = create_time_entry(&conn, &input).unwrap();
        assert_eq!(recreated.jira_upload, Some(snapshot()));
    }

    #[test]
    fn a_block_with_no_activity_has_no_jira_key_and_keeps_its_description() {
        let conn = conn();
        let e = create_time_entry(&conn, &new_entry(None)).unwrap();
        assert_eq!(e.activity_id, None);
        assert_eq!(e.activity_name, NO_ACTIVITY_NAME);
        assert_eq!(e.jira_key, None);
        assert_eq!(e.color, NO_ACTIVITY_COLOR);
        assert_eq!(e.notes, "Quick catch-up");
    }

    #[test]
    fn clearing_the_activity_drops_the_jira_key_and_assigning_one_restores_it() {
        let conn = conn();
        conn.execute("INSERT INTO activities (name, jira_key, archived, created_at) VALUES ('Sprint', 'QDM-1', 0, datetime('now'))", [])
            .unwrap();
        let id = conn.last_insert_rowid();
        let e = create_time_entry(&conn, &new_entry(Some(id))).unwrap();
        assert_eq!(e.jira_key.as_deref(), Some("QDM-1"));

        let cleared = update_time_entry(
            &conn,
            &UpdateTimeEntry {
                id: e.id,
                activity_id: None,
                clear_activity: true,
                date: e.date.clone(),
                start_time: e.start_time.clone(),
                end_time: e.end_time.clone(),
                notes: "now just a note".to_string(),
            },
        )
        .unwrap();
        assert_eq!(cleared.activity_id, None);
        assert_eq!(cleared.jira_key, None);
        assert_eq!(cleared.activity_name, NO_ACTIVITY_NAME);
        assert_eq!(cleared.notes, "now just a note");

        let restored = update_time_entry(
            &conn,
            &UpdateTimeEntry {
                id: e.id,
                activity_id: Some(id),
                clear_activity: false,
                date: e.date.clone(),
                start_time: e.start_time.clone(),
                end_time: e.end_time.clone(),
                notes: cleared.notes.clone(),
            },
        )
        .unwrap();
        assert_eq!(restored.jira_key.as_deref(), Some("QDM-1"));
    }

    #[test]
    fn recreating_an_orphaned_block_keeps_its_snapshot() {
        let conn = conn();
        let mut input = new_entry(None);
        input.activity_name = Some("Old Activity".to_string());
        input.color = Some("#123456".to_string());
        input.jira_key = Some("QDM-9".to_string());
        let e = create_time_entry(&conn, &input).unwrap();
        assert_eq!(e.activity_name, "Old Activity");
        assert_eq!(e.color, "#123456");
        assert_eq!(e.jira_key.as_deref(), Some("QDM-9"));
    }

    #[test]
    fn a_recreated_block_keeps_its_uploaded_mark_but_a_new_one_does_not() {
        let conn = conn();
        let fresh = create_time_entry(&conn, &new_entry(None)).unwrap();
        assert_eq!(fresh.jira_uploaded_at, None);

        let mut input = new_entry(None);
        input.jira_uploaded_at = Some("2026-11-23 10:00:00".to_string());
        let recreated = create_time_entry(&conn, &input).unwrap();
        assert_eq!(recreated.jira_uploaded_at.as_deref(), Some("2026-11-23 10:00:00"));
    }
}
