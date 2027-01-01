import { invoke } from "./invoke";
import type { AuthConnectionRequest } from "./ipc";

/** `not_set_up` is only for email, `unknown` is a state of a newer server. */
export type AdminServerState =
  | "working"
  | "not_working"
  | "not_checked"
  | "not_set_up"
  | "unknown";

export interface AdminServerUsage {
  usedBytes: number;
  totalBytes: number;
}

/** What the server cannot read is absent. It never sends passwords or keys. */
export interface AdminServer {
  version?: string;
  commit?: string;
  builtAt?: string;
  startedAt?: string;
  disk?: AdminServerUsage;
  memory?: AdminServerUsage;
  database: { status: AdminServerState; kind?: string; sizeBytes?: number };
  storage: {
    status: AdminServerState;
    /** `s3` or `local`. */
    kind?: string;
    address?: string;
    bucket?: string;
    accessKeySet?: boolean;
    usedBytes?: number;
    checkedAt?: string;
    errorCode?: string;
  };
  email: {
    status: AdminServerState;
    host?: string;
    port?: number;
    /** `starttls`, `tls` or `none`. */
    encryption?: string;
    from?: string;
    passwordSet?: boolean;
    lastSentAt?: string;
    errorCode?: string;
  };
}

/** The test ran. Without `ok` it failed, and `errorCode` says why. */
export interface AdminServerTest {
  ok: boolean;
  durationMs?: number;
  errorCode?: string;
}

/** Status of the server. Rejects with `server_too_old` when it does not know the request. */
export async function adminServerGet(connection: AuthConnectionRequest): Promise<AdminServer> {
  return invoke<AdminServer>("admin_server_get", { request: connection });
}

/** Can take 30 seconds, like the email test. */
export async function adminServerStorageTest(
  connection: AuthConnectionRequest,
): Promise<AdminServerTest> {
  return invoke<AdminServerTest>("admin_server_storage_test", { request: connection });
}

export async function adminServerEmailTest(request: {
  connection: AuthConnectionRequest;
  to: string;
}): Promise<AdminServerTest> {
  return invoke<AdminServerTest>("admin_server_email_test", { request });
}
