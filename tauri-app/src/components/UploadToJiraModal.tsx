import { useEffect, useMemo, useState } from "react";
import { changeSinceUpload, type TimeEntry } from "../api/calendar";
import {
  checkDeletedUploads,
  checkWorklogs,
  deleteWorklogs,
  dismissDeletedUploads,
  listDeletedUploads,
  updateWorklogs,
  uploadWorklogs,
  type DeletedUpload,
  type WorklogCheck,
  type WorklogUploadItem,
  type WorklogUploadOutcome,
} from "../api/jira";
import { itemLabelForDepartment, type AppSettings } from "../api/settings";
import { timeToMinutes, toISODate, toJiraStarted } from "../lib/date";
import { hoursForDate } from "../lib/workHours";

type Phase = "review" | "checking" | "confirm" | "uploading" | "done";

/** What the user chose for a block whose Jira worklog was edited in Jira
 * after this app last touched it. Defaults to keeping Jira's version. */
type EditedChoice = "keep" | "overwrite";

/** A block to overwrite, with what Jira says about its worklog now. */
interface ConfirmItem {
  entry: TimeEntry;
  check: WorklogCheck;
}

/** A deleted block whose worklog is to be removed, with what Jira says about
 * it now. */
interface DeleteConfirmItem {
  item: DeletedUpload;
  check: WorklogCheck;
}

function toItem(e: TimeEntry): WorklogUploadItem {
  return {
    entryId: e.id,
    jiraKey: e.jiraKey as string,
    started: toJiraStarted(e.date, e.startTime),
    timeSpentSeconds: (timeToMinutes(e.endTime) - timeToMinutes(e.startTime)) * 60,
    comment: e.notes,
    date: e.date,
    startTime: e.startTime,
    endTime: e.endTime,
  };
}

/** "2h" / "1.5h" from seconds. */
function formatSeconds(seconds: number): string {
  const hours = seconds / 3600;
  return hours === Math.round(hours) ? `${hours}h` : `${Math.round(hours * 100) / 100}h`;
}

/** "Mon 30 Nov, 09:00–10:00 (1h)" for a stored or current block time. */
function describeTime(date: string, start: string, end: string): string {
  const minutes = timeToMinutes(end) - timeToMinutes(start);
  return `${formatDayLabel(date)}, ${start}–${end} (${formatMinutes(minutes)})`;
}

function formatDuration(entry: TimeEntry): string {
  const minutes = timeToMinutes(entry.endTime) - timeToMinutes(entry.startTime);
  const hours = minutes / 60;
  return hours === Math.round(hours) ? `${hours}h` : `${Math.round(hours * 100) / 100}h`;
}

function entryMinutes(entry: TimeEntry): number {
  return timeToMinutes(entry.endTime) - timeToMinutes(entry.startTime);
}

function formatMinutes(minutes: number): string {
  const hours = minutes / 60;
  return hours === Math.round(hours) ? `${hours}h` : `${Math.round(hours * 100) / 100}h`;
}

/** "Mon 23 Nov" from an ISO date -- parsed as a local date (not new
 * Date("YYYY-MM-DD"), which is UTC and can land on the previous day). */
function formatDayLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

/** "Mon 30" -- short label for a day tile. */
function formatTileDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return `${date.toLocaleDateString(undefined, { weekday: "short" })} ${d}`;
}

/** What a day would hold in Jira once the current selection is uploaded, and
 * whether that looks wrong. */
interface DayCheck {
  date: string;
  minutes: number;
  /** The day's working hours in minutes (0 on a day off). */
  targetMinutes: number;
  over: boolean;
  overlap: boolean;
}

/** True if any two [start, end) ranges share time. */
function anyOverlap(ranges: Array<[number, number]>): boolean {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i][0] < sorted[i - 1][1]) return true;
  }
  return false;
}

/** The "this day looks wrong" notice shown in the Upload window and again in
 * the final confirmation. */
function DayWarnings({ warnings }: { warnings: DayCheck[] }) {
  return (
    <div className="upload-day-warnings" role="alert">
      <strong>Check these days before uploading</strong>
      <ul>
        {warnings.map((w) => (
          <li key={w.date}>
            <strong>{formatDayLabel(w.date)}:</strong>{" "}
            {w.over &&
              `${formatMinutes(w.minutes)} would be in Jira for this day, more than your ${formatMinutes(w.targetMinutes)} working day. `}
            {w.overlap && "Some blocks overlap, so the same time is logged more than once."}
          </li>
        ))}
      </ul>
      <span>You can still upload, but fix them first if your team only expects your working hours.</span>
    </div>
  );
}

/** Review + upload panel for pushing this week's logged time to Jira as
 * worklogs (POST .../issue/{key}/worklog -- see src-tauri/src/worklog.rs).
 * Only entries linked to a QDM (jiraKey set) are eligible; entries already
 * uploaded (jiraUploadedAt set) are shown locked, same "can't re-select"
 * pattern as ImportQdmModal's Already Imported section, so reopening this
 * after a previous upload never double-logs work. A partial failure (one
 * QDM rejects its worklog, say) doesn't lose track of what succeeded --
 * each entry gets its own outcome, and only the successes are marked
 * uploaded, so simply reopening this modal again naturally retries just
 * the ones that failed.
 *
 * Blocks are grouped by day and each day can be ticked on its own, so a
 * week can be planned ahead and only the days actually worked uploaded.
 * Days after today are planned time and start unticked. A block that
 * can't be uploaded yet (no Notes, or its QDM is archived) is shown with
 * the reason and can't be ticked -- checked per block here, rather than
 * refusing the whole upload, so a gap on a future day never holds up
 * today's. */
export function UploadToJiraModal({
  entries,
  settings,
  weekDates,
  blockedReason,
  onUploaded,
  onClose,
}: {
  entries: TimeEntry[];
  /** ISO dates of the days shown on the Timesheet, so every day gets a tile
   * (including ones with no blocks). */
  weekDates: string[];
  settings: AppSettings;
  /** Why this block can't be uploaded yet, or null if it can. */
  blockedReason: (entry: TimeEntry) => string | null;
  onUploaded: () => void;
  onClose: () => void;
}) {
  const teamLabel = itemLabelForDepartment(settings.department);
  const uploadable = entries.filter((e) => e.jiraKey && !e.jiraUploadedAt);
  const alreadyUploaded = entries.filter((e) => e.jiraKey && e.jiraUploadedAt);
  // Uploaded blocks that have since been edited here -- offered for updating
  // in Jira, never ticked automatically. (A block uploaded before updates were
  // supported has no snapshot, so it never appears here.)
  const changed = useMemo(
    () =>
      alreadyUploaded
        .map((entry) => ({ entry, change: changeSinceUpload(entry) }))
        .filter((c): c is { entry: TimeEntry; change: NonNullable<ReturnType<typeof changeSinceUpload>> } => !!c.change),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries],
  );
  const changedReason = (entry: TimeEntry, ticketChanged: boolean): string | null =>
    ticketChanged
      ? "Linked ticket changed -- a worklog can't move between tickets, so edit it in Jira"
      : blockedReason(entry);
  const [changedSelected, setChangedSelected] = useState<Set<number>>(new Set());
  function toggleChanged(id: number) {
    setChangedSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  // Blocks deleted on the Timesheet after being uploaded: their worklogs are
  // still in Jira. Offered for removal, never ticked automatically.
  const [deleted, setDeleted] = useState<DeletedUpload[]>([]);
  const [deletedSelected, setDeletedSelected] = useState<Set<number>>(new Set());
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirmItem[]>([]);
  const [deleteChoice, setDeleteChoice] = useState<Record<number, "keep" | "delete">>({});
  const [deleteOutcomes, setDeleteOutcomes] = useState<WorklogUploadOutcome[]>([]);
  const firstDate = weekDates[0];
  const lastDate = weekDates[weekDates.length - 1];
  function reloadDeleted() {
    if (!firstDate) return;
    listDeletedUploads(firstDate, lastDate)
      .then(setDeleted)
      .catch(() => setDeleted([]));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reloadDeleted, [firstDate, lastDate]);
  const removable = deleted.filter((d) => d.worklogId);
  const unmatched = deleted.filter((d) => !d.worklogId);
  function toggleDeleted(id: number) {
    setDeletedSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const [confirmItems, setConfirmItems] = useState<ConfirmItem[]>([]);
  const [editedChoice, setEditedChoice] = useState<Record<number, EditedChoice>>({});
  const [updatedIds, setUpdatedIds] = useState<Set<number>>(new Set());
  const unlinked = entries.filter((e) => !e.jiraKey);

  const todayIso = toISODate(new Date());
  const reasons = useMemo(() => {
    const map = new Map<number, string>();
    for (const e of uploadable) {
      const reason = blockedReason(e);
      if (reason) map.set(e.id, reason);
    }
    return map;
  }, [uploadable, blockedReason]);
  const isSelectable = (e: TimeEntry) => !reasons.has(e.id);

  // Uploadable blocks grouped by date, earliest first.
  const days = useMemo(() => {
    const byDate = new Map<string, TimeEntry[]>();
    for (const e of uploadable) {
      const list = byDate.get(e.date) ?? [];
      list.push(e);
      byDate.set(e.date, list);
    }
    return [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, list]) => ({
        date,
        entries: list.sort((a, b) => a.startTime.localeCompare(b.startTime)),
      }));
  }, [uploadable]);

  // What starts ticked comes from Settings: "to_today" leaves planned future
  // days off, "whole_week" ticks every day that's ready.
  const [selected, setSelected] = useState<Set<number>>(
    () =>
      new Set(
        uploadable
          .filter((e) => (settings.uploadDefault === "whole_week" || e.date <= todayIso) && isSelectable(e))
          .map((e) => e.id),
      ),
  );
  // Days whose block list is open: today, plus any day with something to fix.
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set([todayIso, ...uploadable.filter((e) => reasons.has(e.id) && e.date <= todayIso).map((e) => e.date)]),
  );
  function toggleExpanded(date: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  }
  const [phase, setPhase] = useState<Phase>("review");
  const [error, setError] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<WorklogUploadOutcome[]>([]);

  function toggle(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleDay(dayEntries: TimeEntry[], on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const e of dayEntries) {
        if (!isSelectable(e)) continue;
        if (on) next.add(e.id);
        else next.delete(e.id);
      }
      return next;
    });
  }

  const allSelectableIds = uploadable.filter(isSelectable).map((e) => e.id);
  const wholeWeekSelected = allSelectableIds.length > 0 && allSelectableIds.every((id) => selected.has(id));
  function toggleWholeWeek() {
    setSelected(wholeWeekSelected ? new Set() : new Set(allSelectableIds));
  }

  // One tile per day of the week, summarising what's on it.
  const tiles = weekDates.map((date) => {
    const ready = uploadable.filter((e) => e.date === date);
    const uploadedCount = alreadyUploaded.filter((e) => e.date === date).length;
    const selectable = ready.filter(isSelectable);
    const blocked = ready.length - selectable.length;
    const picked = selectable.filter((e) => selected.has(e.id)).length;
    return {
      date,
      ready,
      uploadedCount,
      selectable,
      blocked,
      minutes: ready.reduce((sum, e) => sum + entryMinutes(e), 0),
      state: picked === 0 ? "off" : picked === selectable.length ? "on" : "partial",
    } as const;
  });

  const selectedEntries = uploadable.filter((e) => selected.has(e.id) && isSelectable(e));
  const selectedChanged = changed.filter(
    (c) => changedSelected.has(c.entry.id) && !changedReason(c.entry, c.change.ticketChanged),
  );
  const selectedDeleted = removable.filter((d) => deletedSelected.has(d.id));
  const selectedCount = selectedEntries.length + selectedChanged.length + selectedDeleted.length;
  const selectedMinutes = selectedEntries.reduce((sum, e) => sum + entryMinutes(e), 0);

  // For every day with something selected: what Jira would hold for that day
  // afterwards (blocks already there as they were uploaded, plus what's being
  // added or overwritten), against that day's working hours -- and whether any
  // of those blocks overlap, which would count the same time twice.
  const dayChecks: DayCheck[] = (() => {
    const selectedIds = new Set([...selectedEntries, ...selectedChanged.map((c) => c.entry)].map((e) => e.id));
    const overwriteIds = new Set(selectedChanged.map((c) => c.entry.id));
    const dates = new Set([...selectedIds].map((id) => entries.find((e) => e.id === id)!.date));
    const checks: DayCheck[] = [];
    for (const date of [...dates].sort()) {
      const ranges: Array<[number, number]> = [];
      for (const e of entries) {
        if (!e.jiraKey) continue;
        const uploaded = !!e.jiraUploadedAt;
        let start: number;
        let end: number;
        if (uploaded && !overwriteIds.has(e.id)) {
          // Already in Jira as it was uploaded (or as it is now, if that's unknown).
          const snap = e.jiraUpload;
          if ((snap?.date ?? e.date) !== date) continue;
          start = timeToMinutes(snap?.startTime ?? e.startTime);
          end = timeToMinutes(snap?.endTime ?? e.endTime);
        } else if (selectedIds.has(e.id)) {
          if (e.date !== date) continue;
          start = timeToMinutes(e.startTime);
          end = timeToMinutes(e.endTime);
        } else {
          continue;
        }
        ranges.push([start, end]);
      }
      // Deleted blocks still count in Jira until they're removed.
      for (const d of deleted) {
        if (d.date === date && !selectedDeleted.some((x) => x.id === d.id)) {
          ranges.push([timeToMinutes(d.startTime), timeToMinutes(d.endTime)]);
        }
      }
      const [y, m, d] = date.split("-").map(Number);
      const hours = hoursForDate(settings.workHours, new Date(y, m - 1, d));
      const targetMinutes = Math.max(0, hours.end - hours.start) * 60;
      const minutes = ranges.reduce((sum, [a, b]) => sum + (b - a), 0);
      checks.push({
        date,
        minutes,
        targetMinutes,
        over: targetMinutes > 0 && minutes > targetMinutes,
        overlap: anyOverlap(ranges),
      });
    }
    return checks;
  })();
  const warnings = dayChecks.filter((c) => c.over || c.overlap);
  const overDates = new Set(dayChecks.filter((c) => c.over).map((c) => c.date));
  const selectedDayCount = new Set(selectedEntries.map((e) => e.date)).size;

  /** Sends the new blocks (POST) and the confirmed overwrites (PUT). */
  async function runUpload(overwriteEntries: TimeEntry[], removeIds: number[] = []) {
    setPhase("uploading");
    setError(null);
    try {
      const results: WorklogUploadOutcome[] = [];
      if (selectedEntries.length > 0) {
        results.push(...(await uploadWorklogs(settings.jiraSiteUrl, settings.email, selectedEntries.map(toItem))));
      }
      if (overwriteEntries.length > 0) {
        const updated = await updateWorklogs(settings.jiraSiteUrl, settings.email, overwriteEntries.map(toItem));
        results.push(...updated);
        setUpdatedIds(new Set(updated.filter((o) => !o.error).map((o) => o.entryId)));
      }
      if (removeIds.length > 0) {
        setDeleteOutcomes(await deleteWorklogs(settings.jiraSiteUrl, settings.email, removeIds));
        setDeletedSelected(new Set());
        reloadDeleted();
      }
      setOutcomes(results);
      setPhase("done");
      onUploaded();
    } catch (e) {
      setError(String(e));
      setPhase("review");
    }
  }

  async function handleUpload() {
    setError(null);
    if (selectedChanged.length === 0 && selectedDeleted.length === 0) {
      // Nothing being overwritten or removed. Straight to uploading, unless a day looks
      // wrong (over its hours, or overlapping blocks) -- then confirm first.
      if (warnings.length > 0) {
        setConfirmItems([]);
        setEditedChoice({});
        setPhase("confirm");
        return;
      }
      await runUpload([]);
      return;
    }
    // Overwriting existing worklogs: first ask Jira how each looks now, then
    // make the user confirm -- see the "confirm" phase below.
    setPhase("checking");
    try {
      const checks =
        selectedChanged.length > 0
          ? await checkWorklogs(
              settings.jiraSiteUrl,
              settings.email,
              selectedChanged.map((c) => c.entry.id),
            )
          : [];
      const deleteChecks =
        selectedDeleted.length > 0
          ? await checkDeletedUploads(
              settings.jiraSiteUrl,
              settings.email,
              selectedDeleted.map((d) => d.id),
            )
          : [];
      setDeleteConfirm(
        selectedDeleted.map((item) => ({
          item,
          check: deleteChecks.find((k) => k.entryId === item.id) ?? { entryId: item.id, status: "ok" },
        })),
      );
      setDeleteChoice({});
      setConfirmItems(
        selectedChanged.map((c) => ({
          entry: c.entry,
          check: checks.find((k) => k.entryId === c.entry.id) ?? { entryId: c.entry.id, status: "ok" },
        })),
      );
      setEditedChoice({});
      setPhase("confirm");
    } catch (e) {
      setError(String(e));
      setPhase("review");
    }
  }

  // In the confirm step: which blocks will really be overwritten.
  const willOverwrite = confirmItems.filter(
    (c) => c.check.status === "ok" || (c.check.status === "edited" && editedChoice[c.entry.id] === "overwrite"),
  );
  const keptAsIs = confirmItems.length - willOverwrite.length;
  // Worklogs that will really be removed: untouched in Jira, already gone
  // (just forgotten), or edited in Jira and the user chose to remove anyway.
  const willDelete = deleteConfirm.filter(
    (c) =>
      c.check.status === "ok" ||
      c.check.status === "missing" ||
      (c.check.status === "edited" && deleteChoice[c.item.id] === "delete"),
  );

  // "Remove 1 from Jira, overwrite 2 and add 3" -- whichever parts apply.
  const confirmParts = [
    willDelete.length > 0 ? `remove ${willDelete.length} from Jira` : "",
    willOverwrite.length > 0 ? `overwrite ${willOverwrite.length}` : "",
    selectedEntries.length > 0 ? `add ${selectedEntries.length}` : "",
  ].filter(Boolean);
  const confirmText =
    confirmParts.length > 1
      ? `${confirmParts.slice(0, -1).join(", ")} and ${confirmParts[confirmParts.length - 1]}`
      : (confirmParts[0] ?? "");
  const confirmLabel = confirmText.charAt(0).toUpperCase() + confirmText.slice(1);

  const succeeded = outcomes.filter((o) => !o.error);
  const failed = outcomes.filter((o) => o.error);
  const addedCount = succeeded.filter((o) => !updatedIds.has(o.entryId)).length;
  const overwrittenCount = succeeded.length - addedCount;
  const removedCount = deleteOutcomes.filter((o) => !o.error).length;
  const removeFailed = deleteOutcomes.filter((o) => o.error);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card upload-jira-card" onClick={(e) => e.stopPropagation()}>
        <h2>Upload to Jira</h2>

        {phase !== "done" && phase !== "confirm" && (
          <>
            <p className="muted">
              Logs time as Jira worklogs, one per block. Pick the days to upload -- planning ahead is fine,
              only the days you pick are sent. Only blocks linked to a {teamLabel} can be uploaded.
              {unlinked.length > 0 &&
                ` ${unlinked.length} block${unlinked.length === 1 ? "" : "s"} this week aren't linked to a ${teamLabel} and won't be included.`}
            </p>

            {uploadable.length === 0 && alreadyUploaded.length === 0 && deleted.length === 0 ? (
              <p className="muted">No {teamLabel}-linked time this week.</p>
            ) : (
              <div className="qdm-scroll-area">
                <div className="upload-tiles-head">
                  <span className="muted">Days to upload</span>
                  <button
                    type="button"
                    className="btn btn-secondary upload-whole-week"
                    onClick={toggleWholeWeek}
                    disabled={phase === "uploading" || allSelectableIds.length === 0}
                  >
                    {wholeWeekSelected ? "Clear all days" : "Select whole week"}
                  </button>
                </div>
                <div className="upload-tiles" style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}>
                  {tiles.map((t) => {
                    const onlyUploaded = t.ready.length === 0 && t.uploadedCount > 0;
                    const inert = t.selectable.length === 0;
                    return (
                      <button
                        key={t.date}
                        type="button"
                        aria-pressed={t.state === "on"}
                        disabled={phase === "uploading" || inert}
                        className={
                          "upload-tile" +
                          (t.state === "on" ? " upload-tile-on" : t.state === "partial" ? " upload-tile-partial" : "") +
                          (onlyUploaded ? " upload-tile-done" : "")
                        }
                        onClick={() => toggleDay(t.ready, t.state !== "on")}
                      >
                        <strong>{formatTileDay(t.date)}</strong>
                        {t.ready.length > 0 ? (
                          <span>{formatMinutes(t.minutes)}</span>
                        ) : (
                          <span>{onlyUploaded ? `${t.uploadedCount} block${t.uploadedCount === 1 ? "" : "s"}` : "No blocks"}</span>
                        )}
                        {onlyUploaded && <span className="upload-tag upload-tag-ok">Uploaded</span>}
                        {t.blocked > 0 && <span className="upload-tag upload-tag-warn">{t.blocked} to fix</span>}
                        {t.ready.length > 0 && t.date > todayIso && <span className="upload-tag">Planned</span>}
                        {overDates.has(t.date) && <span className="upload-tag upload-tag-warn">Over hours</span>}
                        {removable.some((d) => d.date === t.date) && (
                          <span className="upload-tag upload-tag-deleted">
                            {removable.filter((d) => d.date === t.date).length} deleted
                          </span>
                        )}
                        {changed.some((c) => c.entry.date === t.date) && (
                          <span className="upload-tag upload-tag-changed">
                            {changed.filter((c) => c.entry.date === t.date).length} changed
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {days.map((day) => {
                  const open = expanded.has(day.date);
                  const fixCount = day.entries.filter((e) => reasons.has(e.id)).length;
                  const dayMinutes = day.entries.reduce((sum, e) => sum + entryMinutes(e), 0);
                  return (
                    <div key={day.date} className="upload-day">
                      <button
                        type="button"
                        className="upload-day-row"
                        aria-expanded={open}
                        onClick={() => toggleExpanded(day.date)}
                      >
                        <span className="upload-chevron">{open ? "▾" : "▸"}</span>
                        <span className="upload-day-name">{formatDayLabel(day.date)}</span>
                        <span className="muted">
                          {day.entries.length} block{day.entries.length === 1 ? "" : "s"} · {formatMinutes(dayMinutes)}
                        </span>
                        {fixCount > 0 && <span className="upload-tag upload-tag-warn">{fixCount} to fix</span>}
                        {day.date > todayIso && <span className="upload-tag">Planned</span>}
                      </button>
                      {open && (
                        <ul className="qdm-list">
                          {day.entries.map((e) => {
                            const reason = reasons.get(e.id);
                            return (
                              <li key={e.id} className="qdm-row">
                                <label className={"qdm-row-label" + (reason ? " qdm-row-disabled" : "")}>
                                  <input
                                    type="checkbox"
                                    checked={selected.has(e.id) && !reason}
                                    onChange={() => toggle(e.id)}
                                    disabled={phase === "uploading" || !!reason}
                                  />
                                  <span className="badge">{e.jiraKey}</span>
                                  <span className="qdm-row-summary">
                                    {e.activityName} -- {e.startTime}–{e.endTime} ({formatDuration(e)})
                                    {e.notes && <span className="qdm-row-guess"> -- "{e.notes}"</span>}
                                    {reason && <span className="upload-blocked-reason"> -- {reason}</span>}
                                  </span>
                                </label>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}

                {changed.length > 0 && (
                  <div className="upload-changed">
                    <div className="upload-changed-title">Changed since upload ({changed.length})</div>
                    <p className="muted">
                      These blocks are already in Jira but were edited here afterwards. Tick one to update its
                      Jira worklog to match -- you'll be asked to confirm first. Left unticked, Jira stays as it is.
                    </p>
                    <ul className="qdm-list">
                      {changed.map(({ entry: e, change }) => {
                        const reason = changedReason(e, change.ticketChanged);
                        const snap = e.jiraUpload!;
                        return (
                          <li key={e.id} className="qdm-row">
                            <label className={"qdm-row-label upload-changed-row" + (reason ? " qdm-row-disabled" : "")}>
                              <input
                                type="checkbox"
                                checked={changedSelected.has(e.id) && !reason}
                                onChange={() => toggleChanged(e.id)}
                                disabled={phase === "uploading" || phase === "checking" || !!reason}
                              />
                              <span className="badge">{e.jiraKey}</span>
                              <span className="qdm-row-summary">
                                {e.activityName}
                                <span className="upload-diff">
                                  {change.timeChanged && (
                                    <span>
                                      <span className="upload-old">
                                        {describeTime(snap.date, snap.startTime, snap.endTime)}
                                      </span>{" "}
                                      → <strong>{describeTime(e.date, e.startTime, e.endTime)}</strong>
                                    </span>
                                  )}
                                  {change.notesChanged && (
                                    <span>
                                      <span className="upload-old">"{snap.notes}"</span> → <strong>"{e.notes}"</strong>
                                    </span>
                                  )}
                                  {reason && <span className="upload-blocked-reason">{reason}</span>}
                                </span>
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {deleted.length > 0 && (
                  <div className="upload-deleted">
                    <div className="upload-deleted-title">Deleted since upload ({deleted.length})</div>
                    <p className="muted">
                      You deleted these blocks after uploading them, so their worklogs are still in Jira and still
                      count towards your hours. Tick one to remove it from Jira -- you'll be asked to confirm first.
                      Left unticked, Jira stays as it is.
                    </p>
                    {removable.length > 0 && (
                      <ul className="qdm-list">
                        {removable.map((d) => (
                          <li key={d.id} className="qdm-row">
                            <label className="qdm-row-label upload-changed-row">
                              <input
                                type="checkbox"
                                checked={deletedSelected.has(d.id)}
                                onChange={() => toggleDeleted(d.id)}
                                disabled={phase === "uploading" || phase === "checking"}
                              />
                              <span className="badge">{d.jiraKey}</span>
                              <span className="qdm-row-summary">
                                {d.activityName} -- {describeTime(d.date, d.startTime, d.endTime)}
                                {d.notes && <span className="qdm-row-guess"> -- "{d.notes}"</span>}
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    )}
                    {unmatched.length > 0 && (
                      <p className="muted upload-deleted-unmatched">
                        {unmatched.length} deleted block{unmatched.length === 1 ? "" : "s"} (
                        {unmatched.map((d) => `${d.jiraKey} ${formatTileDay(d.date)} ${d.startTime}–${d.endTime}`).join(", ")}
                        ) {unmatched.length === 1 ? "was" : "were"} uploaded before worklogs could be matched, so{" "}
                        {unmatched.length === 1 ? "it" : "they"} can't be removed from here. Delete{" "}
                        {unmatched.length === 1 ? "it" : "them"} in Jira by hand, then{" "}
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => dismissDeletedUploads(unmatched.map((d) => d.id)).then(reloadDeleted)}
                        >
                          dismiss this note
                        </button>
                        .
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {warnings.length > 0 && <DayWarnings warnings={warnings} />}

            {selectedCount > 0 && (
              <p className="muted">
                {selectedEntries.length > 0 &&
                  `${selectedEntries.length} new block${selectedEntries.length === 1 ? "" : "s"} across ${selectedDayCount} day${selectedDayCount === 1 ? "" : "s"} (${formatMinutes(selectedMinutes)}) will be added to Jira.`}
                {selectedChanged.length > 0 &&
                  `${selectedEntries.length > 0 ? " " : ""}${selectedChanged.length} existing worklog${selectedChanged.length === 1 ? "" : "s"} will be overwritten.`}
                {selectedDeleted.length > 0 &&
                  ` ${selectedDeleted.length} worklog${selectedDeleted.length === 1 ? "" : "s"} will be permanently removed from Jira.`}
              </p>
            )}

            {error && <p className="status status-error">{error}</p>}
          </>
        )}

        {phase === "confirm" && (
          <>
            {confirmItems.length > 0 && (
              <p className="muted">
                {willOverwrite.length > 0
                  ? `This will overwrite ${willOverwrite.length} worklog${willOverwrite.length === 1 ? "" : "s"} in Jira. `
                  : "Nothing will be overwritten. "}
                You changed {confirmItems.length === 1 ? "this block" : "these blocks"} after uploading.
                Overwriting replaces what's in Jira with what's on your Timesheet, and only worklogs this app
                created are touched.
              </p>
            )}
            {deleteConfirm.length > 0 && (
              <p className="upload-confirm-warn upload-confirm-delete-note">
                {willDelete.length > 0
                  ? `This will permanently delete ${willDelete.length} worklog${willDelete.length === 1 ? "" : "s"} from Jira. It can't be undone.`
                  : "Nothing will be deleted from Jira."}
              </p>
            )}
            <div className="qdm-scroll-area">
              {warnings.length > 0 && <DayWarnings warnings={warnings} />}
              {confirmItems.map(({ entry: e, check }) => {
                const snap = e.jiraUpload!;
                const edited = check.status === "edited";
                const problem = check.status === "missing" || check.status === "error";
                const choice = editedChoice[e.id] ?? "keep";
                return (
                  <div key={e.id} className={"upload-confirm-item" + (edited ? " upload-confirm-risk" : "")}>
                    <div className="upload-confirm-top">
                      <span className="badge">{e.jiraKey}</span>
                      <span>{e.activityName}</span>
                    </div>
                    <div className="upload-diff">
                      {(changeSinceUpload(e)?.timeChanged ?? true) && (
                        <span>
                          <span className="upload-old">{describeTime(snap.date, snap.startTime, snap.endTime)}</span> →{" "}
                          <strong>{describeTime(e.date, e.startTime, e.endTime)}</strong>
                        </span>
                      )}
                      {snap.notes.trim() !== e.notes.trim() && (
                        <span>
                          <span className="upload-old">"{snap.notes}"</span> → <strong>"{e.notes}"</strong>
                        </span>
                      )}
                    </div>
                    {edited && (
                      <>
                        <p className="upload-confirm-warn">
                          This worklog was also edited in Jira since the app last saw it
                          {check.jiraStarted && check.jiraTimeSpentSeconds != null
                            ? ` -- Jira now has ${formatSeconds(check.jiraTimeSpentSeconds)} starting ${check.jiraStarted.slice(11, 16)} on ${check.jiraStarted.slice(0, 10)}`
                            : ""}
                          . Overwriting will discard that change.
                        </p>
                        <div className="upload-confirm-choice">
                          <label>
                            <input
                              type="radio"
                              name={`edited-${e.id}`}
                              checked={choice === "keep"}
                              onChange={() => setEditedChoice((prev) => ({ ...prev, [e.id]: "keep" }))}
                            />{" "}
                            Keep Jira's version
                          </label>
                          <label>
                            <input
                              type="radio"
                              name={`edited-${e.id}`}
                              checked={choice === "overwrite"}
                              onChange={() => setEditedChoice((prev) => ({ ...prev, [e.id]: "overwrite" }))}
                            />{" "}
                            Overwrite with mine
                          </label>
                        </div>
                      </>
                    )}
                    {problem && (
                      <p className="upload-confirm-warn">
                        {check.detail ?? "Couldn't check this worklog."} It will be skipped.
                      </p>
                    )}
                  </div>
                );
              })}
              {deleteConfirm.map(({ item: d, check }) => {
                const edited = check.status === "edited";
                const problem = check.status === "error";
                const choice = deleteChoice[d.id] ?? "keep";
                return (
                  <div key={`del-${d.id}`} className={"upload-confirm-item upload-confirm-remove" + (edited ? " upload-confirm-risk" : "")}>
                    <div className="upload-confirm-top">
                      <span className="badge">{d.jiraKey}</span>
                      <span>{d.activityName}</span>
                      <span className="upload-tag upload-tag-deleted">Remove from Jira</span>
                    </div>
                    <div className="upload-diff">
                      <span>
                        <strong>{describeTime(d.date, d.startTime, d.endTime)}</strong>
                        {d.notes && <span className="muted"> -- "{d.notes}"</span>}
                      </span>
                    </div>
                    {check.status === "missing" && (
                      <p className="muted">This worklog is already gone from Jira, so there's nothing to remove.</p>
                    )}
                    {edited && (
                      <>
                        <p className="upload-confirm-warn">
                          This worklog was edited in Jira since the app last saw it
                          {check.jiraStarted && check.jiraTimeSpentSeconds != null
                            ? ` -- Jira now has ${formatSeconds(check.jiraTimeSpentSeconds)} starting ${check.jiraStarted.slice(11, 16)} on ${check.jiraStarted.slice(0, 10)}`
                            : ""}
                          . Removing it will discard that version.
                        </p>
                        <div className="upload-confirm-choice">
                          <label>
                            <input
                              type="radio"
                              name={`deleted-${d.id}`}
                              checked={choice === "keep"}
                              onChange={() => setDeleteChoice((prev) => ({ ...prev, [d.id]: "keep" }))}
                            />{" "}
                            Keep it in Jira (recommended)
                          </label>
                          <label>
                            <input
                              type="radio"
                              name={`deleted-${d.id}`}
                              checked={choice === "delete"}
                              onChange={() => setDeleteChoice((prev) => ({ ...prev, [d.id]: "delete" }))}
                            />{" "}
                            Delete it anyway
                          </label>
                        </div>
                      </>
                    )}
                    {problem && (
                      <p className="upload-confirm-warn">
                        {check.detail ?? "Couldn't check this worklog."} It will be left alone.
                      </p>
                    )}
                  </div>
                );
              })}
              {(confirmItems.length > 0 || deleteConfirm.length > 0) && selectedEntries.length > 0 && (
                <p className="muted">
                  {selectedEntries.length} new block{selectedEntries.length === 1 ? "" : "s"} will also be added to
                  Jira.
                </p>
              )}
            </div>
            {confirmItems.length > 0 && (
              <p className="muted">
                {willOverwrite.length} to overwrite{keptAsIs > 0 ? `, ${keptAsIs} left as is in Jira` : ""}.
              </p>
            )}
            {deleteConfirm.length > 0 && (
              <p className="muted">
                {willDelete.length} to remove from Jira
                {deleteConfirm.length - willDelete.length > 0
                  ? `, ${deleteConfirm.length - willDelete.length} left as is in Jira`
                  : ""}
                .
              </p>
            )}
          </>
        )}

        {phase === "done" && (
          <div className="qdm-scroll-area">
            <p className="status status-success">
              {addedCount > 0 && `Uploaded ${addedCount} new block${addedCount === 1 ? "" : "s"}`}
              {addedCount > 0 && overwrittenCount > 0 && ", "}
              {overwrittenCount > 0 && `${addedCount > 0 ? "updated" : "Updated"} ${overwrittenCount} worklog${overwrittenCount === 1 ? "" : "s"}`}
              {succeeded.length === 0 && removedCount === 0 && "Nothing was uploaded"}
              {removedCount > 0 &&
                `${succeeded.length > 0 ? ", removed" : "Removed"} ${removedCount} worklog${removedCount === 1 ? "" : "s"} from Jira`}
              {failed.length + removeFailed.length > 0 ? `, ${failed.length + removeFailed.length} failed.` : "."}
            </p>
            {removeFailed.length > 0 && (
              <ul className="qdm-list">
                {removeFailed.map((o) => {
                  const d = deleted.find((x) => x.id === o.entryId);
                  return (
                    <li key={`rf-${o.entryId}`} className="qdm-row">
                      <span className="badge">{d?.jiraKey ?? o.entryId}</span>
                      <span className="status status-error">{o.error}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            {failed.length > 0 && (
              <ul className="qdm-list">
                {failed.map((o) => {
                  const entry = entries.find((e) => e.id === o.entryId);
                  return (
                    <li key={o.entryId} className="qdm-row">
                      <span className="badge">{entry?.jiraKey ?? o.entryId}</span>
                      <span className="status status-error">{o.error}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <div className="modal-actions">
          {phase === "confirm" ? (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setPhase("review")}>
                Back
              </button>
              <div className="row">
                <button type="button" className="btn btn-secondary" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="button"
                  className={"btn " + (willDelete.length > 0 ? "btn-danger" : "btn-accent")}
                  disabled={willOverwrite.length === 0 && willDelete.length === 0 && selectedEntries.length === 0}
                  onClick={() =>
                    runUpload(
                      willOverwrite.map((c) => c.entry),
                      willDelete.map((c) => c.item.id),
                    )
                  }
                >
                  {willOverwrite.length > 0 || willDelete.length > 0
                    ? confirmLabel
                    : warnings.length > 0
                      ? `Upload ${selectedEntries.length} anyway`
                      : `Add ${selectedEntries.length} new`}
                </button>
              </div>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                {phase === "done" ? "Close" : "Cancel"}
              </button>
              {phase !== "done" && (
                <button
                  type="button"
                  className="btn btn-accent"
                  disabled={selectedCount === 0 || phase === "uploading" || phase === "checking"}
                  onClick={handleUpload}
                >
                  {phase === "uploading"
                    ? "Uploading…"
                    : phase === "checking"
                      ? "Checking Jira…"
                      : `Upload Selected (${selectedCount})`}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
