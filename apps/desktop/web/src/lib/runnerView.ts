import type { Runner } from "./runners";

export type RunnerStatus =
  | "waiting"
  | "checking"
  | "freecad_problem"
  | "storage_problem"
  | "ready"
  | "working"
  | "offline"
  | "update_needed"
  | "unknown";

/** What the Connect page shows. */
export type ConnectStage = "waiting" | "expired" | "testing" | "freecad" | "storage" | "ready";

export function runnerStatus(runner: Runner): RunnerStatus {
  switch (runner.phase) {
    case "waiting":
    case "join_expired":
      return "waiting";
    case "problem":
      switch (runner.check?.code) {
        case "freecad_failed":
          return "freecad_problem";
        case "storage_unreachable":
          return "storage_problem";
        default:
          return "unknown";
      }
    default:
      return runner.phase;
  }
}

/**
 * Stage of the Connect page, or `null` when the runner belongs on its own page.
 * `connecting` is true when the Connect page was already open: a runner that
 * becomes ready there stays there.
 */
export function connectStage(runner: Runner, connecting: boolean): ConnectStage | null {
  switch (runnerStatus(runner)) {
    case "waiting":
      return runner.phase === "join_expired" ? "expired" : "waiting";
    case "checking":
      return "testing";
    case "freecad_problem":
      return "freecad";
    case "storage_problem":
      return "storage";
    case "ready":
    case "working":
      return connecting ? "ready" : null;
    default:
      return null;
  }
}

/** The server knows version and settings of a runner only after its first connection. */
export function hasConnected(runner: Runner): boolean {
  return Boolean(runner.version || runner.joinedAt || runner.lastHeartbeatAt);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Today", "Yesterday", "Tomorrow" or "14 Dec 2026". */
function dayText(date: Date, now: Date): string {
  const midnight = (value: Date, back = 0) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate() - back).getTime();
  if (midnight(date) === midnight(now)) {
    return "Today";
  }
  if (midnight(date) === midnight(now, 1)) {
    return "Yesterday";
  }
  if (midnight(date) === midnight(now, -1)) {
    return "Tomorrow";
  }
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

export function dateText(timestamp: string, now: Date): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? "" : dayText(date, now);
}

/** "Just now" or "Today 11:40". */
export function momentText(date: Date, now: Date): string {
  if (Math.abs(now.getTime() - date.getTime()) < 60_000) {
    return "Just now";
  }
  const time = [date.getHours(), date.getMinutes()]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
  return `${dayText(date, now)} ${time}`;
}

/** "Just now", or the day and time. `null` when the server has no time. */
export function lastSeenText(runner: Runner, now: Date): string | null {
  const seen = new Date(runner.lastHeartbeatAt ?? "");
  if (Number.isNaN(seen.getTime())) {
    return null;
  }
  // The server decides who is connected, so a wrong clock here changes nothing.
  if (runner.phase !== "offline" && runner.phase !== "unknown") {
    return "Just now";
  }
  return momentText(seen, now);
}

export interface WebHost {
  name: string;
  port: string;
  encrypted: boolean;
}

/** Host and port of an `http` or `https` address, `null` for anything else. */
export function webHost(address: string): WebHost | null {
  const text = address.trim();
  if (!/^https?:\/\/[^/]/i.test(text) || !URL.canParse(text)) {
    return null;
  }
  const url = new URL(text);
  const encrypted = url.protocol === "https:";
  return { name: url.hostname, port: url.port || (encrypted ? "443" : "80"), encrypted };
}

/** In a container these names mean the container itself. */
export function isLocalHost(name: string): boolean {
  return (
    /^(.*\.)?localhost\.?$/i.test(name) ||
    /^127\./.test(name) ||
    name === "0.0.0.0" ||
    name === "[::1]" ||
    name === "[::]"
  );
}

export type AddressProblem = "invalid" | "local";

/** `runner_create` and `runner_reconnect` check the address again. */
export function addressProblem(address: string): AddressProblem | null {
  const host = webHost(address);
  if (!host) {
    return "invalid";
  }
  return isLocalHost(host.name) ? "local" : null;
}

/** The address Studio uses, empty when a runner cannot use it. */
export function defaultRunnerAddress(studioAddress: string): string {
  return addressProblem(studioAddress) ? "" : studioAddress;
}

export type NameProblem = "missing" | "invalid" | "taken";

export function nameProblem(name: string, runners: Runner[]): NameProblem | null {
  const text = name.trim();
  if (!text) {
    return "missing";
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(text)) {
    return "invalid";
  }
  return runners.some((runner) => runner.name === text) ? "taken" : null;
}

/** `0.2.0` of `ghcr.io/parametron-io/parametron-runner:0.2.0`. */
export function imageVersion(image: string): string {
  const tag = image.slice(image.lastIndexOf("/") + 1).split(":")[1];
  return tag ?? "";
}
