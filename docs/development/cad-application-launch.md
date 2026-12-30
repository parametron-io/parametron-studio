# Local CAD Application Launch Guide

Studio can open a checked-out workspace file in the user's configured local CAD
application. This is a local desktop process launch only: Studio never mutates
CAD documents through native APIs, embeds CAD/Engine runtimes, or executes
Engine/FreeCAD jobs.

## Configuration

Non-secret configuration lives in the `[cad.<id>]` sections of
`~/.parametron/studio/settings.toml`. For FreeCAD on this computer the path is
enough:

```toml
[cad.freecad]
path = "/usr/bin/freecad"
```

Everything else is optional:

```toml
[cad.freecad]
path = "/usr/bin/freecad"                # command on this computer
args = ["{file}"]                        # default
name = "FreeCAD"                         # default for freecad, else the id
extensions = ["fcstd", "step", "stl"]    # default for freecad: ["fcstd"]

[cad.freecad.platforms.windows]          # only for a file shared by computers
path = 'C:\Program Files\FreeCAD\bin\freecad.exe'
```

`path` directly under the application wins over `platforms` for the current
system. `platforms.default` is used when nothing else fits. An application
without any `path` is ignored.

**Workspace flows → CAD settings** shows the same configuration as JSON.

Validation rules:

- Names must be non-empty.
- Extensions are simple names (case-insensitive, no dots/separators) and must
  map to only one application.
- Platform keys must be `linux`, `macos`, `windows`, or `default`.
- Commands must be non-empty; absolute paths or bare executable names resolved
  through `PATH` (no shell); relative paths are rejected. Unix binaries must be
  executable; symlinks resolve to regular executable files.
- Arguments must not contain NUL bytes. `{file}` is replaced with the resolved
  absolute workspace file path; if no argument contains `{file}`, the file path
  is appended as the last argument. Arguments are passed as a literal vector
  (never interpolated into a shell).

The desktop **Workspace flows → CAD settings** panel loads/saves this JSON with
validation feedback. Editing the file directly is also supported; a missing
file behaves as an empty configuration (`cad_application_not_configured` until
configured).

## Launch safety

`cad_open_workspace_file` / `CadLaunchService` performs:

1. Workspace metadata must exist and track the selected path; the local file
   must exist as a regular non-symlink inside the canonical workspace `files/`
   directory. Missing metadata/file or untracked paths return
   `workspace_file_not_checked_out`.
2. Extension/OS resolution must find a configured application/command, otherwise
   `cad_application_not_configured`.
3. Command resolution verifies existence/executability
   (`cad_application_not_found` / `cad_application_not_executable`).
4. Process launch uses direct `Command` with null stdio, cwd set to the
   canonical workspace `files/` directory, a cleared environment followed by
   only the allowlist (`PATH`, `HOME`, `USER`, `LOGNAME`, locale/timezone,
   `DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY`, `XDG_RUNTIME_DIR`,
   `DBUS_SESSION_BUS_ADDRESS`, `QT_QPA_PLATFORM`, and standard Windows system/
   profile vars), Unix process group, and Windows detached/new-process-group
   flags. PDM/Studio/Engine tokens, passwords, secrets, cloud credentials, and
   unrelated environment variables are never forwarded.
5. Launch returns immediately with application id/name, file path, resolved
   program, literal args, and pid; Studio does not wait for or supervise the CAD
   process.

Stable error codes: `cad_config_invalid`, `cad_config_io_failed`,
`cad_config_home_unavailable`, `workspace_file_not_checked_out`,
`cad_application_not_configured`, `cad_application_not_found`,
`cad_application_not_executable`, `invalid_cad_command`,
`invalid_cad_argument`, `cad_launch_failed`.

## UI usage

1. Check out a repository in **Workspace flows**.
2. In **Working files**, click **Open in FreeCAD** next to a tracked file. Success
   shows the opened file, application name, and pid; missing/unconfigured/
   non-executable cases show deterministic feedback.
3. Use **CAD settings** to paste/edit the JSON configuration and save.

## Verification

```bash
nix develop --command cargo test -p studio-core cad_launch::tests
nix develop --command cargo test --workspace
nix develop --command cargo clippy --workspace --all-targets -- -D warnings
nix develop --command pnpm --dir apps/desktop/web test
nix develop --command python3 scripts/check_repository.py
```

Hermetic tests create fake executable scripts and temporary workspaces to prove
argument safety (no shell interpolation with spaces/metacharacters), detached
launch timing, missing binary/file/config/extensions, and environment
minimization without needing a real CAD installation.


## Open in FreeCAD fallback

The workspace **Open in FreeCAD** action first resolves the tracked file's
extension through the configured CAD mapping. If no mapping covers that
extension, the backend falls back to the configured FreeCAD command for the
current platform (from Settings → FreeCAD location, stored under
`[cad.freecad]` in `settings.toml`). Both paths use the same safe launch boundary:
no shell, literal argument vector, file placeholder or appended canonical path,
detached process, minimal environment allowlist, and clear errors for missing
FreeCAD configuration, executable, or local file. Workspace changes refresh
automatically on window focus/visibility and every second while visible.
