# ADR 0020: Open in FreeCAD and Automatic Local Change Refresh

## Status

Accepted

## Context

Studio #39 exposes the configured FreeCAD executable through the workspace
file list and keeps the local change list fresh while a user edits files in
FreeCAD. The existing safe CAD launch boundary already validates tracked
workspace files, resolves commands, applies literal safe arguments (no shell),
detaches children, and forwards only an environment allowlist.

## Decision

- **Open in FreeCAD action:** The Working files action is labelled `Open in
  FreeCAD` and calls the existing typed `cad_open_workspace_file` command.
  Settings continues to save the FreeCAD executable into the non-secret
  per-platform `cad-apps.json` FreeCAD entry; no new launch path or shell is
  introduced.
- **FreeCAD resolution fallback:** `CadLaunchService` gains
  `launch_workspace_file_in_freecad`, using the same workspace/file validation,
  executable resolution, argument builder, detached launch, and allowlisted
  environment as extension-mapped launches. Tauri `cad_open_workspace_file`
  first uses the extension mapping and, only when that reports
  `cad_application_not_configured`, falls back to the configured FreeCAD
  command so `Open in FreeCAD` works for other tracked CAD extensions too.
- **Clear errors:** `cad_application_not_configured`, `freecad_not_found`,
  `cad_application_not_found`, `cad_application_not_executable`,
  `workspace_file_not_checked_out`, and `cad_launch_failed` map to explicit
  messages naming FreeCAD/Settings or the unavailable workspace file. Errors
  never expose tokens, commands, or environment variables.
- **Automatic local refresh:** WorkspacePanel listens to window `focus` and
  `document.visibilitychange` (visible) and polls every second while visible
  (`WORKSPACE_REFRESH_INTERVAL_MS`). Each refresh calls local `workspaceLoad`
  only, so saved files appear in the change list without manual reload and
  offline local work still refreshes while server actions stay paused. Refresh
  skips while a workspace action is busy and keeps the existing session/user/
  server identity guards, request-id stale protection, and late-response
  suppression.
- **Unchanged protections/scope:** Session expiry, user/server change, offline
  server-action pausing, check-in/checkout/release guards, and read-only
  semantics remain unchanged. No SolidWorks adapter, CAD-native preview, or
  automatic check-in is added.

## Consequences

- FreeCAD launch remains confined to one safe Rust boundary and configured
  executable; missing configuration or unreadable files produce actionable
  messages.
- The change list updates automatically after external saves/focus/visibility
  or within the polling interval, including offline.

## Verification

- Core test verifies FreeCAD fallback launch for a tracked `.step` file with
  configured `fcstd` mapping and fake launcher, safe argument passing, and
  `cad_application_not_configured`/`cad_application_not_found`/
  `workspace_file_not_checked_out` errors; existing launch safety tests continue
  to cover argument injection, environment allowlist, detached process, and
  missing file/config.
- Frontend tests cover Open in FreeCAD success and clear error messages,
  auto-refresh on window focus, polling refresh after save, offline local
  refresh with no server calls, and ignoring auto-refresh after session expiry.
- Screenshots: Open in FreeCAD success, auto-refreshed changes, and FreeCAD
  not-configured error in dark/light 960×640
  (`docs/screenshots/0020-*.png`).
