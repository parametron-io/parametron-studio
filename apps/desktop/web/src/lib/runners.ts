import { invoke } from "./invoke";
import type { AuthConnectionRequest } from "./ipc";

export type RunnerPhase =
  | "waiting"
  | "join_expired"
  | "offline"
  | "update_needed"
  | "checking"
  | "problem"
  | "working"
  | "ready"
  /** A phase from a newer server. */
  | "unknown";

/** Last check a runner made of itself. */
export interface RunnerCheck {
  /** `pending`, `passed` or `failed`. */
  status: string;
  /** `freecad_failed`, `storage_unreachable`, or empty. */
  code: string;
  detail: string;
}

export interface Runner {
  id: number;
  name: string;
  phase: RunnerPhase;
  os: string;
  version: string;
  cadVersion: string;
  /** Runs commands written in repositories. */
  allowsCommands: boolean;
  check?: RunnerCheck;
  /** Absent when it works for all projects. */
  project?: { id: number; slug: string; name: string };
  currentJob?: {
    id: number;
    project: { slug: string; name: string };
    repo: { slug: string; name: string };
  };
  joinedAt?: string;
  joinExpiresAt?: string;
  lastHeartbeatAt?: string;
  revokedAt?: string;
  createdAt: string;
}

export interface RunnersListResponse {
  runners: Runner[];
  runnerImage: string;
  /** Absent when the server keeps the files itself. */
  storageOrigin?: string;
}

export interface RunnerRequest {
  connection: AuthConnectionRequest;
  runnerId: number;
}

interface RunnerStart {
  /** Address of the server as the computer of the runner reaches it. */
  serverAddress: string;
  allowCommands: boolean;
}

export interface RunnerCreateRequest extends RunnerStart {
  connection: AuthConnectionRequest;
  name: string;
  /** Absent for all projects. */
  projectId?: number;
}

export interface RunnerReconnectRequest extends RunnerRequest, RunnerStart {}

export interface RunnerConnectResponse {
  runner: Runner;
  /** Holds the join key. Keep it only in memory and never log it. */
  command: string;
  expiresAt: string;
}

/**
 * All runners of the server. Like the other runner commands it rejects with
 * `server_too_old` when the server does not know these requests.
 */
export async function runnersList(connection: AuthConnectionRequest): Promise<RunnersListResponse> {
  return invoke<RunnersListResponse>("runners_list", { request: connection });
}

export async function runnerGet(request: RunnerRequest): Promise<Runner> {
  return invoke<Runner>("runner_get", { request });
}

/**
 * Make a runner and the command that starts it. An address that cannot be used
 * rejects with `invalid_runner_server_address` or `local_runner_server_address`
 * before anything is made.
 */
export async function runnerCreate(request: RunnerCreateRequest): Promise<RunnerConnectResponse> {
  return invoke<RunnerConnectResponse>("runner_create", { request });
}

/** New join key and command. The old key and the connection stop working at once. */
export async function runnerReconnect(
  request: RunnerReconnectRequest,
): Promise<RunnerConnectResponse> {
  return invoke<RunnerConnectResponse>("runner_reconnect", { request });
}

/** Ask the runner to check itself again. */
export async function runnerCheck(request: RunnerRequest): Promise<Runner> {
  return invoke<Runner>("runner_check", { request });
}

export async function runnerRemove(request: RunnerRequest): Promise<void> {
  await invoke<null>("runner_remove", { request });
}

/** The command that updates a runner. It keeps `allowsCommands` and has no join key. */
export async function runnerUpdateCommand(request: RunnerRequest): Promise<string> {
  const response = await invoke<{ command: string }>("runner_update_command", { request });
  return response.command;
}
