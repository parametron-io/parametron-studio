import { errorCodeOf } from "../../lib/requestStatus";

/** Id of the band that says why nothing can be changed. */
export const PAUSED_ID = "admin-paused";

export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

/** Code and request id, never the free text of an error. */
export function errorDetails(error: unknown): string {
  const requestId =
    typeof error === "object" && error !== null && "requestId" in error ? error.requestId : null;
  return [errorCodeOf(error), typeof requestId === "string" && `request ${requestId}`]
    .filter(Boolean)
    .join(", ");
}
