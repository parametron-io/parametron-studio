# Parametron Studio

Parametron Studio is the desktop client for Parametron. It provides the local
desktop experience on top of the product API:

```text
Studio -> PDM -> Runner -> Engine -> CAD adapter
```

Studio owns desktop UI/UX, the Tauri v2 Rust application backend, local
content cache (`~/.parametron/cache/<sha256>`), notification stream/inbox
presentation, local CAD application opening, and client-side checkout flows.
PDM owns product identity/authorization, projects/repositories, storage,
locks, jobs, durable records, attachments, lifecycle, notifications, and
audit; Engine and CAD runtimes remain behind PDM and are never embedded in
Studio.

## Status

**Studio desktop foundation Phase complete** (tasks #2–#13). This repository
contains repository configuration, architecture decisions (ADR 0001–0012),
devShell, Tauri v2 application shell, Rust workspace (`studio-core`,
`studio-ipc`, `studio-desktop`), React/TypeScript/Vite web frontend, typed IPC
boundary, hermetic tests/CI, benchmarks, diagnostics, and release packaging
automation. Phase closure evidence and explicit non-blocking boundaries are
recorded in the [Phase Closure Audit](docs/development/phase-closure-audit.md).
`studio-core` provides typed PDM client configuration,
auth token boundary, request primitives, endpoint models, typed error envelope,
safe-GET retry policy, presigned transfer helpers, redacted errors, OS-secure
credential storage, and the Rust-side `AuthManager` session/API-token
lifecycle. Tauri IPC exposes credential-free `auth_*` commands/events for
login/logout/status/session validation/token issue-list-revoke; raw tokens
never enter the webview or browser storage. `ContentCache` implements the
`~/.parametron/cache/<sha256>` local cache with atomic SHA-256/size-verified
streaming downloads, per-digest concurrency locking, corruption repair,
deterministic checkout hit/miss reporting, persisted workspace pins, and
pin-aware bounded GC/retention. The repository browser UI (`BrowserWorkspace`)
provides read-only project/repository selection, virtualized/keyboard-navigable
tree and commit history lists, file metadata/preview via the local cache,
binary/truncated diff views, RBAC-aware errors, and non-secret selection
persistence; `browse_*` Tauri commands wrap the read-only `BrowseService`.
The workspace flows UI (`WorkspacePanel`) and `WorkspaceService` implement safe
local checkout (file/dependency scopes, partial read-only), server-resolved
`checkout --append`, cache-backed materialization without overwriting modified
local files, add/modify/delete change detection, presigned object uploads,
check-in with base commit + idempotent retries, and lock
heartbeat/transfer/release/expiry plus safe metadata cleanup in
`<workspace_root>/files` with atomic non-secret metadata. The notification
inbox (`NotificationInbox`) and `NotificationService` connect to PDM's
authenticated SSE stream with reconnect/backoff/heartbeat handling, dedupe live
events, list/filter/paginate recipient notifications with read-state
actions/unread counters, and surface empty/error/offline/unauthorized states.
The Work Items screen (`WorkItemsWorkspace`) and `WorkflowService` implement
WorkItem list/detail/filter views, typed field display and validation
diagnostics, comments, relations, linked paths, attachment listing/upload via
presigned targets/download via cache/metadata-only delete with quota/RBAC
feedback, and pull request review/release foundations with explicit
merge-conflict resolution and sanitized policy diagnostics. `CadLaunchService`
and the Workspace flows **Open in CAD** / **CAD settings** UI open checked-out
workspace files in configured local CAD applications using direct execution
(no shell), literal `{file}` argument vectors, safe workspace cwd, detached
launch, and a minimal environment allowlist that never forwards PDM/Studio/
Engine/cloud credentials. The UX shell adds skip-link/focus management, Alt+1–4
view shortcuts, offline banner, bounded accessible toasts, focus-visible/reduced-motion
styling, memoized virtual lists and notification filtering, documented performance
budgets with repeatable benchmark scripts/results, and a bounded redacted local
diagnostics log with panic/error capture, request correlation, and JSONL export.
Cross-platform packaging/release automation adds complete Tauri bundle
metadata/icons (Linux/macOS/Windows), deterministic `scripts/build_release.py`
staging/checksums/manifests, `scripts/smoke_release_artifact.py` packaged smoke
checks (Linux `.deb` primary verified locally/CI), and the tag/manual
`.github/workflows/release.yml` matrix uploading unsigned artifacts; signing/
notarization and auto-update distribution remain documented external integration
points. 3D/Office/PDF viewers and advanced PR approval screens are deferred to
later Studio phases per the
[Future Viewer and Approval Extension Boundaries](docs/development/future-viewers-and-approvals.md).

## Technology

- **Tauri v2** desktop shell with a **Rust** backend.
- **React + TypeScript + Vite** web frontend managed with **pnpm**.
- Rationale and security boundaries:
  [ADR 0001](docs/decisions/0001-tauri-v2-rust-react-web-frontend.md).

Rust owns OS/filesystem integration, local content-addressed cache, PDM HTTP
client/auth/token storage, notification event-stream ingestion, workflow
services, diagnostics, and local CAD application process launching. The
frontend is a typed UI layer over Tauri commands/events and never handles
long-lived credentials directly. Future 3D/Office/PDF viewers and advanced PR
approval screens build on this foundation within the extension boundaries
documented for later phases (not implemented in this Phase).

## Documentation

- [Documentation Map](docs/development/docs-map.md)
- [Architecture and Invariants](docs/development/architecture.md)
- **Current layout:** `Cargo.toml`/`Cargo.lock`, `crates/studio-core`
  (PDM client/config/error/session/cache/browse/workspace/notifications/workflow/
  CAD launch/diagnostics services), `crates/studio-ipc` (typed IPC DTOs/events),
  `apps/desktop/src-tauri` (Tauri shell/commands/states), `apps/desktop/web`
  (React/TypeScript/Vite UI), `scripts/` (repository/accessibility/benchmark/
  release checks), `docs/` (development guides + ADRs)
- [Local Development](docs/development/local-development.md)
- [Testing Strategy](docs/development/testing-strategy.md)
- [Performance Benchmarks and Diagnostics](docs/development/performance-benchmarks.md)
- [Release Packaging Guide](docs/development/release-packaging.md)
- [Phase Closure Audit](docs/development/phase-closure-audit.md)
- [Future Viewer and Approval Extension Boundaries](docs/development/future-viewers-and-approvals.md)
- [ADR 0001: Tauri v2, Rust backend, React/TypeScript/Vite frontend](docs/decisions/0001-tauri-v2-rust-react-web-frontend.md)
- [ADR 0002: Typed PDM API Client, Configuration, and Error Boundary](docs/decisions/0002-pdm-api-client-boundary.md)
- [ADR 0003: Authentication Session and OS-Secure Credential Boundary](docs/decisions/0003-authentication-session-and-credential-boundary.md)
- [ADR 0004: Local Content-Addressed Cache with Integrity and Pin-Aware GC](docs/decisions/0004-local-content-cache-integrity-and-gc.md)
- [ADR 0005: Read-Only Repository Browsing UI and Cached File Preview](docs/decisions/0005-read-only-repository-browsing-ui.md)
- [ADR 0006: Safe Local Workspace Checkout, Check-In, and Lock Lifecycle](docs/decisions/0006-workspace-checkout-checkin-and-locks.md)
- [ADR 0007: Notification SSE Stream, In-App Inbox, and Read-State UX](docs/decisions/0007-notification-sse-inbox-and-read-state.md)
- [ADR 0008: WorkItem, Attachment, and Pull-Request Workflow Foundations](docs/decisions/0008-workitem-attachment-pr-workflow-foundations.md)
- [ADR 0009: Safe Local CAD Application Opening for Workspace Files](docs/decisions/0009-safe-local-cad-application-opening.md)
- [ADR 0010: Desktop UX Hardening, Performance Budgets, Accessibility, and Redacted Diagnostics](docs/decisions/0010-desktop-ux-hardening-budgets-accessibility-diagnostics.md)
- [ADR 0011: Desktop Packaging, Release Artifacts, and Update-Distribution Boundary](docs/decisions/0011-desktop-packaging-release-artifacts-and-update-boundary.md)
- [ADR 0012: Typed Tauri IPC Command and Event Transport Contract](docs/decisions/0012-typed-tauri-ipc-and-event-transport.md)

Canonical product documentation stays in
[`parametron-docs`](https://github.com/parametron-io/parametron-docs):

- [PDM Design Manifest](https://github.com/parametron-io/parametron-docs/blob/main/docs/pdm/manifest.md)
- [System Overview](https://github.com/parametron-io/parametron-docs/blob/main/docs/architecture/system-overview.md)
- [Repository Boundaries](https://github.com/parametron-io/parametron-docs/blob/main/docs/architecture/repo-boundaries.md)

## Repository validation

```bash
nix develop --command python3 scripts/check_repository.py
nix develop --command python3 scripts/check_accessibility.py
nix develop --command pnpm --dir apps/desktop/web lint
nix develop --command pnpm --dir apps/desktop/web typecheck
nix develop --command pnpm --dir apps/desktop/web test
nix develop --command pnpm --dir apps/desktop/web build
nix develop --command cargo fmt --check
nix develop --command cargo clippy --workspace --all-targets -- -D warnings
nix develop --command cargo test --workspace
nix develop --command cargo build --workspace
nix develop --command python3 scripts/run_benchmarks.py
nix develop --command python3 scripts/build_release.py --plan --bundles deb --verify-version 0.1.0
```

Detailed commands and opt-in prerequisites live in
[Testing Strategy](docs/development/testing-strategy.md) and
[Local Development](docs/development/local-development.md).

## License

Parametron Studio is distributed under the GNU Affero General Public License
v3.0 (AGPL-3.0). See [LICENSE](LICENSE).
