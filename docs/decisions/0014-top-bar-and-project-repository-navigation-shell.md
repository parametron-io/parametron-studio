# ADR 0014: Top Bar and Project/Repository Navigation Shell

- Status: Accepted
- Date: 2026-12-28

## Context

The four-item sidebar no longer matched how users move through work. Studio
needs navigation that follows Projects / project / repository while keeping
all existing browser, workspace, work-item and pull-request functionality
reachable in repositories.

## Decision

- Replace the sidebar shell with a top bar containing the brand mark +
  `parametron` wordmark, a Back button on sub-pages, a breadcrumb
  `Projects / project / repository` (or Notifications/Settings), an empty
  reserved search slot without a dead input, PDM server status
  (`PDM connected`, `PDM offline`, `PDM session expired` derived from existing
  online/auth/error checks, never the local Rust backend status), notification
  button with unread badge, Settings button, and profile button.
- Navigation uses browser history entries (`studioRoute` state) for
  projects/project/repository/notifications/settings; repository section tab
  changes replace the current entry. Back works via the explicit Back button,
  Alt+Left/BrowserBack keyboard events, mouse back button (button 3), and
  browser `popstate`. Skip link, visible focus, and post-navigation heading
  focus remain intact.
- `ProjectsPage` lists visible projects; `ProjectPage` lists repositories for
  the selected project; `RepositoryPage` hosts existing features in tabs:
  Files (`BrowserWorkspace`), Workspace (`WorkspacePanel`), and Work items &
  pull requests (`WorkItemsWorkspace`). Each feature accepts an optional
  repository scope, skips its own project/repository selectors, and operates
  against the selected repository.
- `WorkspacePanel` rejects a loaded folder whose `metadata.repoId` differs
  from the scoped repository: it shows `This folder belongs to
  <project>/<repo>`, hides files and all operations (check-in, append,
  heartbeat, release, transfer, cleanup, Open in CAD), disables checkout, and
  keeps the folder input/Load workspace available so another folder can be
  chosen (actions also guard against invocation). Editing the folder field
  clears the loaded snapshot and invalidates in-flight loads; loaded-folder
  operations use the loaded workspace path (not draft input text), while
  checkout targets the field path, and responses from stale load requests are
  ignored.
- Secondary button hover states (`workspace-button-secondary`,
  `notifications-button-secondary`, `workflow-button-secondary`,
  `studio-button-secondary`) use `var(--surface)` instead of the primary acid
  hover background.
- Server status is the real PDM connection state (`checking`, `connected`,
  `offline`, `signed_out`, `session_expired`). Startup validates local auth
  with `auth_validate_session` when authenticated; window focus,
  visibilitychange and a 60 s interval revalidate; transport failures from any
  feature request broadcast a typed network-error event and immediately set
  offline without clearing the local session. Status mapping uses typed error
  codes (`invalid_credentials` and signed-out states are not offline; session
  codes map to session expired), never error-message regexes.
- The notification SSE stream is started/stopped once at App level while
  authenticated; App owns the unread count (deduplicating notification ids)
  and the stream state/retry/heartbeat, exposes the unread count in the top bar
  on every page, and refreshes the unread count from PDM whenever the stream
  becomes connected again. `NotificationInbox` listens to the same stream
  events for item updates and receives stream state via props, so opening the
  inbox while connected shows the connected state immediately and the same
  notification never increments twice.
- `statusFromError` maps typed credential-store failures
  (`credential_store_unavailable` / `credential_store_operation_failed`) to
  `signed_out` and surfaces the error message in the UI; unknown error codes
  no longer imply `offline`.
- Server address or authenticated user changes reset navigation to Projects,
  replacing the current history entry and tagging history entries with the
  connection/user context so Back cannot reopen a project/repository from the
  previous server/user.
- Profile menu (shared `Dialog`) contains user name, theme choice, and sign
  out. Connection/login controls and diagnostics export move to Settings;
  technical credential-store prose and local backend version text are removed
  from normal screens. Screens without implemented behavior (search) are not
  rendered as dead controls or "coming soon" placeholders.
- New shell/page/settings/profile text lives in `ui/catalogue.ts`; new screens
  use shared `ui/` primitives. First-run setup, dedicated sign-in screen, and
  project/repository creation remain for later issues (#29/#30/#31).
- Theme initialization moves to a small non-module `public/theme-init.js`
  loaded from `index.html` `<head>` before CSS/module scripts, eliminating the
  remaining dark first-frame flash in light mode. `check_accessibility.py`
  enforces the script location/order and the tokenized font-family rule.

## Consequences

- Every existing feature remains reachable inside its repository without
  asking for project/repository again; project and repository landing pages
  provide the hierarchy breadcrumb and back behavior.
- Shell tests cover navigation, scoped features, settings/profile actions,
  PDM server status, notifications unread count, back via button/keyboard/
  mouse, and accessibility.
