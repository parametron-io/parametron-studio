# Local Development

This document covers building, running, testing, and developing
`parametron-studio` locally.

## Prerequisites

- Nix with flakes enabled (recommended; provides Rust, Node, pnpm, Python, and
  Tauri Linux build dependencies).
- Or a host toolchain with Rust (`rustup` takes the version from
  `rust-toolchain.toml`), Node.js, pnpm, Python 3, and the
  Tauri v2 system dependencies for your OS.

The repository provides a Nix devShell:

```bash
nix develop
# or with direnv:
direnv allow
```

The devShell supplies Rust (`rustc`, `cargo`, `rustfmt`, `clippy`), Node.js,
pnpm, Python, git, pkg-config, OpenSSL, and Linux Tauri dependencies (GTK/WebKit/
libsoup and related libraries, plus `xz` for the Tauri CLI native binding). Version commands are printed by the shell hook.

## Build and verification

The repository contains the implemented Studio desktop foundation (Tauri v2
shell, Rust workspace, React/TypeScript/Vite frontend). Install frontend
dependencies once (or after `package.json` changes), then run the hermetic
verification commands:

```bash
# Frontend dependencies (lockfile committed)
nix develop --command pnpm --dir apps/desktop/web install --frozen-lockfile

# Frontend checks and production build
nix develop --command pnpm --dir apps/desktop/web lint
nix develop --command pnpm --dir apps/desktop/web typecheck
nix develop --command pnpm --dir apps/desktop/web test
nix develop --command pnpm --dir apps/desktop/web build

# Rust workspace checks and desktop shell build
nix develop --command cargo fmt --check
nix develop --command cargo clippy --workspace --all-targets -- -D warnings
nix develop --command cargo test --workspace
nix develop --command cargo build --workspace

# Repository documentation/bootstrap and accessibility checks
nix develop --command python3 scripts/check_repository.py
nix develop --command python3 scripts/check_accessibility.py

# Documented performance budgets + release packaging plan
nix develop --command python3 scripts/run_benchmarks.py
nix develop --command python3 scripts/build_release.py --plan --bundles deb --verify-version 0.1.0
```

The Rust version stands in `rust-toolchain.toml`. After `nix flake update` the devShell
opens only when the version there is the same as in `flake.lock`; the message names the
one to write.

CI also runs these two on Windows, when a file changed that matters for Rust:

```powershell
cargo test --workspace --no-fail-fast
cargo clippy --workspace --all-targets -- -D warnings
```

When a file of the web part changed, CI also runs its `typecheck` and `build` on Windows.
There `adminMenu.ts` and `AdminMenu.tsx` would be one module, so `check_repository.py`
refuses names that differ only in upper and lower case or in the ending.

`cargo build --workspace` compiles the Tauri desktop binary for the host
platform and is the default CI build smoke. Linux primary packaging is verified
with `scripts/build_release.py --bundles deb` (requires host `dpkg-deb`);
cross-platform bundles and release workflow prerequisites are documented in
[Release Packaging Guide](release-packaging.md). Default checks require no display server, PDM
server, Engine CLI, or FreeCAD.

Theme/foundation assets live in `apps/desktop/web/src/styles/tokens.css`
(colour tokens), `styles/fonts.css` plus `assets/fonts/` (bundled woff2 + OFL
licences), `assets/brand/` (used mark SVGs), `ui/catalogue.ts` (English text),
and `ui/` shared components. Theme preference is stored in
`settings.toml`; a copy in localStorage under `parametron-studio:theme-copy` is pre-applied before first paint by
`public/theme-init.js` loaded in `index.html` head before CSS/module scripts;
`scripts/check_accessibility.py` reads the real tokens and validates both
themes against WCAG AA. Shell navigation lives under `src/shell/` (top bar,
Projects/project/repository pages, Settings, profile dialog, route history).

## Authentication and OS-secure credential storage

`studio-core` provides `AuthManager` and the Tauri `auth_*` commands:

- `setup_status`, `setup_verify`, `setup_complete`: first setup of a server;
  `setup_complete` stores the session like `auth_login`. See
  [ADR 0028](../decisions/0028-first-server-setup-requests.md).
- `runners_list`, `runner_get`, `runner_create`, `runner_reconnect`,
  `runner_check`, `runner_remove`, `runner_update_command`: runners, for instance
  administrators; see [ADR 0036](../decisions/0036-runner-requests.md).
- `admin_server_get`, `admin_server_storage_test`, `admin_server_email_test`: how
  the server is set up and whether storage and email work, for instance
  administrators; see [ADR 0041](../decisions/0041-admin-server-page.md).
- `admin_users_list`, `admin_user_get`, `admin_user_options`,
  `admin_password_new`, `admin_user_create`, `admin_user_add_to_team`,
  `admin_user_update`, `admin_user_password_set`, `admin_user_sign_out`,
  `admin_user_deactivate`, `admin_user_reactivate`, `admin_user_release`: the
  accounts of the server, for instance administrators; see
  [ADR 0043](../decisions/0043-admin-users-page.md).
- `admin_settings_get`, `admin_settings_save`, `admin_settings_logo`,
  `admin_settings_changed_by`: the settings of the server, for instance
  administrators; see [ADR 0044](../decisions/0044-admin-settings-page.md).
- `admin_projects_list`, `admin_project_get`, `admin_project_create`,
  `admin_project_update`, `admin_project_approvals`, `admin_project_archive`,
  `admin_project_delete`, `admin_repository_update`, `admin_repository_release`:
  every project of the server, for instance administrators; see
  [ADR 0045](../decisions/0045-admin-projects-page.md).
- `admin_jobs_list`, `admin_job_cancel`, `admin_job_retry`, `admin_activity_list`:
  the jobs and the activity of the server, for instance administrators; see
  [ADR 0046](../decisions/0046-admin-jobs-activity.md).
- `admin_tasks_list`, `admin_task_run`, `admin_task_schedule`: the five tasks that
  the server does by itself, for instance administrators; see
  [ADR 0047](../decisions/0047-admin-tasks-page.md).
- `admin_webhooks_list`, `admin_webhook_create`, `admin_webhook_update`,
  `admin_webhook_delete`, `admin_webhook_test`: the webhooks for every project, for
  instance administrators. The secret goes only to the server; see
  [ADR 0048](../decisions/0048-admin-webhooks-page.md).
- `auth_change_password`: replaces the password of the signed-in user, for
  instance a temporary one; see [ADR 0042](../decisions/0042-first-password.md).
- `auth_login`: PDM username/password login (`POST /api/v1/auth/login`) stores
  the session bearer token in the OS credential store; the response contains
  only credential-free status/user metadata.
- `auth_status`: local status/expiry check without network I/O; expired
  credentials are discarded and return `session_expired`.
- `auth_validate_session`: calls PDM `/auth/me`; HTTP 401 clears the stored
  credential and returns `unauthorized`; transient network errors preserve it.
- `auth_logout`: best-effort PDM `/auth/logout`, then mandatory local secure
  store deletion.
- `auth_issue_api_token` / `auth_list_api_tokens` / `auth_revoke_api_token`:
  raw API token values never cross IPC; issue either stores the token as the
  active credential (`use_as_active`) or discards it immediately, while list
  returns metadata only and revoke clears the active credential when matching.

Secure-store behavior and fallback/error policy:

- Production uses `OsKeychainCredentialStore` via `keyring` v3: Linux Secret
  Service (requires a running Secret Service provider such as gnome-keyring or
  KWallet), macOS Keychain, Windows Credential Manager. Entries are keyed
  `pdm-auth:<base_url>` and store only the opaque credential JSON.
- If the OS store is unavailable, operations fail closed with
  `credential_store_unavailable` or `credential_store_operation_failed`; there
  is no fallback to plaintext files, localStorage, web storage, environment
  variables, logs, or crash reports. Tests inject `InMemoryCredentialStore`
  only.
- Raw tokens, passwords, and stored credential JSON are never returned by
  commands, logged, or included in events. `AuthLoginRequest` Debug redacts the
  password; `AuthStatusResponse`, `AuthApiTokenSummary`, and
  `StudioEvent::AuthChanged` contain no token material.
- Bootstrap tokens (`pdp_boot_*`) are not accepted or persisted by Studio and
  there is no bootstrap command; one-time admin bootstrap remains outside
  normal Studio login through the PDM admin/operator flow.

## Servers with a company certificate

Studio trusts the certificate authorities that are installed on the computer. Install
the certificate of the **authority**, not the one of the server, then start Studio
again:

- **Windows:** open the `.crt` file, "Install Certificate", and choose the store
  "Trusted Root Certification Authorities". For many computers, use a group policy.
- **macOS:** add the file to the "System" keychain in Keychain Access, open it there,
  and set "Trust" to "Always Trust".
- **Debian and Ubuntu:** copy it as a `.crt` file to
  `/usr/local/share/ca-certificates/` and run `sudo update-ca-certificates`.
- **Fedora and RHEL:** copy it to `/etc/pki/ca-trust/source/anchors/` and run
  `sudo update-ca-trust`.

The server certificate must name the host in its "Subject Alternative Name". See
[ADR 0035](../decisions/0035-certificate-authorities-of-the-computer.md).

## PDM client usage

`studio-core` exposes the typed PDM client used by Studio backend commands.
Example (configuration and errors are deterministic; plaintext HTTP requires
explicit local-development opt-in):

```rust
use studio_core::pdm::model::RepoTreeQuery;
use studio_core::{PdmClient, PdmClientConfig, PdmError, SecretString};

# async fn example() -> Result<(), PdmError> {
let config = PdmClientConfig::builder("https://pdm.example.internal")
    .request_timeout(std::time::Duration::from_secs(20))
    .build()?;
let client = PdmClient::with_static_token(
    config,
    Some(SecretString::new("pdp_api_token")),
)?;
let tree = client.list_repository_tree(1, &RepoTreeQuery::default()).await?;
# let _ = tree;
# Ok(())
# }
```

For local PDM over HTTP, explicitly build with
`.allow_insecure_http(true)`. Never put tokens in frontend storage or logs;
`AuthManager`/Tauri auth commands supply the token provider from the OS
credential store.
The client exposes typed endpoint methods for projects/repositories/lifecycle,
browsing/commits/diffs, checkout/check-in/locks/object targets, notifications/
outbox/delivery observations, WorkItems/attachments, pull requests/reviews,
records/packages, and audit events, plus shared JSON request primitives.

## Local content cache

`ContentCache` (`studio-core::cache`) implements the PDM local cache contract:

```rust
use studio_core::{CacheConfig, ContentCache, GcOptions};

let cache = ContentCache::new(
    CacheConfig::new("/path/to/cache").with_max_bytes(Some(10 * 1024 * 1024 * 1024)),
)?;
let outcome = cache
    .ensure_downloaded(&client, &digest, Some(size_bytes), &presigned_url)
    .await?; // keep `outcome` until the file is copied or read: GC leaves it alone
let cached = cache.present_digests(&candidate_digests)?;
let report = cache.gc(&GcOptions::default())?;
# Ok::<(), studio_core::CacheError>(())
```

- Canonical root: `<home>/.parametron/cache/<sha256>`; `CacheConfig::new(root)`
  overrides root for configured environments/tests.
- Writes are temp-file + fsync + rename; SHA-256/size are verified before
  promotion and on lookup/read; corrupt entries are removed and repaired by
  `ensure_downloaded`. Interrupted downloads leave no final/temp residue.
- Per-digest async locks prevent duplicate concurrent downloads/writes.
- The app cleans the cache in the background when it starts and after each
  checkout: what was not used for the longest time goes until the cache is within
  10 GiB, and stale `.tmp-*` files go too. Files in use and pinned objects stay.
  Files that could not be removed are in the diagnostics log
  (`cache_files_not_removed`). See
  [ADR 0004](../decisions/0004-local-content-cache-integrity-and-gc.md).
- Presigned downloads use `PdmClient::presigned_get_stream` without bearer auth
  and without buffering whole large objects in memory.

## Repository browser

The desktop web UI opens the read-only repository browser:

- Configure the PDM server URL (HTTPS by default; enable insecure HTTP only for
  local development) and sign in. Raw tokens remain in the Rust OS-secure store.
- Select a project and repository; Files shows a paginated/virtualized tree and
  file metadata. Loading a text preview or caching a binary file calls
  `browse_file_content`, which uses the local content cache via PDM presigned
  download targets (no presigned URL or bearer token reaches the webview).
- History shows paginated/virtualized commits with changed paths and
  text/binary-aware diff views, including `binarySummary`/`truncated` markers.
- Selection state (project/repository/branch/tab/tree path/file/commit) is
  non-secret and kept in `~/.parametron/studio/state.json` for one server and
  user; nothing sensitive is stored there.
- For manual verification run `nix develop --command pnpm --dir apps/desktop/web dev`
  and `nix develop --command cargo run -p studio-desktop` alongside a PDM
  server; automated coverage lives in the hermetic Vitest/Rust fake-PDM tests.

## Workspace checkout and check-in

Use the **Workspace flows** view (or `WorkspaceService` directly) against a PDM
server:

- Choose an absolute workspace folder (or `~/...`); working files live under
  `<root>/files` and metadata in `<root>/.parametron-workspace.json`. The folder
  must not overlap the Studio cache root.
- Checkout with `file`/`dependencies` scope and optional partial read-only
  behavior; append locks uses PDM server-side dependency resolution.
- Edit local files, refresh changes, append locks for new paths, then check in;
  presigned uploads and downloads remain entirely in Rust without bearer
  leakage. Heartbeat and release are available from the same view. After a
  check-in or a release, **Check out** starts the next change.
- See [Workspace Flows](workspace-flows.md) for the full contract, error codes,
  fake-PDM coverage, and the opt-in real PDM test environment variables.

## Notifications inbox and SSE stream

Use the **Notifications** view (or `NotificationService` directly) after
authenticating to PDM:

- The inbox lists the authenticated recipient's notifications with read-state
  and event-type filters, pagination (50/page), unread counter, and Mark read /
  Mark all read actions persisted through PDM.
- The Rust backend maintains the authenticated SSE connection to
  `/api/v1/notifications/stream` with heartbeat detection, bounded exponential
  reconnect backoff, duplicate-id deduplication, and deterministic
  unauthorized/offline states. Tokens stay in the OS-secure store; events carry
  only notification DTOs.
- See [Notifications Guide](notifications.md) for the contract, UI behavior,
  and verification commands.

## Work Items, attachments, and pull requests

Use the **Work Items** view (or `WorkflowService` directly) after
authenticating:

- Browse/filter WorkItems, inspect typed fields, add comments/relations, update
  linked paths, and create issues with typed-field validation diagnostics.
- Upload local files as attachments through PDM presigned upload targets
  (path/content-type/size validation + 25 MiB limit), download them through the
  local cache with text preview, and delete metadata only.
- Review and release pull requests; merge conflicts require explicit
  source/target resolution and policy errors display sanitized diagnostics.
- See [Work Items and Pull Requests Guide](work-items-and-pull-requests.md) for
  contracts, safety rules, and verification commands.

## CAD application launch

Checked-out workspace files can be opened in a configured local CAD application
from **Workspace flows → Working files → Open in FreeCAD**. Configure the
FreeCAD executable in Settings (stored non-secret at
`~/.parametron/studio/settings.toml`). Launch uses direct process execution
without a shell, literal `{file}` arguments, safe workspace cwd, detached
stdio/process group, and a minimal environment allowlist with no credentials.
See [CAD Application Launch Guide](cad-application-launch.md) for the config
schema, safety rules, error codes, and verification.

## UX quality, accessibility, benchmarks, and diagnostics

- **Alt+1–4** switches Repository browser, Workspace flows, Notifications, and Work
  Items; the skip link targets main content and view changes focus the main heading.
  Offline state shows a banner; connection/auth actions and live notifications use the
  bounded accessible toast region.
- Run `nix develop --command python3 scripts/check_accessibility.py` for contrast/
  ARIA/focus checks and `nix develop --command python3 scripts/run_benchmarks.py` for
  documented performance budgets and measured baseline results
  ([Performance Benchmarks](performance-benchmarks.md)).
- **Export diagnostics** in the connection card writes a redacted JSONL log to
  `~/.parametron/studio/diagnostics-export.log` (or an explicit absolute/`~/` path
  via the command) with classified codes, request ids, and sanitized messages only;
  tokens, secrets, presigned URLs, and raw user content are never included. Rust
  panic locations are captured without payloads.

## Release packaging

Build and smoke-check the primary Linux bundle locally:

```bash
nix develop --command pnpm --dir apps/desktop/web install --frozen-lockfile
nix develop --command python3 scripts/build_release.py \
  --bundles deb --skip-tests --verify-version 0.1.0
```

The staged artifacts, `SHA256SUMS`, and `release-manifest.json` land in
`dist/release/`. See [Release Packaging Guide](release-packaging.md) for
versioning, target prerequisites, artifact naming, signing/update boundaries,
and the tag/manual release workflow.

## Opt-in real PDM integration and Phase validation

The hermetic default suite needs no external services. To run the opt-in real
PDM checkout/release smoke against a reachable PDM test instance:

```bash
PARAMETRON_STUDIO_REAL_PDM_URL=https://pdm.example.test \
PARAMETRON_STUDIO_REAL_PDM_TOKEN=<token> \
PARAMETRON_STUDIO_REAL_PDM_REPO_ID=<repo-id> \
PARAMETRON_STUDIO_REAL_PDM_PATH=<repo/path> \
nix develop --command cargo test -p studio-core workspace::tests::real_pdm_checkout_release_smoke -- --ignored
```

Set `PARAMETRON_STUDIO_REAL_PDM_ALLOW_INSECURE_HTTP=1` only for local HTTP PDM.
To run the opt-in real PDM project/repository creation smoke through the Rust
client:

```bash
PARAMETRON_STUDIO_REAL_PDM_URL=https://pdm.example.test \
PARAMETRON_STUDIO_REAL_PDM_TOKEN=<token> \
nix develop --command cargo test -p studio-core pdm::tests::real_pdm_create_project_and_repository_smoke -- --ignored
```

Set `PARAMETRON_STUDIO_REAL_PDM_ALLOW_INSECURE_HTTP=1` only for local HTTP PDM
when using the new smoke as well.

Neither live test was executed during Phase validation because no live
instance/credentials were available (non-blocking boundary recorded in
[Phase Closure Audit](phase-closure-audit.md)). Full Phase validation commands
and measured results live there and in
[Performance Benchmarks](performance-benchmarks.md).

## Application layout

```text
Cargo.toml                     Rust workspace root
crates/studio-core/            PDM client/config/auth/cache/browse/workspace/notifications/workflow/CAD/diagnostics services + benchmark example
crates/studio-ipc/             typed Tauri command/event IPC contract and serde types (ADR 0012)
apps/desktop/src-tauri/        Tauri v2 shell, states/commands, capabilities, bundle metadata, icons, panic hook
apps/desktop/web/              React/TypeScript/Vite UI (pnpm, Vitest, ESLint; features/lib/components/test)
docs/                          Development guides, Phase closure audit, extension boundaries, ADRs 0001–0012
scripts/                       Repository/accessibility/benchmark/release checks and packaging helpers
```

### Running the desktop shell locally

From `apps/desktop/web`, the `tauri` script delegates to the committed
`@tauri-apps/cli`:

```bash
nix develop --command pnpm --dir apps/desktop/web install --frozen-lockfile
nix develop --command pnpm --dir apps/desktop/web tauri dev
```

`tauri.conf.json` uses `../web` as the frontend root and `../web/dist` as the
production frontend distribution. The Rust shell registers typed commands
(ping/config/auth/browse/workspace/notifications/workflow/CAD/diagnostics) and
typed `studio://event` events through `studio-ipc`; long-lived credentials
never cross IPC (see ADR 0003/0012).

### Test build with the browser functions

A released Studio has no browser shortcuts (F5, Ctrl+R, Ctrl+S; only Windows has them)
and no right-click menu, except in text fields. A test build keeps both, so that a tester
can attach the current screen to a report. The switch is the cargo feature `test-build`.
It is off unless a build asks for it, also in `tauri dev`, and a release never uses it.

On Windows, this makes a test build after the frontend dependencies are installed:

```powershell
cd apps\desktop
web\node_modules\.bin\tauri.cmd build --no-bundle --features test-build
```

The program is `target\release\studio-desktop.exe` in the repository. The same command without
`--features test-build` makes a build like a release, in the same place.

**Save a screen:** press Ctrl+S and choose where the HTML file goes. It can contain
everything on the screen and in its fields. Do not share one from the sign-in or setup
screens, or while a runner command is shown: passwords, setup codes and join keys could
be in it.

## Configuration and runtime data

Studio is a desktop client, not a server. Non-secret local settings live in
`~/.parametron/studio/settings.toml` (atomic fsync+rename, comments are kept):

```toml
version = 1
theme = "dark"                       # dark, light or system

[server]
url = "https://pdm.acme.example"
allow_insecure_http = false

[workspace]
folder = "~/Parametron"

[cad.freecad]
path = "/usr/bin/freecad"
```

A missing value means it was not chosen yet. Files of 0.1.0 (`settings.json`,
`cad-apps.json`) are moved over once and kept as `*.bak`. Damaged files are
copied to `settings.toml.corrupt`. A read-only file is used but never changed.
See [ADR 0026](../decisions/0026-local-settings-in-settings-toml.md).
Access tokens and passwords are
kept only in the OS-secure credential store via the Rust backend, never in the
web frontend, settings files, or logs. The desktop capability grants only
`dialog:allow-open` for folder/executable pickers. Runtime data:
`~/.parametron/cache/<sha256>` (content-addressed cache, pins, GC),
and `~/.parametron/studio/diagnostics-export.log` (redacted
diagnostics export). First-run setup and sign-in screens are documented in
[ADR 0015](../decisions/0015-first-run-setup-settings-and-sign-in.md) and
[ADR 0029](../decisions/0029-connect-to-a-server-and-company-sign-in.md), the
setup of a new server in
[ADR 0030](../decisions/0030-first-server-setup-screens.md), and the work folder
of a new computer in [ADR 0031](../decisions/0031-set-up-this-computer.md).
Workspace working trees/metadata live under
`<workspaceFolder>/<project>/<repo>` for repository-scope checkouts (files
directly under that folder, `.parametron-workspace.json` metadata alongside);
legacy file/dependency workspaces keep their `files/` subfolder. The local
Working on list and the last browser selection are non-secret data in
`~/.parametron/studio/state.json`, keyed by server+username. `settingsSeen` in the
same file lists the servers whose Settings page was opened here. The file can be
deleted while Studio is closed; see
[ADR 0027](../decisions/0027-remembered-state-in-state-json.md).
Change detection is base-relative and ignores CAD backups centrally
(`.FCBak`, numbered `.FCStd1`/`.FCBak1`, `*~`, `~$*`, `.bak/.tmp/.swp`).
Check-in messages are optional, expand tabs to four spaces, normalize CRLF to
LF, and are capped at 4096 Unicode characters (PDM #103). When PDM reports a
previously failed intent via `idempotency_conflict`, Studio rotates the pending
key automatically and retries; local files/changes remain untouched on errors.

For PDM server setup and API workflows, see the
[parametron-pdm Production Operations Runbook](https://github.com/parametron-io/parametron-pdm/blob/main/docs/development/production-operations-runbook.md)
and [Local Development](https://github.com/parametron-io/parametron-pdm/blob/main/docs/development/local-development.md)
in the PDM repository. Studio never embeds PDM or Engine binaries.

## Related documents

- [Architecture and Invariants](architecture.md)
- [Testing Strategy](testing-strategy.md)
- [Documentation Map](docs-map.md)
- [ADR 0001: Desktop stack decision](../decisions/0001-tauri-v2-rust-react-web-frontend.md)
- [Phase Closure Audit](phase-closure-audit.md)
- [Future Viewer and Approval Extension Boundaries](future-viewers-and-approvals.md)
