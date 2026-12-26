import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";

import {
  notificationsList,
  notificationsMarkRead,
  notificationsStreamStart,
  notificationsStreamStop,
} from "./notifications";

const mockedInvoke = vi.mocked(invoke);
const connection = { baseUrl: "https://pdm.example.test", allowInsecureHttp: false };

describe("typed notification IPC wrappers", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedInvoke.mockResolvedValue({} as never);
  });

  it("forwards list filters/pagination and mark-read requests", async () => {
    await notificationsList({
      connection,
      projectId: 1,
      eventType: "issue.opened",
      read: false,
      limit: 50,
      offset: 100,
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("notifications_list", {
      request: {
        connection,
        projectId: 1,
        eventType: "issue.opened",
        read: false,
        limit: 50,
        offset: 100,
      },
    });
    await notificationsMarkRead({ connection, ids: [3, 2], all: false });
    expect(mockedInvoke).toHaveBeenLastCalledWith("notifications_mark_read", {
      request: { connection, ids: [3, 2], all: false },
    });
    await notificationsMarkRead({ connection, all: true });
    expect(mockedInvoke).toHaveBeenLastCalledWith("notifications_mark_read", {
      request: { connection, all: true },
    });
  });

  it("starts and stops the notification SSE stream command", async () => {
    await notificationsStreamStart({ connection });
    expect(mockedInvoke).toHaveBeenLastCalledWith("notifications_stream_start", {
      request: { connection },
    });
    await notificationsStreamStop();
    expect(mockedInvoke).toHaveBeenLastCalledWith("notifications_stream_stop");
  });
});
