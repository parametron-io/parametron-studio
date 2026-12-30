# ADR 0009: Safe Local CAD Application Opening for Workspace Files

- Status: Accepted. The configuration file is replaced by
  [ADR 0026](0026-local-settings-in-settings-toml.md).
- Date: 2026-12-26

## Context

Studio may open a checked-out workspace file in the user's configured local CAD
application. This is a local desktop process-launch boundary, not CAD-native
mutation/automation, an embedded CAD runtime, or Engine/FreeCAD execution.
Launching must avoid shell interpolation/injection, pass only the resolved
workspace file path and literal argument vector, use a safe cwd/environment,
detach the child process, report missing application/file deterministically,
and never expose PDM/runner/Engine/cloud credentials to the child process.

## Decision

- **Core launcher (`crates/studio-core/src/cad_launch.rs`):**
  - Non-secret config at `<home>/.parametron/studio/cad-apps.json`
    (`CadLaunchConfig`, version 1) maps applications to file extensions and
    OS-specific commands (`linux`/`macos`/`windows`, with `default` fallback):
    ```json
    {
      "version": 1,
      "applications": [
        {
          "id": "freecad",
          "name": "FreeCAD",
          "extensions": ["fcstd", "step", "stp", "iges", "stl", "dxf"],
          "platforms": {
            "linux": {"command": "/usr/bin/freecad", "args": ["{file}"]},
            "windows": {"command": "C:/Program Files/FreeCAD/bin/FreeCAD.exe", "args": ["{file}"]},
            "default": {"command": "freecad", "args": ["{file}"]}
          }
        }
      ]
    }
    ```
    Validation enforces version 1, unique non-empty application ids, simple
    extensions without dots/separators mapped to only one application, allowed
    platform keys, non-empty commands, and NUL-free arguments. Config load
    defaults to an empty config when missing; save is atomic (temp+fsync+rename).
  - Extension/OS resolution picks the matching lowercase extension and the
    current OS command or `default`. Commands are either absolute executable
    paths or bare executable names resolved manually through the allowlisted
    `PATH` (no shell); relative paths are rejected. Unix executables must have
    execute bits; symlinks are resolved and verified as regular files.
  - Workspace file safety: `Workspace::load` must succeed, the path must be
    tracked in workspace metadata, exist as a regular non-symlink local file
    under the canonical workspace `files/` tree, and resolve inside that tree.
    Otherwise `workspace_file_not_checked_out` is returned. Only the resolved
    absolute workspace file path and literal configured arguments (with `{file}`
    placeholder replacement; file appended when absent) are passed—never a shell.
  - Process launch uses direct `Command` with `stdin/stdout/stderr` null, cwd set
    to the canonical workspace `files/` directory, `env_clear()` followed by a
    strict allowlist of display/locale/user/path variables
    (`ALLOWED_CHILD_ENVIRONMENT_KEYS`), Unix new process group (`process_group(0)`),
    and Windows `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP`. Credential-bearing
    variables (`PARAMETRON_*`, tokens, secrets, passwords, cloud keys,
    unrelated vars) are never forwarded. Launch returns immediately with pid and
    resolved program/args metadata without waiting for the child.
  - Stable error codes: `cad_config_invalid`, `cad_config_io_failed`,
    `cad_config_home_unavailable`, `workspace_file_not_checked_out`,
    `cad_application_not_configured`, `cad_application_not_found`,
    `cad_application_not_executable`, `invalid_cad_command`,
    `invalid_cad_argument`, `cad_launch_failed`. Errors contain no environment
    values, credentials, or shell-expanded argument vectors.
- **Typed IPC + Tauri commands (`studio-ipc`, `apps/desktop/src-tauri`):**
  - Added camelCase CAD config/launch DTOs and commands `cad_config_get`,
    `cad_config_save`, `cad_open_workspace_file` using managed
    `CadConfigState` (default canonical path or injected test path). Workspace
    root accepts `~/` expansion and requires absolute paths.
- **Frontend (`apps/desktop/web`):**
  - `lib/cad.ts` typed wrappers. Workspace files list adds **Open in CAD**
    actions; success shows opened file/application/pid; deterministic errors for
    missing local/untracked file, missing/non-executable application, missing
    config mapping, invalid config/command, and launch failures.
  - **CAD settings** panel loads/saves the non-secret config JSON with validation
    feedback and explains per-extension/OS mapping and credential-free launch.
- **Tests:**
  - Hermetic Rust tests use fake executable shell scripts and temporary
    workspace folders/metadata: config path/default/validation/roundtrip and
    duplicate-extension/version/platform rejection; fake launcher captures cwd,
    args, and env to prove exact argument passing for paths containing spaces
    and shell metacharacters (`; touch ... &&`), no injected files created,
    minimal env with `PARAMETRON_*`/AWS/PDM secrets absent while allowlisted
    `PATH`/`LANG`/`DISPLAY` pass; detached launch returns before a sleeping
    child completes and appends the file when no placeholder exists; missing
    workspace/file/tracked/local file, unsupported extension, missing binary,
    relative command, non-executable, invalid config, and platform resolution
    errors are deterministic.
  - Desktop test covers CAD config save/load roundtrip, no secrets in file,
    invalid save rejection, missing workspace file, and relative workspace root.
    IPC test covers camelCase CAD DTOs/response without environment material;
    frontend tests cover wrappers and WorkspacePanel Open in CAD/CAD settings.

## Consequences and boundaries

CAD-native document mutation/automation, embedded CAD runtime, Engine/FreeCAD
execution, and future in-app 3D/Office/PDF viewers remain out of scope. The
launcher only opens local tracked workspace files; it does not wait for or
supervise the CAD process, and it intentionally forwards only minimal display/
locale/user environment variables.

## Related architecture

- [Architecture and Invariants](../development/architecture.md)
- [CAD Application Launch Guide](../development/cad-application-launch.md)
- [Testing Strategy](../development/testing-strategy.md)
- [ADR 0006: Safe Local Workspace Checkout, Check-In, and Lock Lifecycle](0006-workspace-checkout-checkin-and-locks.md)
