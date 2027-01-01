# ADR 0039: Roles and Limits Outside the Admin Area

## Status

Accepted

## Context

A server has roles (admin, manager, member) and limits for projects, repositories,
storage and the size of a file. A person should see what they may create before they
try. The contracts are
[parametron-pdm#148](https://github.com/parametron-io/parametron-pdm/issues/148) and
[parametron-pdm#150](https://github.com/parametron-io/parametron-pdm/issues/150).

## Decision

- **PDM decides, Studio only shows.** `lib/limits.ts` turns the answer of `/auth/me`
  into what "New project" shows. A change is seen when the session is checked again:
  every minute, when the window comes back to the front, and after a new project.
- **A server without `role`** is an older one. Everything works as before: everyone has
  "New project", and the storage is not shown.
- **Repositories:** PDM tells the limit of a project only when it refuses a new
  repository. "New repository" is then disabled until the list is loaded again, which
  also happens when the window comes back to the front. PDM sends no count, so the text has
  the number of listed repositories when that is larger than the limit.
- **Storage** is in the "Workflows" tab of a project, because its settings are there. Only
  the owner sees it.
- **Error details:** the web page gets only the known numbers and the path of a file
  (`PdmError::limit_details`), nothing else of `details`.
- **A file that is too large:** the server sees only the content of an upload, so Studio
  adds the path when the upload is refused. Nothing is checked in. The changed files, the
  message and the lock stay, and the next try without that file is a new check-in.

## Consequences

- At the repository limit a person learns about it at the first try, not before.

## Verification

Tests in `crates/studio-core/src/workspace.rs`, `error.rs`,
`apps/desktop/src-tauri/src/lib.rs` and the web frontend, all with fake servers. The
[screenshots](../design/roles-and-limits/screenshots) show the web frontend in Chromium
with sample answers.
