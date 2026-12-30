# ADR 0018: Repository Checkout Workspace, Local Working On List, and Lock State

## Status

Accepted. The storage of the Working on list is replaced by
[ADR 0027](0027-remembered-state-in-state-json.md).

## Context

Studio #37 moves repository checkout to whole-repository `scope: "repo"`
locks backed by PDM #107/#108. The workspace UI must select only a branch
(existing or atomically new), materialize files under
`<workspaceFolder>/<project>/<repo>`, preserve on-disk read-only/writable
state, track locally checked-out repositories in a "Working on" list, show
other holders with expiry, renew locks in the background, and keep local work
while offline.

## Decision

- **Typed PDM/Tauri layer:** Existing Rust PDM client methods are not rewritten.
  `PdmClient` gains `list_repository_locks` (`GET /api/v1/repos/{repo}/locks`,
  PDM #108 contract: safe fields, path omitted for repo scope) and
  `list_branches` (`GET /api/v1/repos/{repo}/branches`); `CheckoutRequest` gains
  typed `create_branch` and `start_point` fields for atomic branch creation.
  Tauri commands: `workspace_checkout_repository` (fixed `scope: "repo"`,
  `paths: []`, `create_branch` from branch mode), `workspace_locks` (safe lock
  mapping), and `browse_branches`.
- **Checkout dialog:** `RepoCheckoutDialog` asks only for branch selection:
  existing branch (list from PDM) or new branch name created atomically via
  `create_branch: true`. No file/path, dependencies, partial, or lock-scope
  controls are shown. Enter and double-click use a synchronous single-flight
  guard; PDM `branch_exists`/`invalid_branch_name` map to the branch field,
  `lock_conflict` to a clear holder-aware form error, and values remain on
  error.
- **Workspace layout:** `workspace_checkout_repository` computes
  `<workspaceFolder>/<projectSlug>/<repoSlug>` and checks out with a root
  `files_layout: "root"` metadata mode so working files live directly under
  that repository folder (metadata remains `.parametron-workspace.json`).
  Existing legacy file/dependency workspace layout (`files/` subfolder) remains
  supported for old workspaces/tests.
- **Disk permissions:** Materialized files set OS permissions from PDM
  `writable`: locked writable files are writable; unlocked/read-only files are
  read-only on disk immediately. After a repo-scope check-in, PDM clears the
  repo lock (PDM #107), Studio clears lock metadata for the workspace and sets
  working files read-only; explicit release also returns files to read-only.
- **Working on:** Non-secret local entries are persisted in
  `localStorage` under `parametron-studio:working-on` keyed by
  server URL + username, storing project/repo slugs, branch, workspace path and
  lock metadata only (never passwords/tokens). Checkout adds an entry;
  successful check-in that clears the lock or explicit release removes it.
  Entries from another user/server are not shown.
- **Lock holder UI/background heartbeat:** Workspace loads active locks with
  `workspace_locks`. A repo lock held by another user displays
  `<username> has it` with expiry and disables Check out; an owned lock shows
  "You have it" with expiry. While a checked-out workspace has an active lock
  and the app is online, a 60-second interval calls `workspace_heartbeat`
  silently; errors never discard local state.
- **Offline:** When offline, local workspace load, changes, files, and the
  Working on list remain available; checkout, check-in, heartbeat, and release
  server actions are disabled and no lock polling/heartbeat is sent.
- **Session/user/server guards:** Handlers capture connection/identity and
  ignore late checkout/heartbeat/check-in/release responses after unmount,
  session expiry, user change, or server change; checkout dialog uses a
  captured session key and dialog unmount guard so a late response cannot add
  another user's Working on entry or mutate the new session view.
- **Out of scope preserved:** No movable panels, lock-transfer UI, partial
  checkout, 3D preview, Terminal, or Runs are added. Legacy append/transfer
  controls were removed from the workspace panel; backend compatibility methods
  remain untouched.

## Consequences

- Files live at the documented repository workspace path with accurate OS
  read-only/writable state.
- The frontend depends on the PDM #107/#108 safe lock contract and does not
  duplicate permission rules.
- Working On is local-only, per server+user, and survives offline reloads.

## Verification

- Core tests cover typed PDM branches/locks/repo checkout contracts, root
  layout under `<workspaceFolder>/<project>/<repo>`, writable/read-only disk
  permissions, repo-scope check-in clearing locks and making files read-only,
  and release making files read-only.
- Desktop Tauri test covers `workspace_checkout_repository`, `workspace_locks`,
  and `browse_branches` mapping and workspace path creation.
- Frontend tests cover branch-only checkout dialog (existing and atomic new
  branch), Enter/double-click single request, lock holder+expiry and disabled
  double checkout, background heartbeat interval, offline preservation,
  check-in/release read-only cleanup and Working on removal, and late responses
  ignored after session/user/server changes.
- Screenshots: checkout dialog, checked-out workspace/Working on, read-only
  files view, other-holder lock state, and offline state in dark/light themes
  at 960×640 (`docs/screenshots/0018-*.png`).
