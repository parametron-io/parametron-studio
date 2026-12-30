import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { STUDIO_SESSION_ERROR_EVENT } from "./requestStatus";
import { setupComplete, setupStatus, setupVerify, type SetupCompleteRequest } from "./setup";

const mockedInvoke = vi.mocked(invoke);
const connection = { baseUrl: "https://pdm.example.test" };

describe("setup commands", () => {
  beforeEach(() => mockedInvoke.mockReset());

  it("call their typed backend command", async () => {
    mockedInvoke.mockResolvedValueOnce({ state: "done", company: { name: "Acme" } });
    await expect(setupStatus(connection)).resolves.toEqual({
      state: "done",
      company: { name: "Acme" },
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("setup_status", { request: connection });

    const checks = { database: "ok", storage: "error", email: "not_configured" };
    mockedInvoke.mockResolvedValueOnce(checks);
    await expect(setupVerify({ connection, code: "K7QF-2M9X" })).resolves.toEqual(checks);
    expect(mockedInvoke).toHaveBeenLastCalledWith("setup_verify", {
      request: { connection, code: "K7QF-2M9X" },
    });

    const request: SetupCompleteRequest = {
      connection,
      code: "K7QF-2M9X",
      company: { name: "Acme", timeZone: "Europe/Istanbul" },
      administrator: { username: "elif.kaya", email: "elif@acme.example", password: "secret" },
      approvals: 0,
    };
    const status = { authenticated: true, baseUrl: connection.baseUrl };
    mockedInvoke.mockResolvedValueOnce(status);
    await expect(setupComplete(request)).resolves.toEqual(status);
    expect(mockedInvoke).toHaveBeenLastCalledWith("setup_complete", { request });
  });

  it("pass error details on and never report an expired session", async () => {
    const onSessionError = vi.fn();
    window.addEventListener(STUDIO_SESSION_ERROR_EVENT, onSessionError);
    for (const error of [
      { code: "setup_code_locked", message: "locked", details: { retry_after_seconds: 42 } },
      { code: "session_expired", message: "expired" },
    ]) {
      mockedInvoke.mockRejectedValueOnce(error);
      await expect(setupVerify({ connection, code: "x" })).rejects.toEqual(error);
    }
    expect(mockedInvoke).toHaveBeenCalledTimes(2);
    expect(onSessionError).not.toHaveBeenCalled();
    window.removeEventListener(STUDIO_SESSION_ERROR_EVENT, onSessionError);
  });
});
