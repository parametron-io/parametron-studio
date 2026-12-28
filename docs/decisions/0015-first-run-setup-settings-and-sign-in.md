# ADR 0015: First-Run Setup, Saved Non-Secret Settings, and Dedicated Sign-In Screen

## Status

Accepted

## Context

A fresh Studio profile previously depended on inline connection and sign-in
controls in Settings, persisted connection/workspace values in `localStorage`,
and sent users to Projects when an authenticated session expired. #29 requires
one first-run setup, a dedicated sign-in screen, saved non-secret preferences,
and returning the same user to the same page after session expiry.

## Decision

- **Settings storage:** Rust owns `~/.parametron/studio/settings.json` with a
  `version` field (`1`) and atomic fsync+rename writes. Stored fields are the
  PDM server URL, explicit insecure-HTTP confirmation, the workspace folder
  (default `~/Parametron`), and whether setup completed. Passwords, tokens, and
  other credentials never enter this file; credentials stay in the OS-secure
  credential store only.
- **Damaged files:** Unparseable or unsupported settings files are copied to
  `settings.json.corrupt`; Studio starts with defaults and surfaces the
  warning so startup is never blocked.
- **Legacy migration:** Existing `parametron-studio:connection` and
  `parametron-studio:workspace-root` localStorage values are migrated once to
  `settings.json` when no settings were completed, then removed. New frontend
  code no longer writes connection/workspace data to localStorage.
- **Workspace and FreeCAD settings:** The Workspace screen initializes its
  folder from the saved workspace setting. FreeCAD selection continues to use
  `~/.parametron/studio/cad-apps.json`; updating it preserves all other
  configured applications and platforms. First-run discovery checks PATH and
  usual Linux/Windows install locations; when not found the user can browse or
  skip.
- **Native dialogs:** Tauri grants only `dialog:allow-open` (no save/write
  dialog permissions) through the dialog plugin for workspace/folder and
  FreeCAD executable selection.
- **First-run and sign-in:** A fresh profile completes server, workspace, and
  FreeCAD setup in a dedicated screen, then signs in on a dedicated sign-in
  screen showing the server address with a Change action. Wrong password,
  unreachable server, certificate verification failure, and unavailable OS
  password vault (Secret Service/keyring) produce distinct user-facing
  messages. Sign-in errors are classified from codes, not message regexes.
- **Session expiry and route restoration:** Expiring sessions open the sign-in
  screen as an overlay while keeping the shell and feature components mounted,
  preserving in-progress text input. Re-authenticating the same user against
  the same server returns to the same page. Changing the server address or
  signing in as a different user resets navigation context to Projects and
  blocks old history entries.
- **Server health states:** `checking`, `connected`, `offline`, `signed_out`,
  `session_expired`, and `server_problem`. Unknown validation/server errors
  (including 500/502 or unexpected status responses) show `server_problem`
  instead of staying on `checking`; the next periodic/focus validation check
  recovers the status. Network failures never clear the local session.
- **Certificate classification:** Transport errors whose source chain reports
  a TLS certificate failure receive `certificate_error` so the sign-in screen
  can distinguish certificate problems from unreachable servers.

## Consequences

- Existing users keep their connection/workspace preferences via the one-time
  localStorage migration.
- Spreadsheet-free, non-secret settings are inspectable and versioned, while
  secret material remains exclusively in the OS keyring.
- The sign-in overlay preserves draft state at the cost of keeping the shell
  mounted behind session-expiry sign-in.
- Future settings additions must bump or extend the settings schema and keep
  validation/atomic-write guarantees.

## Verification

- Rust unit tests cover settings round-trip/versioning, damaged-file backup
  and defaults, one-time legacy migration, unwritable workspace folder,
  server URL validation, FreeCAD discovery (found/not-found, Linux/Windows),
  and CAD config updates preserving other applications.
- Frontend tests cover first-run setup with FreeCAD not found and skip,
  damaged-file warning, localStorage migration once and cleanup, unwritable
  folder errors, credential-store-unavailable messaging, distinct sign-in
  errors, server-problem recovery, same-page session-expiry return with
  preserved typed text, and Projects reset on server/user change.
