import { catalogue } from "../ui/catalogue";
import { reportFrontendError } from "./diagnostics";
import { errorViewOf, type ErrorView } from "./errors";
import { errorCodeOf, reportNetworkError } from "./requestStatus";

function knownMessage(code: string): string | null {
  switch (code) {
    case "unauthorized":
    case "authentication_required":
    case "session_expired":
      return "Your PDM session is not valid. Sign in again to get notifications.";
    case "forbidden":
      return "You do not have permission to read the notifications of this account.";
    case "invalid_request":
      return "The server did not accept the filter or the request.";
    case "stream_closed":
    case "transport_connect_failed":
    case "transport_timeout":
    case "transport_error":
      return "The connection to the server broke. Studio is connecting again.";
    default:
      return null;
  }
}

export function describeNotificationError(
  error: unknown,
  title: string = catalogue.errors.titles.notificationStream,
): ErrorView {
  reportFrontendError("notifications", error);
  reportNetworkError(error);
  return errorViewOf(error, title, knownMessage(errorCodeOf(error)));
}
