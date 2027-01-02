import type { AdminJob } from "../../lib/adminActivity";
import { momentText } from "../../lib/runnerView";
import { sentence } from "../../lib/errors";
import { catalogue } from "../../ui";
import { fill } from "../admin/adminText";

const text = catalogue.jobs;

export type JobStatus = keyof typeof text.status;

export function jobStatus(job: AdminJob): JobStatus {
  switch (job.status) {
    case "queued":
      return "waiting";
    case "running":
      return "running";
    case "passed":
      return "done";
    case "failed":
      return "failed";
    case "canceled":
      return "cancelled";
    default:
      return "unknown";
  }
}

/** "6 min", "3 h" or "2 days". Empty for less than a minute. */
function durationText(from: string, now: Date): string {
  const minutes = Math.floor((now.getTime() - new Date(from).getTime()) / 60_000);
  if (!(minutes >= 1)) return "";
  if (minutes < 60) return fill(text.minutes, { count: String(minutes) });
  if (minutes < 24 * 60) return fill(text.hours, { count: String(Math.floor(minutes / 60)) });
  const days = Math.floor(minutes / (24 * 60));
  return days === 1 ? text.oneDay : fill(text.days, { count: String(days) });
}

export function jobTime(job: AdminJob, now: Date): string {
  if (job.status === "queued") {
    const time = durationText(job.queuedAt ?? job.createdAt, now);
    return time ? fill(text.waitingFor, { time }) : text.justNow;
  }
  if (job.status === "running" && job.startedAt) {
    const time = durationText(job.startedAt, now);
    return time ? fill(text.started, { time }) : text.startedNow;
  }
  return momentText(new Date(job.finishedAt ?? job.createdAt), now);
}

const reasons: Record<string, string> = text.reasons;

/** Why the server gave up a job, in words. */
export function recoveryReason(code: string): string | undefined {
  return Object.hasOwn(reasons, code) ? reasons[code] : undefined;
}

export function failureText(job: AdminJob): string {
  const { code = "", message = "" } = job.failure ?? {};
  return sentence(recoveryReason(code) ?? message) || text.noReason;
}

const problems: Record<string, string> = text.problems;

export function jobProblemText(code: string): string | null {
  return Object.hasOwn(problems, code) ? problems[code] : null;
}
