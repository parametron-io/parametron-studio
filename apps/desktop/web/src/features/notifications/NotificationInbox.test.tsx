import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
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
}));

import type { StudioEvent } from "../../lib/ipc";
import {
  notificationsList,
  notificationsMarkRead,
  type NotificationIpc,
} from "../../lib/notifications";
import type { ErrorView } from "../../lib/errors";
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

function InboxHarness({
  initialUnread = 0,
  initialCapped = false,
  streamState = "connecting",
  streamRetryInMs,
  streamHeartbeatCount = 0,
  streamError = null,
}: {
  initialUnread?: number;
  initialCapped?: boolean;
  streamState?: "connecting" | "connected" | "reconnecting" | "unauthorized" | "stopped" | "offline";
  streamRetryInMs?: number;
  streamHeartbeatCount?: number;
  streamError?: ErrorView | null;
}) {
  const [unreadCount, setUnreadCount] = useState(initialUnread);
  const [unreadCountCapped, setUnreadCountCapped] = useState(initialCapped);
  return (
    <NotificationInbox
      connection={connection}
      authenticated
      unreadCount={unreadCount}
      unreadCountCapped={unreadCountCapped}
      streamState={streamState}
      streamRetryInMs={streamRetryInMs}
      streamHeartbeatCount={streamHeartbeatCount}
      streamError={streamError}
      onUnreadCountChange={(count, capped) => {
        setUnreadCount(count);
        setUnreadCountCapped(capped);
      }}
    />
  );
}

describe("NotificationInbox filters, read-state and shared stream UX", () => {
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
    vi.mocked(notificationsMarkRead).mockResolvedValue({ updated: 1 });
  });

  it("loads notifications, uses controlled unread counter, and merges live events without double counting", async () => {
    const { rerender, unmount } = render(<InboxHarness streamState="connecting" />);
    expect(await screen.findByText("Issue #2 updated")).toBeInTheDocument();
    expect(screen.getByText("Comment on issue #1")).toBeInTheDocument();
    expect(screen.getByText("issue.opened")).toBeInTheDocument();
    expect(screen.getByText("work_item #2")).toBeInTheDocument();
    expect(screen.getByTestId("unread-count")).toHaveTextContent("1");
    expect(screen.getByText("Connecting live notification stream...")).toBeInTheDocument();

    rerender(<InboxHarness streamState="connected" />);
    expect(await screen.findByText("Live stream connected")).toBeInTheDocument();
    await waitFor(() => expect(notificationsList).toHaveBeenCalledTimes(2));
    rerender(<InboxHarness streamState="connected" streamHeartbeatCount={1} />);
    expect(
      await screen.findByText("Live stream connected (heartbeat 1)"),
    ).toBeInTheDocument();

    hooks.handler?.({
      kind: "notification-received",
      notification: notification(3, "checkin.committed", false, "New check-in"),
    } as StudioEvent);
    expect(await screen.findByText("New check-in")).toBeInTheDocument();
    expect(screen.getByTestId("unread-count")).toHaveTextContent("1");
    hooks.handler?.({
      kind: "notification-received",
      notification: notification(3, "checkin.committed", false, "New check-in"),
    } as StudioEvent);
    expect(screen.getAllByText("New check-in")).toHaveLength(1);
    expect(screen.getByTestId("unread-count")).toHaveTextContent("1");

    unmount();
  });

  it("shows the already-connected stream state immediately when opened", async () => {
    render(<InboxHarness streamState="connected" streamHeartbeatCount={2} />);
    expect(await screen.findByText("Issue #2 updated")).toBeInTheDocument();
    expect(screen.getByText("Live stream connected (heartbeat 2)")).toBeInTheDocument();
    expect(screen.queryByText("Connecting live notification stream...")).not.toBeInTheDocument();
  });

  it("marks one/all notifications read and updates unread state through the callback", async () => {
    const { rerender } = render(<InboxHarness />);
    const summary = await screen.findByText("Issue #2 updated");
    await waitFor(() => {
      expect(screen.getByTestId("unread-count")).toHaveTextContent("1");
    });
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
    rerender(<InboxHarness streamState="connected" />);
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
    render(<InboxHarness />);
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

  it("surfaces shared stream errors, reconnect, unauthorized, and list RBAC deterministically", async () => {
    const first = render(
      <InboxHarness
        streamError={{
          code: "forbidden",
          title: "New notifications do not arrive now",
          message: "You do not have permission.",
          details: "forbidden",
        }}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "New notifications do not arrive nowYou do not have permission.",
    );
    first.unmount();

    vi.mocked(notificationsList).mockRejectedValueOnce({
      code: "forbidden",
      message: "notifications:read required",
    });
    const second = render(<InboxHarness />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The notifications could not be loadedYou do not have permission to read",
    );
    second.unmount();

    vi.mocked(notificationsList).mockResolvedValue({
      notifications: [],
      unreadCount: 0,
      unreadCountCapped: false,
    });
    const reconnect = render(<InboxHarness streamState="reconnecting" streamRetryInMs={500} />);
    await screen.findByText("No notifications yet");
    expect(
      await screen.findByText("Live stream reconnecting in 500 ms..."),
    ).toBeInTheDocument();
    reconnect.rerender(
      <InboxHarness
        streamState="unauthorized"
        streamError={{
          code: "unauthorized",
          title: "New notifications do not arrive now",
          message: "Your PDM session is not valid. Sign in again to get notifications.",
          details: "unauthorized",
        }}
      />,
    );
    expect(await screen.findByText("Live stream unauthorized")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("session is not valid");
  });

  it("shows the sign-in prompt without fetching when unauthenticated", () => {
    render(<NotificationInbox connection={connection} authenticated={false} />);
    expect(screen.getByText("Sign in to view notifications")).toBeInTheDocument();
    expect(notificationsList).not.toHaveBeenCalled();
  });
  it("presents the four Step 5 PR notification events with human labels and summaries", async () => {
    vi.mocked(notificationsList).mockResolvedValue({
      notifications: [
        { ...notification(14, "pr.merged", false, "merged PR #45 into main"), targetId: "45", summaryPayload: { summary: "merged PR #45 into main", pull_request_number: 45 } },
        { ...notification(13, "pr.approved", false, "approved PR #44"), targetId: "44", summaryPayload: { summary: "approved PR #44", pull_request_number: 44 } },
        { ...notification(12, "pr.changes_requested", false, "requested changes on PR #43"), targetId: "43", summaryPayload: { summary: "requested changes on PR #43", pull_request_number: 43 } },
        { ...notification(11, "pr.review_requested", false, "requested review again for PR #42"), targetId: "42", summaryPayload: { summary: "requested review again for PR #42", pull_request_number: 42 } },
      ],
      unreadCount: 4,
      unreadCountCapped: false,
    });
    render(<InboxHarness />);
    expect(await screen.findByText("Review requested")).toBeInTheDocument();
    expect(screen.getByText("Changes requested")).toBeInTheDocument();
    expect(screen.getByText("Approved")).toBeInTheDocument();
    expect(screen.getByText("Merged")).toBeInTheDocument();
    expect(screen.getByText("Review requested again on pull request #42.")).toBeInTheDocument();
    expect(screen.getByText("Changes requested on pull request #43.")).toBeInTheDocument();
    expect(screen.getByText("Pull request #44 was approved.")).toBeInTheDocument();
    expect(screen.getByText("Pull request #45 was merged.")).toBeInTheDocument();
    expect(screen.getAllByText("Pull request #42").length).toBeGreaterThan(0);
    expect(screen.queryByText("pr.review_requested")).not.toBeInTheDocument();
    expect(screen.queryByText("pr.changes_requested")).not.toBeInTheDocument();
    expect(screen.queryByText(/work_item #/)).not.toBeInTheDocument();
    expect(screen.queryByText(/project #1/)).not.toBeInTheDocument();
    expect(screen.queryByText(/repo #7/)).not.toBeInTheDocument();
    expect(screen.queryByText(/actor #2/)).not.toBeInTheDocument();
  });

});
