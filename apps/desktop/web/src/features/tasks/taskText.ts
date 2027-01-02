import type { AdminTask, TaskRun, TaskSchedule } from "../../lib/adminTasks";
import { sizeText } from "../../lib/limits";
import { momentText } from "../../lib/runnerView";
import { timeIn } from "../../lib/serverSetup";
import { catalogue } from "../../ui";
import { fill } from "../admin/adminText";

const text = catalogue.tasks;

/** Why the backup cannot run. */
export const NO_FOLDER = "no_backup_folder";

export type TaskId = keyof typeof text.names;

/** The server has exactly these five. */
export function isKnownTask(id: string): id is TaskId {
  return Object.hasOwn(text.names, id);
}

/** "Every day at 02:30". `null` when it does not run by itself. */
export function scheduleText({ every, at }: TaskSchedule): string | null {
  return every === "day" || every === "sunday" ? fill(text.every[every], { at }) : null;
}

/** This computer shows another time than the clock that the schedules follow. */
export function isOtherClock(timeZone: string, now: Date): boolean {
  const here = [now.getHours(), now.getMinutes()]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
  try {
    return timeIn(timeZone, now) !== here;
  } catch {
    // A zone that this computer does not know.
    return true;
  }
}

const count = (value: number) => value.toLocaleString("en-US");

/** "12 s", "6 min" or "1 h 20 min". */
function durationText({ startedAt, finishedAt }: TaskRun): string {
  const seconds = Math.floor((Date.parse(finishedAt) - Date.parse(startedAt)) / 1000);
  if (!(seconds >= 1)) return text.lessThanSecond;
  if (seconds < 60) return fill(text.seconds, { count: String(seconds) });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return fill(text.minutes, { count: String(minutes) });
  const rest = minutes % 60;
  const hours = fill(text.hours, { count: String(Math.floor(minutes / 60)) });
  return rest === 0 ? hours : `${hours} ${fill(text.minutes, { count: String(rest) })}`;
}

export interface TaskResult {
  text: string;
  /** Someone has to look at it. */
  bad: boolean;
  /** The code of an error that Studio has no sentence for. */
  code?: string;
}

const failures: Record<string, string> = text.failures;

export function resultOf(run: TaskRun): TaskResult {
  if (run.result !== "ok") {
    const code = run.error ?? "";
    return Object.hasOwn(failures, code)
      ? { text: failures[code], bad: true }
      : { text: text.failed, bad: true, code };
  }
  if (run.damaged) {
    return { text: damagedText(run.damaged), bad: true };
  }
  const details =
    run.sizeBytes !== undefined
      ? fill(text.sizeIn, { size: sizeText(run.sizeBytes), duration: durationText(run) })
      : run.files !== undefined
        ? run.files === 1
          ? text.oneFile
          : fill(text.files, { count: count(run.files) })
        : run.deleted !== undefined
          ? fill(text.deleted, { count: count(run.deleted) })
          : "";
  return { text: details ? `${text.ok}, ${details}` : text.ok, bad: false };
}

/** "2 damaged files" */
export function damagedText(damaged: number): string {
  return damaged === 1 ? text.oneDamaged : fill(text.damaged, { count: count(damaged) });
}

export function lastRunText(task: AdminTask, now: Date): string {
  return task.lastRun ? momentText(new Date(task.lastRun.startedAt), now) : text.never;
}

/** Empty when it does not run by itself. */
export function nextRunText(task: AdminTask, now: Date): string {
  if (!task.schedule) {
    return isKnownTask(task.id) && task.id in text.fixedNext
      ? text.fixedNext[task.id as keyof typeof text.fixedNext]
      : "";
  }
  const next = new Date(task.nextRunAt ?? "");
  return Number.isNaN(next.getTime()) ? "" : momentText(next, now);
}

/** For the server page. A backup that failed is not shown as one that is there. */
export function lastBackupText(tasks: AdminTask[], now: Date): string {
  const backup = tasks.find(({ id }) => id === "backup");
  if (!backup) return catalogue.adminServer.unknown;
  const time = lastRunText(backup, now);
  return backup.lastRun && backup.lastRun.result !== "ok"
    ? fill(text.lastFailed, { time })
    : time;
}

/** 3, 7 and 14 backups, and the number that is set now. */
export function keepChoices(keep: number): number[] {
  return [...new Set([3, 7, 14, keep])].sort((a, b) => a - b);
}

/** "2:30" and "02:30" are the same time. `null` for anything else. */
export function timeOf(typed: string): string | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(typed.trim());
  return match ? `${match[1].padStart(2, "0")}:${match[2]}` : null;
}

/** Why a task cannot be started. */
export function unavailableText({ unavailable }: AdminTask): string | undefined {
  return unavailable === NO_FOLDER ? text.noFolder : unavailable ? text.unavailable : undefined;
}

const problems: Record<string, string> = text.problems;

export function taskProblemText(code: string): string | null {
  return Object.hasOwn(problems, code) ? problems[code] : null;
}

/** For `compose.yaml` of the server. It has the same lines. */
export const BACKUP_LINES = `services:
  parametron-pdm:
    environment:
      PDM_BACKUP_DIR: "/backups"
    volumes:
      - parametron-pdm-backups:/backups

volumes:
  parametron-pdm-backups:
    name: parametron-pdm-backups
`;
