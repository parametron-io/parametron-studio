# ADR 0006: Safe Local Workspace Checkout, Check-In, and Lock Lifecycle

- Status: Accepted
- Date: 2026-12-26

## Context

Studio needs safe desktop flows for PDM checkout, `checkout --append`, local
working files, modified-file tracking, presigned uploads, check-in with
`base_commit_sha` + idempotency, and lock heartbeat/transfer/release/expiry.
Working folders must stay separate from `~/.parametron/cache`, never touch PDM
bare Git/object storage, never silently overwrite user files, and never leak
raw credentials or presigned URLs into metadata/logs/web storage.

## Decision

- **Core workspace service (`crates/studio-core/src/workspace.rs`):**
  - Local layout is explicit `<workspace_root>/files/<repo-path>` with atomic
    metadata at `<workspace_root>/.parametron-workspace.json` (version 1,
    deterministic sorting). Metadata stores repository/project ids, branch,
    base commit, lock scope/group/expiry, conflicts/excluded paths, file
    records (path/sha256/size/base/locked/writable/lock id/group), and pending
    check-in retry identity. It never stores presigned URLs, tokens, or
    passwords.
  - Workspace roots must be absolute; relative paths, traversal/unsafe paths,
    symlinks, and overlapping workspace/cache trees fail deterministically
    (`workspace_path_must_be_absolute`, `unsafe_workspace_path`,
    `cache_workspace_overlap`). Workspace/cache separation is checked before
    creating workspace directories.
  - `WorkspaceService::checkout` calls PDM `checkout` (file/dependencies scope,
    partial flag) and persists safe metadata; `append` calls PDM
    `checkout/append` with the stored lock group/branch (server-side dependency
    resolution; no client graph traversal). Files are materialized from
    `ContentCache::ensure_downloaded` (streaming SHA-256/size verified) into the
    working tree via same-directory temp + fsync + verified hash + atomic
    rename.
  - Existing local files are never overwritten: matching content is
    `already_materialized`; differing content is preserved as
    `preserved_modified` and reported in `local_conflicts`/`files`. Read-only
    PDM files remain metadata `writable=false` and check-in rejects their
    modification with `read_only_path`.
  - `detect_changes` deterministically scans the working tree (rejecting
    symlinks) and emits sorted `add`/`modify`/`delete` changes with SHA-256/size
    and writable state against metadata.
  - `check_in` rejects expired local leases (`lock_expired`) and empty changes
    (`no_changes`), validates read-only paths, uploads `add`/`modify` objects
    through PDM `create_object_upload_target` + presigned PUT (no bearer auth,
    `already_present` skipped, target sha/size verified), and calls PDM
    `checkin` with `branch`, `base_commit_sha`, sorted changes, and an
    idempotency key. Pending retry identity (key + fingerprint) is persisted
    before the request so retries for an unchanged base/changes reuse the same
    key; PDM `request_hash` is server-computed. On success metadata base/files
    update and pending identity clears; PDM stale-base/lock-conflict/idempotency
    errors propagate with stable codes.
  - `heartbeat` calls PDM `locks/heartbeat` for the workspace group and stores
    `expires_at`; `lock_state` parses RFC3339 expiry and reports expired leases.
    `transfer_lock` requires exactly one of `user_id`/`username`, validates the
    lock id belongs to workspace metadata, calls PDM transfer, and marks the
    transferred file non-writable locally. `release_locks` calls PDM
    `DELETE /locks/{group}`, clears group/expiry/lock state, and preserves local
    files. `Workspace::cleanup_metadata` refuses while a lock group is active
    (`active_lock_group`) and otherwise removes only safe metadata (working
    files preserved).
- **Typed IPC + Tauri commands (`studio-ipc`, `apps/desktop/src-tauri`):**
  - Added camelCase DTOs and `workspace_checkout`, `workspace_append`,
    `workspace_checkin`, `workspace_heartbeat`, `workspace_transfer_lock`,
    `workspace_release_locks`, `workspace_load` (local metadata + changes +
    lease state), and `workspace_cleanup_metadata` commands. Tauri expands `~/`
    paths and rejects relative paths; commands require auth + managed cache
    state and map stable workspace/PDM/cache error codes. No DTO contains
    presigned URLs or raw tokens.
- **Frontend workspace view (`apps/desktop/web`):**
  - App navigation adds a Workspace view (`features/workspace/WorkspacePanel.tsx`)
    with non-secret workspace folder selection (localStorage), project/repo/
    branch/scope/paths/partial checkout form, append locks, check-in with
    optional idempotency key, heartbeat/release/transfer controls, tracked file
    and detected change lists with read-only/locked badges, lock expiry/conflict
    display, metadata cleanup, and deterministic mapped errors for stale base,
    lock conflict, read-only path, expired lease, missing lock group, no
    changes, workspace/cache overlap, and auth/RBAC failures.
  - Tokens/passwords/presigned URLs never enter web storage or DOM state.
- **Tests and opt-in real integration:**
  - Hermetic fake-PDM Rust integration tests cover checkout materialization
    from cache, dependency/partial read-only state, local-file preservation,
    append metadata/updates, check-in add/modify/delete + presigned upload
    content + retry idempotency key reuse, read-only/empty-change rejection,
    upload-target checksum mismatch, heartbeat/transfer/release/expiry/metadata
    cleanup, stale-base/lock-conflict codes, cache/workspace separation,
    relative-path rejection, and cache integrity preservation.
  - Desktop/IPC tests cover local load/cleanup path safety and camelCase DTO
    serialization without presigned URLs/tokens; frontend Vitest tests cover
    workspace wrappers and WorkspacePanel checkout/append/check-in/heartbeat/
    transfer/release/cleanup/error-mapping/sign-in behavior.
  - Real PDM integration is opt-in via an ignored Rust test gated on
    `PARAMETRON_STUDIO_REAL_PDM_URL`, `PARAMETRON_STUDIO_REAL_PDM_TOKEN`,
    `PARAMETRON_STUDIO_REAL_PDM_REPO_ID`, `PARAMETRON_STUDIO_REAL_PDM_PATH`
    (and optional `PARAMETRON_STUDIO_REAL_PDM_ALLOW_INSECURE_HTTP=1`); default
    CI remains hermetic. See [Workspace Flows](../development/workspace-flows.md).

## Consequences and boundaries

PDM remains the authority for lock/branch/check-in policy, dependency graph
resolution, audit events, and object storage; Studio only consumes contracts.
Direct Git operations, CAD-native document mutation, full offline
mutation/queueing, notifications UI, WorkItems/PR screens, and document viewers
remain out of scope. Upload helpers currently stream from local bytes; larger
streaming upload optimization remains a follow-up without changing contracts.

## Related architecture

- [Architecture and Invariants](../development/architecture.md)
- [Workspace Flows Guide](../development/workspace-flows.md)
- [Testing Strategy](../development/testing-strategy.md)
- [ADR 0003: Authentication Session and OS-Secure Credential Boundary](0003-authentication-session-and-credential-boundary.md)
- [ADR 0004: Local Content-Addressed Cache with Integrity and Pin-Aware GC](0004-local-content-cache-integrity-and-gc.md)
