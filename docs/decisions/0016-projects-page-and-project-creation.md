# ADR 0016: Projects Page and Project Creation

## Status

Accepted

## Context

#30 turns the Projects page into the signed-in home screen: it lists projects the
user can see, filters by name, shows loading/empty/error/offline states, and
creates projects through PDM's existing `POST /api/v1/projects` endpoint. PDM
already implements `create_project` in the Rust client; Studio needed the
typed Tauri command and UI without duplicating PDM rules.

## Decision

- **Typed command:** Expose Tauri command `create_project` backed by the
  existing `PdmClient::create_project` client method. IPC carries connection,
  name, slug (shown as identifier), and optional visibility; it returns the
  created `BrowseProject`. JSDoc-free typed frontend wrapper lives in
  `lib/projects.ts`.
- **List:** `ProjectsPage` calls `browse_projects` with
  `includeArchived: false` and defensively filters `archivedAt`/`deletedAt`.
  Rows show name, description (when present), and visibility. A client-side
  filter matches project names case-insensitively. Loading, empty, error,
  offline and no-match states are explicit; the empty state offers
  "New project".
- **Form:** `NewProjectDialog` uses the shared `Dialog`, `Input`, `Select`,
  `Button`, and `ErrorMessage` components with all copy in `catalogue.ts`.
  Fields are Name, Identifier, and Visibility (`private` default, plus
  `internal` and `public`, matching PDM's `ParseVisibility`). Identifier
  suggestion folds Turkish letters (`ş/ğ/ü/ö/ç/ı/İ`), strips diacritics and
  separators, collapses/trims hyphens, and truncates to PDM's 64-character
  slug limit. Symbols-only names suggest an empty identifier. Once the user
  edits Identifier manually, later Name edits do not overwrite it.
- **Errors:** Studio does not pre-check PDM permission rules. PDM responses are
  mapped by stable code: `project_exists` and `invalid_slug` to the Identifier
  field, `invalid_name` to Name, `invalid_visibility` to Visibility, and
  `forbidden` to a clear form-level permission message that includes PDM's
  answer. Entered values remain after every error.
- **Single submission:** A synchronous ref guard plus disabled controls make a
  double click or Enter submit only one request while a create call is pending.
- **Dropped connection:** On a network-class create failure Studio does not
  automatically resend. It refreshes `browse_projects`; if the refreshed list
  contains the same identifier, the Identifier field explains that the project
  already exists and may have been created; otherwise the form explains that
  the list was refreshed and asks the user to check before retrying.
- **Stale responses:** The shell is already keyed by server + user. The dialog
  additionally ignores late success/error callbacks after unmount (including
  session expiry where the suspended Projects page hides the dialog, user
  change, or server change), so a late response can never navigate a new
  session to the created project.
- **Success:** On success the created project is opened via the normal project
  route; Back returns to Projects, which re-fetches the list and shows the new
  project.

## Consequences

- Project creation follows PDM validation/permission ownership; Studio only
  applies product copy and field placement.
- The identifier suggestion is deterministic and covered for Turkish letters,
  symbols-only names, and overlong names.
- A dropped create remains user-driven after the automatic list refresh, which
  avoids duplicate create attempts while still telling the user when the
  identifier now exists.

## Verification

- Rust tests cover the existing PDM client POST payload and the typed Tauri
  command mapping success, duplicate `project_exists`, and `forbidden` errors.
- Frontend tests cover identifier suggestion (Turkish letters, symbols-only,
  long names), manual identifier preservation, list/filter/archived/visibility,
  loading/empty/error/offline states, duplicate and permission errors with
  preserved values, double-click/Enter single request, dropped-connection list
  refresh with and without matching identifier, success navigation/back/list
  refresh, and late responses ignored after session expiry with user or server
  change.
- Screenshots: filled list, empty list, and New project form in dark and light
  themes at 960×640 (`docs/screenshots/0016-*.png`).
