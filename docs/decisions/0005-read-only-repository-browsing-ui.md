# ADR 0005: Read-Only Repository Browsing UI and Cached File Preview

- Status: Accepted. The storage of the selection is replaced by
  [ADR 0027](0027-remembered-state-in-state-json.md).
- Date: 2026-12-26

## Context

Studio needs its first real workspace UI: project/repository selection,
read-only tree/file metadata, file preview/download backed by the local content
cache, commit history/change lists, and text/binary-aware diff views using PDM
browsing endpoints. The UI must stay read-only (no locks/ref mutation/audit),
surface visibility/RBAC errors safely, handle large lists/trees, preserve
non-secret desktop selection state, and never expose raw credentials or
presigned URLs to the webview.

## Decision

- **Core browsing facade (`studio-core::browse::BrowseService`):**
  - Wraps `PdmClient` + `ContentCache`; exposes only read-only endpoints:
    projects/repositories (deterministic slug sorting), tree, file metadata,
    file content, commits, commit, commit changes, commit diff, and compare.
  - Pagination/limit/offset and path/branch/commit query forwarding stay owned by
    the PDM API contract; tree entries are defensively path-sorted.
  - `file_content` fetches metadata + a fresh presigned download target, calls
    `ContentCache::ensure_downloaded` (streaming SHA-256/size-verified cache),
    and returns a bounded UTF-8 preview only for non-binary files within
    `DEFAULT_PREVIEW_MAX_BYTES` (256 KiB); binary and too-large files still
    populate cache safely and report `binary`/`text_truncated` markers.
  - Presigned URLs are stripped from returned `RepoFileMetadata`
    (`download_url`/`download_expires_at` cleared) and never appear in IPC DTOs,
    Debug output, or frontend state. Stable PDM/cache error codes are preserved
    via `BrowseError`.
- **Typed IPC (`studio-ipc`, `apps/desktop/src-tauri/src/lib.rs`):**
  - Added camelCase DTOs/requests for browse projects/repositories/tree/file
    metadata/content/commits/commit/changes/commit diff/compare, and typed
    `browse_*` Tauri commands using `AuthState` + managed `CacheState` (default
    canonical cache root; fail-closed `cache_unavailable` if unavailable).
  - Commands are strictly read-only: no lock/ref mutation commands and no audit
    emission. Auth/PDM 401/403/404/path errors map to stable `IpcError` codes.
- **Frontend (`apps/desktop/web`):**
  - `App.tsx` adds a compact non-secret PDM connection/account bar (URL +
    explicit insecure-HTTP opt-in saved in localStorage, login/logout through
    existing credential-free auth IPC, auth events refresh status) and renders
    the repository browser as the primary workspace.
  - `lib/browse.ts` mirrors typed browse IPC wrappers; `features/browser/BrowserWorkspace.tsx`
    provides project/repository selectors (deterministic backend order, include
    archived), Files/History tabs, read-only file metadata + on-demand cached
    text/binary content preview, commit history/change/diff panels with binary
    badge/summary and truncation notices, loading/empty/error states, and
    server-page navigation for trees (100/page) and commits (50/page).
  - `components/VirtualList.tsx` implements fixed-row windowed virtualization
    with listbox/option accessibility and keyboard navigation
    (ArrowUp/Down/Home/End/PageUp/PageDown/Enter/Space).
  - Non-secret selection state (`projectSlug`, `repoSlug`, `branch`, mode,
    `treePath`, `selectedFile`, `commitSha`) persists in localStorage; tokens
    and passwords never do. Connection/auth errors and browse errors are mapped
    to safe user-facing messages (RBAC/404/invalid path/session).
- **Tests:**
  - Rust core fake-PDM integration tests cover deterministic project/repo
    sorting, pagination query forwarding, tree sorting, binary/truncated diff
    markers, cache hit/miss/content/binary/truncated file preview, presigned URL
    redaction, and 400 invalid_path / 401 / 403 / 404 error code preservation.
  - Desktop tests cover login + browse project/tree mapping and 403 error
    mapping with managed cache; IPC tests cover camelCase DTOs and absence of
    download URLs/signatures.
  - Frontend Vitest tests cover virtualization/keyboard navigation, typed browse
    wrappers, file metadata/preview/binary/truncation/cache states, history
    binary/truncated diff views and commit pagination, tree pagination/keyboard
    selection, selection persistence, RBAC/invalid-path/empty/sign-in states,
    and App connection/login/logout/auth error behavior.

## Consequences and boundaries

Browsing remains read-only; checkout/check-in writes, edit flows, notifications
center, WorkItems/PR screens, and 3D/Office/PDF document viewers remain out of
scope. Checkout flows will reuse `BrowseService`/cache APIs and UI primitives.
Detailed tree/diff rendering budgets and platform-scale benchmarks remain T10;
the current fixtures prove virtualization behavior and 2 MiB cache streaming.

## Related architecture

- [Architecture and Invariants](../development/architecture.md)
- [Local Development](../development/local-development.md)
- [Testing Strategy](../development/testing-strategy.md)
- [ADR 0003: Authentication Session and OS-Secure Credential Boundary](0003-authentication-session-and-credential-boundary.md)
- [ADR 0004: Local Content-Addressed Cache with Integrity and Pin-Aware GC](0004-local-content-cache-integrity-and-gc.md)
