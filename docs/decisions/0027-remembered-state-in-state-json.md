# ADR 0027: Remembered State in `state.json`

## Status

Accepted. Replaces the `localStorage` parts of
[ADR 0005](0005-read-only-repository-browsing-ui.md) (browser selection) and
[ADR 0018](0018-repository-checkout-workspace-and-lock-state.md) (Working on).

## Context

The "Working on" list and the last selection in the repository browser were in
the web page's `localStorage`, where nobody can see or back them up. They are
not settings: the program produces them, the user does not choose them. The
saved selection also did not say which server or user it belonged to.

## Decision

- **Own file:** `~/.parametron/studio/state.json`, with a `version` field.
  Settings stay in `settings.toml`
  ([ADR 0026](0026-local-settings-in-settings-toml.md)). Deleting `state.json`
  never changes a setting.
- **Server and user key:** every "Working on" entry and the browser selection
  carry `connectionKey` (`<server URL>|<username>`). Only the newest selection is
  kept, and it is used only when its key matches. Nothing is saved while nobody
  is signed in.
- **Read once, write through:** the frontend reads the file with `state_load`
  before the first screen, then works in memory. Each change is written with
  `state_save`, one write at a time. Rust replaces the file atomically (fsync
  and rename).
- **Missing or damaged file:** nothing is remembered and there is no message.
  The next change writes a new file.
- **Failed read or write:** Studio goes on. Only the error code is recorded in
  diagnostics. The next change tries to write again.
- **Moving over, once:** when there is no readable `state.json`, the "Working on"
  list is taken from `localStorage`. The old list is removed only after the
  file was written. The old selection has no server, so it is removed and not
  moved.

## Consequences

- Passwords, tokens, and setup codes never enter this file.
- `.parametron-workspace.json` in the work folder does not change.
- Two Studio windows running at the same time each keep their own list in
  memory, and the last write wins.

## Verification

Rust tests cover a missing, deleted, and damaged file, two users on one server,
a failed write, and the Tauri commands. Frontend tests cover moving over, a
failed move, failed reads and writes, write order, and a selection of another
server or user.
