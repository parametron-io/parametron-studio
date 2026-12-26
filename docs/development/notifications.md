# Notifications SSE Stream and In-App Inbox

Studio displays the authenticated recipient's PDM notifications in the desktop
**Notifications** view. PDM owns recipient filtering, visibility/RBAC,
notification rules/outbox, and read-state storage; Studio only consumes the
published endpoints and never fabricates notification rules.

## PDM contracts used

- `GET /api/v1/notifications` with optional `project_id`, `event_type`, `read`
  (true/false), `limit` (1..200), `offset`; deterministic newest-first order;
  visibility/RBAC re-checked by PDM at read time.
- `POST /api/v1/notifications/read` with either non-empty `ids` or `all: true`.
- `GET /api/v1/notifications/stream` (Server-Sent Events, `text/event-stream`):
  initial `: connected` comment, `event: notification` frames whose `data` is
  the JSON `Notification` payload, and periodic `: keepalive` comments.

## Rust/backend SSE handling

`studio-core::notifications::NotificationService` wraps `PdmClient`:

- `run_stream(cancel, options, emit)` opens the SSE stream with bearer auth from
  the secure token provider (via `PdmClient::open_notification_stream`), emits
  typed events (`Connecting`, `Connected`, `Heartbeat`, `Notification`,
  `Reconnecting`, `AuthFailed`, `Stopped`), reconnects with bounded exponential
  backoff (default 500 ms base, 30 s cap; reset after handshake), deduplicates
  notification ids across reconnects, and stops on terminal auth errors
  (401/403/missing token without reconnect storms). A 401 invokes the token
  provider's unauthorized hook so the stored credential is invalidated safely.
- `list(query)` forwards filters/pagination and returns the page plus a bounded
  unread counter (`read=false` scan limit 200; `unread_count_capped` when full).
- `mark_read(ids, all)` requires exactly one of non-empty positive sorted ids or
  `all=true`; invalid requests return `invalid_request` without network I/O.

Tauri commands/events:

- `notifications_list`, `notifications_mark_read`, `notifications_stream_start`,
  `notifications_stream_stop` (auth + managed `NotificationState`).
- `studio://event` typed events: `notification-stream-state`
  (`connecting`/`connected`/`reconnecting`/`unauthorized`/`stopped`/`offline`,
  optional `retryInMs`/`code`), `notification-received`, and
  `notification-heartbeat`.
- Starting replaces an existing stream; stopping cancels/aborts and emits
  `stopped`; logout stops the stream before emitting auth changes. Tokens and
  presigned URLs never enter event payloads, metadata, or web storage.

## Inbox UI behavior

Open **Notifications** in the Studio navigation:

- Unread counter (`+` when capped), read filter (all/unread/read), event-type
  filter, Apply filters, Mark all read, per-item Mark read, Previous/Next page
  (50 items per page).
- Each row shows event type, unread/read badge, target metadata
  (`targetType #targetId`), summary from `summaryPayload` (fallback event/target
  text), project/repo/actor ids, and created timestamp.
- Live events update the list newest-first with id deduplication; new unread
  ids increment the unread counter. Stream state shows connecting/connected/
  reconnecting delay/unauthorized/offline/stopped; heartbeats update the live
  status. On reconnect (`connected`) the list reloads to catch notifications
  missed while offline (PDM streams only notifications dispatched after
  subscription).
- Empty, loading, filtered-empty, RBAC/forbidden, unauthorized/session-expired,
  and stream-start/reconnect error states are deterministic; sign-out/unmount
  stops the stream. OS desktop notifications are out of scope.

## Verification

```bash
nix develop --command cargo test -p studio-core notifications::tests
nix develop --command cargo test --workspace
nix develop --command cargo clippy --workspace --all-targets -- -D warnings
nix develop --command pnpm --dir apps/desktop/web test
nix develop --command python3 scripts/check_repository.py
```

All default tests use a local fake PDM HTTP/SSE server and offline frontend
mocks; no live PDM server is required for CI. For manual verification run PDM
locally, sign in from the desktop app, open **Notifications**, and create/check
in work items to trigger server-side notification dispatch.
