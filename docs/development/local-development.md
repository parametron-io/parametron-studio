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
platform and is the default CI build smoke; full cross-platform packaging and
bundles are a later Phase task. Default checks require no display server, PDM
server, Engine CLI, or FreeCAD.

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
