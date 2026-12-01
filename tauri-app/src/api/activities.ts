import { invoke } from "@tauri-apps/api/core";

export interface Project {
  id: number;
  name: string;
  color: string;
  sortOrder: number;
  collapsed: boolean;
}

export interface Activity {
  id: number;
  name: string;
  jiraKey: string | null;
  defaultDurationMinutes: number | null;
  projectId: number | null;
  /** Denormalized from the parent Project. */
  color: string;
  jiraProject: string | null;
  issueType: string | null;
  /** Hidden from the Timesheet/Template lists (Archive and Hide only both set this). */
  archived: boolean;
}

export interface NewProject {
  name: string;
  color: string;
}

export interface UpdateProject {
  id: number;
  name: string;
  color: string;
}

export interface NewActivity {
  name: string;
  projectId: number;
  jiraKey?: string;
  defaultDurationMinutes?: number;
  jiraProject?: string;
  issueType?: string;
}

export interface UpdateActivity {
  id: number;
  name: string;
  projectId: number;
  jiraKey?: string;
  defaultDurationMinutes?: number;
  jiraProject?: string;
  issueType?: string;
}

export function listProjects(): Promise<Project[]> {
  return invoke("list_projects");
}

export function listActivities(): Promise<Activity[]> {
  return invoke("list_activities");
}

/** Archived included -- for the Summary screen, which needs to attribute
 * past time to an Activity's Project even after that Activity is archived. */
export function listAllActivities(): Promise<Activity[]> {
  return invoke("list_all_activities");
}

export function createProject(input: NewProject): Promise<Project> {
  return invoke("create_project", { input });
}

export function updateProject(input: UpdateProject): Promise<Project> {
  return invoke("update_project", { input });
}

/** Reassigns the Project's Activities to a catch-all "General" Project
 * before deleting -- see activities.rs's delete_project. */
export function deleteProject(id: number): Promise<void> {
  return invoke("delete_project", { id });
}

export function setProjectCollapsed(id: number, collapsed: boolean): Promise<Project> {
  return invoke("set_project_collapsed", { id, collapsed });
}

export function createActivity(input: NewActivity): Promise<Activity> {
  return invoke("create_activity", { input });
}

export function updateActivity(input: UpdateActivity): Promise<Activity> {
  return invoke("update_activity", { input });
}

export function archiveActivity(id: number): Promise<void> {
  return invoke("archive_activity", { id });
}

/** Brings a hidden Activity back. Local only -- never touches Jira. */
export function unarchiveActivity(id: number): Promise<void> {
  return invoke("unarchive_activity", { id });
}
