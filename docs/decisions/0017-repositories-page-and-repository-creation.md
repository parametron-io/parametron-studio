# ADR 0017: Repositories List, Repository Creation, and Empty Repository State

## Status

Accepted

## Context

#31 makes a project's repositories reachable from sign-in in at most four
clicks, adds repository creation through PDM's existing
`POST /api/v1/projects/{project}/repos`, and makes newly created empty
repositories read as an intentional state instead of an error. PDM already
implements `create_repository` in the Rust client; Studio needed typed Tauri/IPC
wiring, the repositories UI, and empty-repository handling.

## Decision

- **Typed command:** Expose Tauri command `create_repository` backed by the
  existing `PdmClient::create_repository` method. IPC carries connection,
  project slug, repository slug (Identifier), and optional visibility; it
  returns the created `BrowseRepository`. Frontend wrapper lives in
  `lib/repositories.ts`.
- **Repository list:** `ProjectPage` calls `browse_repositories` with
  `includeArchived: false`, then hides repositories where `isConfigRepo` is
  true (the `.parametron` config repository is identified by PDM's flag, not by
  its slug/name) and defensively hides archived rows. Rows show identifier
  (`slug`), visibility, and default branch. No repository name field is
  requested because PDM repositories have no separate name in creation.
- **States:** Loading, empty (with **New repository** action), error with retry,
  offline with retry, and network-error offline state follow the Projects page
  rules. New repository is available from the section header when the list has
  content and from the empty state when it does not.
- **Creation form:** `NewRepositoryDialog` uses shared `Dialog`, `Input`,
  `Select`, `Button`, and `ErrorMessage` with copy in `catalogue.ts`. Fields are
  Identifier and Visibility only (`private` default, `internal`, `public`).
  PDM rules verified from source: slug regex `^[a-z0-9]+(?:-[a-z0-9]+)*$` max
  64, visibility parsed `private|internal|public` defaulting to private,
  repository visibility cannot exceed project visibility
  (`visibility_exceeds_project`, 400), duplicate slug returns 409
  `repository_exists`, missing/insufficient permissions return 403
  `forbidden`, archived project returns 409 `project_archived`, and new
  repositories start on default branch `main`.
- **Errors:** Studio does not pre-check PDM permission or visibility-ceiling
  rules. PDM codes are mapped to fields: `invalid_slug` / `repository_exists`
  → Identifier; `invalid_visibility` / `visibility_exceeds_project` →
  Visibility; `forbidden` → form-level clear permission message including PDM's
  answer; `project_archived` / `not_found` / other errors → form-level PDM
  answer with a clear fallback. Values stay in the form after errors.
- **Single submission and dropped connections:** Enter and double click are
  guarded so only one request is sent while pending. A network-class failure
  never auto-resends: Studio refreshes `browse_repositories`; a matching
  identifier in the refreshed list is reported on the Identifier field as
  possibly created, otherwise the form says the list was refreshed and to
  check before retrying.
- **Stale responses:** Dialog unmount + mounted guards and the shell's
  server+user identity keying ensure a late create response after session
  expiry, user change, or server change cannot navigate the new session to the
  repository.
- **Success and empty repositories:** Success updates the list and opens the
  new repository route; Back returns to the project and re-fetches the list.
  PDM returns an empty tree (`commitSha == ""`, zero entries) for a new
  repository; BrowserWorkspace renders a clear "No commits yet" EmptyState
  instead of an error or a generic directory-empty message.
- **Opt-in live test:** Add ignored
  `pdm::tests::real_pdm_create_project_and_repository_smoke` requiring
  `PARAMETRON_STUDIO_REAL_PDM_URL` and
  `PARAMETRON_STUDIO_REAL_PDM_TOKEN`; it creates a unique project and
  repository through the Rust client.

## Consequences

- Existing PDM client methods remain the single owner of repository creation
  contracts and validation.
- The config repository never appears in normal repository lists while the
  frontend intentionally relies on `isConfigRepo`.
- Sign-in → project → repository is three clicks (≤4 required), covered by an
  App integration test.

## Verification

- Rust tests pin the existing PDM client `create_repository` POST payload/path
  and the typed Tauri command success, duplicate `repository_exists`,
  `visibility_exceeds_project`, and `forbidden` mappings; the opt-in live test
  is ignored by default.
- Frontend tests cover repository list fields/hiding config+archived repos,
  loading/empty/error/offline states, identifier/visibility/permission/
  archived-project errors with preserved values, single-flight Enter/double
  click, dropped-connection refresh without resend (matching/non-matching),
  success navigation/list update, ≤4-click sign-in→project→repository walk,
  stale responses after session expiry with user/server changes, and clear
  empty-repository state with no error.
- Screenshots: repositories filled, repositories empty, New repository form,
  and empty repository page in dark/light themes at 960×640
  (`docs/screenshots/0017-*.png`).
