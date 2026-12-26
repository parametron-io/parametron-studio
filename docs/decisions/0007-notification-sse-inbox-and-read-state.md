# ADR 0007: Notification SSE Stream, In-App Inbox, and Read-State UX

- Status: Accepted
- Date: 2026-12-26

## Context

Studio must show PDM in-app notifications promptly without duplicating PDM's
recipient filtering, visibility/RBAC checks, or notification rules. PDM exposes
`GET /api/v1/notifications` (recipient notifications, newest-first, filters and
pagination), `POST /api/v1/notifications/read` (ids or all), and
`GET /api/v1/notifications/stream` (authenticated Server-Sent Events with
`: connected` handshake, `event: notification` JSON payloads, and `: keepalive`
comments). Studio must reconnect safely on failures, handle expired/duplicate
tokens, persist read actions, and keep live/unread state consistent without
silent loss or duplicate entries.

## Decision

- **Core SSE client (`studio-core::pdm::client` + `studio-core::notifications`):**
  - `PdmClient::open_notification_stream` opens the authenticated SSE request
    with bearer auth from the injected `TokenProvider`, validates
    `text/event-stream`, uses a streaming reqwest client without a total-request
    timeout, and invokes the provider's `on_unauthorized` hook on HTTP 401.
    Error envelopes are decoded through the existing typed `PdmError` boundary
    and redacted from URLs/tokens.
  - `NotificationSseStream::next_event` incrementally parses SSE frames
    (handshake comment `Connected`, keepalive `Heartbeat`, `event: notification`
    JSON as typed `Notification`), preserving event ordering and handling
    chunk boundaries/EOF deterministically.
  - `NotificationService::run_stream` runs until cancelled via a
    `tokio::sync::watch` receiver, emits typed lifecycle events
    (`Connecting`, `Connected`, `Heartbeat`, `Notification`, `Reconnecting`,
    `AuthFailed`, `Stopped`), reconnects with bounded exponential backoff
    (default 500 ms base, 30 s cap, reset after connected handshake), dedupes
    notification ids across reconnects (bounded 2048-entry window), and stops
    reconnecting on terminal auth errors (401, 403 `forbidden`,
    `MissingAuthentication`). Clean disconnects and transport/5xx failures emit
    `Reconnecting` with the stable error code and retry delay.
  - `NotificationService::list` requests the PDM page with forwarded
    project/event-type/read/limit/offset filters, preserves server order, and
    computes the bounded unread counter via a `read=false` scan (limit 200;
    `unread_count_capped` when the scan page is full). `mark_read` requires
    exactly one of non-empty positive sorted ids or `all=true` and delegates to
    PDM; invalid combinations return `invalid_request`.
- **Typed IPC + Tauri commands/events (`studio-ipc`, `apps/desktop/src-tauri`):**
  - Added `NotificationIpc`, list/read/stream request/response DTOs (camelCase;
    summary payload and target metadata only, no secrets), and tagged
    `StudioEvent` variants `notification-stream-state`
    (`connecting`/`connected`/`reconnecting`/`unauthorized`/`stopped`/`offline`
    with optional `retryInMs`/`code`), `notification-received`, and
    `notification-heartbeat`.
  - Commands `notifications_list`, `notifications_mark_read`,
    `notifications_stream_start`, `notifications_stream_stop` use `AuthState`
    + `NotificationState`. Starting a stream replaces any prior task; stop
    cancels/aborts and emits `stopped`; logout stops the stream before emitting
    auth changes. Stream tasks emit typed events on `studio://event`; task
    errors emit `offline` with a redacted code.
- **Frontend notification inbox (`apps/desktop/web`):**
  - App navigation adds a Notifications view with `NotificationInbox`: unread
    counter (`+` when capped), read-state filter (all/unread/read), event-type
    filter, "Mark all read", per-notification "Mark read", pagination
    (50/page), loading/empty/error/offline/reconnecting/unauthorized states, and
    deterministic mapped errors for 401/403/invalid_request/transport/auth.
  - On mount the inbox loads the list (preserving filters/pagination), starts
    the SSE stream, and subscribes to typed events. `connected` refreshes the
    list (catching notifications missed while disconnected), live
    `notification-received` events are merged newest-first with id
    deduplication and unread increment only for newly seen unread ids, and
    `notification-heartbeat` updates the visible live-stream status. On unmount
    it unsubscribes and calls `notifications_stream_stop`. Unauthenticated
    state renders a sign-in prompt without network calls.
- **Tests:**
  - Hermetic Rust fake-server/SSE tests cover handshake, event ordering,
    heartbeat, reconnect/backoff, duplicate-id dedupe, 401 token invalidation
    with no reconnect, missing-token deterministic failure, non-SSE content
    rejection/reconnect, filters/pagination forwarding, unread counter/cap,
    mark-read ids/all validation, and 401/403 RBAC mapping.
  - Desktop tests cover notification list/mark-read mapping and redaction;
    IPC tests cover camelCase notification DTOs/events and absence of secrets;
    frontend Vitest tests cover wrappers, list/live merge/dedupe/unread
    updates, mark-one/all read, filters/pagination, reconnect/unauthorized/RBAC
    errors, stream start failure, unmount stop, and sign-in state. All default
    tests are hermetic/offline.

## Consequences and boundaries

PDM remains the sole owner of recipient filtering, notification rules, outbox,
visibility/RBAC, and read-state storage; Studio never fabricates rules or
queries other recipients' notifications. OS desktop notifications, webhook/SMTP
configuration, and full WorkItem/PR detail navigation remain out of scope (T8
and later tasks). Live reconnect does not replay PDM events dispatched while
disconnected; the inbox refreshes the list on reconnect to converge state.

## Related architecture

- [Architecture and Invariants](../development/architecture.md)
- [Notifications Guide](../development/notifications.md)
- [Testing Strategy](../development/testing-strategy.md)
- [ADR 0003: Authentication Session and OS-Secure Credential Boundary](0003-authentication-session-and-credential-boundary.md)
- [PDM Design Manifest](https://github.com/parametron-io/parametron-docs/blob/main/docs/pdm/manifest.md)
