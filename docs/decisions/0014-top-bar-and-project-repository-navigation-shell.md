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
