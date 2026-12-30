import type { AuthConnectionRequest } from "./ipc";
import { invoke } from "./invoke";

export interface StudioVersionResponse {
  version: string;
}

export interface PdmHealthRequest {
  connection: AuthConnectionRequest;
}

export interface PdmHealthResponse {
  status: string;
  service: string;
  version: string;
}

export type PdmVersionState =
  | { kind: "unknown" }
  | { kind: "offline" }
  | { kind: "checking" }
  | { kind: "ok"; version: string };

export async function studioVersion(): Promise<StudioVersionResponse> {
  return invoke<StudioVersionResponse>("studio_version");
}

export async function pdmHealth(request: PdmHealthRequest): Promise<PdmHealthResponse> {
  return invoke<PdmHealthResponse>("pdm_health", { request });
}

export function normalizeVersion(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/^[vV]/, "");
}

export function versionsMismatch(
  studio: string | null | undefined,
  pdm: string | null | undefined,
): boolean {
  const studioNormalized = normalizeVersion(studio);
  const pdmNormalized = normalizeVersion(pdm);
  if (!studioNormalized || !pdmNormalized) {
    return false;
  }
  return studioNormalized !== pdmNormalized;
}

export function pdmVersionDisplay(state: PdmVersionState): string {
  switch (state.kind) {
    case "ok":
      return state.version.trim() || "Unknown";
    case "offline":
      return "Offline";
    default:
      return "Unknown";
  }
}
