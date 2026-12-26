# Future Viewer and Approval Extension Boundaries

This document records the handoff boundary from the completed Studio foundation
Phase to later Studio phases covering 3D viewers, `.xlsx`/`.docx`/`.pdf`
document viewers, advanced PR approval/reviewer UX, and release
distribution/signing hardening. **None of these features are implemented in the
foundation Phase; this is a boundary and non-claim statement, not a roadmap
commitment.**

## Foundation surfaces available to extend

- Typed IPC contract (`studio-ipc`, ADR 0012): request/response/error/event
  DTOs, camelCase JSON, optional sanitized `IpcError.details`/`requestId`,
  `studio://event` tagged events, typed frontend wrappers under `src/lib/`.
- Rust backend services: `PdmClient` (typed PDM API + presigned helpers),
  `AuthManager`/OS credential store, `ContentCache` (SHA-256 verified
  content-addressed local cache), `BrowseService`, `WorkspaceService`,
  `NotificationService`/SSE, `WorkflowService`, `CadLaunchService`,
  `DiagnosticsLog`.
- Frontend shell (`App.tsx`): semantic navigation, `Alt+1..4` shortcuts, skip
  link/focus management, bounded `ToastHost`, loading/empty/error/offline
  states, memoized `VirtualList`, error boundaries via `role="alert"`,
  accessible contrast/focus (`scripts/check_accessibility.py`).
- Packaging/release boundary (ADR 0011): unsigned artifacts, manifest/checksum
  staging, no auto-updater.

## Viewer extension boundary (future 3D / Office / PDF)

- Add viewers behind an isolated viewer host boundary (separate frontend
  feature module and, where needed, a dedicated Rust command/DTO set in
  `studio-ipc`/backend). Do not couple viewer rendering to PDM/Engine/CAD
  business logic or embed FreeCAD/Office binaries in Studio.
- Render from cache-verified bytes or a validated local file path obtained
  through backend commands; viewers must not receive bearer tokens, presigned
  URLs, or raw credential material. Presigned URLs remain Rust-only and expire.
- Large/corrupt/unsupported documents must fail closed with deterministic
  `IpcError` codes and no silent raw-content logging; diagnostics capture only
  classified metadata (ADR 0010). Viewer-heavy work must keep startup/interaction
  bounds within documented budgets or record new measured budgets.
- Prefer lazy-loaded per-viewer bundles/feature code so 3D/Office/PDF libraries
  do not inflate the base shell startup unless measured and budgeted.
- Add hermetic fake-file fixtures and frontend/Rust tests; real document/CAD
  rendering smoke remains explicit opt-in. No new credentials or PDM policy
  logic belong in viewers.

## Advanced PR approval/reviewer UX boundary (future)

- Build on existing `WorkflowService`/`workflows` DTOs/commands (`get_pull_request`,
  reviews, `release_pull_request` with explicit `source`/`target` resolution,
  `workflow-changed` events, sanitized `details` for `merge_conflict`/
  `approval_required`/`workflow_guard_failed`). Do not reimplement PDM policy,
  workflow guard evaluation, approval permissions, or merge semantics in the
  client.
- Rich inline diff review comments/threads, reviewer assignment UX, and
  multi-step approval/merge flows require PDM contract support first; if API
  gaps exist, open/coordinate the contract change in `parametron-pdm` and
  `parametron-docs` rather than patching sibling repositories here.
- Keep credential-free IPC and bounded render lists (virtualization/memoized
  rows); emit typed events for state refresh and preserve deterministic
  stale-base/lock/conflict/policy error presentation.

## Release distribution/signing hardening (future)

- Auto-updates are not enabled (`createUpdaterArtifacts: false`, manifest
  `updater.enabled: false`). Any updater requires an explicit ADR covering
  signing-key custody, manifest hosting, rollback, and verification.
- macOS Developer ID + notarization, Windows Authenticode, Linux package signing
  certificates, hosted update servers, and app-store distribution are external
  integration points; secrets never belong in the repository. See
  [Release Packaging Guide](release-packaging.md).
- Packaged GUI startup/memory benchmarks require a display/Xvfb or platform
  runner; the current headless deviation is recorded in
  [Performance Benchmarks](performance-benchmarks.md).

## Non-claims for the foundation Phase

- No in-app 3D/Office/PDF viewer exists; CAD files open via external configured
  local CAD applications only (ADR 0009).
- No advanced PR approval/merge UI beyond baseline review submission and
  explicit-resolution release exists.
- No automatic updates, signed/notarized artifacts, hosted update infrastructure,
  or app-store distribution exists.
- Opt-in real PDM integration tests require a live instance/credentials and are
  not part of the hermetic default suite; see
  [Phase Closure Audit](phase-closure-audit.md).
