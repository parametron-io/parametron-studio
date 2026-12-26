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

## Bootstrap validation

The bootstrap commit contains documentation, repository configuration, and the
devShell only; application crates are introduced by the first Phase task. The
canonical bootstrap check is:

```bash
nix develop --command python3 scripts/check_repository.py
```

It validates required repository files, Markdown local links/fences, and the
bootstrap documentation map. It is hermetic and requires no network or PDM
server.

## Planned application layout

The first Phase task scaffolds the Tauri v2 application and Rust workspace. The
intended layout is:

```text
Cargo.toml                     Rust workspace root
crates/studio-core/            PDM API client, config, error model, local cache, domain logic
crates/studio-ipc/             typed Tauri command/event and process/network boundaries
apps/desktop/src-tauri/        Tauri v2 runtime shell and platform integration
apps/desktop/web/              React/TypeScript/Vite UI (pnpm)
docs/                          Repository-local development docs and ADRs
scripts/                       Bootstrap/validation and release helpers
```

Commands will be documented here when the scaffold task lands:
`cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`,
`cargo test --workspace`, and frontend `pnpm` lint/typecheck/test/build
commands. Keep the canonical commands in this document and in
[Testing Strategy](testing-strategy.md) in sync with the scaffold.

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
