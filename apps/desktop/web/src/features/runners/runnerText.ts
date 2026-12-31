import { errorCodeOf } from "../../lib/requestStatus";
import { hasConnected, lastSeenText } from "../../lib/runnerView";
import type { Runner } from "../../lib/runners";
import { catalogue } from "../../ui";

const text = catalogue.runners;

/** Id of the band that says why nothing can be changed. */
export const PAUSED_ID = "runners-paused";

export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

export function lastSeen(runner: Runner, now: Date): string {
  return lastSeenText(runner, now) ?? (hasConnected(runner) ? text.notKnown : text.never);
}

/** Code and request id, never the free text of an error. */
export function errorDetails(error: unknown): string {
  const requestId =
    typeof error === "object" && error !== null && "requestId" in error ? error.requestId : null;
  return [errorCodeOf(error), typeof requestId === "string" && `request ${requestId}`]
    .filter(Boolean)
    .join(", ");
}
