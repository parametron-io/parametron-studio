# ADR 0026: Local Settings in `settings.toml`

## Status

Accepted. Replaces the storage part of
[ADR 0015](0015-first-run-setup-settings-and-sign-in.md) and the configuration
file of [ADR 0009](0009-safe-local-cad-application-opening.md).

## Context

What a person sets on their own computer was spread over `settings.json`,
`cad-apps.json`, and the web page's `localStorage`. Default values were filled
in, so Studio could not tell "not chosen yet" from "chosen". People who manage
their computer with files, for example with home-manager on NixOS, had no single
file to manage.

## Decision

- **One text file:** `~/.parametron/studio/settings.toml` holds the server, the
  work folder, the theme, and the CAD applications. A missing value means "not
  chosen yet". There is no separate "setup completed" flag.
- **The file belongs to the user:** it is written with `toml_edit`. Comments,
  order, and keys Studio does not know stay.
- **Partial, atomic saves:** a save changes only the given values, one save at a
  time, with fsync and rename. When any value is refused, nothing is written. A
  link is kept and its target is written.
- **CAD applications:** `[cad.<id>]` with `path` for this computer. `args`
  (`{file}`), `name`, and `extensions` are optional for FreeCAD. Commands of
  other systems live under `[cad.<id>.platforms.<os>]`.
- **Theme:** the file is the source. `localStorage` keeps a copy only so that
  the first paint has the right colours.
- **Read-only file:** Studio uses it and never replaces it. Saves return
  `settings_managed`, and Settings shows the path and disables the fields.
- **Damaged file:** copied to `settings.toml.corrupt`. Studio starts with
  nothing chosen and shows a warning. Loading never replaces the file.
- **Moving over from 0.1.0, once:** only when `settings.toml` does not exist.
  Studio writes it, reads it back, compares, and then renames the old files to
  `*.bak`. When a step fails, the old files stay in use and the move is tried
  again at the next start. A damaged `cad-apps.json` stays where it is, with a
  warning. An unfinished 0.1.0 setup counts as nothing chosen.

## Consequences

- Passwords, tokens, and setup codes never enter this file.
- Going back to 0.1.0 needs the `.bak` files renamed by hand.
- Unreadable `[cad]` sections do not stop Studio from starting. They are
  reported when CAD applications are used.

## Verification

Rust tests in `settings_tests.rs` cover first start, partial saves, kept
comments, refused values, moving over, a failed move, damaged and read-only
files, links, saves at the same time, and CAD applications with several systems.
Frontend tests cover the theme move, a read-only file, and the CAD warning.
