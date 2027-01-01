# Architecture and Invariants

This page collects repository-local implementation invariants for
`parametron-studio`. Product-level architecture and cross-repository ownership
live in `parametron-docs` ([PDM Design Manifest](https://github.com/parametron-io/parametron-docs/blob/main/docs/pdm/manifest.md),
[System Overview](https://github.com/parametron-io/parametron-docs/blob/main/docs/architecture/system-overview.md),
[Repository Boundaries](https://github.com/parametron-io/parametron-docs/blob/main/docs/architecture/repo-boundaries.md)).

## Boundary invariants

- **Product flow:** `Studio -> PDM -> Runner -> Engine -> CAD adapter`.
  Studio is a desktop HTTP/SSE client of PDM; it never invokes Engine or
  FreeCAD directly for engineering execution, never reads/writes PDM's bare
  Git/object store directly, and never embeds PDM server logic.
- **PDM contract ownership:** PDM owns auth/session/API tokens, RBAC and
  visibility, locks, checkout/check-in/`checkout --append`, jobs/records,
  attachments/quota, lifecycle/retention, notifications, and audit. Studio
  consumes the published PDM HTTP API and stable error envelope; do not
  recreate policy or authorization logic client-side.
- **Rust/web split:** the Rust backend owns OS/filesystem access, local cache,
  HTTP/SSE communication, credential storage, and process launching; the
  React/TypeScript frontend communicates through typed Tauri commands/events.
  Long-lived bearer tokens and secret material never enter browser storage,
  DOM state, telemetry, or logs.
- **Local content cache:** `~/.parametron/cache/<sha256>` is content-addressed,
  immutable-once-written, atomic (same-filesystem temp+fsync+rename), verified
  by SHA-256 and size before use/promotion, per-digest concurrency-safe
  (`ContentCache`), and reclaimable without deleting pinned files or files
  that a running action needs. `ensure_downloaded` streams presigned chunks
  directly to a temp file
  while hashing (no whole-object buffer), repairs corrupt entries, and reports
  `{hit, repaired_corrupt, bytes_downloaded}`; `present_digests` reports the
  verified cached SHA list for checkout flows. Pins persist in
  `.parametron-cache-pins.json`; GC runs in the background at start and after a
  checkout, and removes stale temp files and the entries that were not used for
  the longest time to meet the size limit. See
  [ADR 0004](../decisions/0004-local-content-cache-integrity-and-gc.md).
- **Workspace safety:** checkout/check-in operates on explicit absolute local
  working folders (`<root>/files` + atomic `.parametron-workspace.json`
  metadata), tracked separately from cache with overlap/symlink/path-traversal
  rejection. Checkout and server-resolved `checkout --append` materialize
  cache-verified files without overwriting existing modified local files;
  change detection rejects read-only path edits; presigned uploads verify
  local/target SHA-256 and omit bearer auth; check-in carries
  `base_commit_sha` + persisted idempotency retry identity; lock
  heartbeat/transfer/release/expiry and safe metadata cleanup are supported.
  Stale-base, lock-conflict, read-only/partial, expired-lease, and no-change
  states surface deterministic PDM/workspace errors, and metadata never stores
  presigned URLs or raw credentials. See
  [ADR 0006](../decisions/0006-workspace-checkout-checkin-and-locks.md) and
  [Workspace Flows](workspace-flows.md).
- **Desktop UX, performance budgets, and diagnostics:** Brand/shell foundation
  uses tokenized dark/light themes from `styles/tokens.css` (System default,
  Dark, Light; persisted preference pre-applied by `public/theme-init.js` in `index.html` head before CSS/module scripts), bundled Space Grotesk/Space Mono fonts
  with OFL licences and the copied brand mark, a single typed English catalogue
  (`ui/catalogue.ts`), and shared accessible `Button`/`Input`/`Dialog`/
  `EmptyState`/`ErrorMessage` primitives. The top-bar shell provides a
  Projects / project / repository breadcrumb, back button + keyboard/mouse/
  `popstate` history navigation, reserved search slot, PDM connection status
  (checking/connected/offline/signed out/session expired/server problem),
  notifications unread badge, Settings
  (connection/work folder/FreeCAD/diagnostics), and profile Dialog (user, theme, sign out).
  ProjectsPage lists visible projects with name/visibility and name filter,
  explicit loading/"No projects yet"/error/offline states, and a New project Dialog using
  the typed `create_project` command; see ADR 0016.
  ProjectPage lists non-config, non-archived repositories with identifier,
  visibility, and default branch, adds New repository through the typed
  `create_repository` command, and BrowserWorkspace shows a clear no-commits
  empty state for new repositories; see ADR 0017.
  WorkspacePanel checks out whole repositories into
  `<workspaceFolder>/<project>/<repo>` via the typed repo-scope command,
  maintains the local Working on list (`state.json`, ADR 0027), shows active lock holders/expiry,
  renews locks in the background, pauses server actions offline, and returns
  files to read-only after repo-scope check-in/release; see ADR 0018.
  Workspace change detection uses a centralized CAD-backup ignore helper
  (`.FCBak`, numbered FreeCAD backups, `*~`, metadata/temp), the check-in
  dialog normalizes optional messages (tabs -> four spaces, max 4096
  characters) to match PDM #103, and failed PDM intents rotate the pending key
  automatically without manual input; see ADR 0019.
  The Working files action is **Open in FreeCAD**, using the configured
  per-platform FreeCAD command through the existing safe CAD launch boundary
  (extension mapping first, FreeCAD fallback for other tracked files), while
  WorkspacePanel auto-refreshes local changes on focus/visibility and every
  two seconds; see ADR 0020.
  PullRequestsTab provides PR list, New pull request dialog, PDM-computed
  `mergeability.blockers` checklist, and changed-files diff from PDM #109/#110;
  binary CAD files show only **Open in FreeCAD** with no 3D comparison or
  Studio-side policy computation; see ADR 0021.
  PR detail wires Approve, Request changes, Comment, Ask to review again, and
  Merge into main through PDM review/request-review/release endpoints, asks
  explicitly which source/target version stays on conflicts, shows direct Merge
  when PDM approval blocker data requires 0 approvals, and applies single-flight,
  offline, session/user/server guards; see ADR 0022.
  The project view adds a minimal Workflows tab exposing only Who reviews,
  Approvals needed (0-3), and Ask again after a new check-in; saving sends the
  typed PDM approval-settings PUT, which opens/updates a `.parametron` settings
  PR and Studio displays the PR number/state/branch summary without reading or
  writing YAML; see ADR 0023.
  The project view adds a Teams tab for creating/selecting users and
  assigning/removing members in existing teams through PDM's typed user and
  membership APIs (no new-team or RBAC editing UI), and NotificationInbox
  presents the four Step 5 PR events with human labels/summaries without raw
  technical ID stacks; see ADR 0024.
  Bundle icons are generated from the repository Parametron mark on a dark
  Brand Guide background; App exposes typed `studio_version`/`pdm_health`
  commands, shows a non-blocking version mismatch banner and Settings
  Versions card with stale-response guards; see ADR 0025.
  Existing browser, workspace, and work-item/PR features live as scoped tabs in
  `RepositoryPage` without repeating project/repository selectors. The shell provides
  semantic navigation with `aria-current`, back keyboard/mouse history, skip
  link, view-change focus management, online/offline status banner, bounded
  `aria-live` toast region, `:focus-visible` outlines, reduced-motion handling,
  and WCAG AA contrast checked for both themes from the real tokens. Large lists use memoized `VirtualList`;
  notification filtering is memoized; SSE seen ids, toasts, and diagnostics are
  bounded; previews are size-capped. `scripts/run_benchmarks.py` enforces
  documented headless Rust/frontend budgets (see
  [Performance Benchmarks](performance-benchmarks.md)). `DiagnosticsLog`
  stores a bounded redacted ring buffer (classified code/component/message,
  PDM request correlation; no tokens/secrets/presigned URLs/raw payloads),
  captures Rust panic locations without payloads, and exports redacted JSONL
  atomically; frontend error reporting sends only classified metadata. See
  [ADR 0010](../decisions/0010-desktop-ux-hardening-budgets-accessibility-diagnostics.md).
- **Packaging and release boundary:** Tauri bundle metadata/icons cover
  Linux/macOS/Windows; the Linux primary `.deb` is built/smoke-verified by
  `scripts/build_release.py` and CI, while macOS/Windows bundles are configured
  on native unsigned release matrix runners. Release staging uses normalized
  names, `SHA256SUMS`, sorted manifests, version/tag validation, and artifact
  smoke checks (metadata/version/arch/desktop entry/icon/ELF payload; no secrets).
  Release workflow runs tests, builds bundles, and uploads artifacts with no
  signing secrets; local/CI artifacts are unsigned non-claims. Automatic updates
  are not enabled (`createUpdaterArtifacts: false`, `updater.enabled: false`):
  distribution is manual OS-package updates; hosted update servers, paid
  code-signing/notarization, and app stores are documented integration points
  requiring a future ADR. See
  [ADR 0011](../decisions/0011-desktop-packaging-release-artifacts-and-update-boundary.md)
  and [Release Packaging Guide](release-packaging.md).
- **Notifications and SSE:** PDM owns notification rules/outbox, recipient
  filtering, visibility/RBAC, and read-state storage; Studio never fabricates
  notification rules or queries other recipients. `NotificationService` streams
  `GET /api/v1/notifications/stream` with bearer auth from the secure token
  provider, reconnects with bounded backoff, dedupes notification ids, stops on
  terminal auth errors (401 invalidates credentials), and emits typed
  `studio://event` stream-state/notification/heartbeat events. Inbox commands
  forward filters/pagination to `/api/v1/notifications`, persist read actions
  through `/notifications/read`, and compute a bounded unread counter. No
  tokens or presigned URLs enter events, metadata, or web storage. See
  [ADR 0007](../decisions/0007-notification-sse-inbox-and-read-state.md) and
  [Notifications Guide](notifications.md).
- **WorkItems, attachments, and pull requests:** PDM owns WorkItem/PR policy,
  typed field metadata, workflow rules, RBAC, attachment quota/limits, and
  merge semantics. `WorkflowService` wraps list/detail/filter/create/patch,
  comments, relations, linked paths, attachment upload (local validation +
  presigned target PUT without bearer + metadata create), cached download,
  metadata-only delete, and PR review/release flows. Returned WorkItem/
  attachment metadata strips presigned URLs; `IpcError.details` carries
  recursively redacted field diagnostics, merge conflicts, and policy guard
  details. Merge conflicts require explicit source/target resolution retries.
  Mutations emit typed `workflow-changed` events. See
  [ADR 0008](../decisions/0008-workitem-attachment-pr-workflow-foundations.md)
  and [Work Items and Pull Requests Guide](work-items-and-pull-requests.md).
- **CAD application opening:** `CadLaunchService` opens only tracked,
  locally checked-out workspace files using non-secret
  `~/.parametron/studio/settings.toml` extension/OS command mappings. Launch
  uses direct `Command` (no shell), literal `{file}` argument vectors, cwd set
  to canonical workspace `files/`, null stdio, detached process flags, and a
  strict minimal environment allowlist that excludes PDM/Studio/Engine/cloud
  credentials. Relative/non-executable/missing commands, untracked/missing
  files, and invalid configs return stable deterministic codes; CAD-native
  mutation and embedded runtimes stay out of scope. See
  [ADR 0009](../decisions/0009-safe-local-cad-application-opening.md) and
  [CAD Application Launch Guide](cad-application-launch.md).
- **PDM API client boundary:** all PDM HTTP calls route through
  `studio_core::pdm::PdmClient` using validated configuration
  (`PdmClientConfig`: HTTPS by default, explicit `allow_insecure_http` for
  local development, path/query/credential validation, timeouts, User-Agent,
  bounded safe-GET retries). Bearer tokens come only from an injectable
  `TokenProvider`/`SecretString`; missing auth fails deterministically.
  Mutating requests never auto-retry. Presigned PUT/GET helpers never attach
  bearer auth and never expose raw URLs/query strings. PDM error envelopes
  decode to typed `PdmError` code/status/details/request-id with recursive
  detail and message redaction; PDM authorization/policy/workflow rules remain
  server-owned. See
  [ADR 0002](../decisions/0002-pdm-api-client-boundary.md).
- **Authentication/session and credential boundary:** `AuthManager` is the
  Rust-side session authority. Credentials are stored through the
  `CredentialStore` trait (`OsKeychainCredentialStore` for production OS
  keychain/Secret Service/Credential Manager; `InMemoryCredentialStore` only
  for tests), keyed per PDM base URL. If the OS store is unavailable Studio
  fails closed with `credential_store_unavailable` and never falls back to
  plaintext files/web storage. Session expiry is checked locally from RFC3339
  `expires_at`; HTTP 401 triggers token-provider invalidation that clears both
  memory and secure storage. Bootstrap `pdp_boot_*` tokens are rejected and
  never persisted or accepted as Studio sessions. API token raw values never
  cross Tauri IPC: issue may persist the token as the active credential or drop
  it; list/revoke return metadata only. Tauri `auth_*` commands return
  credential-free statuses and emit `studio://event` `auth-changed` events.
  See [ADR 0003](../decisions/0003-authentication-session-and-credential-boundary.md).
- **Read-only repository browsing:** `BrowseService` wraps `PdmClient` +
  `ContentCache` for project/repository lists, paginated tree/commits/changes/
  diffs, file metadata, and cached file previews without lock/ref mutation or
  audit. Deterministic sorting/pagination follows PDM contracts; binary and
  truncated markers are preserved; presigned URLs are stripped from returned
  metadata and never cross IPC. File previews use cache verification and return
  bounded UTF-8 text only for non-binary files; binary downloads report cache
  outcome without inline bytes. Typed `browse_*` Tauri commands require auth +
  managed cache state and preserve stable PDM/cache error codes (400
  `invalid_path`, 401, 403, 404). The React `BrowserWorkspace` provides
  virtualized keyboard-navigable tree/history lists, loading/empty/error
  states, binary/truncated diff views, and non-secret selection persistence;
  `App` adds connection/auth controls without storing secrets in web storage.
  See [ADR 0005](../decisions/0005-read-only-repository-browsing-ui.md).

## Current implementation layout

- `crates/studio-core`: UI-independent Rust domain services — typed PDM API
  client/config/error (`pdm/`, `config.rs`, `error.rs`), auth/session/OS-secure
  credentials (`auth.rs`, `credentials.rs`, `session.rs`), content cache
  (`cache.rs`), read-only browsing (`browse.rs`), workspace checkout/check-in/
  locks (`workspace.rs`), notifications SSE/inbox (`notifications.rs`),
  WorkItems/attachments/PRs (`workflow.rs`), CAD launch (`cad_launch.rs`), and
  redacted diagnostics (`diagnostics.rs`), plus `examples/ux_benchmarks.rs`.
- `crates/studio-ipc`: typed serde request/response/error/event contract shared
  by backend and frontend (camelCase DTOs, `IpcError` with optional sanitized
  details/requestId, tagged `studio://event` events; see ADR 0012).
- `apps/desktop/src-tauri`: Tauri v2 desktop shell, capabilities, icons, bundle
  metadata, managed states (auth/cache/notifications/CAD config/diagnostics),
  panic hook, and typed command registration.
- `apps/desktop/web`: React/TypeScript/Vite frontend; `src/lib/*` typed IPC
  wrappers; `src/features/{browser,workspace,notifications,workflow}` feature
  screens; `src/components/{VirtualList,ToastHost}.tsx`; performance tests under
  `src/test/`.
- `scripts/`: `check_repository.py`, `check_accessibility.py`,
  `run_benchmarks.py`, `build_release.py`, `smoke_release_artifact.py`.
- `.github/workflows/`: `test-suite.yml` (default PR CI, hermetic) and
  `release.yml` (tag/manual unsigned bundle artifacts).
- `docs/`: development guides, Phase closure audit, extension boundaries, and
  ADRs 0001–0012.
- `apps/desktop/src-tauri/tauri.conf.json` + `icons/`: Tauri bundle metadata and
  Linux/macOS/Windows icon set.

## Technology decision

- Tauri v2 desktop shell with a Rust backend and a React/TypeScript/Vite web
  frontend managed by pnpm. See
  [ADR 0001](../decisions/0001-tauri-v2-rust-react-web-frontend.md).

## Future viewer and approval boundary

3D viewers, `.xlsx`/`.docx`/`.pdf` document viewers, and advanced PR
approval/reviewer UX are deferred to later Studio phases and are not implemented
in this Phase. Extensions must build on the typed IPC contract (ADR 0012),
cache-verified bytes/local paths (no credentials or presigned URLs in viewers),
bounded/budgeted UI, and owned PDM policy/review APIs rather than reimplementing
policy client-side. See
[Future Viewer and Approval Extension Boundaries](future-viewers-and-approvals.md)
for concrete handoff boundaries and non-claims, and
[Phase Closure Audit](phase-closure-audit.md) for current Phase evidence and
known boundaries.

## Documentation conventions

All code, comments, documentation, issue, and PR content is English. Use
lowercase hyphenated multi-word documentation filenames and established
Parametron terminology. Start from [docs-map.md](docs-map.md) when adding or
moving documentation.
