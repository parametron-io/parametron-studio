import { invoke as tauriInvoke } from "@tauri-apps/api/core";

import { reportPasswordChangeRequired, reportSessionError } from "./requestStatus";

/** Typed IPC invoke wrapper that broadcasts session-invalid responses. */
export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return args === undefined ? await tauriInvoke<T>(cmd) : await tauriInvoke<T>(cmd, args);
  } catch (error: unknown) {
    reportPasswordChangeRequired(error);
    // These commands run before or without a session.
    if (!cmd.startsWith("auth_") && !cmd.startsWith("setup_")) {
      reportSessionError(error);
    }
    throw error;
  }
}
