import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  handler: null as ((event: unknown) => void) | null,
}));

vi.mock("../../lib/ipc", () => ({
  onStudioEvent: vi.fn(async (handler: (event: unknown) => void) => {
    hooks.handler = handler;
    return () => {
      hooks.handler = null;
    };
  }),
}));

vi.mock("../../lib/notifications", () => ({
  notificationsList: vi.fn(),
  notificationsMarkRead: vi.fn(),
  notificationsStreamStart: vi.fn(),
  notificationsStreamStop: vi.fn(),
}));

import type { StudioEvent } from "../../lib/ipc";
import {
  notificationsList,
  notificationsMarkRead,
  notificationsStreamStart,
  notificationsStreamStop,
  type NotificationIpc,
} from "../../lib/notifications";
import { NotificationInbox } from "./NotificationInbox";

const connection = { baseUrl: "https://pdm.example.test", allowInsecureHttp: false };

function notification(
  id: number,
  eventType: string,
  isRead: boolean,
  summary: string,
): NotificationIpc {
  return {
    id,
    projectId: 1,
    repoId: 7,
    recipientUserId: 1,
    eventType,
    actorId: 2,
    targetType: "work_item",
    targetId: String(id),
    summaryPayload: { summary },
    isRead,
    readAt: isRead ? "2026-01-01T00:00:00Z" : undefined,
    createdAt: "2026-01-01T00:00:00Z",
  };
}

describe("NotificationInbox live stream, filters, and read-state UX", () => {
  beforeEach(() => {
    hooks.handler = null;
    vi.clearAllMocks();
    vi.mocked(notificationsList).mockResolvedValue({
      notifications: [
        notification(2, "issue.opened", false, "Issue #2 updated"),
        notification(1, "comment.created", true, "Comment on issue #1"),
      ],
      unreadCount: 1,
      unreadCountCapped: false,
    });
    vi.mocked(notificationsStreamStart).mockResolvedValue({ started: true });
    vi.mocked(notificationsStreamStop).mockResolvedValue({ stopped: true });
    vi.mocked(notificationsMarkRead).mockResolvedValue({ updated: 1 });
  });

  it("loads notifications, shows metadata/unread counter, and merges live events with deduplication", async () => {
    const { unmount } = render(
      <NotificationInbox connection={connection} authenticated />,
    );
    expect(await screen.findByText("Issue #2 updated")).toBeInTheDocument();
    expect(screen.getByText("Comment on issue #1")).toBeInTheDocument();
    expect(screen.getByText("issue.opened")).toBeInTheDocument();
    expect(screen.getByText("work_item #2")).toBeInTheDocument();
    expect(screen.getByTestId("unread-count")).toHaveTextContent("1");
    expect(notificationsStreamStart).toHaveBeenCalledWith({ connection });

    hooks.handler?.({ kind: "notification-stream-state", state: "connected" } as StudioEvent);
    expect(await screen.findByText("Live stream connected")).toBeInTheDocument();
    await waitFor(() => expect(notificationsList).toHaveBeenCalledTimes(2));
    hooks.handler?.({ kind: "notification-heartbeat" } as StudioEvent);
    expect(await screen.findByText("Live stream connected (heartbeat 1)")).toBeInTheDocument();

    hooks.handler?.({
      kind: "notification-received",
      notification: notification(3, "checkin.committed", false, "New check-in"),
    } as StudioEvent);
    expect(await screen.findByText("New check-in")).toBeInTheDocument();
    expect(screen.getByTestId("unread-count")).toHaveTextContent("2");
    hooks.handler?.({
      kind: "notification-received",
      notification: notification(3, "checkin.committed", false, "New check-in"),
    } as StudioEvent);
    expect(screen.getAllByText("New check-in")).toHaveLength(1);
    expect(screen.getByTestId("unread-count")).toHaveTextContent("2");

    unmount();
    expect(notificationsStreamStop).toHaveBeenCalled();
  });

  it("marks one/all notifications read and updates unread state", async () => {
    render(<NotificationInbox connection={connection} authenticated />);
    const summary = await screen.findByText("Issue #2 updated");
    const item = summary.closest("li");
    expect(item).not.toBeNull();
    fireEvent.click(within(item as HTMLElement).getByRole("button", { name: "Mark read" }));
    await waitFor(() => {
      expect(notificationsMarkRead).toHaveBeenCalledWith({ connection, ids: [2] });
    });
    expect(screen.getByTestId("unread-count")).toHaveTextContent("0");
    expect(within(item as HTMLElement).getByText("Read")).toBeInTheDocument();

    vi.mocked(notificationsList).mockResolvedValue({
      notifications: [notification(4, "issue.closed", false, "Issue closed")],
      unreadCount: 2,
      unreadCountCapped: true,
    });
    hooks.handler?.({ kind: "notification-stream-state", state: "connected" } as StudioEvent);
    expect(await screen.findByText("Issue closed")).toBeInTheDocument();
    expect(screen.getByTestId("unread-count")).toHaveTextContent("2+");
    fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    await waitFor(() => {
      expect(notificationsMarkRead).toHaveBeenCalledWith({ connection, all: true });
    });
    expect(screen.getByTestId("unread-count")).toHaveTextContent("0");
    expect(screen.queryByRole("button", { name: "Mark read" })).not.toBeInTheDocument();
  });

  it("forwards filters and pagination to PDM and handles empty filtered states", async () => {
    vi.mocked(notificationsList).mockResolvedValue({
      notifications: Array.from({ length: 50 }, (_, index) =>
        notification(50 - index, "issue.opened", false, `Issue ${50 - index}`),
      ),
      unreadCount: 50,
      unreadCountCapped: false,
    });
    render(<NotificationInbox connection={connection} authenticated />);
    await screen.findByText("Issue 50");
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Read filter"), { target: { value: "unread" } });
    await waitFor(() => {
      expect(notificationsList).toHaveBeenLastCalledWith(
        expect.objectContaining({ read: false, offset: 0, limit: 50 }),
      );
    });
    fireEvent.change(screen.getByLabelText("Event type filter"), {
      target: { value: "issue.opened" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
    await waitFor(() => {
      expect(notificationsList).toHaveBeenLastCalledWith(
        expect.objectContaining({ eventType: "issue.opened", read: false, offset: 0 }),
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => {
      expect(notificationsList).toHaveBeenLastCalledWith(
        expect.objectContaining({ eventType: "issue.opened", read: false, offset: 50 }),
      );
    });
    vi.mocked(notificationsList).mockResolvedValue({
      notifications: [],
      unreadCount: 0,
      unreadCountCapped: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(await screen.findByText("No matching notifications")).toBeInTheDocument();
  });

  it("surfaces reconnect, unauthorized, list RBAC, and stream-start errors deterministically", async () => {
    vi.mocked(notificationsStreamStart).mockRejectedValueOnce({
      code: "forbidden",
      message: "stream forbidden",
    });
    const { unmount } = render(
      <NotificationInbox connection={connection} authenticated />,
    );
    expect(await screen.findByText(/Live stream offline/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("You do not have permission");
    unmount();

    vi.mocked(notificationsList).mockRejectedValueOnce({
      code: "forbidden",
      message: "notifications:read required",
    });
    const second = render(<NotificationInbox connection={connection} authenticated />);
    expect(await screen.findByRole("alert")).toHaveTextContent("forbidden");
    expect(screen.getByRole("alert")).toHaveTextContent("permission to read notifications");
    second.unmount();

    vi.mocked(notificationsList).mockResolvedValue({
      notifications: [],
      unreadCount: 0,
      unreadCountCapped: false,
    });
    render(<NotificationInbox connection={connection} authenticated />);
    await screen.findByText("No notifications yet");
    hooks.handler?.({
      kind: "notification-stream-state",
      state: "reconnecting",
      retryInMs: 500,
      code: "stream_closed",
    } as StudioEvent);
    expect(
      await screen.findByText("Live stream reconnecting in 500 ms..."),
    ).toBeInTheDocument();
    hooks.handler?.({
      kind: "notification-stream-state",
      state: "unauthorized",
      code: "unauthorized",
    } as StudioEvent);
    expect(await screen.findByText("Live stream unauthorized")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("unauthorized");
    expect(screen.getByRole("alert")).toHaveTextContent("session is not valid");
  });

  it("shows the sign-in prompt without fetching when unauthenticated", () => {
    render(<NotificationInbox connection={connection} authenticated={false} />);
    expect(screen.getByText("Sign in to view notifications")).toBeInTheDocument();
    expect(notificationsList).not.toHaveBeenCalled();
    expect(notificationsStreamStart).not.toHaveBeenCalled();
  });
});
