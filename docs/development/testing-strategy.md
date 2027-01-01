# Testing Strategy

Parametron Studio uses layered, contract-driven testing to keep the desktop
client fast, deterministic, and honest about its PDM/Engine boundaries.

## Testing philosophy

- **Hermetic default:** default tests must not require a live PDM server,
  Engine CLI, FreeCAD, network access, or a real CAD application. Use
  deterministic fake HTTP/SSE servers, temporary directories, and fake process
  launchers.
- **Contract boundary isolation:** the Rust core owns PDM contract translation,
  cache, auth/token boundary, and process launching; test those layers with
  typed unit/integration tests. The web frontend tests UI behavior through
  typed IPC mocks rather than duplicating PDM rules.
- **Integrity and fail-closed behavior:** cache objects, downloads, uploads,
  and lock/checkout/check-in flows verify SHA-256/size and fail deterministically
  with stable error classifications; never weaken assertions to pass.
- **Opt-in live integration:** real PDM integration tests are explicit opt-in
  and resolve a sibling PDM service/API endpoint or binary without silently
  faking a missing dependency. Document prerequisites and non-claims.
- **Performance evidence:** desktop performance work uses documented,
  repeatable startup/UI/memory/cache benchmarks and measurable budgets rather
  than subjective claims.

## Test layers

```text
+-------------------------------------------------------------+
| Desktop end-to-end / packaging smoke                        |
| (Tauri app startup, window, IPC, packaged artifact smoke)   |
+-------------------------------------------------------------+
| Frontend UI and component tests                             |
| (React/TypeScript components, state, virtualization, a11y)  |
+-------------------------------------------------------------+
| Rust application/core integration tests                     |
| (PDM HTTP client, auth/keychain, cache, SSE, CAD launch)    |
+-------------------------------------------------------------+
| Contract and repository checks                              |
| (OpenAPI/error contracts, docs links, bootstrap invariants) |
+-------------------------------------------------------------+
```

### Implemented hermetic layers

The default suite is hermetic with no external services:

- Rust unit/integration tests for `studio-core`: product identity,
  configuration validation/URL policy, redaction helpers, auth token wrapper,
  typed PDM models/query builders, and PDM client behavior against a local
  fake HTTP server (auth header injection/omission, error envelope/details/
  request-id, pagination/query/path encoding, safe GET retry vs non-retried
  POST, timeout classification, presigned transfer without bearer auth, and
  secret redaction).
- Transfer tests with short limits and a slow local server: uploads and downloads
  that are slower than the request limit but keep moving, that stand still, or
  get no answer; an empty file, the exact `Content-Length`, a file that changes
  during its upload, and no partial file after a stopped download.
- Authentication/credential tests using `InMemoryCredentialStore` and a local
  fake PDM auth server: login persistence/credential-free status, stored
  credential restore/expiry clearing, bootstrap token rejection/discard, logout
  remote revoke + local clearing, 401 `/auth/me` invalidation, OS-store save
  failure fail-closed behavior, API token issue/list/revoke without raw token
  exposure, and Tauri `auth_*` command mapping.
- First server setup tests with the fake PDM server: every status and error code
  of the contract, an old server, a server that is not PDM, bad logos, no
  repeated POST, a locked credential store, and no code, password or token in
  errors.
- Runner tests with the fake PDM server: every request and error code of the
  contract, an old server, an unknown `phase`, more than one page, and no join key
  in errors or debug output. The text of every command, and server addresses that
  a shell could read as something else.
- Runner screens: which page each `phase` opens, late answers, the pause while the
  window is hidden, a refresh while someone types, no connection, both field errors,
  and that the join key is gone after the page is left and never in the history.
- Cache tests using temporary cache roots and a local fake PDM server: canonical
  path contract, atomic put/lookup/read verification, checksum/size mismatch
  rejection without final/temp residue, corruption detection/removal/repair,
  concurrent writers, presigned streaming hit/miss/repair without bearer auth,
  interrupted-download cleanup, GC by last use, files in use, files that
  cannot be removed, a checkout larger than the limit, temp cleanup, pin
  persistence/invalid-pin fail-closed, checkout present-digest reporting, and a
  2 MiB streaming/performance sanity check.
- Frontend Vitest tests: `VirtualList` windowed rendering/keyboard selection;
  typed browse IPC wrappers; `BrowserWorkspace` file metadata/text-preview/
  binary-cache/truncation states, history binary/truncated diff and commit
  pagination, tree pagination/keyboard selection, non-secret selection
  persistence, RBAC/invalid-path/empty/sign-in states; `App` connection apply/
  login/auth error behavior. Rust core fake-PDM tests cover browse pagination,
  deterministic sorting, cache-backed file preview, binary/truncated markers,
  presigned URL redaction, and 400/401/403/404 codes; desktop tests cover
  browse command mapping and managed cache state.
- Workspace flow Rust fake-PDM tests: checkout materialization through cache,
  dependency/partial read-only metadata, preserved modified local files,
  server-resolved append, add/modify/delete check-in uploads with presigned PUT
  body/checksum + idempotent retry key reuse, read-only/empty-change and
  upload-target mismatch rejection, heartbeat/transfer/release/expiry/cleanup,
  stale-base/lock-conflict codes, relative-path/cache-overlap safety, and cache
  integrity separation. Real PDM integration is an ignored opt-in test documented
  in [Workspace Flows](workspace-flows.md). Frontend tests cover workspace IPC
  wrappers and WorkspacePanel checkout/append/check-in/heartbeat/transfer/
  release/cleanup/error mapping/sign-in flows.
- Checking out again (`workspace::repository_checkout::tests`): a fake PDM with
  branches and one lock covers every row of the table in
  [ADR 0018](../decisions/0018-repository-checkout-workspace-and-lock-state.md),
  read-only files, another branch, a checkout that stops while downloading or
  halfway, and a lock that could not be given back.
- Certificate tests use local HTTPS servers and an authority that is made during the
  test: every kind of connection is trusted with the authority, and refused without
  it, with an expired certificate, or for another host. They never change the list
  of the computer.
- First-run/settings/sign-in hermetic tests: Rust settings round-trip/version/
  atomic write, damaged settings backup+defaults, one-time legacy migration,
  unwritable workspace folder, server URL validation, FreeCAD discovery
  (Linux PATH/Windows Program Files/not found), CAD config FreeCAD update
  preserving other applications/platforms, and Tauri settings command wiring;
  frontend tests cover "Set up this computer" (FreeCAD saved, found, not found,
  chosen and refused, a folder that cannot be written, a read-only settings file
  without a work folder), the damaged warning, localStorage migration once, unwritable folder/credential-store/
  wrong-password/unreachable/certificate messages, server-problem status
  recovery, same-page session-expiry return with preserved draft text, Projects
  reset on server/user change, keyed shell reset/manual logout removal,
  no pre-login projects fetch after server change, immediate single-flight
  session validation on feature/stream unauthorized errors with post-login
  data reload, object-shaped Tauri error messages in dialogs/server save,
  missing FreeCAD path field errors before persistence, clearing current
  platform FreeCAD while preserving other platforms, and Workspace default
  folder from saved settings.
- Projects page/project creation hermetic tests: PDM client `create_project`
  POST payload contract and typed Tauri `create_project` command success,
  duplicate `project_exists`, and `forbidden` mapping; ProjectsPage
  list/filter/archived/visibility, loading/empty/error/offline states,
  identifier suggestion (Turkish letters, symbols-only, 64-char truncation),
  manual identifier edit preservation, duplicate/field/permission errors with
  preserved input values, double-click/Enter single-flight submit,
  dropped-connection list refresh without resend (matching and non-matching
  identifier), success navigation/back/list refresh, and late response
  ignoring after session expiry with user/server change.
- Repositories page/creation hermetic tests: PDM client `create_repository`
  POST payload contract and typed Tauri `create_repository` command success,
  `repository_exists`, `visibility_exceeds_project`, and `forbidden` mapping;
  ProjectPage identifier/visibility/default-branch list with `isConfigRepo`
  and archived filtering, loading/empty/error/offline/retry states, form field
  and permission/archived errors with preserved values, Enter/double-click
  single request, dropped-connection refresh without resend (matching and
  non-matching identifier), success navigation/list update, ≤4-click
  sign-in→project→repository walk, stale responses after session expiry with
  user/server change, and empty-repository "No commits yet" state without
  errors.
- Connect and sign-in hermetic tests: every result of the connect screen, `http://`
  permission, saving only after an answer, company with and without a logo, a
  late answer of another server, focus after errors, and the return after an
  expired session.
- Server setup hermetic tests: every answer to the code and to "Finish setup",
  two quick clicks, a lost connection, a locked password vault, Back and Change,
  limits of each entry and of the logo, focus, and no code or password left in
  the page, browser storage, history, settings or diagnostics.
- Remembered state (`state.json`) hermetic tests: missing/deleted/damaged file,
  one-time move of the Working on list, failed move/read/write with a
  diagnostics record, write order, two users on one server, and a browser
  selection of another server or user.
- Repository checkout workspace hermetic tests: typed PDM `list_branches`,
  `list_repository_locks`, and repo-scope checkout contracts; Tauri
  `workspace_checkout_repository`/`workspace_locks`/`browse_branches` mapping;
  root layout `<workspaceFolder>/<project>/<repo>`; on-disk writable/read-only
  permissions and cleanup after repo check-in/release; branch-only checkout
  dialog (existing/atomic new branch, double-click/Enter single-flight);
  Working on persistence keyed by server/user; other-holder lock display with
  expiry and disabled checkout; 60-second background heartbeat; offline local
  preservation/server-action pausing; session/user/server late-response guards;
  centralized CAD-backup ignore helper (`.FCBak`, numbered FreeCAD backups,
  `*~`, metadata/temp) with modified/new change-list coverage; check-in dialog
  optional message tab-to-four-spaces conversion, 4096-rune limit/counter, and
  core PDM message payload; automatic idempotency-key rotation after a PDM
  `failed` intent (`idempotency_conflict`) with read-only cleanup and local
  base update; error/offline preservation of local changes and dialog input;
  offline workspace badge not showing Available; Open in FreeCAD action label,
  success and clear missing-config/missing-executable/missing-file errors;
  FreeCAD fallback launch for non-fcstd tracked files with safe args; automatic
  local change refresh on window focus, visibility, and 1-second polling with
  offline local-only refresh and session-expiry guard; PR creation typed
  command and dialog single-flight double-click/Enter guard with PDM error
  mapping; exact PDM mergeability blockers list with no review/merge actions;
  text diff vs binary CAD Open in FreeCAD-only; PR loading/empty/error, offline
  preservation, and session/server stale-response guards; typed request-review
  client/IPC/Tauri contract and marker mapping; PR Approve/Request
  changes/Comment/direct Merge/Ask to review again actions with single-flight
  guards, PDM refusals/details, approval refresh, CAD conflict source/target
  choice passed to release, offline disabled actions, and session/server stale
  action-response suppression; project Workflows page loading/forbidden/
  offline states, three-field approval form, opened/updated `.parametron` PR
  summaries, double-click/Enter single-flight, PDM refusal mapping with
  preserved values, and session/server stale-response guards; typed project
  teams/approval-settings IPC/PDM/Tauri contracts; Teams tab user
  creation/selection, member add/remove, PDM refusal mapping, double-click/
  offline/session/server guards, and human-readable rendering of review
  requested/changes requested/approved/merged PR notifications without raw ID
  stacks; version normalization/comparison (leading v, dev/semver mismatch,
  empty/offline no warning), Settings Studio/PDM version display, mismatch
  banner, typed version/health wrappers, and stale health responses after
  session/server changes; release script version/icon validation.
- Notification Rust fake HTTP/SSE tests cover list filter/pagination forwarding,
  bounded unread counters/cap, mark-read ids/all validation, SSE handshake,
  heartbeat, event ordering, reconnect/backoff, duplicate notification
  deduplication, 401 credential invalidation/no reconnect, missing-token
  deterministic failure, and non-SSE content rejection/reconnect. Desktop/IPC
  tests cover notification command mapping/redaction and typed event JSON;
  frontend tests cover wrappers, inbox list/live merge/dedupe/unread updates,
  mark-read one/all, filters/pagination, reconnect/unauthorized/RBAC/stream
  start errors, unmount stop, and sign-in state.
- Workflow Rust fake-server tests cover WorkItem list filters/detail/comments/
  relations/linked paths/typed field diagnostics; attachment local validation
  (path/extension/type/empty/25 MiB sparse), presigned upload body/no-bearer/
  already_present, quota errors, metadata URL stripping, cached download
  hit/miss/text preview, metadata-only delete; PR list/detail/reviews/release
  merge-conflict details + explicit resolution retry, config approval/workflow
  guard/state/invalid-review errors, and structured detail redaction. Desktop
  tests cover workflow command mapping + sanitized details; IPC tests cover
  workflow DTOs/events and optional error details; frontend tests cover
  WorkItemsWorkspace create diagnostics, comments/relations/links, attachment
  upload/download/delete/quota errors, PR review/release conflict resolution
  and approval policy details, RBAC/empty/sign-in states.
- CAD launch Rust tests use fake executable scripts/temp workspaces: config
  validation/roundtrip and duplicate-extension/version/platform rejection;
  argument safety with spaces/shell metacharacters and no injected files;
  environment minimization (PARAMETRON/AWS/PDM secrets absent, allowlisted
  PATH/LANG/DISPLAY present); detached launch returns before child completion;
  missing workspace/tracked/local file, unsupported extension, missing binary,
  relative/non-executable command, invalid config, and OS/default platform
  resolution errors. Desktop test covers CAD config get/save validation and
  missing/relative workspace errors; IPC/frontend tests cover CAD DTOs/wrappers
  and WorkspacePanel Open in CAD/CAD settings.
- Shell/navigation tests (`App.test.tsx`): top bar/brand/breadcrumb, PDM
  connected/offline/signed-out/session-expired status from real validation and
  typed error codes, startup/focus/interval validation, immediate offline on
  request network failures without clearing session, wrong-password not
  offline, no dead search/technical backend text, Projects → project →
  repository navigation with scoped existing Files/Workspace/Work items &
  pull requests features (no repeated project/repository selectors), Settings
  connection/login/diagnostics, profile theme/sign-out, notifications single
  App-level stream + live unread count + dedup, server/user context reset with
  blocked old history, back via button/Alt+Left/mouse back button and
  heading/skip-link focus, gear Settings icon.
- Workspace scope/mismatch tests (`WorkspacePanel.test.tsx`): scoped checkout
  requests the selected repository; a folder loaded with another repoId shows
  `This folder belongs to <project>/<repo>`, hides files/check-in/append/
  heartbeat/release/transfer/cleanup/Open in CAD, disables checkout, and allows
  loading another matching folder; editing the folder field clears the snapshot
  and hides operations; late stale load responses are ignored; all workspace
  operations use the loaded folder path (not draft field text); checkout uses
  the field path.
- Secondary button hover checks in `scripts/check_accessibility.py` require
  `var(--surface)` hover rules for workspace/notifications/workflow/studio
  secondary buttons.
- Theme/UI foundation tests: `theme.test.tsx` covers System/Dark/Light
  resolution, live system changes, the localStorage copy across remount and
  invalid stored-value fallback; `ui.test.tsx` covers Button/Input/EmptyState/
  ErrorMessage and Dialog focus trap, Escape/backdrop/close, focus return;
  `scripts/check_accessibility.py` parses the real dark/light tokens from
  `styles/tokens.css`, checks WCAG AA contrast for all text/surface pairs and
  acid buttons, bundled font/licence/brand assets, and required ARIA/focus
  markers. UX/diagnostics tests: ToastHost bounded/auto-dismiss/dismiss; App Alt+1–4
  shortcuts, skip link, heading focus, offline banner, diagnostics export toast;
  diagnostics frontend wrappers verifying only classified metadata is reported;
  Rust diagnostics sanitization/ring buffer/redacted export tests; desktop
  diagnostics record/export/request-correlation tests; IPC requestId/diagnostics
  DTO tests; frontend performance.test.tsx virtual list 10k/toast 200 budgets.
  `scripts/check_accessibility.py` checks documented contrast pairs and required
  ARIA/focus markers; `scripts/run_benchmarks.py` enforces documented budgets
  (headless webview startup deviation recorded in Performance Benchmarks).
- Packaging/release tests: `build_release.py --plan` version/icon/config
  validation; local Linux `tauri build --ci --no-sign --bundles deb` staging,
  normalized names, `SHA256SUMS`, sorted manifest, and `smoke_release_artifact.py`
  metadata/arch/desktop-entry/icon/ELF/secret-file checks; `check_repository.py`
  includes release workflow/scripts/docs/icons; release workflow verify job runs
  frontend+Rust tests and bundle jobs upload unsigned artifacts (Linux primary
  verified; macOS/Windows configured for native runners with documented manual OS
  install smoke). GUI startup/memory measurement remains the documented headless
  deviation in Performance Benchmarks.
- Rust unit tests for `studio-ipc` typed request/response/error/event serde
  contracts (credential-free auth/browse/workspace/notifications/workflow/CAD/
  diagnostics DTOs, optional `details`/`requestId`, tagged events) and
  `studio-desktop` command mapping/state tests (`ping`, config validation,
  auth/session, browse, workspace, notifications, workflow, CAD config/launch,
  diagnostics record/export) against local fake servers (no display server or
  Tauri runtime needed).
- Frontend Vitest tests for typed wrappers (`ipc`, `browse`, `workspace`,
  `notifications`, `workflow`, `cad`, `diagnostics`, `toast`) with mocked Tauri
  `invoke`/`listen`, `App` shell connection/auth/event/shortcut/focus/offline/
  diagnostics UX, feature screens, and performance budgets.
- Bootstrap documentation/link checks with
  `nix develop --command python3 scripts/check_repository.py`.

Canonical commands:

```bash
nix develop --command pnpm --dir apps/desktop/web install --frozen-lockfile
nix develop --command pnpm --dir apps/desktop/web lint
nix develop --command pnpm --dir apps/desktop/web typecheck
nix develop --command pnpm --dir apps/desktop/web test
nix develop --command pnpm --dir apps/desktop/web build
nix develop --command cargo fmt --check
nix develop --command cargo clippy --workspace --all-targets -- -D warnings
nix develop --command cargo test --workspace
nix develop --command cargo build --workspace
nix develop --command python3 scripts/check_repository.py
nix develop --command python3 scripts/check_accessibility.py
nix develop --command python3 scripts/run_benchmarks.py
nix develop --command python3 scripts/build_release.py --plan --bundles deb --verify-version 0.1.0
```

CI job `Studio test suite` runs these checks (with Markdown-only PR skip) and
matches the repository ruleset required check context.

### Opt-in and boundary verification

- **Real PDM integration (explicit opt-in):** the ignored
  `workspace::tests::real_pdm_checkout_release_smoke` test runs only with
  `PARAMETRON_STUDIO_REAL_PDM_URL`, `PARAMETRON_STUDIO_REAL_PDM_TOKEN`,
  `PARAMETRON_STUDIO_REAL_PDM_REPO_ID`, and `PARAMETRON_STUDIO_REAL_PDM_PATH`
  (optional `PARAMETRON_STUDIO_REAL_PDM_ALLOW_INSECURE_HTTP=1`). It checks out
  one path, verifies materialization, and releases locks. It was not run during
  the Phase validation environment because no live instance/credentials were
  available; this is a documented non-blocking boundary in
  [Phase Closure Audit](phase-closure-audit.md).
- **Real PDM project/repository creation (explicit opt-in):** the ignored
  `pdm::tests::real_pdm_create_project_and_repository_smoke` test runs with
  `PARAMETRON_STUDIO_REAL_PDM_URL` and
  `PARAMETRON_STUDIO_REAL_PDM_TOKEN` (optional
  `PARAMETRON_STUDIO_REAL_PDM_ALLOW_INSECURE_HTTP=1`), creating a unique project
  and repository through the Rust PDM client. It is excluded from the default
  hermetic suite.
- **Large transfer (explicit opt-in):** the ignored
  `pdm::transfer_tests::large_file_moves_in_both_directions_with_flat_memory`
  test uploads and downloads a 1.5 GiB file through a local server and fails when
  the memory use of the process grows by more than 32 MiB. It needs Linux and
  about 2 GiB of disk space:

  ```bash
  PARAMETRON_LARGE_TRANSFER=1 nix develop --command cargo test --release \
    -p studio-core large_file -- --ignored --nocapture
  ```

- **Performance:** `scripts/run_benchmarks.py` enforces headless Rust core +
  frontend interaction budgets documented in
  [Performance Benchmarks](performance-benchmarks.md); packaged GUI
  startup/memory measurement remains the documented headless deviation.
- **Packaging/release:** `scripts/build_release.py` version/icon/plan/tests-only
  validation; `scripts/smoke_release_artifact.py` Linux `.deb` packaged smoke
  (verified locally/CI) plus structural checks for other targets; release
  workflow YAML parses and macOS/Windows bundle jobs are configured for native
  runners with documented manual OS install/GUI smoke (unsigned non-claim).
- **Future viewer/approval phases:** not implemented; test guidance and
  extension boundaries are in
  [Future Viewer and Approval Extension Boundaries](future-viewers-and-approvals.md).

## Verification commands

The canonical current commands are listed under
[Implemented hermetic layers](#implemented-hermetic-layers). Keep
`Studio test suite` CI aligned with the repository ruleset required check
context and update this document when tests/commands change. Do not replace the
hermetic default suite with external PDM/network/CAD dependencies; opt-in
integration tests must be explicit and documented. Exact Phase validation
commands/results are recorded in [Phase Closure Audit](phase-closure-audit.md).