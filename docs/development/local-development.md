# Local Development

This document covers building, running, testing, and developing
`parametron-studio` locally.

## Prerequisites

- Nix with flakes enabled (recommended; provides Rust, Node, pnpm, Python, and
  Tauri Linux build dependencies).
- Or a host toolchain with Rust (stable), Node.js, pnpm, Python 3, and the
  Tauri v2 system dependencies for your OS.

The repository provides a Nix devShell:

```bash
nix develop
# or with direnv:
direnv allow
```

The devShell supplies Rust (`rustc`, `cargo`, `rustfmt`, `clippy`), Node.js,
pnpm, Python, git, pkg-config, OpenSSL, and Linux Tauri dependencies (GTK/WebKit/
libsoup and related libraries). Version commands are printed by the shell hook.

## Scaffold and verification

The repository now contains a scaffolded Tauri v2 desktop shell, Rust workspace,
and React/TypeScript/Vite frontend. Install frontend dependencies once (or
after `package.json` changes), then run the hermetic verification commands:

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

# Repository documentation/bootstrap checks
nix develop --command python3 scripts/check_repository.py
```

`cargo build --workspace` compiles the Tauri desktop binary for the host
platform and is the default CI build smoke. Linux primary packaging is verified
with `scripts/build_release.py --bundles deb` (requires host `dpkg-deb`);
cross-platform bundles and release workflow prerequisites are documented in
[Release Packaging Guide](release-packaging.md). Default checks require no display server, PDM
server, Engine CLI, or FreeCAD.

## Authentication and OS-secure credential storage

`studio-core` provides `AuthManager` and the Tauri `auth_*` commands:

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
Task #3/auth UI will supply the token provider from the OS credential store.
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
cache.pin(&digest)?; // active workspace pins protect objects from GC
let outcome = cache
    .ensure_downloaded(&client, &digest, Some(size_bytes), &presigned_url)
    .await?; // outcome.hit / repaired_corrupt / bytes_downloaded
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
- Pins (`pin`/`pin_many`/`unpin`) persist atomically and are never evicted by
  GC, even under a smaller `max_bytes` bound. `gc` also removes stale `.tmp-*`
  files and unpinned corrupt entries; `stats()` reports deterministic counts.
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
  non-secret and persisted in localStorage; nothing sensitive is stored there.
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
  leakage. Heartbeat, transfer, release, lease expiry, and metadata cleanup are
  available from the same view.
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
from **Workspace flows → Working files → Open in CAD**. Configure extension/OS
mappings in **CAD settings** (stored non-secret at
`~/.parametron/studio/cad-apps.json`). Launch uses direct process execution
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

## Application layout

```text
Cargo.toml                     Rust workspace root
crates/studio-core/            UI-independent domain foundation (future PDM client, config, cache)
crates/studio-ipc/             typed Tauri command/event IPC contract and serde types
apps/desktop/src-tauri/        Tauri v2 runtime shell, capabilities, icons, and platform integration
apps/desktop/web/              React/TypeScript/Vite UI (pnpm, Vitest, ESLint)
docs/                          Repository-local development docs and ADRs
scripts/                       Bootstrap/validation and release helpers
```

### Running the desktop shell locally

From `apps/desktop/web`, the `tauri` script delegates to the committed
`@tauri-apps/cli`:

```bash
nix develop --command pnpm --dir apps/desktop/web install --frozen-lockfile
nix develop --command pnpm --dir apps/desktop/web tauri dev
```

`tauri.conf.json` uses `../web` as the frontend root and `../web/dist` as the
production frontend distribution. The Rust shell exposes the scaffold `ping`
command and `studio://event` backend-ready event through `studio-ipc`; no
credentials, network calls, or OS privileged operations cross the scaffold IPC
boundary.

## Configuration and runtime data

Studio is a desktop client, not a server. Runtime configuration will include
the PDM base URL and user-selected local workspace paths; credentials are kept
in the OS-secure credential store via the Rust backend, never in the web
frontend or logs. The local content cache follows the PDM design contract:
`~/.parametron/cache/<sha256>` with content-addressed, integrity-checked
entries and platform-appropriate path resolution owned by Rust.

For PDM server setup and API workflows, see the
[parametron-pdm Production Operations Runbook](https://github.com/parametron-io/parametron-pdm/blob/main/docs/development/production-operations-runbook.md)
and [Local Development](https://github.com/parametron-io/parametron-pdm/blob/main/docs/development/local-development.md)
in the PDM repository. Studio never embeds PDM or Engine binaries.

## Related documents

- [Architecture and Invariants](architecture.md)
- [Testing Strategy](testing-strategy.md)
- [Documentation Map](docs-map.md)
- [ADR 0001: Desktop stack decision](../decisions/0001-tauri-v2-rust-react-web-frontend.md)
