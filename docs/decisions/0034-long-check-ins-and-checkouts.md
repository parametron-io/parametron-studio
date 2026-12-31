# ADR 0034: Long Check-ins and Checkouts

## Status

Accepted.

## Context

The server reads every file of a check-in or a merge before it answers. With large
files this takes longer than the 15 seconds that all requests had. A checkout gets
the signed URLs of all files at once, and they live for 15 minutes, so a long
checkout failed for the files that were left.

## Decision

- **Time:** a check-in and the merge of a pull request may take 5 minutes to
  answer (`long_answer_timeout` in `PdmClientConfig`). All other requests keep the
  limit of the application.
- **A check-in without an answer** has an unknown result. The idempotency key stays
  in the workspace, and the next try with the same changes sends it again, so
  nothing is checked in twice.
- **A merge without an answer** has no such key. Studio reads the pull request once
  and reports what it finds:

  | Pull request | Result |
  | --- | --- |
  | `released` | The merge is a success |
  | The server still works on it | `merge_in_progress` |
  | Any other state | `merge_unanswered` with this state |
  | It cannot be read | `merge_result_unknown` |

  "Without an answer" also covers a broken connection and an answer that is not from
  PDM, such as the 504 of a proxy.
- **A download that storage refuses with 403** during a checkout or an append:
  Studio asks once for a new URL of the same path and commit
  (`GET /api/v1/repos/{repo}/file-download`) and tries this file again. The new
  target must have the same SHA-256 and size, otherwise the checkout stops with
  `download_target_mismatch`. A second refusal is an error. Files that are already
  there are not loaded again.

## Consequences

- A proxy in front of PDM needs a limit that is just as long. With a shorter one the
  result is still correct, but it is only known after another request.
- The rules of [ADR 0032](0032-uploads-and-downloads-with-signed-urls.md) stay:
  signed URLs are in no error, log, or saved file.

## Verification

Tests with short limits are in `crates/studio-core/src/pdm/transfer_tests.rs`,
`workflow.rs`, and `workspace.rs`.
