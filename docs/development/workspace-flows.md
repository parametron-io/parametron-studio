# Workspace Checkout, Check-In, and Lock Flows

`parametron-studio` implements local workspace flows on top of the published
PDM contracts. PDM owns checkout/check-in/lock policy, dependency-graph
resolution, audit events, and object storage; Studio never touches PDM bare Git
or object storage directly.

## Local layout and metadata

- Working folder: user-selected absolute `<workspace_root>` (the UI expands
  `~/...` to the OS home directory).
- Working files: `<workspace_root>/files/<repository-path>`.
- Metadata: `<workspace_root>/.parametron-workspace.json` written atomically
  (temp + fsync + rename) with deterministic sorting.
- Metadata stores repository/project ids and slugs, branch, base commit, lock
  scope/group/expiry, lock conflicts/excluded paths, tracked file records
  (`path`, `sha256`, `size_bytes`, `base_commit_sha`, `locked`, `writable`,
  `lock_id`, `lock_group_id`), and a pending check-in retry fingerprint/key.
- Metadata never stores presigned URLs, bearer tokens, or passwords. Working
  trees must not overlap `~/.parametron/cache` or the Studio cache root; cache
  and workspace contents remain separate and cache objects remain immutable.

## Checkout and append

```text
WorkspaceService::checkout(root, repo_id, CheckoutRequest { scope, branch, paths, partial }, labels)
WorkspaceService::append(root, paths, partial)
```

- Supports `file` and `dependencies` lock scopes, `partial: true` read-only
  conflicts/excluded paths, and server-resolved `checkout --append` (Studio
  never traverses the dependency graph itself; it sends the stored lock group
  and requested root paths to PDM).
- Files are downloaded through `ContentCache::ensure_downloaded` using PDM
  presigned download URLs and copied into the working tree with verified
  SHA-256/size, fsync, and atomic rename. Presigned URLs are used transiently
  in Rust only. A URL that storage refuses because it is too old is replaced
  once; see [ADR 0034](../decisions/0034-long-check-ins-and-checkouts.md).
- Existing local files are never silently overwritten: identical content is
  reused (`already_materialized`); different content is preserved
  (`preserved_modified`) and reported as `local_conflicts`.
- Read-only files from partial/excluded states remain `writable=false`.

## Local changes, uploads, and check-in

```text
Workspace::detect_changes() -> sorted add/modify/delete changes
WorkspaceService::check_in(root, WorkspaceCheckinOptions { idempotency_key? })
```

- Changes are detected against tracked metadata by scanning `files/` (symlinks
  and unsafe paths are rejected). The Workspace tab reads a file again only when
  it changed; a check-in always reads all files. See
  [ADR 0033](../decisions/0033-check-working-files-in-the-background.md).
- Check-in is refused for expired local leases (`lock_expired`), read-only
  modified paths (`read_only_path`), and empty changes (`no_changes`).
- For `add`/`modify`, Studio computes the SHA-256 as a stream, requests a PDM
  upload target, verifies target sha/size, and streams the file from disk via
  presigned PUT without bearer auth (skipping when PDM reports
  `already_present`). A file that changes until the check-in request stops it with
  `local_file_changed`. See
  [ADR 0032](../decisions/0032-uploads-and-downloads-with-signed-urls.md).
- PDM `checkin` receives `branch`, `base_commit_sha`, sorted changes, and an
  idempotency key. If no key is supplied, a deterministic retry identity is
  persisted before the request: retries with the same base/changes reuse the
  same key (temporary failures, network errors); changed content generates a
  new key. PDM computes `request_hash`. Success updates metadata base/files and
  clears pending state. The answer may take 5 minutes; see
  [ADR 0034](../decisions/0034-long-check-ins-and-checkouts.md).
- PDM stale-base, lock-conflict, permission, and idempotency errors propagate
  with stable codes and are mapped to deterministic UI messages.

## Locks: heartbeat, transfer, release, expiry, cleanup

- `heartbeat(root)` extends active workspace locks (`POST /locks/heartbeat`)
  and stores `expires_at`; `Workspace::lock_state()` reports RFC3339 expiry and
  treats expired leases as `lock_expired` before check-in.
- `transfer_lock(root, lock_id, user_id?, username?)` requires exactly one
  target selector, validates the lock belongs to the workspace, calls PDM lock
  transfer, and marks the transferred file read-only locally.
- `release_locks(root)` calls `DELETE /locks/{group}`, clears lock group/expiry
  metadata, and preserves working files.
- `Workspace::cleanup_metadata(root)` removes safe metadata only when no lock
  group is active (`active_lock_group` otherwise); working files are preserved.
  Stale metadata temp files older than the cache temp age are cleaned.

## UI usage

Open **Workspace flows** in the Studio desktop navigation:

1. Enter the workspace folder (starts with the work folder from Settings), choose a
   project/repository, branch, lock scope, paths, and optional partial checkout;
   click **Checkout**.
2. Edit files in the local working folder (outside Studio, e.g. with a CAD/editor
   application). **Refresh changes** shows detected add/modify/delete changes.
3. Use **Append locks** for newly needed paths, **Heartbeat locks** to extend
   leases, **Transfer lock** with a lock id + target username, **Check in** to
   upload and commit changes, **Release locks** to drop the group, and **Clean up
   metadata** after release.

## Verification

```bash
nix develop --command cargo test -p studio-core workspace::tests
nix develop --command cargo test --workspace
nix develop --command cargo clippy --workspace --all-targets -- -D warnings
nix develop --command pnpm --dir apps/desktop/web test
nix develop --command python3 scripts/check_repository.py
```

The default suite uses a local fake PDM server and temporary cache/workspace
folders (hermetic). Real PDM integration is opt-in only:

```bash
PARAMETRON_STUDIO_REAL_PDM_URL=https://pdm.example.test \
PARAMETRON_STUDIO_REAL_PDM_TOKEN=<token> \
PARAMETRON_STUDIO_REAL_PDM_REPO_ID=<repo-id> \
PARAMETRON_STUDIO_REAL_PDM_PATH=<repo/path> \
nix develop --command cargo test -p studio-core workspace::tests::real_pdm_checkout_release_smoke -- --ignored
```

Set `PARAMETRON_STUDIO_REAL_PDM_ALLOW_INSECURE_HTTP=1` only for a local HTTP PDM
server. The opt-in test checks out one path, verifies materialization, and
releases the lock group when acquired; it never prints the token or presigned
URLs.
