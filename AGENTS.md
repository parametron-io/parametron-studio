# Parametron Studio Agent Guide

Cross-repository boundaries, commit messages, phase definitions, and workflow
rules are owned by the `parametron-ecosystem` skill and the canonical
[parametron-docs](https://github.com/parametron-io/parametron-docs) repository.
Read them before cross-repository work. This file covers only
repository-local `parametron-studio` rules.

## Repository scope

`parametron-studio` owns the Parametron Studio desktop client: desktop UI/UX,
the Tauri v2 Rust application backend, the React/TypeScript web frontend,
`~/.parametron/cache/<sha256>` local content cache, notification stream/inbox
presentation, local CAD application opening, and client-side `checkout
--append` workflows.

The product flow is:

```text
Studio -> PDM -> Runner -> Engine -> CAD adapter
```

Studio calls the PDM HTTP API through its Rust backend and respects PDM-owned
contracts for authentication, RBAC/visibility, storage quota, locks,
checkout/check-in, records, attachments, lifecycle, notifications, and audit.
Studio does not own PDM business rules, policy compilation, storage locks,
Engine validation/planning, record normalization, or CAD-native mutation.
Never embed PDM credentials in the web frontend or log bearer tokens/secrets.

## Technology baseline

The accepted stack is **Tauri v2 (Rust backend) + React/TypeScript/Vite web
frontend** managed with pnpm; see
[ADR 0001](docs/decisions/0001-tauri-v2-rust-react-web-frontend.md). Rust owns
OS/filesystem/cache/network/auth/process/event-stream integration and exposes
typed Tauri commands/events to the frontend. Keep the web layer free of raw
long-lived credentials and avoid duplicating PDM business rules in the client.

Future 3D, Office (.xlsx/.docx), and PDF viewers and advanced PR approval
screens are later Studio phases; do not add speculative viewer code while
building the foundation. Keep a clean extension boundary for them.

## Rust safety and quality rules

- **No `unsafe` code.** The workspace enforces `unsafe_code = "forbid"` in
  [Cargo.toml](Cargo.toml). Do not add `unsafe` blocks, `unsafe fn`,
  `unsafe impl`, or weaken/override this lint to work around borrow-checker or
  lifetime errors; fix ownership boundaries or data modeling instead.
- **No silent shortcuts in production code.** Avoid adding `.unwrap()`,
  `.expect()`, or unnecessary `.clone()` calls in non-test code; propagate
  errors explicitly using the crate's typed error types. The workspace enforces
  `clippy::unwrap_used = "deny"` and `clippy::expect_used = "deny"` in
  [Cargo.toml](Cargo.toml) (tests remain allowed via
  [clippy.toml](clippy.toml)). Keep `clippy` clean under `-D warnings` and
  review diffs for accidental shortcuts.

## Local environment and verification

When `flake.nix` / Nix is available, run commands inside the devShell:

```bash
nix develop --command python3 scripts/check_repository.py
```

The bootstrap repository currently verifies its documentation/links and
toolchain only. Phase tasks add Rust/frontend test commands and packaging
checks; follow the canonical commands in
[docs/development/local-development.md](docs/development/local-development.md)
and [docs/development/testing-strategy.md](docs/development/testing-strategy.md).
Default unit/frontend tests must remain hermetic; real PDM/external runtime
integration tests are explicit opt-in and must not silently fake a missing
sibling service.

## Documentation and boundaries

Start from [the documentation map](docs/development/docs-map.md). Public product
architecture and cross-repository PDM/Engine contracts stay in
`parametron-docs`; Studio-local procedures, commands, and decisions stay here.
All code, comments, documentation, issues, and PRs are written in English. Do
not invent unsupported behavior or future roadmap commitments to fill gaps.
