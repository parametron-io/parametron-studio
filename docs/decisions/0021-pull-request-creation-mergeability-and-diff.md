# ADR 0021: Pull Request Creation, PDM Mergeability Checklist, and Changed Files Diff

## Status

Accepted

## Context

Studio #43 exposes pull request creation and inspection backed by PDM #109/#110:
`POST /pull-requests` (existing Rust PDM client method), PR detail with PDM
`mergeability` (`mergeable`, `blockers`), and
`GET /pull-requests/{number}/diff` with binary-aware changed files.

## Decision

- **Typed PDM/IPC/Tauri layers:** Existing `PdmClient::create_pull_request` and
  `WorkflowService::create_pull_request` are reused unchanged and exposed via
  new typed Tauri command `pull_request_create`. `PdmClient` gains
  `get_pull_request_diff` (`GET /api/v1/repos/{repo}/pull-requests/{number}/diff`
  with optional exact `path`, `limit`, `offset`), `WorkflowService` forwards it,
  and `pull_request_diff` maps the response to the existing camelCase diff DTO.
  PDM `WorkItem.mergeability` (`mergeable`, ordered `blockers[{code,message,details?}]`)
  is added to the core model and mapped onto `WorkItemIpc.mergeability` in PR
  detail responses; no Studio-side policy/rule calculation is performed.
- **PR list and creation dialog:** `PullRequestsTab` replaces the legacy PR
  review/release panel in WorkItemsWorkspace. It lists PRs from
  `pull_requests_list` (state filter, loading/empty/error/offline states), shows
  the selected PR summary, and provides a **New pull request** dialog with
  source branch, target branch (default repository default branch), title, and
  optional body. Form Enter/button double-clicks share a synchronous single-flight
  guard; PDM errors (`branch_not_found`, `invalid_pull_request`, `invalid_request`,
  `forbidden`, auth/session/network) map to clear messages while preserving
  typed fields. Success closes the dialog, refreshes the list, selects the
  created PR, and shows its detail.
- **Before it can be merged:** PR detail renders the exact
  `mergeability.blockers` array in PDM order with each blocker's `code` and
  `message` (or `Ready to merge` only when PDM reports `mergeable: true` with no
  blockers). Missing mergeability (e.g. closed PR) is shown as not reported by
  PDM. No approve/request-changes/merge controls, issue-closing UI, or on-model
  notes are added.
- **Changed files and diffs:** PR detail loads `pull_request_diff`, renders
  deterministic changed files with change type/truncation, shows text patches
  from PDM, and for binary/CAD files shows only the safe binary summary plus
  **Open in FreeCAD** (using the existing local CAD launch command and workspace
  path); no 3D comparison or CAD-native preview is added.
- **Loading/errors/offline and guards:** list/detail/diff effects expose loading,
  empty, and error states; when offline existing list/detail/diff data is
  preserved, filters/selections/server actions and New pull request are
  disabled, and no fetch is issued. Effects clean up stale responses on
  session expiry, repository/connection/user change; create/diff/CAD actions
  check mounted/auth/identity/connection before applying late results.
- **Out of scope:** 3D CAD comparison, "Closes #42" linking UI, on-model review
  notes, and Approve/Request changes/Merge actions; #44 work is not started.

## Consequences

- Users can create PRs, see PDM's authoritative mergeability blockers, read
  text diffs, and open CAD files in FreeCAD from the PR view.
- Studio never recomputes policy rules or machine-diffs CAD geometry.

## Verification

- Core tests cover typed PR create/diff calls, query encoding, binary-aware diff
  DTO, and `mergeability` (`mergeable`, ordered blockers/details) decoding.
- Desktop tests cover `pull_request_create`/`pull_request_diff` command mapping
  and mergeability IPC mapping without leaking tokens.
- Frontend tests cover PR creation single-flight double click/Enter, clear PDM
  error mapping with preserved fields, exact blocker rendering/order and absence
  of review/merge/3D actions, text diff vs CAD-only Open in FreeCAD, loading/
  empty/error states, offline preservation, session-expiry and server-change
  stale-response guards.
- Screenshots: PR list, New pull request dialog, Before it can be merged
  checklist, and changed files/diff/CAD view in dark/light 960×640
  (`docs/screenshots/0021-*.png`).
