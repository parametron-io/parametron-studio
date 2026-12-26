import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";

import {
  workspaceAppend,
  workspaceCheckin,
  workspaceCheckout,
  workspaceCleanupMetadata,
  workspaceHeartbeat,
  workspaceLoad,
  workspaceReleaseLocks,
  workspaceTransferLock,
} from "./workspace";

const mockedInvoke = vi.mocked(invoke);
const connection = { baseUrl: "https://pdm.example.test", allowInsecureHttp: false };

describe("typed workspace IPC wrappers", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedInvoke.mockResolvedValue({} as never);
  });

  it("forwards checkout/append/check-in and lock lifecycle requests", async () => {
    await workspaceCheckout({
      connection,
      workspaceRoot: "/tmp/ws",
      repoId: 7,
      projectSlug: "alpha",
      repoSlug: "part",
      scope: "dependencies",
      branch: "main",
      paths: ["parts/a.FCStd"],
      partial: true,
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("workspace_checkout", {
      request: {
        connection,
        workspaceRoot: "/tmp/ws",
        repoId: 7,
        projectSlug: "alpha",
        repoSlug: "part",
        scope: "dependencies",
        branch: "main",
        paths: ["parts/a.FCStd"],
        partial: true,
      },
    });
    await workspaceAppend({
      connection,
      workspaceRoot: "/tmp/ws",
      paths: ["parts/new.FCStd"],
      partial: false,
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("workspace_append", {
      request: {
        connection,
        workspaceRoot: "/tmp/ws",
        paths: ["parts/new.FCStd"],
        partial: false,
      },
    });
    await workspaceCheckin({ connection, workspaceRoot: "/tmp/ws", idempotencyKey: "k1" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("workspace_checkin", {
      request: { connection, workspaceRoot: "/tmp/ws", idempotencyKey: "k1" },
    });
    await workspaceHeartbeat({ connection, workspaceRoot: "/tmp/ws" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("workspace_heartbeat", {
      request: { connection, workspaceRoot: "/tmp/ws" },
    });
    await workspaceTransferLock({
      connection,
      workspaceRoot: "/tmp/ws",
      lockId: 1,
      username: "bob",
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("workspace_transfer_lock", {
      request: { connection, workspaceRoot: "/tmp/ws", lockId: 1, username: "bob" },
    });
    await workspaceReleaseLocks({ connection, workspaceRoot: "/tmp/ws" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("workspace_release_locks", {
      request: { connection, workspaceRoot: "/tmp/ws" },
    });
  });

  it("forwards local workspace load and metadata cleanup requests", async () => {
    await workspaceLoad({ workspaceRoot: "/tmp/ws" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("workspace_load", {
      request: { workspaceRoot: "/tmp/ws" },
    });
    await workspaceCleanupMetadata({ workspaceRoot: "/tmp/ws" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("workspace_cleanup_metadata", {
      request: { workspaceRoot: "/tmp/ws" },
    });
  });
});
