# ADR 0012: Typed Tauri IPC Command and Event Transport Contract

- Status: Accepted
- Date: 2026-12-26

## Context

Studio's Rust backend and React/TypeScript webview share a security-sensitive
boundary. The Phase introduced many commands/events (auth, cache-backed
browsing, workspace checkout/check-in/locks, notifications/SSE, WorkItems/
attachments/PRs, CAD launch, diagnostics). Without one settled transport
contract, DTO naming, error shape, secret redaction, and event schemas would
drift across features, and the webview could accidentally receive raw tokens,
presigned URLs, or unbounded raw error details.

## Decision

- **Single contract crate (`crates/studio-ipc`):**
  - All request/response/error/event DTOs are defined in `studio-ipc`
    (UI-independent, no filesystem/network/auth dependencies) and mirrored by
    typed TypeScript wrappers under `apps/desktop/web/src/lib/`
    (`ipc.ts`, `browse.ts`, `workspace.ts`, `notifications.ts`, `workflow.ts`,
    `cad.ts`, `diagnostics.ts`). The frontend never calls raw Tauri `invoke`/
    `listen` outside these wrappers (plus test mocks).
  - Structs serialize as camelCase JSON (`#[serde(rename_all = "camelCase")]`).
    Commands accept a single `request` object argument (except explicit no-arg
    commands such as `diagnostics_entries`/`notifications_stream_stop`).
    Unknown/absent optional fields use `#[serde(default,
    skip_serializing_if = "Option::is_none")]` so older/newer optional fields
    remain compatible without inventing version negotiation.
  - Credential-free DTO rule: token values, passwords, credential JSON, and
    presigned upload/download URLs never appear in request/response/event
    structs/fields (see ADR 0002/0003/0004/0009); metadata is stripped in the
    Rust core service before mapping to IPC. Passwords/secret-bearing request
    Debug impls redact values.
  - `IpcError { code, message, details? , requestId? }` is the single error
    envelope returned by Tauri commands: `code` is a stable machine-readable
    classification, `message` is redacted Display text, optional `details`
    carries recursively sanitized structured diagnostics/conflicts/workflow
    policy data (URL/token/secret keys dropped), and optional `requestId`
    propagates PDM `X-Request-Id` correlation for diagnostics. Serialization
    omits absent optional fields; existing `IpcError::new` shape remains
    `{code,message}`.
- **Typed events (`StudioEvent` on `studio://event`):**
  - One tagged serde enum (`#[serde(tag = "kind", rename_all = "kebab-case")]`)
    contains `backend-ready`, `auth-changed`, `notification-stream-state`,
    `notification-received`, `notification-heartbeat`, and `workflow-changed`
    payloads with explicit field naming (`retryInMs`, `entityType`, `repoId`).
  - Events are typed, credential-free, bounded (toasts/diagnostics/SSE seen
    windows), and emitted only by backend tasks/commands; the frontend
    subscribes through `onStudioEvent` and branches exhaustively on `kind`.
- **Command ownership and error mapping:**
  - `apps/desktop/src-tauri/src/lib.rs` registers commands and maps core
    errors (`BrowseError`, `WorkspaceError`, `NotificationError`,
    `WorkflowError`, `CacheError`, `CadLaunchError`, `DiagnosticsError`) to
    `IpcError`, preserving stable codes/request ids/details where clean.
  - Tauri-managed states (`AuthState`, `CacheState`, `NotificationState`,
    `CadConfigState`, `DiagnosticsState`) hold backend resources; commands
    never accept raw tokens/paths outside their validated request DTOs.
- **Tests:** `studio-ipc` serde round-trip/tagging/absence-of-secret tests;
  desktop command mapping tests against fake PDM servers; frontend Vitest
  wrapper tests mocking `invoke`/`listen` and asserting exact command/request
  shapes and typed event handling.

## Consequences and boundaries

IPC remains a local desktop boundary; it does not define an HTTP API and is
not a compatibility contract for third-party clients. New features must add
typed DTOs/commands/wrappers and tests rather than ad-hoc `invoke` strings.
Future viewer/approval phases should reuse this typed envelope and
credential-free pattern, adding viewer-specific DTOs/commands without
embedding credentials or raw payloads in events.

## Related architecture

- [Architecture and Invariants](../development/architecture.md)
- [Testing Strategy](../development/testing-strategy.md)
- [ADR 0001: Tauri v2, Rust backend, React/TypeScript/Vite frontend](0001-tauri-v2-rust-react-web-frontend.md)
- [ADR 0002: Typed PDM API Client, Configuration, and Error Boundary](0002-pdm-api-client-boundary.md)
- [ADR 0010: Desktop UX Hardening, Performance Budgets, Accessibility, and Redacted Diagnostics](0010-desktop-ux-hardening-budgets-accessibility-diagnostics.md)
