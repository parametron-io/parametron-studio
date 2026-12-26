import { invoke } from "@tauri-apps/api/core";

export interface DiagnosticsRecordRequest {
  level?: string;
  component: string;
  code: string;
  message?: string;
  requestId?: string;
}

export interface DiagnosticsRecordResponse {
  recorded: boolean;
  sequence: number;
}

export interface DiagnosticsEntryIpc {
  sequence: number;
  timestamp: string;
  level: string;
  component: string;
  code: string;
  message?: string;
  requestId?: string;
}

export interface DiagnosticsEntriesResponse {
  entries: DiagnosticsEntryIpc[];
}

export interface DiagnosticsExportRequest {
  destination?: string;
}

export interface DiagnosticsExportResponse {
  path: string;
  entries: number;
  bytes: number;
}

export async function reportDiagnostic(
  request: DiagnosticsRecordRequest,
): Promise<DiagnosticsRecordResponse> {
  return invoke<DiagnosticsRecordResponse>("diagnostics_record", { request });
}

export async function diagnosticsEntries(): Promise<DiagnosticsEntriesResponse> {
  return invoke<DiagnosticsEntriesResponse>("diagnostics_entries");
}

export async function diagnosticsExport(
  request: DiagnosticsExportRequest = {},
): Promise<DiagnosticsExportResponse> {
  return invoke<DiagnosticsExportResponse>("diagnostics_export", { request });
}

/**
 * Report only classified error metadata (code/request id/component) to the
 * redacted local diagnostics log. Free-form error messages are intentionally
 * omitted to avoid capturing raw user content.
 */
export function reportFrontendError(component: string, error: unknown): void {
  let code = "unknown";
  let requestId: string | undefined;
  if (typeof error === "object" && error !== null) {
    const candidate = error as { code?: unknown; requestId?: unknown };
    if (typeof candidate.code === "string" && candidate.code.trim()) {
      code = candidate.code;
    }
    if (typeof candidate.requestId === "string" && candidate.requestId.trim()) {
      requestId = candidate.requestId;
    }
  }
  try {
    void reportDiagnostic({ level: "error", component, code, requestId }).catch(() => undefined);
  } catch {
    // Diagnostics reporting is best-effort and never breaks UI error handling.
  }
}
