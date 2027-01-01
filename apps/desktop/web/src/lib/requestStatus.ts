export const STUDIO_NETWORK_ERROR_EVENT = "parametron-studio:network-error";
export const STUDIO_SESSION_ERROR_EVENT = "parametron-studio:session-error";
export const STUDIO_PASSWORD_CHANGE_EVENT = "parametron-studio:password-change-required";

export type ServerStatus =
  | "checking"
  | "connected"
  | "offline"
  | "signed_out"
  | "session_expired"
  | "server_problem";

const NETWORK_ERROR_CODES = new Set([
  "request_timeout",
  "connect_failed",
  "redirect_rejected",
  "transport_protocol_error",
  "transport_error",
  "transport_connect_failed",
  "transport_timeout",
  "certificate_error",
  "tls_certificate_error",
  "invalid_certificate",
  "certificate_verify_failed",
  "stream_closed",
  "presigned_transfer_failed",
  "merge_result_unknown",
  ]);

const SESSION_ERROR_CODES = new Set([
  "session_expired",
  "unauthorized",
  "token_revoked",
  "invalid_stored_credential",
  "bootstrap_token_rejected",
  "bootstrap_token_not_accepted",
]);

const SIGNED_OUT_ERROR_CODES = new Set([
  "not_authenticated",
  "logged_out",
  "credential_store_unavailable",
  "credential_store_operation_failed",
]);

export function errorCodeOf(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : "";
  }
  if (typeof error === "string") {
    try {
      const parsed = JSON.parse(error) as { code?: unknown } | null;
      if (parsed && typeof parsed.code === "string") {
        return parsed.code;
      }
    } catch {
      return "";
    }
  }
  return "";
}

export function isNetworkError(error: unknown): boolean {
  return NETWORK_ERROR_CODES.has(errorCodeOf(error));
}

export function isSessionError(error: unknown): boolean {
  return SESSION_ERROR_CODES.has(errorCodeOf(error));
}

export function isSignedOutError(error: unknown): boolean {
  return SIGNED_OUT_ERROR_CODES.has(errorCodeOf(error));
}

/** `details` of an error answer, empty without them. */
export function detailsOf(error: unknown): Record<string, unknown> {
  const details =
    typeof error === "object" && error !== null ? (error as { details?: unknown }).details : null;
  return typeof details === "object" && details !== null
    ? (details as Record<string, unknown>)
    : {};
}

export function isCredentialStoreError(error: unknown): boolean {
  const code = errorCodeOf(error);
  return code === "credential_store_unavailable" || code === "credential_store_operation_failed";
}

export function isInvalidCredentialsError(error: unknown): boolean {
  return errorCodeOf(error) === "invalid_credentials";
}

export function statusFromError(error: unknown): ServerStatus | null {
  const code = errorCodeOf(error);
  if (code === "invalid_credentials") {
    return null;
  }
  if (NETWORK_ERROR_CODES.has(code) || code === "insecure_http_rejected") {
    return "offline";
  }
  if (SESSION_ERROR_CODES.has(code)) {
    return "session_expired";
  }
  if (SIGNED_OUT_ERROR_CODES.has(code)) {
    return "signed_out";
  }
  return "server_problem";
}

export function isCertificateError(error: unknown): boolean {
  const code = errorCodeOf(error);
  return (
    code === "certificate_error" ||
    code === "tls_certificate_error" ||
    code === "invalid_certificate" ||
    code === "certificate_verify_failed"
  );
}

/** Broadcast session-invalid responses so App can immediately validate auth. */
export function reportSessionError(error: unknown): void {
  if (typeof window === "undefined" || !isSessionError(error)) {
    return;
  }
  window.dispatchEvent(
    new CustomEvent(STUDIO_SESSION_ERROR_EVENT, { detail: { code: errorCodeOf(error) } }),
  );
}

/** The server wants a new password first, whatever was asked. */
export function reportPasswordChangeRequired(error: unknown): void {
  if (typeof window !== "undefined" && errorCodeOf(error) === "password_change_required") {
    window.dispatchEvent(new CustomEvent(STUDIO_PASSWORD_CHANGE_EVENT));
  }
}

/** Broadcast transport failures so App can update PDM status immediately. */
export function reportNetworkError(error: unknown): void {
  if (typeof window === "undefined" || !isNetworkError(error)) {
    return;
  }
  window.dispatchEvent(
    new CustomEvent(STUDIO_NETWORK_ERROR_EVENT, { detail: { code: errorCodeOf(error) } }),
  );
}
