import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import { onStudioEvent, ping, STUDIO_EVENT_CHANNEL } from "./ipc";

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
