import { invoke as tauriInvoke } from "@tauri-apps/api/core";

import { reportSessionError } from "./requestStatus";

/** Typed IPC invoke wrapper that broadcasts session-invalid responses. */
export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return args === undefined ? await tauriInvoke<T>(cmd) : await tauriInvoke<T>(cmd, args);
  } catch (error: unknown) {
    if (!cmd.startsWith("auth_")) {
      reportSessionError(error);
    }
    throw error;
  }
}
