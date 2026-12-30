import { invoke } from "./invoke";
import type { AuthConnectionRequest, AuthStatusResponse } from "./ipc";

/** Company shown before anyone is signed in. */
export interface SetupCompany {
  name: string;
  /** The logo as a `data:` URL. */
  logo?: string;
}

export interface SetupStatusResponse {
  /** `unsupported` is a PDM server from before the setup requests. */
  state: "required" | "done" | "unsupported";
  company?: SetupCompany;
}

export type SetupCheck = "ok" | "error" | "not_configured";

export interface SetupChecksResponse {
  database: SetupCheck;
  storage: SetupCheck;
  email: SetupCheck;
}

export interface SetupVerifyRequest {
  connection: AuthConnectionRequest;
  code: string;
}

export interface SetupCompleteRequest extends SetupVerifyRequest {
  company: { name: string; timeZone: string; logoBase64?: string };
  administrator: { username: string; email: string; password: string };
  approvals: 0 | 1;
}

/** `details` of a rejected setup command. */
export interface SetupErrorDetails {
  field?: string;
  retry_after_seconds?: number;
}

/** Ask a server if it is set up. Rejects with `not_a_pdm_server` for any other server. */
export async function setupStatus(connection: AuthConnectionRequest): Promise<SetupStatusResponse> {
  return invoke<SetupStatusResponse>("setup_status", { request: connection });
}

/** Check the setup code. Never repeated automatically. */
export async function setupVerify(request: SetupVerifyRequest): Promise<SetupChecksResponse> {
  return invoke<SetupChecksResponse>("setup_verify", { request });
}

/** Finish the setup and sign in; the session token stays in the Rust backend. */
export async function setupComplete(request: SetupCompleteRequest): Promise<AuthStatusResponse> {
  return invoke<AuthStatusResponse>("setup_complete", { request });
}
