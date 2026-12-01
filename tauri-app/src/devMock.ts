/**
 * Opt-in, frontend-only mock of the Tauri backend for debugging in a plain
 * browser tab (e.g. Claude's browser pane), where screenshots/DOM
 * inspection work but the real Tauri IPC bridge doesn't exist. Only
 * activates on `?mock=1` AND only when no real Tauri backend is present,
 * so it can never shadow the real one inside the packaged app.
 */
export function installDevMockIfRequested() {
  if (typeof window === "undefined") return;
  if (new URLSearchParams(window.location.search).get("mock") !== "1") return;
  if ((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) return;

  // ?mock=1&onboarded=1 skips straight past the onboarding flow, for
  // testing the rest of the app without re-running it every reload.
  const onboarded = new URLSearchParams(window.location.search).get("onboarded") === "1";
  // ?tasks=0 starts with the Tasks tab switched off, for checking the tour
  // skips its Tasks step (there's no other way to reach that state before
  // the onboarding tour has run).
  const tasksEnabled = new URLSearchParams(window.location.search).get("tasks") !== "0";

  const settings: Record<string, unknown> = {
    displayName: "",
    firstName: "",
    lastName: "",
    email: "",
    // ?dept=accreditation previews the Accreditation department.
    department: new URLSearchParams(window.location.search).get("dept") ?? "",
    themeMode: "dark",
    customTheme: { appBg: "#05070F", panelBg: "#0B1020", textPrimary: "#EAF0FF", accent: "#2F6FED" },
    workHours: Array.from({ length: 7 }, () => ({ start: 9, end: 17 })),
    calendarStartHour: -1,
    calendarEndHour: -1,
    showWeekends: false,
    uploadDefault: "to_today",
    headerStyle: "compact",
    showTimerBar: false,
    notesEnabled: false,
    tasksEnabled,
    pomodoroEnabled: false,
    pomodoroFocusMinutes: 25,
    pomodoroShortBreakMinutes: 5,
    pomodoroLongBreakMinutes: 15,
    pomodoroSessionsBeforeLong: 4,
    pomodoroSound: true,
    jiraSiteUrl: "raildeliverygroup.atlassian.net",
    jiraEmail: "",
    sidebarWidth: 210,
    // ?jira=1 starts with Jira "connected" so the import buttons are enabled.
    hasJiraToken: new URLSearchParams(window.location.search).get("jira") === "1",
    onboardingCompleted: onboarded,
  };

  const today = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const monday = new Date(today);
  const dow = monday.getDay();
  monday.setDate(monday.getDate() + (dow === 0 ? -6 : 1 - dow));

  let nextId = 1000;
  // Uploaded blocks deleted on the Timesheet whose worklogs are still "in Jira".
  let deletedUploads: Record<string, unknown>[] = [];
  let entries: Record<string, unknown>[] = [
    {
      id: 1,
      activityId: 1,
      activityName: "Sprint Planning",
      jiraKey: "QDM-1",
      color: "#4C6EF5",
      date: iso(monday),
      startTime: "09:00",
      endTime: "10:00",
      notes: "",
      jiraProject: null,
      issueType: null,
      jiraUploadedAt: null,
      jiraUpload: null,
    },
    {
      id: 2,
      activityId: 2,
      activityName: "Code Review",
      jiraKey: "QDM-2",
      color: "#12B886",
      date: iso(monday),
      startTime: "09:30",
      endTime: "10:30",
      notes: "Reviewed the auth middleware PR, left comments on token refresh flow",
      jiraProject: null,
      issueType: null,
      jiraUploadedAt: null,
      jiraUpload: null,
    },
  ];

  // A block spanning right now, so the "now" line and the active-block
  // highlight (see CalendarGrid.tsx) both have something to visibly line
  // up against without needing a real clock-matching fixture.
  {
    const pad = (n: number) => String(n).padStart(2, "0");
    const localIso = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    const fmt = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const start = new Date(today.getTime() - 20 * 60_000);
    const end = new Date(today.getTime() + 25 * 60_000);
    entries.push({
      id: 3,
      activityId: 1,
      activityName: "Sprint Planning",
      jiraKey: "QDM-1",
      color: "#4C6EF5",
      date: localIso,
      startTime: fmt(start),
      endTime: fmt(end),
      notes: "In progress right now",
      jiraProject: null,
      issueType: null,
      jiraUploadedAt: null,
      jiraUpload: null,
    });
  }

  let nextTemplateId = 1;
  let templateEntries: Record<string, unknown>[] = [
    {
      id: nextTemplateId++,
      activityId: 1,
      activityName: "Sprint Planning",
      jiraKey: "QDM-1",
      color: "#4C6EF5",
      dayOfWeek: 0,
      startTime: "09:00",
      endTime: "09:30",
      notes: "Weekly kickoff",
      jiraProject: null,
      issueType: null,
    },
  ];

  let nextProjectId = 100;
  let projects: Record<string, unknown>[] = [
    { id: 1, name: "Project Alpha", color: "#4C6EF5", sortOrder: 0, collapsed: false },
    { id: 2, name: "Project Beta", color: "#12B886", sortOrder: 1, collapsed: false },
  ];

  let nextNoteId = 1;
  let notes: Record<string, unknown>[] = [];
  let nextOutlookCalendarId = 1;
  let outlookCalendars: Record<string, unknown>[] = [];

  let nextTaskId = 1;
  let tasks: Record<string, unknown>[] = [
    { id: nextTaskId++, title: "Draft Q3 accreditation report", description: "", status: "todo", priority: "high", deadline: iso(new Date(today.getTime() - 2 * 86_400_000)), sortOrder: 0 },
    { id: nextTaskId++, title: "Review onboarding doc", description: "Check it still matches the current flow", status: "todo", priority: "low", deadline: null, sortOrder: 1 },
    { id: nextTaskId++, title: "Fix Windows dropdown contrast", description: "", status: "in_progress", priority: "medium", deadline: iso(today), sortOrder: 0 },
    { id: nextTaskId++, title: "Ship Timer bar", description: "Ported from the Python app", status: "done", priority: "medium", deadline: null, sortOrder: 0 },
  ];

  let nextActivityId = 100;
  let activities: Record<string, unknown>[] = [
    {
      id: 1,
      name: "Sprint Planning",
      jiraKey: "QDM-1",
      defaultDurationMinutes: 30,
      projectId: 1,
      color: "#4C6EF5",
      jiraProject: null,
      issueType: null,
    },
    {
      id: 2,
      name: "Code Review",
      jiraKey: "QDM-2",
      defaultDurationMinutes: 30,
      projectId: 2,
      color: "#12B886",
      jiraProject: null,
      issueType: null,
    },
  ];

  async function invoke(cmd: string, args: Record<string, unknown> = {}) {
    // eslint-disable-next-line no-console
    console.log("[devMock invoke]", cmd, args);
    switch (cmd) {
      case "get_settings":
        return { ...settings };
      case "save_settings": {
        const input = args.input as Record<string, unknown>;
        Object.assign(settings, input);
        return null;
      }
      case "complete_onboarding":
        settings.onboardingCompleted = true;
        return null;
      case "reset_onboarding":
        settings.onboardingCompleted = false;
        return null;
      case "set_sidebar_width":
        settings.sidebarWidth = args.width as number;
        return null;
      case "verify_jira_credentials": {
        const siteUrl = args.siteUrl as string;
        const email = args.email as string;
        const token = args.token as string | null;
        if (!siteUrl.trim() || !email.trim() || (!token && !settings.hasJiraToken)) {
          throw "Site URL, email, and an API token are all required.";
        }
        return email.split("@")[0].replace(/[._]/g, " ") || "Test User";
      }
      case "save_jira_token":
        settings.hasJiraToken = true;
        return null;
      case "clear_jira_token":
        settings.hasJiraToken = false;
        return null;
      case "search_accreditation_tasks": {
        if (!settings.hasJiraToken) throw "Connect Jira in Settings first.";
        return [
          {
            jiraKey: "ACRX-41",
            summary: "Prepare evidence pack for scheme audit",
            parentSummary: "Audit preparation",
            status: "In Progress",
            epicSummary: "Accreditation Delivery - Project Alpha",
          },
          {
            jiraKey: "ACRX-42",
            summary: "Review submitted assessments",
            parentSummary: "Audit preparation",
            status: "Pipeline",
            epicSummary: "Accreditation Delivery - Project Alpha",
          },
          {
            jiraKey: "RAILSEC-310",
            summary: "Assessor interview scheduling",
            parentSummary: "Assessor onboarding",
            status: "In Progress",
            epicSummary: "Accreditation Delivery - Newco Rollout",
          },
          {
            jiraKey: "ACRX-9",
            summary: "Old scheme close-out",
            parentSummary: "Wrap up",
            status: "Closed",
            epicSummary: "Accreditation Delivery",
          },
          {
            jiraKey: "RAILSEC-12",
            summary: "Superseded assessor checklist",
            parentSummary: "Assessor onboarding",
            status: "Archive",
            epicSummary: "Accreditation Delivery - Newco Rollout",
          },
          {
            jiraKey: "ACRX-60",
            summary: "Not started yet",
            parentSummary: "Audit preparation",
            status: "Open",
            epicSummary: "Accreditation Delivery - Project Alpha",
          },
          {
            jiraKey: "TISACC-143",
            summary: "Renew team tooling licences",
            parentSummary: null,
            status: "In Progress",
            epicSummary: null,
            jiraProjectName: "TISACC RDG Admin",
          },
        ];
      }
      case "search_qdms": {
        if (!settings.hasJiraToken) throw "Connect Jira in Settings first.";
        return [
          {
            jiraKey: "QDM-1001",
            summary: "Renew platform access review",
            parentSummary: "Project Alpha QA Delivery",
            status: "In Progress",
          },
          {
            jiraKey: "QDM-1002",
            summary: "Quarterly compliance audit",
            parentSummary: "Project Alpha QA Delivery",
            status: "Pipeline",
          },
          { jiraKey: "QDM-1003", summary: "", parentSummary: "Project Beta QA Delivery", status: "In Progress" },
          {
            jiraKey: "QDM-1004",
            summary:
              "Coordinate cross-functional stakeholder review of the Q3 accreditation renewal package ahead of the regulator submission deadline",
            parentSummary: "Project Beta QA Delivery",
            status: "In Progress",
          },
          {
            jiraKey: "QDM-1005",
            summary: "Update incident response runbook for platform outages",
            parentSummary: "Quasar Admin",
            status: "Pipeline",
          },
          {
            jiraKey: "QDM-1006",
            summary: "Draft revised data retention policy for legal sign-off",
            parentSummary: null,
            status: "In Progress",
          },
          {
            jiraKey: "QDM-899",
            summary: "Legacy migration cleanup from last year",
            parentSummary: "Project Alpha QA Delivery",
            status: "Closed",
          },
          {
            jiraKey: "QDM-900",
            summary: "Old onboarding doc refresh",
            parentSummary: "Darwin QA Delivery",
            status: "Closed",
          },
          {
            jiraKey: "QDM-386",
            summary: "Mulesoft Release 10 build verification",
            parentSummary: "Project Alpha Mulesoft BAU Releases - Mulesoft Release 10 - QA Execution",
            status: "Pipeline",
          },
          {
            jiraKey: "QDM-220",
            summary: "Regression pass on the rebuilt checkout flow",
            parentSummary: "Project Alpha Website Rebuild - QA Prep",
            status: "In Progress",
          },
        ];
      }
      case "fetch_ics_calendar": {
        const url = args.url as string;
        if (!url.trim()) throw "Paste a calendar link first.";
        if (url.includes("fail")) throw "Couldn't reach that calendar link -- mock failure.";
        // Anchors the mock feed's events around the same "today"/Monday the
        // rest of the mock data uses, so an import lands on the visible week.
        const fmt = (d: Date) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
        const tue = new Date(monday);
        tue.setDate(tue.getDate() + 1);
        const thu = new Date(monday);
        thu.setDate(thu.getDate() + 3);
        return `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:mock-standup@example.com
SUMMARY:Daily Standup
DTSTART:${fmt(monday)}T090000
DTEND:${fmt(monday)}T091500
RRULE:FREQ=DAILY;COUNT=10
END:VEVENT
BEGIN:VEVENT
UID:mock-planning@example.com
SUMMARY:Sprint Planning Sync
LOCATION:Meeting Room 2
DTSTART:${fmt(tue)}T140000
DTEND:${fmt(tue)}T150000
END:VEVENT
BEGIN:VEVENT
UID:mock-1to1@example.com
SUMMARY:1:1 with Manager
DTSTART:${fmt(thu)}T110000
DTEND:${fmt(thu)}T113000
END:VEVENT
BEGIN:VEVENT
UID:mock-oof@example.com
SUMMARY:Out of Office
DTSTART;VALUE=DATE:${fmt(thu)}
DTEND;VALUE=DATE:${fmt(thu)}
END:VEVENT
END:VCALENDAR`;
      }
      case "reopen_jira_issue": {
        const jiraKey = args.jiraKey as string;
        if (jiraKey === "QDM-FAIL") throw `No transition to "In Progress" is available for ${jiraKey} right now.`;
        return null;
      }
      case "close_jira_issue": {
        const jiraKey = args.jiraKey as string;
        if (jiraKey === "QDM-FAIL") throw `No transition to "Closed" is available for ${jiraKey} right now.`;
        return null;
      }
      case "upload_worklogs": {
        const items = args.items as Array<Record<string, unknown>>;
        return items.map((item) => {
          const entryId = item.entryId as number;
          if (item.jiraKey === "QDM-FAIL") {
            return { entryId, error: `HTTP 400 from Jira while logging work on ${item.jiraKey}.` };
          }
          const e = entries.find((x) => x.id === entryId);
          if (e) {
            e.jiraUploadedAt = new Date().toISOString();
            e.jiraUpload = {
              worklogId: String(10000 + entryId),
              jiraKey: item.jiraKey,
              date: item.date,
              startTime: item.startTime,
              endTime: item.endTime,
              notes: item.comment,
              updated: new Date().toISOString(),
            };
          }
          return { entryId, error: null };
        });
      }
      // Mock keys: QDM-EDITED reports "edited in Jira", QDM-GONE "deleted in
      // Jira" -- so the overwrite confirmation can be previewed.
      case "check_worklogs": {
        const ids = args.entryIds as number[];
        return ids.map((entryId) => {
          const e = entries.find((x) => x.id === entryId);
          if (e?.jiraKey === "QDM-EDITED") {
            return { entryId, status: "edited", jiraStarted: `${e.date}T09:00:00.000+0000`, jiraTimeSpentSeconds: 7200 };
          }
          if (e?.jiraKey === "QDM-GONE") {
            return { entryId, status: "missing", detail: "This worklog no longer exists in Jira." };
          }
          return { entryId, status: "ok" };
        });
      }
      case "update_worklogs": {
        const items = args.items as Array<Record<string, unknown>>;
        return items.map((item) => {
          const entryId = item.entryId as number;
          const e = entries.find((x) => x.id === entryId);
          if (e?.jiraUpload) {
            e.jiraUpload = {
              ...e.jiraUpload,
              date: item.date,
              startTime: item.startTime,
              endTime: item.endTime,
              notes: item.comment,
              updated: new Date().toISOString(),
            };
          }
          return { entryId, error: null };
        });
      }
      case "list_projects":
        return projects;
      case "list_activities":
        return activities.filter((a) => !a.archived);
      case "list_all_activities":
        return activities.map((a) => ({ ...a, archived: !!a.archived }));
      case "create_project": {
        const input = args.input as Record<string, unknown>;
        const p = {
          id: nextProjectId++,
          name: input.name,
          color: input.color,
          sortOrder: projects.length,
          collapsed: false,
        };
        projects.push(p);
        return p;
      }
      case "update_project": {
        const input = args.input as Record<string, unknown>;
        const p = projects.find((x) => x.id === input.id);
        if (p) {
          p.name = input.name;
          p.color = input.color;
        }
        return p;
      }
      case "list_notes":
        return notes;
      case "create_note": {
        const note = { id: nextNoteId++, title: "", body: "", updatedAt: new Date().toISOString() };
        notes = [note, ...notes];
        return note;
      }
      case "update_note": {
        const input = (args as { input: { id: number; title: string; body: string } }).input;
        const updated = { id: input.id, title: input.title, body: input.body, updatedAt: new Date().toISOString() };
        notes = notes.map((n) => (n.id === input.id ? updated : n));
        return updated;
      }
      case "delete_note":
        notes = notes.filter((n) => n.id !== (args as { id: number }).id);
        return null;
      case "list_outlook_calendars":
        return outlookCalendars;
      case "create_outlook_calendar": {
        const input = args.input as Record<string, unknown>;
        const c = { id: nextOutlookCalendarId++, label: input.label, icsUrl: input.icsUrl };
        outlookCalendars.push(c);
        return c;
      }
      case "update_outlook_calendar": {
        const input = args.input as Record<string, unknown>;
        const c = outlookCalendars.find((x) => x.id === input.id);
        if (c) {
          c.label = input.label;
          c.icsUrl = input.icsUrl;
        }
        return c;
      }
      case "delete_outlook_calendar":
        outlookCalendars = outlookCalendars.filter((c) => c.id !== args.id);
        return null;
      case "set_project_collapsed": {
        const p = projects.find((x) => x.id === args.id);
        if (p) p.collapsed = args.collapsed;
        return p;
      }
      case "delete_project": {
        let general = projects.find((p) => p.name === "General");
        if (!general) {
          general = {
            id: nextProjectId++,
            name: "General",
            color: "#495057",
            sortOrder: projects.length,
            collapsed: false,
          };
          projects.push(general);
        }
        if (general.id !== args.id) {
          for (const a of activities) {
            if (a.projectId === args.id) a.projectId = general.id;
          }
        }
        projects = projects.filter((p) => p.id !== args.id);
        return null;
      }
      case "create_activity": {
        const input = args.input as Record<string, unknown>;
        const project = projects.find((p) => p.id === input.projectId);
        const a = {
          id: nextActivityId++,
          name: input.name,
          jiraKey: input.jiraKey ?? null,
          defaultDurationMinutes: input.defaultDurationMinutes ?? null,
          projectId: input.projectId,
          color: project?.color ?? "#4C6EF5",
          jiraProject: input.jiraProject ?? null,
          issueType: input.issueType ?? null,
        };
        activities.push(a);
        return a;
      }
      case "update_activity": {
        const input = args.input as Record<string, unknown>;
        const a = activities.find((x) => x.id === input.id);
        if (a) {
          const project = projects.find((p) => p.id === input.projectId);
          a.name = input.name;
          a.jiraKey = input.jiraKey ?? null;
          a.defaultDurationMinutes = input.defaultDurationMinutes ?? null;
          a.projectId = input.projectId;
          a.color = project?.color ?? a.color;
          a.jiraProject = input.jiraProject ?? null;
          a.issueType = input.issueType ?? null;
        }
        return a;
      }
      case "archive_activity": {
        const a = activities.find((x) => x.id === args.id);
        if (a) a.archived = true;
        return null;
      }
      case "unarchive_activity": {
        const a = activities.find((x) => x.id === args.id);
        if (a) a.archived = false;
        return null;
      }
      case "list_time_entries":
        return entries.filter(
          (e) => (e.date as string) >= (args.startDate as string) && (e.date as string) <= (args.endDate as string),
        );
      case "create_time_entry": {
        const input = args.input as Record<string, unknown>;
        const activity = activities.find((a) => a.id === input.activityId);
        const blank = input.activityId == null;
        const e = {
          id: nextId++,
          activityId: input.activityId ?? null,
          activityName: blank ? ((input.activityName as string) ?? "No activity") : (activity?.name ?? "Unknown"),
          jiraKey: blank ? ((input.jiraKey as string) ?? null) : (activity?.jiraKey ?? null),
          color: blank ? ((input.color as string) ?? "#868E96") : (activity?.color ?? "#4C6EF5"),
          date: input.date,
          startTime: input.startTime,
          endTime: input.endTime,
          notes: input.notes ?? "",
          jiraProject: null,
          issueType: null,
          jiraUploadedAt: (input.jiraUploadedAt as string) ?? null,
          jiraUpload: (input.jiraUpload as Record<string, unknown>) ?? null,
        };
        entries.push(e);
        // Undoing a delete: the worklog isn't orphaned any more.
        const snap = e.jiraUpload as Record<string, string> | null;
        if (e.jiraUploadedAt) {
          const idx = deletedUploads.findIndex((d) =>
            snap ? d.worklogId === snap.worklogId : d.worklogId == null && d.date === e.date && d.startTime === e.startTime,
          );
          if (idx >= 0) deletedUploads.splice(idx, 1);
        }
        return e;
      }
      case "update_time_entry": {
        const input = args.input as Record<string, unknown>;
        const e = entries.find((x) => x.id === input.id);
        if (e) {
          e.date = input.date;
          e.startTime = input.startTime;
          e.endTime = input.endTime;
          e.notes = input.notes;
          if (input.clearActivity) {
            e.activityId = null;
            e.activityName = "No activity";
            e.jiraKey = null;
            e.color = "#868E96";
          } else if (input.activityId != null) {
            const activity = activities.find((a) => a.id === input.activityId);
            e.activityId = input.activityId;
            e.activityName = activity?.name ?? e.activityName;
            e.jiraKey = activity?.jiraKey ?? null;
            e.color = activity?.color ?? e.color;
          }
        }
        return e;
      }
      case "delete_time_entry": {
        const gone = entries.find((x) => x.id === args.id);
        if (gone?.jiraUploadedAt && gone.jiraKey) {
          const snap = gone.jiraUpload as Record<string, string> | null;
          deletedUploads.push({
            id: nextId++,
            worklogId: snap?.worklogId ?? null,
            jiraKey: gone.jiraKey,
            activityName: gone.activityName,
            date: snap?.date ?? gone.date,
            startTime: snap?.startTime ?? gone.startTime,
            endTime: snap?.endTime ?? gone.endTime,
            notes: snap?.notes ?? gone.notes,
            deletedAt: new Date().toISOString(),
          });
        }
        entries = entries.filter((x) => x.id !== args.id);
        return null;
      }
      case "list_deleted_uploads":
        return deletedUploads.filter(
          (d) => (d.date as string) >= (args.startDate as string) && (d.date as string) <= (args.endDate as string),
        );
      case "dismiss_deleted_uploads":
        deletedUploads = deletedUploads.filter((d) => !(args.ids as number[]).includes(d.id as number));
        return null;
      // Mock keys: QDM-EDITED reports "edited in Jira", QDM-GONE "already gone".
      case "check_deleted_uploads":
        return (args.ids as number[]).map((entryId) => {
          const d = deletedUploads.find((x) => x.id === entryId);
          if (!d || d.worklogId == null) {
            return { entryId, status: "error", detail: "This block was uploaded before worklogs could be matched, so it can't be removed from here." };
          }
          if (d.jiraKey === "QDM-EDITED") {
            return { entryId, status: "edited", jiraStarted: `${d.date}T09:00:00.000+0000`, jiraTimeSpentSeconds: 7200 };
          }
          if (d.jiraKey === "QDM-GONE") return { entryId, status: "missing", detail: "This worklog no longer exists in Jira." };
          return { entryId, status: "ok" };
        });
      // QDM-FAIL's worklog can't be removed, so the failure path can be seen.
      case "delete_worklogs":
        return (args.ids as number[]).map((entryId) => {
          const d = deletedUploads.find((x) => x.id === entryId);
          if (d?.jiraKey === "QDM-FAIL") {
            return { entryId, error: `HTTP 403 from Jira while removing the worklog on ${d.jiraKey}.` };
          }
          deletedUploads = deletedUploads.filter((x) => x.id !== entryId);
          return { entryId, error: null };
        });
      case "list_template_entries":
        // A fresh array reference each call -- matching what real Tauri IPC
        // does (deserializes new objects every time). create/update mutate
        // `templateEntries` in place, so returning it directly here would
        // hand React the exact same object it already has in state, which
        // Object.is-bails the setState out with no re-render.
        return [...templateEntries];
      case "create_template_entry": {
        const input = args.input as Record<string, unknown>;
        const activity = activities.find((a) => a.id === input.activityId);
        const t = {
          id: nextTemplateId++,
          activityId: input.activityId,
          activityName: activity?.name ?? "Unknown",
          jiraKey: activity?.jiraKey ?? null,
          color: activity?.color ?? "#4C6EF5",
          dayOfWeek: input.dayOfWeek,
          startTime: input.startTime,
          endTime: input.endTime,
          notes: input.notes ?? "",
          jiraProject: null,
          issueType: null,
        };
        templateEntries.push(t);
        return t;
      }
      case "update_template_entry": {
        const input = args.input as Record<string, unknown>;
        const t = templateEntries.find((x) => x.id === input.id);
        if (t) {
          t.dayOfWeek = input.dayOfWeek;
          t.startTime = input.startTime;
          t.endTime = input.endTime;
          t.notes = input.notes;
          if (input.activityId != null) {
            const activity = activities.find((a) => a.id === input.activityId);
            t.activityId = input.activityId;
            t.activityName = activity?.name ?? t.activityName;
            t.color = activity?.color ?? t.color;
          }
        }
        return t;
      }
      case "delete_template_entry":
        templateEntries = templateEntries.filter((x) => x.id !== args.id);
        return null;
      case "apply_template_to_week": {
        const weekStart = args.weekStart as string;
        let applied = 0;
        let skipped = 0;
        for (const t of templateEntries) {
          const d = new Date(weekStart + "T00:00:00");
          d.setDate(d.getDate() + (t.dayOfWeek as number));
          const pad = (n: number) => String(n).padStart(2, "0");
          const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
          const overlaps = entries.some(
            (e) => e.date === date && (t.startTime as string) < (e.endTime as string) && (e.startTime as string) < (t.endTime as string),
          );
          if (overlaps) {
            skipped++;
            continue;
          }
          entries.push({
            id: nextId++,
            activityId: t.activityId,
            activityName: t.activityName,
            jiraKey: t.jiraKey,
            color: t.color,
            date,
            startTime: t.startTime,
            endTime: t.endTime,
            notes: t.notes,
            jiraProject: t.jiraProject,
            issueType: t.issueType,
            jiraUploadedAt: null,
            jiraUpload: null,
          });
          applied++;
        }
        return { applied, skipped };
      }
      case "list_tasks":
        return [...tasks];
      case "create_task": {
        const input = args.input as Record<string, unknown>;
        const inTodo = tasks.filter((t) => t.status === "todo");
        const nextOrder = inTodo.length ? Math.max(...inTodo.map((t) => t.sortOrder as number)) + 1 : 0;
        const t = {
          id: nextTaskId++,
          title: input.title,
          description: input.description ?? "",
          status: "todo",
          priority: input.priority ?? "medium",
          deadline: input.deadline ?? null,
          sortOrder: nextOrder,
        };
        tasks.push(t);
        return t;
      }
      case "update_task": {
        const input = args.input as Record<string, unknown>;
        const t = tasks.find((x) => x.id === input.id);
        if (t) {
          t.title = input.title;
          t.description = input.description;
          t.status = input.status;
          t.priority = input.priority;
          t.deadline = input.deadline;
          t.sortOrder = input.sortOrder;
        }
        return t;
      }
      case "delete_task":
        tasks = tasks.filter((x) => x.id !== args.id);
        return null;
      // ?update=1 pretends a newer release exists, so the "Update available"
      // popup (and how it shows the release notes) can be previewed.
      case "plugin:updater|check":
        return new URLSearchParams(window.location.search).get("update") === "1"
          ? {
              rid: 1,
              currentVersion: "2.8.0",
              version: "2.9.0",
              date: new Date().toISOString(),
              body: "- Upload by day: tick the days you want to send, or select the whole week in one click.\n- Changed a block after uploading it? It now shows under \"Changed since upload\", and you can update its Jira worklog after confirming.\n- Warnings before you upload a day that goes over your working hours, or that has overlapping blocks.\n- A new FAQ in Settings explains what uploading does and doesn't change in Jira.",
              rawJson: {},
            }
          : null;
      default:
        return null;
    }
  }

  (window as unknown as { __TAURI_INTERNALS__: { invoke: typeof invoke } }).__TAURI_INTERNALS__ = { invoke };
}
