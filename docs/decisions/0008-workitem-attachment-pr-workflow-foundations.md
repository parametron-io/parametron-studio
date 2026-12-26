# ADR 0008: WorkItem, Attachment, and Pull-Request Workflow Foundations

- Status: Accepted
- Date: 2026-12-26

## Context

Studio needs baseline workflow screens and backend commands for PDM WorkItems,
attachments, and pull request review/release operations. PDM owns WorkItem/PR
policy, typed field metadata, workflow rules, RBAC, attachment quota/limits,
presigned object transfers, and hybrid merge semantics. Studio must expose
these safely without reimplementing policy, leaking presigned URLs/tokens, or
silently resolving conflicts.

## Decision

- **Core workflow service (`crates/studio-core/src/workflow.rs`):**
  - `WorkflowService` wraps `PdmClient` + `ContentCache`:
    - WorkItems: list with forwarded filters (`kind`, `state`, `issue_type`,
      plus optional attachment filters), detail aggregate (WorkItem +
      comments), create/patch issue requests, comments, relations
      (`sub_issue`/`blocks` add/remove), linked paths set, and typed field
      diagnostics preserved from PDM `invalid_work_item_fields` details.
    - Attachments: local path/content-type/size pre-validation mirrors PDM's
      contract (safe POSIX path ≤255 chars, denied executable/script/html/active
      extensions, canonical content-type allowlist, positive size ≤25 MiB,
      SHA-256 computed locally); upload uses PDM
      `attachments/upload-target` → presigned PUT (no bearer auth, skips when
      `already_present`, verifies target sha/size) → metadata create; list
      returns metadata with presigned URLs stripped; download resolves a fresh
      presigned GET target and materializes through
      `ContentCache::ensure_downloaded` with a bounded UTF-8 preview for small
      text-like attachments; delete is metadata-only (PDM leaves object for GC).
      Quota/RBAC/size/type/duplicate errors keep stable PDM codes.
    - Pull requests: list/detail with live head/reviews, review submission
      (`approved`/`changes_requested`/`commented`, optional body/commit_sha),
      release with optional explicit `source`/`target` resolution after
      `merge_conflict`. Merge conflicts, `approval_required`, and
      `workflow_guard_failed`/transition/state errors preserve structured
      details for the UI while preserving config-repo policy diagnostics.
  - All returned WorkItem/attachment metadata strips presigned download URLs;
    presigned URLs/tokens never appear in Display/Debug or persisted state.
    Structured PDM error details are recursively redacted (URL/signature/
    secret/token/password/authorization/credential keys dropped, URL-like
    strings replaced/truncated) before exposing `safe_details()`.
- **Typed IPC + Tauri commands/events (`studio-ipc`, `apps/desktop/src-tauri`):**
  - Added WorkItem/attachment/review/comment/PR DTOs (camelCase, no URL fields),
    work item list/detail/create/patch/comment/relation/linked-path commands,
    attachment list/upload/download/delete commands, and PR
    list/detail/review/release commands. Local attachment paths expand `~/` and
    require absolute paths (`invalid_local_path`).
  - `IpcError` gains optional sanitized `details` (omitted when absent; existing
    error JSON unchanged) for field diagnostics, merge conflicts, and workflow
    policy diagnostics. Mutations emit typed `studio://event`
    `workflow-changed` events (`entityType`, `repoId`, `number`, `action`).
- **Frontend workflow screen (`apps/desktop/web`):**
  - App navigation adds **Work Items** with `WorkItemsWorkspace`: project/repo
    selection, Work items / Pull requests tabs.
  - Work items: filters + 50/page pagination + virtualized list, detail with
    typed field table/labels/body, create issue form (JSON typed fields with
    field-diagnostic error rendering), comments add/list, relations add/remove,
    linked paths update, attachments list/upload (absolute local path + path +
    content type allowlist) with size/quota/RBAC feedback, download-to-cache
    with text preview/truncated marker, metadata-only delete, empty/error
    states.
  - Pull requests: state filter + virtualized list, detail with branches/head
    SHA/reviews, review submission form, release action; `merge_conflict`
    renders conflict entries and requires explicit source/target resolution
    before retrying release; `approval_required`/`workflow_guard_failed`/state
    errors render policy details; success updates released state.
- **Tests:**
  - Hermetic Rust fake-server tests cover WorkItem filter/detail/comments/
    relations/linked paths/field diagnostics; attachment local validation
    (path/extension/type/empty/25 MiB), presigned upload body/no-bearer,
    `already_present`, quota error, metadata URL stripping, cached download
    hit/miss/text preview, metadata-only delete; PR list/detail/reviews/release
    conflict details + explicit resolution retry, config approval/workflow
    guard/state/invalid-review errors; URL/secret stripping.
  - Desktop fake-server test covers WorkItem command mapping and sanitized
    error details (conflicts retained; token/url keys removed); IPC tests cover
    camelCase DTOs/events and optional error details; frontend Vitest covers
    wrappers and WorkItemsWorkspace list/detail/create diagnostics/comments/
    relations/links/attachment upload/download/delete/quota error, PR review,
    merge-conflict resolution retry, approval/policy details, RBAC/empty/sign-in
    states.

## Consequences and boundaries

Advanced PR approval/merge UX, rich diff review comments, and document preview
viewers remain later Studio work; PDM remains authoritative for policy,
workflow guards, review/release permissions, attachment quota, and merge
semantics. Attachment upload currently reads local files up to 25 MiB into
memory before presigned PUT; streaming upload optimization can follow without
changing contracts. Document viewers and full WorkItem board views remain out
of scope.

## Related architecture

- [Architecture and Invariants](../development/architecture.md)
- [Work Items and Pull Requests Guide](../development/work-items-and-pull-requests.md)
- [Testing Strategy](../development/testing-strategy.md)
- [ADR 0004: Local Content-Addressed Cache with Integrity and Pin-Aware GC](0004-local-content-cache-integrity-and-gc.md)
- [PDM Design Manifest](https://github.com/parametron-io/parametron-docs/blob/main/docs/pdm/manifest.md)
