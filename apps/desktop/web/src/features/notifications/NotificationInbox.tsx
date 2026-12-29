/* eslint-disable react-hooks/set-state-in-effect -- notification list/stream effects synchronize IPC and SSE events into view state. */
import { useEffect, useMemo, useRef, useState } from "react";

import { describeNotificationError, type NotificationErrorView } from "../../lib/notificationErrors";
import { reportSessionError } from "../../lib/requestStatus";
import { showToast } from "../../lib/toast";
import type { AuthConnectionRequest, NotificationStreamStateKind } from "../../lib/ipc";
import { onStudioEvent } from "../../lib/ipc";
import {
  notificationsList,
  notificationsMarkRead,
  type NotificationIpc,
} from "../../lib/notifications";
import "./notifications.css";

const PAGE_SIZE = 50;

type ReadFilter = "all" | "unread" | "read";

interface PRNotificationPresentation {
  label: string;
  number: string;
  summary: string;
}

const PR_EVENT_LABELS: Record<string, string> = {
  "pr.review_requested": "Review requested",
  "pr.changes_requested": "Changes requested",
  "pr.approved": "Approved",
  "pr.merged": "Merged",
};

function prNotificationPresentation(notification: NotificationIpc): PRNotificationPresentation | null {
  const label = PR_EVENT_LABELS[notification.eventType];
  if (!label) return null;
  let number = notification.targetId;
  const payload = notification.summaryPayload;
  if (typeof payload === "object" && payload !== null) {
    const record = payload as Record<string, unknown>;
    for (const key of ["pull_request_number", "work_item_number", "pr_number", "number"]) {
      const value = record[key];
      if (typeof value === "number" && value > 0) {
        number = String(value);
        break;
      }
    }
  }
  if (!number || number === "0") number = "?";
  let summary: string;
  switch (notification.eventType) {
    case "pr.review_requested":
      summary = `Review requested again on pull request #${number}.`;
      break;
    case "pr.changes_requested":
      summary = `Changes requested on pull request #${number}.`;
      break;
    case "pr.approved":
      summary = `Pull request #${number} was approved.`;
      break;
    case "pr.merged":
      summary = `Pull request #${number} was merged.`;
      break;
    default:
      summary = `${label} on pull request #${number}.`;
      break;
  }
  return { label, number, summary };
}

function formatSummary(notification: NotificationIpc): string {
  const prPresentation = prNotificationPresentation(notification);
  if (prPresentation) {
    return prPresentation.summary;
  }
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
  unreadCount?: number;
  unreadCountCapped?: boolean;
  streamState?: NotificationStreamStateKind;
  streamRetryInMs?: number;
  streamHeartbeatCount?: number;
  streamError?: NotificationErrorView | null;
  onUnreadCountChange?: (count: number, capped: boolean) => void;
}

export function NotificationInbox({
  connection,
  authenticated,
  unreadCount = 0,
  unreadCountCapped = false,
  streamState = "stopped",
  streamRetryInMs = undefined,
  streamHeartbeatCount = 0,
  streamError = null,
  onUnreadCountChange,
}: NotificationInboxProps) {
  const [notifications, setNotifications] = useState<NotificationIpc[]>([]);
  const onUnreadCountChangeRef = useRef(onUnreadCountChange);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<NotificationErrorView | null>(null);
  const [readFilter, setReadFilter] = useState<ReadFilter>("all");
  const [eventTypeDraft, setEventTypeDraft] = useState("");
  const [eventTypeFilter, setEventTypeFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const seenIdsRef = useRef<Set<number>>(new Set());
  const filterRef = useRef({ readFilter, eventTypeFilter });

  useEffect(() => {
    filterRef.current = { readFilter, eventTypeFilter };
  }, [readFilter, eventTypeFilter]);

  useEffect(() => {
    onUnreadCountChangeRef.current = onUnreadCountChange;
  }, [onUnreadCountChange]);

  useEffect(() => {
    if (!authenticated || !connection.baseUrl) {
      setNotifications([]);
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
        onUnreadCountChangeRef.current?.(response.unreadCount, response.unreadCountCapped);
        setLoading(false);
      })
      .catch((listError: unknown) => {
        if (!active) {
          return;
        }
        reportSessionError(listError);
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
      return;
    }
    let active = true;
    let unlisten: (() => void) | undefined;
    void onStudioEvent((event) => {
      if (!active || event.kind !== "notification-received") {
        return;
      }
      const incoming = event.notification;
      const isNew = !seenIdsRef.current.has(incoming.id);
      seenIdsRef.current.add(incoming.id);
      if (isNew && !incoming.isRead) {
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
    };
  }, [authenticated, connection]);

  const previousStreamStateRef = useRef(streamState);

  useEffect(() => {
    const previous = previousStreamStateRef.current;
    previousStreamStateRef.current = streamState;
    if (streamState === "connected" && previous !== "connected") {
      setRefreshNonce((value) => value + 1);
    }
  }, [streamState]);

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
      onUnreadCountChange?.(Math.max(0, unreadCount - 1), unreadCountCapped);
    } catch (markError: unknown) {
      reportSessionError(markError);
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
      onUnreadCountChange?.(0, false);
    } catch (markError: unknown) {
      reportSessionError(markError);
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
  const visibleError = error ?? streamError;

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
        {streamLabel(streamState, streamRetryInMs, streamHeartbeatCount)}
      </div>

      {visibleError && (
        <div className="notifications-error" role="alert">
          <strong>{visibleError.code}</strong>
          <span>{visibleError.message}</span>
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
          {visibleNotifications.map((notification) => {
            const prPresentation = prNotificationPresentation(notification);
            return (
            <li
              key={notification.id}
              className={`notifications-item${notification.isRead ? " notifications-item-read" : " notifications-item-unread"}`}
              data-event-type={notification.eventType}
            >
              <div className="notifications-item-main">
                <div className="notifications-item-head">
                  <span className="notifications-badge">
                    {prPresentation ? prPresentation.label : notification.eventType}
                  </span>
                  {!notification.isRead ? (
                    <span className="notifications-badge notifications-badge-unread">Unread</span>
                  ) : (
                    <span className="notifications-badge notifications-badge-read">Read</span>
                  )}
                  <span className="notifications-target">
                    {prPresentation
                      ? `Pull request #${prPresentation.number}`
                      : `${notification.targetType} #${notification.targetId}`}
                  </span>
                </div>
                <p className="notifications-summary">
                  {prPresentation ? prPresentation.summary : formatSummary(notification)}
                </p>
                {prPresentation ? (
                  notification.createdAt ? (
                    <p className="notifications-meta">{notification.createdAt}</p>
                  ) : null
                ) : (
                  <p className="notifications-meta">
                    project #{notification.projectId}
                    {notification.repoId !== undefined ? ` · repo #${notification.repoId}` : ""}
                    {notification.actorId !== undefined ? ` · actor #${notification.actorId}` : ""}
                    {notification.createdAt ? ` · ${notification.createdAt}` : ""}
                  </p>
                )}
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
            );
          })}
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
