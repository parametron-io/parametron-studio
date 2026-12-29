# ADR 0022: Pull Request Review Actions, Comments, and Conflict Resolution

## Status

Accepted

## Context

Studio #43 added PR creation, PDM mergeability blocker rendering, and changed
files/diff views. #44 completes the mutating review and merge workflow while
keeping PDM authoritative for permissions, approvals, and merge readiness.

## Decision

- **Typed request-review layer:** Existing `PdmClient` / `WorkflowService`
  review and release methods are reused unchanged. Added typed
  `PdmClient::request_pull_request_review` and
  `WorkflowService::request_pull_request_review` for
  `POST /api/v1/repos/{repo}/pull-requests/{number}/request-review` (PDM
  contract: returns review-request marker with dismissed/current-head review ids
  and `new_commit_required` when only current-head changes-requested blockers
  remain), plus IPC/Tauri `pull_request_request_review` mapping.
- **PR detail actions:** Open pull requests expose a Review comment textarea and
  actions wired to existing PDM endpoints:
  - **Approve** → existing `pull_request_review_add` status `approved`;
  - **Request changes** → `pull_request_review_add` status `changes_requested`;
  - **Comment** → `pull_request_review_add` status `commented`;
  - **Ask to review again** → new `pull_request_request_review`;
  - **Merge into main** → existing `pull_request_release` without resolution.
  Reviews/comments are rendered in order; successful mutations refresh PR detail
  (keeping the newly returned review visible) so PDM's updated mergeability is
  authoritative. Approved-but-unmerged PRs can receive new source commits and
  still use **Ask to review again**; PDM's `new_commit_required` refusal is shown
  clearly without losing review text.
- **Zero-approval direct merge:** Studio derives UI visibility only from PDM
  blocker data: if an `approval_required` blocker exists with `details.required`
  greater than 0, **Approve** is shown instead of **Merge into main**; when no
  approval blocker is present (or PDM reports `required: 0`), **Merge into main**
  is shown directly without requiring Approve. No permission/approval policy is
  recomputed in Studio.
- **Conflict resolution:** `merge_conflict` details are extracted into a dialog
  listing conflicting paths/kinds/reasons (including CAD binary files) and asking
  explicitly **Keep source version** or **Keep target version**. The selected
  `source`/`target` resolution is sent to `pull_request_release`; cancel leaves
  state unchanged; PDM errors render with code/message/details.
- **Refusals and guards:** PDM errors (`approval_required`,
  `changes_requested_blocked`, `workflow_guard_failed`, `merge_in_progress`,
  `self_review_not_allowed`, `forbidden`, `invalid_review`,
  `new_commit_required`, archived/read-only, stale/busy states) map to clear
  messages and preserve typed input. All mutating actions share a synchronous
  single-flight double-click guard, are disabled offline while existing data is
  preserved, and capture mounted/auth/connection/identity so late responses after
  session expiry or user/server change are ignored.
- **Out of scope:** On-model review notes blocking merge, issue auto-close
  linking UI, workflow settings editing (Step 5), 3D CAD comparison.

## Consequences

- Studio surfaces only PDM's decisions and sends explicit user intent/choices;
  no hidden local policy engine exists.
- Direct merges when zero approvals are required, approved-PR re-review flows,
  and CAD/text conflict choices are explicit and guarded.

## Verification

- Core/desktop tests cover typed request-review client/IPC/Tauri contract,
  request body/path, marker mapping, and no token leakage.
- Frontend tests cover Approve/Request changes/Comment single-flight and refusal
  mapping, direct Merge when approvals needed is 0, approval refresh to direct
  merge, Ask to review again success/`new_commit_required`, CAD conflict dialog
  sending target resolution, PDM refusal details, offline disabled actions, and
  stale responses after session/server changes.
- Screenshots: review actions, direct merge, and conflict resolution dialog in
  dark/light 960×640 (`docs/screenshots/0022-*.png`).
