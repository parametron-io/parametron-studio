import { errorCodeOf } from "./requestStatus";

/** What a screen shows of an error. Only `details` has the code and the request id. */
export interface ErrorView {
  code: string;
  /** What did not work, as the person would say it. */
  title: string;
  message: string;
  details: string;
}

/** Some errors arrive as JSON text. */
function parsed(error: unknown): unknown {
  if (typeof error !== "string") {
    return error;
  }
  try {
    const value: unknown = JSON.parse(error);
    return typeof value === "object" && value !== null ? value : error;
  } catch {
    return error;
  }
}

export function errorMessageOf(error: unknown, fallback: string): string {
  const value = parsed(error);
  if (typeof value === "object" && value !== null && "message" in value) {
    return typeof value.message === "string" && value.message ? value.message : fallback;
  }
  return typeof value === "string" && value.trim() ? value : fallback;
}

/** Code and request id, never the free text of an error. */
export function errorDetails(error: unknown): string {
  const value = parsed(error);
  const requestId =
    typeof value === "object" && value !== null && "requestId" in value ? value.requestId : null;
  return [errorCodeOf(error), typeof requestId === "string" && requestId && `request ${requestId}`]
    .filter(Boolean)
    .join(", ");
}

/** Messages of the core and the server start in lower case and have no full stop. */
export function sentence(message: string): string {
  const text = message.trim();
  // A file name at the start stays as it is.
  const full = /^[a-z]+(?=[\s,])/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
  return !full || /[.!?:]$/.test(full) ? full : `${full}.`;
}

/**
 * `known` is the text of the screen for this code. Without it the message of
 * the server is shown, if there is one.
 */
export function errorViewOf(
  error: unknown,
  title: string,
  known?: string | null,
  fallback = "",
): ErrorView {
  return {
    code: errorCodeOf(error) || "unknown",
    title,
    message: known ?? errorMessageOf(error, fallback),
    details: errorDetails(error),
  };
}

/** An error that Studio found itself, before it asked the server. */
export function localError(title: string, message: string): ErrorView {
  return { code: "", title, message, details: "" };
}
