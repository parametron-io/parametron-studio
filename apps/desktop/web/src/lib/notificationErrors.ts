import { reportFrontendError } from "./diagnostics";
import { reportNetworkError } from "./requestStatus";

export interface NotificationErrorView {
  code: string;
  message: string;
}

export function describeNotificationError(error: unknown, fallback: string): NotificationErrorView {
  reportFrontendError("notifications", error);
  reportNetworkError(error);
  let code = "unknown";
  let message = error instanceof Error ? error.message : fallback;
  if (typeof error === "object" && error !== null) {
    const candidate = error as { code?: unknown; message?: unknown };
    if (typeof candidate.code === "string") {
      code = candidate.code;
    }
    if (typeof candidate.message === "string") {
      message = candidate.message;
    }
  } else if (typeof error === "string") {
    try {
      const parsed = JSON.parse(error) as { code?: unknown; message?: unknown };
      if (typeof parsed.code === "string") {
        code = parsed.code;
      }
      if (typeof parsed.message === "string") {
        message = parsed.message;
      }
    } catch {
      message = error;
    }
  }
  switch (code) {
    case "unauthorized":
    case "authentication_required":
    case "session_expired":
      message = "Your PDM session is not valid. Sign in again to resume notifications.";
      break;
    case "forbidden":
      message = "You do not have permission to read notifications for this account.";
      break;
    case "invalid_request":
      message = "The notification filter or read request is not valid.";
      break;
    case "stream_closed":
    case "transport_connect_failed":
    case "transport_timeout":
    case "transport_error":
      message = "The live notification stream is offline; Studio is reconnecting.";
      break;
    default:
      break;
  }
  return { code, message };
}
