import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import {
  authLogin,
  authStatus,
  onStudioEvent,
  ping,
  STUDIO_EVENT_CHANNEL,
  validatePdmConfig,
} from "./ipc";

const mockedInvoke = vi.mocked(invoke);
const mockedListen = vi.mocked(listen);

describe("typed Studio IPC wrapper", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedListen.mockReset();
  });

  it("invokes the Rust ping command with a typed request", async () => {
    mockedInvoke.mockResolvedValue({
      pong: true,
      service: "parametron-studio",
      version: "0.1.0",
      echo: "web",
    });

    const response = await ping("web");

    expect(mockedInvoke).toHaveBeenCalledWith("ping", { request: { client: "web" } });
    expect(response.pong).toBe(true);
    expect(response.service).toBe("parametron-studio");
    expect(response.echo).toBe("web");
  });

  it("invokes PDM configuration validation with a typed request", async () => {
    mockedInvoke.mockResolvedValue({
      baseUrl: "https://pdm.example.test",
      allowInsecureHttp: false,
      userAgent: "parametron-studio/0.1.0",
      connectTimeoutMs: 5000,
      requestTimeoutMs: 15000,
      maxRetries: 1,
    });

    const summary = await validatePdmConfig({
      baseUrl: "https://pdm.example.test",
      requestTimeoutMs: 15000,
    });

    expect(mockedInvoke).toHaveBeenCalledWith("validate_pdm_config", {
      request: { baseUrl: "https://pdm.example.test", requestTimeoutMs: 15000 },
    });
    expect(summary.baseUrl).toBe("https://pdm.example.test");
    expect(summary.requestTimeoutMs).toBe(15000);
  });

  it("invokes auth commands without any token field in the response type", async () => {
    mockedInvoke.mockResolvedValue({
      authenticated: true,
      baseUrl: "https://pdm.example.test",
      user: {
        id: 1,
        username: "alice",
        email: "alice@example.test",
        isInstanceAdmin: false,
        disabled: false,
        createdAt: "now",
      },
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });

    const status = await authStatus({ baseUrl: "https://pdm.example.test" });
    expect(mockedInvoke).toHaveBeenCalledWith("auth_status", {
      request: { baseUrl: "https://pdm.example.test" },
    });
    expect(status.authenticated).toBe(true);
    expect(JSON.stringify(status)).not.toContain("pdp_");

    mockedInvoke.mockResolvedValue({
      authenticated: true,
      baseUrl: "https://pdm.example.test",
      tokenKind: "session",
    });
    await authLogin({
      connection: { baseUrl: "https://pdm.example.test" },
      username: "alice",
      password: "secret-password",
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("auth_login", {
      request: {
        connection: { baseUrl: "https://pdm.example.test" },
        username: "alice",
        password: "secret-password",
      },
    });
  });

  it("subscribes to backend events on the Studio event channel", async () => {
    const unlisten = vi.fn();
    mockedListen.mockResolvedValue(unlisten);
    const handler = vi.fn();

    const listenerPromise = onStudioEvent(handler);

    expect(mockedListen).toHaveBeenCalledWith(STUDIO_EVENT_CHANNEL, expect.any(Function));
    const listener = mockedListen.mock.calls[0][1];
    expect(listener).toBeDefined();
    (listener as (event: { payload: { kind: "backend-ready"; version: string } }) => void)({
      payload: { kind: "backend-ready", version: "0.1.0" },
    });
    expect(handler).toHaveBeenCalledWith({ kind: "backend-ready", version: "0.1.0" });
    await expect(listenerPromise).resolves.toBe(unlisten);
  });
});
