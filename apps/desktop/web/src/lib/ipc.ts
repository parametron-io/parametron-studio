import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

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

export type StudioEvent = {
  kind: "backend-ready";
  version: string;
};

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

/** Subscribe to typed backend events on the Studio event channel. */
export function onStudioEvent(handler: (event: StudioEvent) => void): Promise<UnlistenFn> {
  return listen<StudioEvent>(STUDIO_EVENT_CHANNEL, (event) => {
    handler(event.payload);
  });
}
