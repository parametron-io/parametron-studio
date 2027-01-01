import { invoke } from "./invoke";
import type { AuthConnectionRequest } from "./ipc";

export interface TaskSchedule {
  every: "never" | "day" | "sunday";
  /** `HH:MM` on the clock of the company. */
  at: string;
  /** How many backups stay. Only for the backup. */
  keep?: number;
}

/** A run that is over. Each task fills in its own numbers. */
export interface TaskRun {
  startedAt: string;
  finishedAt: string;
  result: "ok" | "failed";
  error?: string;
  sizeBytes?: number;
  files?: number;
  damaged?: number;
  deleted?: number;
}

export interface AdminTask {
  id: string;
  /** Absent when it cannot be changed. */
  schedule?: TaskSchedule;
  /** Also while it waits for another task. */
  running: boolean;
  lastRun?: TaskRun;
  nextRunAt?: string;
  /** Why it cannot run, such as `no_backup_folder`. */
  unavailable?: string;
}

export interface AdminTasks {
  tasks: AdminTask[];
  /** The schedules follow this clock. */
  timeZone: string;
}

/** Rejects with `server_too_old` when the server does not know this. */
export async function adminTasksList(connection: AuthConnectionRequest): Promise<AdminTasks> {
  return invoke<AdminTasks>("admin_tasks_list", { request: connection });
}

/** Resolves when the task has started. Rejects with `task_running` or `no_backup_folder`. */
export async function adminTaskRun(request: {
  connection: AuthConnectionRequest;
  task: string;
}): Promise<void> {
  await invoke("admin_task_run", { request });
}

/** `keep` is needed for the backup, and refused for the others. */
export async function adminTaskSchedule(request: {
  connection: AuthConnectionRequest;
  task: string;
  schedule: TaskSchedule;
}): Promise<AdminTask> {
  return invoke<AdminTask>("admin_task_schedule", { request });
}
