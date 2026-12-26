# ADR 0001: Tauri v2, Rust Backend, and React/TypeScript/Vite Web Frontend

- Status: Accepted
- Date: 2026-12-26

## Context

Parametron Studio is the desktop client for the Parametron product flow
(`Studio -> PDM -> Runner -> Engine -> CAD adapter`). It must deliver high
native desktop performance and a high-quality desktop experience while leaving
room for later 3D viewers, `.xlsx`/`.docx`/`.pdf` document viewers, and
advanced pull-request approval screens. The foundation should avoid embedding
PDM server logic or CAD runtimes and must keep credentials and filesystem work
out of the web layer.

## Decision

Use **Tauri v2** with a **Rust backend** and a **React + TypeScript + Vite**
web frontend managed with **pnpm**:

- **Rust backend (`crates/` + Tauri shell)** owns PDM HTTP/SSE communication,
  authentication/session/API-token handling and OS-secure credential storage,
  configuration, `~/.parametron/cache/<sha256>` content-addressed cache and
  integrity checks, workspace/file operations, notification stream ingestion,
  and local CAD application process launching. It exposes typed Tauri
  commands/events to the frontend.
- **React/TypeScript/Vite frontend** owns desktop UI/UX, accessibility,
  keyboard-first navigation, virtualized lists/trees, diff/work-item/PR
  screens, and presentation of backend state. It does not store long-lived
  bearer tokens or duplicate PDM business rules.
- **Tauri v2** provides the cross-platform desktop shell, capability/permission
  model, native window/webview integration, and bundling path without bundling
  a full browser runtime like Electron.

### Why these choices

- Tauri v2 with Rust gives native-speed filesystem/cache/network/process work,
  a small runtime footprint, and a strict command/event IPC boundary that keeps
  secrets and OS operations in Rust while keeping UI development fast in the
  web stack.
- React + TypeScript + Vite offers the broadest ecosystem for high-quality
  desktop UI, virtualization, accessibility tooling, and future viewers
  (WebGL/three.js, PDF/Office document rendering libraries) while keeping
  strong typing at the Rust IPC boundary.
- pnpm provides deterministic, content-addressed dependency installs and fast
  workspace-friendly frontend builds.

### Constraints and risks

- Tauri uses each OS's system webview (WebKitGTK on Linux, WKWebView on macOS,
  WebView2 on Windows), so UI/rendering performance and future viewer behavior
  must be validated per target OS; the Phase foundation includes cross-platform
  CI/build checks and benchmarks.
- Future 3D/Office/PDF viewers must be introduced behind a dedicated viewer
  host boundary (later Studio phase) so they do not compromise startup
  performance, IPC security, or cache integrity.
- No embedded PDM server, no Go/PDM binaries inside Studio, no direct bare-Git
  access, and no CAD-native automation in Studio.

## Consequences

- The bootstrap repository contains the Tauri/React toolchain contract and
  document language decisions; the first Phase task scaffolds the application
  and test layers.
- Desktop performance and quality claims require repeatable benchmarks and
  packaged smoke tests, not only webview development builds.
- Future viewer/approval features can be added as separate bounded Phase tasks
  without changing the core Rust/Web boundary.

## Related architecture

- [Architecture and Invariants](../development/architecture.md)
- [Local Development](../development/local-development.md)
- [Testing Strategy](../development/testing-strategy.md)
- [PDM Design Manifest](https://github.com/parametron-io/parametron-docs/blob/main/docs/pdm/manifest.md)
