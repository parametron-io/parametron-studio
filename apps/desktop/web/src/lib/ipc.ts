import { invoke } from "./invoke";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import type { NotificationIpc } from "./notifications";

export const STUDIO_EVENT_CHANNEL = "studio://event";

export interface PingRequest {
  client: string;
}

export interface PingResponse {
  pong: boolean;
  service: string;
  version: string;
  echo: string;
}

export interface IpcError {
  code: string;
  message: string;
}

export interface ValidatePdmConfigRequest {
  baseUrl: string;
  allowInsecureHttp?: boolean;
  requestTimeoutMs?: number;
}

export interface PdmClientConfigSummary {
  baseUrl: string;
  allowInsecureHttp: boolean;
  userAgent: string;
  connectTimeoutMs: number;
  requestTimeoutMs: number;
  maxRetries: number;
}

export interface AuthConnectionRequest {
  baseUrl: string;
  allowInsecureHttp?: boolean;
  requestTimeoutMs?: number;
}

export interface AuthUserSummary {
  id: number;
  username: string;
  email: string;
  isInstanceAdmin: boolean;
  disabled: boolean;
  createdAt: string;
  /** "admin", "manager" or "member". Missing from a server without roles. */
  role?: string;
  canCreateProjects?: boolean;
  projectsOwned?: number;
  /** With `projectsOwned`, a missing value means no limit. */
  projectLimit?: number;
  /** The password is temporary and has to be replaced before anything else. */
  mustChangePassword?: boolean;
  minPasswordLength?: number;
}

export type AuthTokenKind = "session" | "api_token";

export type AuthStatusReason =
  | "session_expired"
  | "unauthorized"
  | "logged_out"
  | "invalid_stored_credential"
  | "bootstrap_token_rejected"
  | "token_revoked";

export interface AuthStatusResponse {
  authenticated: boolean;
  baseUrl: string;
  user?: AuthUserSummary;
  tokenKind?: AuthTokenKind;
  expiresAt?: string;
  reason?: AuthStatusReason;
}

export interface AuthLoginRequest {
  connection: AuthConnectionRequest;
  username: string;
  password: string;
}

export interface AuthChangePasswordRequest {
  connection: AuthConnectionRequest;
  currentPassword: string;
  newPassword: string;
}

export interface AuthIssueApiTokenRequest {
  connection: AuthConnectionRequest;
  name: string;
  expiresAt?: string;
  useAsActive?: boolean;
}

export interface AuthApiTokenSummary {
  id: number;
  userId: number;
  name: string;
  prefix: string;
  createdAt: string;
  expiresAt?: string;
  revokedAt?: string;
  lastUsedAt?: string;
  active: boolean;
}

export interface AuthApiTokenListResponse {
  tokens: AuthApiTokenSummary[];
}

export interface AuthRevokeApiTokenRequest {
  connection: AuthConnectionRequest;
  tokenId: number;
}

export type NotificationStreamStateKind =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "unauthorized"
  | "stopped"
  | "offline";

export type StudioEvent =
  | { kind: "backend-ready"; version: string }
  | { kind: "auth-changed"; authenticated: boolean; reason?: AuthStatusReason }
  | {
      kind: "notification-stream-state";
      state: NotificationStreamStateKind;
      retryInMs?: number;
      code?: string;
    }
  | { kind: "notification-received"; notification: NotificationIpc }
  | { kind: "notification-heartbeat" };

/** Typed scaffold command proving frontend-to-Rust IPC wiring. */
export async function ping(client: string): Promise<PingResponse> {
  const request: PingRequest = { client };
  return invoke<PingResponse>("ping", { request });
}

/** Validate PDM client configuration through the Rust config/error layer. */
export async function validatePdmConfig(
  request: ValidatePdmConfigRequest,
): Promise<PdmClientConfigSummary> {
  return invoke<PdmClientConfigSummary>("validate_pdm_config", { request });
}

/** Authenticate against PDM; raw tokens stay in the Rust backend secure store. */
export async function authLogin(request: AuthLoginRequest): Promise<AuthStatusResponse> {
  return invoke<AuthStatusResponse>("auth_login", { request });
}

/** Replace the password of the signed-in user. Studio keeps neither of the two. */
export async function authChangePassword(
  request: AuthChangePasswordRequest,
): Promise<AuthStatusResponse> {
  return invoke<AuthStatusResponse>("auth_change_password", { request });
}

/** Clear local secure credentials and best-effort revoke the PDM session. */
export async function authLogout(
  connection: AuthConnectionRequest,
): Promise<AuthStatusResponse> {
  return invoke<AuthStatusResponse>("auth_logout", { request: connection });
}

/** Read credential-free local auth status (no network). */
export async function authStatus(
  connection: AuthConnectionRequest,
): Promise<AuthStatusResponse> {
  return invoke<AuthStatusResponse>("auth_status", { request: connection });
}

/** Validate the stored credential with PDM /auth/me; 401 invalidates it. */
export async function authValidateSession(
  connection: AuthConnectionRequest,
): Promise<AuthStatusResponse> {
  return invoke<AuthStatusResponse>("auth_validate_session", { request: connection });
}

/** Issue an API token; raw token is never returned to the frontend. */
export async function authIssueApiToken(
  request: AuthIssueApiTokenRequest,
): Promise<AuthApiTokenSummary> {
  return invoke<AuthApiTokenSummary>("auth_issue_api_token", { request });
}

/** List personal API token metadata without raw token material. */
export async function authListApiTokens(
  connection: AuthConnectionRequest,
): Promise<AuthApiTokenListResponse> {
  return invoke<AuthApiTokenListResponse>("auth_list_api_tokens", { request: connection });
}

/** Revoke an API token; active matching credential is cleared safely. */
export async function authRevokeApiToken(
  request: AuthRevokeApiTokenRequest,
): Promise<AuthStatusResponse> {
  return invoke<AuthStatusResponse>("auth_revoke_api_token", { request });
}

/** Subscribe to typed backend events on the Studio event channel. */
export function onStudioEvent(handler: (event: StudioEvent) => void): Promise<UnlistenFn> {
  return listen<StudioEvent>(STUDIO_EVENT_CHANNEL, (event) => {
    handler(event.payload);
  });
}
