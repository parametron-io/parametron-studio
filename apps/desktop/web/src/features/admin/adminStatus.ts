import {
  errorCodeOf,
  isNetworkError,
  isSessionError,
  isSignedOutError,
} from "../../lib/requestStatus";

export interface AdminPageStatus {
  /** The server does not count this person as an administrator. */
  denied: boolean;
  signedOut: boolean;
  /** Without a connection nothing can be changed. */
  paused: boolean;
}

export function adminPageStatus({
  authenticated,
  isInstanceAdmin,
  offline,
  error,
}: {
  authenticated: boolean;
  isInstanceAdmin: boolean;
  offline: boolean;
  /** Error of the last request. */
  error: unknown;
}): AdminPageStatus {
  return {
    denied: !isInstanceAdmin || errorCodeOf(error) === "forbidden",
    signedOut: !authenticated || isSessionError(error) || isSignedOutError(error),
    paused: offline || isNetworkError(error),
  };
}
