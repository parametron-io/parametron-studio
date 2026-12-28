/* eslint-disable react-hooks/set-state-in-effect -- notification list/stream effects synchronize IPC and SSE events into view state. */
import { useEffect, useMemo, useRef, useState } from "react";

import { reportFrontendError } from "../../lib/diagnostics";
import { showToast } from "../../lib/toast";
import type { AuthConnectionRequest, NotificationStreamStateKind } from "../../lib/ipc";
import { onStudioEvent } from "../../lib/ipc";
import {
  notificationsList,
  notificationsMarkRead,
  notificationsStreamStart,
  notificationsStreamStop,
  type NotificationIpc,
} from "../../lib/notifications";
import "./notifications.css";

const PAGE_SIZE = 50;

type ReadFilter = "all" | "unread" | "read";

interface NotificationErrorView {
  code: string;
  message: string;
}

function describeNotificationError(error: unknown, fallback: string): NotificationErrorView {
  reportFrontendError("notifications", error);
  let code = "unknown";
  let message = error instanceof Error ? error.message : fallback;
  if (typeof error === "object" && error !== null) {
    const candidate = error as { code?: unknown; message?: unknown };
    if (typeof candidate.code === "string") {
      code = candidate.code;
    }
    if (typeof candidate.message === "string") {
      message = candidate.message;
    }
  } else if (typeof error === "string") {
    try {
      const parsed = JSON.parse(error) as { code?: unknown; message?: unknown };
      if (typeof parsed.code === "string") {
        code = parsed.code;
      }
      if (typeof parsed.message === "string") {
        message = parsed.message;
      }
    } catch {
      message = error;
    }
  }
  switch (code) {
    case "unauthorized":
    case "authentication_required":
    case "session_expired":
      message = "Your PDM session is not valid. Sign in again to resume notifications.";
      break;
    case "forbidden":
      message = "You do not have permission to read notifications for this account.";
      break;
    case "invalid_request":
      message = "The notification filter or read request is not valid.";
      break;
    case "stream_closed":
    case "transport_connect_failed":
    case "transport_timeout":
    case "transport_error":
      message = "The live notification stream is offline; Studio is reconnecting.";
      break;
    default:
      break;
  }
  return { code, message };
}

function formatSummary(notification: NotificationIpc): string {
  const payload = notification.summaryPayload;
  if (typeof payload === "object" && payload !== null) {
    const record = payload as Record<string, unknown>;
    for (const key of ["summary", "message", "title", "subject"]) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) {
        return value;
      }
    }
  }
  if (typeof payload === "string" && payload.trim()) {
    return payload;
  }
  return `${notification.eventType} on ${notification.targetType} ${notification.targetId}`;
}

function streamLabel(
  state: NotificationStreamStateKind,
  retryInMs: number | undefined,
  heartbeatCount: number,
): string {
  switch (state) {
    case "connecting":
      return "Connecting live notification stream...";
    case "connected":
      return heartbeatCount > 0
        ? `Live stream connected (heartbeat ${heartbeatCount})`
        : "Live stream connected";
    case "reconnecting":
      return retryInMs !== undefined
        ? `Live stream reconnecting in ${retryInMs} ms...`
        : "Live stream reconnecting...";
    case "unauthorized":
      return "Live stream unauthorized";
    case "offline":
      return "Live stream offline";
    default:
      return "Live stream stopped";
  }
}

export interface NotificationInboxProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  onUnreadCountChange?: (count: number, capped: boolean) => void;
}

export function NotificationInbox({
  connection,
  authenticated,
  onUnreadCountChange,
}: NotificationInboxProps) {
  const [notifications, setNotifications] = useState<NotificationIpc[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadCountCapped, setUnreadCountCapped] = useState(false);
  const onUnreadCountChangeRef = useRef(onUnreadCountChange);

  useEffect(() => {
    onUnreadCountChangeRef.current = onUnreadCountChange;
  }, [onUnreadCountChange]);

  useEffect(() => {
    onUnreadCountChangeRef.current?.(unreadCount, unreadCountCapped);
  }, [unreadCount, unreadCountCapped]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<NotificationErrorView | null>(null);
  const [readFilter, setReadFilter] = useState<ReadFilter>("all");
  const [eventTypeDraft, setEventTypeDraft] = useState("");
  const [eventTypeFilter, setEventTypeFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [streamState, setStreamState] = useState<NotificationStreamStateKind>("stopped");
  const [retryInMs, setRetryInMs] = useState<number | undefined>(undefined);
  const [heartbeatCount, setHeartbeatCount] = useState(0);
  const seenIdsRef = useRef<Set<number>>(new Set());
  const filterRef = useRef({ readFilter, eventTypeFilter });

  useEffect(() => {
    filterRef.current = { readFilter, eventTypeFilter };
  }, [readFilter, eventTypeFilter]);

  useEffect(() => {
    if (!authenticated || !connection.baseUrl) {
      setNotifications([]);
      setUnreadCount(0);
      setUnreadCountCapped(false);
      setLoading(false);
      setError(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    notificationsList({
      connection,
      eventType: eventTypeFilter || undefined,
      read: readFilter === "all" ? undefined : readFilter === "unread" ? false : true,
      limit: PAGE_SIZE,
      offset,
    })
      .then((response) => {
        if (!active) {
          return;
        }
        for (const notification of response.notifications) {
          seenIdsRef.current.add(notification.id);
        }
        setNotifications(response.notifications);
        setUnreadCount(response.unreadCount);
        setUnreadCountCapped(response.unreadCountCapped);
        setLoading(false);
      })
      .catch((listError: unknown) => {
        if (!active) {
          return;
        }
        setNotifications([]);
        setLoading(false);
        setError(describeNotificationError(listError, "Notifications could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, readFilter, eventTypeFilter, offset, refreshNonce]);

  useEffect(() => {
    if (!authenticated || !connection.baseUrl) {
      setStreamState("stopped");
      return;
    }
    let active = true;
    let unlisten: (() => void) | undefined;
    void notificationsStreamStart({ connection }).catch((startError: unknown) => {
      if (!active) {
        return;
      }
      setStreamState("offline");
      setError(
        describeNotificationError(startError, "The live notification stream could not start."),
      );
    });
    void onStudioEvent((event) => {
      if (!active) {
        return;
      }
      if (event.kind === "notification-stream-state") {
        setStreamState(event.state);
        setRetryInMs(event.retryInMs);
        if (event.state === "connected") {
          setRefreshNonce((value) => value + 1);
        }
        if (event.state === "unauthorized") {
          setError(
            describeNotificationError(
              { code: event.code ?? "unauthorized", message: "stream unauthorized" },
              "The live notification stream was unauthorized.",
            ),
          );
        }
      } else if (event.kind === "notification-heartbeat") {
        setHeartbeatCount((value) => value + 1);
      } else if (event.kind === "notification-received") {
        const incoming = event.notification;
        const isNew = !seenIdsRef.current.has(incoming.id);
        seenIdsRef.current.add(incoming.id);
        if (isNew && !incoming.isRead) {
          setUnreadCount((value) => value + 1);
          showToast(`New notification: ${formatSummary(incoming)}`, "info");
        }
        setNotifications((previous) => {
          const exists = previous.some((item) => item.id === incoming.id);
          const currentFilters = filterRef.current;
          const matchesReadFilter =
            currentFilters.readFilter === "all" ||
            (currentFilters.readFilter === "unread" && !incoming.isRead) ||
            (currentFilters.readFilter === "read" && incoming.isRead);
          const matchesEventType =
            !currentFilters.eventTypeFilter ||
            incoming.eventType === currentFilters.eventTypeFilter;
          if (!matchesReadFilter || !matchesEventType) {
            return previous;
          }
          if (exists) {
            return previous
              .map((item) => (item.id === incoming.id ? incoming : item))
              .sort((left, right) => right.id - left.id);
          }
          return [incoming, ...previous].sort((left, right) => right.id - left.id);
        });
      }
    })
      .then((stopListening) => {
        if (active) {
          unlisten = stopListening;
        } else {
          stopListening();
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (unlisten) {
        unlisten();
      }
      void notificationsStreamStop().catch(() => undefined);
    };
  }, [authenticated, connection]);

  const applyFilters = () => {
    setOffset(0);
    setEventTypeFilter(eventTypeDraft.trim());
    setRefreshNonce((value) => value + 1);
  };

  const markOneRead = async (notificationId: number) => {
    setBusyId(notificationId);
    setError(null);
    try {
      await notificationsMarkRead({ connection, ids: [notificationId] });
      setNotifications((previous) =>
        previous.map((item) =>
          item.id === notificationId ? { ...item, isRead: true } : item,
        ),
      );
      setUnreadCount((value) => Math.max(0, value - 1));
    } catch (markError: unknown) {
      setError(describeNotificationError(markError, "Notification could not be marked read."));
    } finally {
      setBusyId(null);
    }
  };

  const markAllRead = async () => {
    setMarkingAll(true);
    setError(null);
    try {
      await notificationsMarkRead({ connection, all: true });
      setNotifications((previous) =>
        previous.map((item) => ({ ...item, isRead: true })),
      );
      setUnreadCount(0);
    } catch (markError: unknown) {
      setError(describeNotificationError(markError, "Notifications could not be marked read."));
    } finally {
      setMarkingAll(false);
    }
  };

  const visibleNotifications = useMemo(
    () =>
      notifications.filter(
        (notification) =>
          (readFilter === "all" ||
            (readFilter === "unread" && !notification.isRead) ||
            (readFilter === "read" && notification.isRead)) &&
          (!eventTypeFilter || notification.eventType === eventTypeFilter),
      ),
    [notifications, readFilter, eventTypeFilter],
  );
  const hasNextPage = notifications.length >= PAGE_SIZE;
  const hasActiveFilters = readFilter !== "all" || Boolean(eventTypeFilter);

  if (!authenticated) {
    return (
      <section className="notifications-panel" aria-label="Notification inbox">
        <div className="notifications-empty" role="status">
          <h2>Sign in to view notifications</h2>
          <p>Connect to a PDM server and authenticate to receive your notification inbox.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="notifications-panel" aria-label="Notification inbox">
      <div className="notifications-toolbar">
        <div className="notifications-unread" aria-label="Unread notifications">
          <span>Unread</span>
          <strong data-testid="unread-count">
            {unreadCount}
            {unreadCountCapped ? "+" : ""}
          </strong>
        </div>
        <label className="notifications-field">
          <span>Read state</span>
          <select
            aria-label="Read filter"
            value={readFilter}
            onChange={(event) => {
              setReadFilter(event.target.value as ReadFilter);
              setOffset(0);
            }}
          >
            <option value="all">All</option>
            <option value="unread">Unread</option>
            <option value="read">Read</option>
          </select>
        </label>
        <label className="notifications-field">
          <span>Event type</span>
          <input
            aria-label="Event type filter"
            value={eventTypeDraft}
            onChange={(event) => setEventTypeDraft(event.target.value)}
            placeholder="issue.opened"
          />
        </label>
        <button
          type="button"
          className="notifications-button notifications-button-secondary"
          onClick={applyFilters}
        >
          Apply filters
        </button>
        <button
          type="button"
          className="notifications-button"
          disabled={markingAll || unreadCount === 0}
          onClick={() => void markAllRead()}
        >
          Mark all read
        </button>
      </div>

      <div
        className={`notifications-stream notifications-stream-${streamState}`}
        role="status"
        aria-label="Notification stream status"
      >
        {streamLabel(streamState, retryInMs, heartbeatCount)}
      </div>

      {error && (
        <div className="notifications-error" role="alert">
          <strong>{error.code}</strong>
          <span>{error.message}</span>
        </div>
      )}

      {loading && (
        <p className="notifications-status" role="status">
          Loading notifications...
        </p>
      )}

      {!loading && !error && visibleNotifications.length === 0 && (
        <div className="notifications-empty" role="status">
          <h2>{hasActiveFilters ? "No matching notifications" : "No notifications yet"}</h2>
          <p>
            {hasActiveFilters
              ? "Try clearing the read-state or event-type filters."
              : "PDM will deliver recipient notifications here as they are dispatched."}
          </p>
        </div>
      )}

      {visibleNotifications.length > 0 && (
        <ul className="notifications-list" aria-label="Notification list">
          {visibleNotifications.map((notification) => (
            <li
              key={notification.id}
              className={`notifications-item${notification.isRead ? " notifications-item-read" : " notifications-item-unread"}`}
            >
              <div className="notifications-item-main">
                <div className="notifications-item-head">
                  <span className="notifications-badge">{notification.eventType}</span>
                  {!notification.isRead ? (
                    <span className="notifications-badge notifications-badge-unread">Unread</span>
                  ) : (
                    <span className="notifications-badge notifications-badge-read">Read</span>
                  )}
                  <span className="notifications-target">
                    {notification.targetType} #{notification.targetId}
                  </span>
                </div>
                <p className="notifications-summary">{formatSummary(notification)}</p>
                <p className="notifications-meta">
                  project #{notification.projectId}
                  {notification.repoId !== undefined ? ` · repo #${notification.repoId}` : ""}
                  {notification.actorId !== undefined ? ` · actor #${notification.actorId}` : ""}
                  {notification.createdAt ? ` · ${notification.createdAt}` : ""}
                </p>
              </div>
              {!notification.isRead && (
                <button
                  type="button"
                  className="notifications-button notifications-button-secondary"
                  disabled={busyId === notification.id}
                  onClick={() => void markOneRead(notification.id)}
                >
                  Mark read
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="notifications-pagination" aria-label="Notification pagination">
        <button
          type="button"
          className="notifications-button notifications-button-secondary"
          disabled={loading || offset === 0}
          onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
        >
          Previous page
        </button>
        <span>Page offset {offset}</span>
        <button
          type="button"
          className="notifications-button notifications-button-secondary"
          disabled={loading || !hasNextPage}
          onClick={() => setOffset(offset + PAGE_SIZE)}
        >
          Next page
        </button>
      </div>
    </section>
  );
}

export default NotificationInbox;
