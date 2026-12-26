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
  immutable-once-written, atomic (temp+fsync+rename), verified by SHA-256 and
  size before use/promotion, concurrency-safe, and reclaimable without deleting
  files referenced by active workspaces. Checkout reports cached digests to PDM
  so only missing/changed objects are downloaded where the contract supports it.
- **Workspace safety:** checkout/check-in operates on explicit local working
  folders; local file state is tracked separately from cache; stale-base,
  lock-conflict, and read-only/partial states surface deterministic PDM errors
  and never silently overwrite user files.
- **CAD application opening:** Studio may launch the user's local CAD
  application for a workspace file through confined process spawning without
  shell interpolation and without automating CAD-native mutation. CAD/Engine
  execution behavior remains behind PDM/Runner/Engine contracts.

## Technology decision

- Tauri v2 desktop shell with a Rust backend and a React/TypeScript/Vite web
  frontend managed by pnpm. See
  [ADR 0001](../decisions/0001-tauri-v2-rust-react-web-frontend.md).

## Future viewer boundary

3D viewers, `.xlsx`/`.docx`/`.pdf` document viewers, and advanced PR approval
screens are planned for later Studio phases. The foundation must keep document
rendering isolated behind an extension/viewer host boundary so adding those
viewers does not compromise the core Rust IPC, cache, security, or startup
performance guarantees.

## Documentation conventions

All code, comments, documentation, issue, and PR content is English. Use
lowercase hyphenated multi-word documentation filenames and established
Parametron terminology. Start from [docs-map.md](docs-map.md) when adding or
moving documentation.
