import type { SettingsPerson } from "./adminSettings";
import { invoke } from "./invoke";
import type { AuthConnectionRequest } from "./ipc";

/** A deleted project or repository keeps its name. */
export interface AdminPlace {
  id: number;
  slug: string;
  name: string;
  deleted: boolean;
}

export interface AdminJob {
  id: number;
  /** `queued`, `running`, `passed`, `failed`, `canceled`, or one of a newer server. */
  status: string;
  project: AdminPlace;
  repository: AdminPlace;
  runner?: { id: number; name: string };
  createdAt: string;
  /** Since when it waits. Missing with an older server. */
  queuedAt?: string;
  startedAt?: string;
  finishedAt?: string;
  failure?: { code: string; message: string };
  canCancel: boolean;
  canRetry: boolean;
}

export interface ActivityEvent {
  id: number;
  at: string;
  action: string;
  group: string;
  /** Missing when it was the server itself. */
  actor?: SettingsPerson;
  project?: AdminPlace;
  repository?: AdminPlace;
  /** The keys depend on the action. */
  details: Record<string, unknown>;
}

export interface ListPage<T> {
  /** Newest first. */
  items: T[];
  /** There are older ones. */
  more: boolean;
}

export interface JobsPage extends ListPage<AdminJob> {
  /** Of all jobs, those that wait or run. */
  open: number;
}

/** The newest entries, the ones before an entry, or again all down to an entry. */
export type ListPart = { before?: number; downTo?: number };

/** Rejects with `server_too_old` when the server does not know this. */
export async function adminJobsList(
  request: { connection: AuthConnectionRequest } & ListPart,
): Promise<JobsPage> {
  return invoke<JobsPage>("admin_jobs_list", { request });
}

export interface JobRequest {
  connection: AuthConnectionRequest;
  job: number;
}

/** Rejects with `invalid_job_state` when the job is over. */
export async function adminJobCancel(request: JobRequest): Promise<void> {
  await invoke("admin_job_cancel", { request });
}

/** The same job waits for a runner again. */
export async function adminJobRetry(request: JobRequest): Promise<void> {
  await invoke("admin_job_retry", { request });
}

/** Without `group` and `search` it is everything. */
export async function adminActivityList(
  request: { connection: AuthConnectionRequest; group: string; search: string } & ListPart,
): Promise<ListPage<ActivityEvent>> {
  return invoke<ListPage<ActivityEvent>>("admin_activity_list", { request });
}
