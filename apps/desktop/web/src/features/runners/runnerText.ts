import { hasConnected, lastSeenText } from "../../lib/runnerView";
import type { Runner } from "../../lib/runners";
import { catalogue } from "../../ui";

const text = catalogue.runners;

export function lastSeen(runner: Runner, now: Date): string {
  return lastSeenText(runner, now) ?? (hasConnected(runner) ? text.notKnown : text.never);
}
