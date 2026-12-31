# ADR 0032: Uploads and Downloads with Signed URLs

## Status

Accepted.

## Context

Every request had a limit of 15 seconds for its total time. Uploads and downloads
used the same limit, so a large CAD file was stopped although it was moving. An
upload also held the whole file in memory twice.

## Decision

- **Time:** transfers with signed URLs use their own HTTP client without a limit
  for the total time.

  | Rule | Limit | Error code |
  | --- | --- | --- |
  | The connection cannot be made | 5 seconds, as before | `presigned_transfer_failed` |
  | No data moves | 60 seconds | `transfer_stalled` |
  | No answer after the last byte of an upload | 5 minutes | `upload_answer_timeout` |

  The limits are in `PdmClientConfig`, so tests can use short ones. All other
  requests keep the limit of the application, except the two in
  [ADR 0034](0034-long-check-ins-and-checkouts.md).
- **What "moves" means for an upload:** the network takes the next piece of 64 KiB.
  The last pieces may still wait in a buffer of the operating system when the
  5 minutes begin.
- **Files are streamed from disk.** The request has the exact `Content-Length`,
  also for an empty file. Attachments stay in memory (at most 25 MiB) but follow
  the same time rules.
- **A file that changes during a check-in** stops it with `local_file_changed`.
  The SHA-256 is computed before and again during the upload, and the last piece
  is only sent when both are the same. Before the check-in request, the size, the
  time of the last change and, except on Windows, the file number are compared for
  all files, because a file may change while another one is uploaded.
- **Lock expiry:** heartbeats go on during a long upload. The check-in keeps the
  expiry that the last heartbeat stored.

## Consequences

- A signed URL has a lifetime set by the server. It must not be over when a
  transfer starts. A checkout gets the URLs of all files at once; how it replaces
  one that is too old is in [ADR 0034](0034-long-check-ins-and-checkouts.md).
- An object that was uploaded before a check-in stopped stays on the server
  without a commit, as before.

## Verification

Tests with short limits are in `crates/studio-core/src/pdm/transfer_tests.rs` and
`workspace.rs`. The test with a large file is described in the
[testing strategy](../development/testing-strategy.md).
