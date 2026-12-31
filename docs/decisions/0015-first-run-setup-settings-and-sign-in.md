# ADR 0015: First-Run Setup, Saved Non-Secret Settings, and Dedicated Sign-In Screen

## Status

Accepted. Settings storage is replaced by
[ADR 0026](0026-local-settings-in-settings-toml.md). The server question and the
sign-in screen are replaced by
[ADR 0029](0029-connect-to-a-server-and-company-sign-in.md). The first-run page is
replaced by [ADR 0031](0031-set-up-this-computer.md).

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
  configured applications and platforms. An absolute FreeCAD path must exist
  before either settings or CAD files are written. Clearing the field removes
  only the current platform's FreeCAD command while preserving other platforms
  and applications. First-run discovery checks PATH and usual Linux/Windows
  install locations; when not found the user can browse or skip.
- **Error presentation:** Tauri rejects with plain `{code, message}` objects,
  not `Error` instances; sign-in server changes and file/folder browse actions
  read the actual object message instead of replacing it with a generic
  fallback.
- **Native dialogs:** Tauri grants only `dialog:allow-open` (no save/write
  dialog permissions) through the dialog plugin for workspace/folder and
  FreeCAD executable selection.
- **First-run and sign-in:** A fresh profile completes server, workspace, and
  FreeCAD setup in a dedicated screen, then signs in on a dedicated sign-in
  screen showing the server address with a Change action. Wrong password,
  unreachable server, certificate verification failure, and unavailable OS
  password vault (Secret Service/keyring) produce distinct user-facing
  messages. Sign-in errors are classified from codes, not message regexes.
- **Session expiry and route restoration:** The shell is keyed by server URL
  and authenticated user identity. Expiring sessions suspend exactly that
  shell and open sign-in as an overlay, preserving route and in-progress text
  input for the same user/server. Manual logout unmounts the shell completely
  and resets navigation to Projects. A different user or changed server mounts
  a fresh shell and never shows the previous user's data.
- **Invalid-session triggers:** All typed data IPC wrappers and feature catch
  paths broadcast session-invalid errors; the notification stream's
  `unauthorized` state does the same. App immediately runs a single-flight
  `auth_validate_session` check (at most one concurrent check) instead of
  waiting for focus or the 60-second timer. When the session is really dropped,
  sign-in opens; the same user's re-authentication reloads data effects while
  component input state remains preserved.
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
