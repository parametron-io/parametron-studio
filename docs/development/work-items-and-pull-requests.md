# Work Items, Attachments, and Pull Requests Guide

The **Work Items** view in Studio provides baseline WorkItem, attachment, and
pull request review/release flows against PDM contracts. PDM owns WorkItem/PR
policy, typed field metadata, workflow rules, RBAC, attachment quota/limits,
presigned object transfers, and merge semantics; Studio never reimplements
those rules and never exposes presigned URLs or tokens to the webview.

## PDM endpoints used

- WorkItems: `GET/POST /api/v1/repos/{repo}/work-items`,
  `GET/PATCH /api/v1/repos/{repo}/work-items/{number}`,
  `GET/POST .../comments`, `POST .../relations`,
  `DELETE .../relations/{type}/{target}`, `PUT .../linked-paths`.
- Attachments: `GET .../work-items/{number}/attachments`,
  `POST .../attachments/upload-target` (presigned PUT),
  `POST .../attachments` (metadata),
  `GET .../attachments/{id}/download` (fresh presigned GET),
  `DELETE .../attachments/{id}` (metadata only; object remains for orphan GC).
- Pull requests: `GET/POST /api/v1/repos/{repo}/pull-requests`,
  `GET .../pull-requests/{number}`,
  `GET/POST .../pull-requests/{number}/reviews`,
  `POST .../pull-requests/{number}/release` (optional `resolution` source/target
  after `merge_conflict`). Without an answer, Studio reads the pull request and
  reports its real state; see
  [ADR 0034](../decisions/0034-long-check-ins-and-checkouts.md).

## Backend behavior (`WorkflowService`)

- **WorkItems:** list forwards `kind`, `state`, `issue_type`, optional
  attachment filters, and pagination; detail aggregates the hydrated WorkItem
  and comments. Typed field JSON is returned as-is; PDM
  `invalid_work_item_fields` diagnostics (`field`, `code`, `message`) are
  preserved in sanitized error details. Comments, relations (`sub_issue` /
  `blocks`, local validation), and linked-path updates use PDM endpoints.
- **Attachments:** local source files are validated before network I/O: safe
  POSIX attachment path ≤255 characters, denied executable/script/active
  extensions rejected, canonical content-type allowlist
  (`application/pdf`, `application/json`, zip/gzip, step/dxf/iges, stl, octet-
  stream, text/plain|markdown|csv, png/jpeg/webp/gif), positive size ≤25 MiB,
  SHA-256 computed locally. Upload requests a PDM upload target, verifies its
  sha256/size, uploads through presigned PUT without bearer auth (skipping when
  `already_present`), then creates metadata. Downloads fetch a fresh presigned
  GET target and use `ContentCache::ensure_downloaded` (streaming SHA-256/size
  verification), returning cache hit/repaired/bytes plus a bounded 256 KiB UTF-8
  preview for text/JSON attachments. Delete is metadata-only. Presigned URLs
  are stripped from returned metadata and never persisted/logged.
- **Pull requests:** list/detail include live head SHA and reviews. Reviews
  accept `approved`/`changes_requested`/`commented` with optional body and
  commit SHA (full commit on source history; PDM validates). Release conflicts
  return `merge_conflict` with deterministic `{path, kind, reason}` entries;
  resolution is never applied silently—the caller must retry with
  `resolution: "source" | "target"`. Config-repo `approval_required`,
  `workflow_guard_failed`, `invalid_work_item_state`, and RBAC errors keep
  stable codes and sanitized policy details (`workflow`, `event`, `rule`,
  `guard`, `failedGuards`). Structured details are recursively redacted
  (URL/signature/token/secret/password/authorization/credential keys dropped)
  before reaching IPC.
- **Events:** successful mutations emit typed `workflow-changed` events on
  `studio://event` (`entityType`, `repoId`, `number`, `action`).

## UI usage

Open **Work Items** in Studio navigation, choose a project/repository, then:

1. **Work items tab:** filter by kind/state/issue type; select a row to view
   typed fields, labels, linked paths, relations, comments, and attachments.
   Use **New issue** to create an issue with JSON typed fields; PDM field
   diagnostics appear as a structured list. Add/remove relations, save linked
   paths, add comments, upload attachments (absolute local file path + target
   attachment path + allowlisted content type), download attachments to the
   local cache with text preview, or delete attachment metadata.
2. **Pull requests tab:** filter by state, select a PR, view branches/head
   SHA/reviews, submit a review, and release. When PDM reports merge conflicts,
   the UI lists conflict entries and requires choosing source/target resolution
   before retrying release. Policy errors (config-repo approval, workflow
   guards, state/RBAC) display the sanitized diagnostics.

## Verification

```bash
nix develop --command cargo test -p studio-core workflow::tests
nix develop --command cargo test --workspace
nix develop --command cargo clippy --workspace --all-targets -- -D warnings
nix develop --command pnpm --dir apps/desktop/web test
nix develop --command python3 scripts/check_repository.py
```

All default tests use a local fake PDM server and temporary cache; no live PDM
server is required. Manual verification can run against a local PDM server by
creating an issue, uploading a small PDF/text attachment, downloading it into
the cache, submitting a PR review, and exercising a conflict/release path.
