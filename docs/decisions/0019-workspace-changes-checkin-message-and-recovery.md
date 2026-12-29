# ADR 0019: Workspace Changes, Check-in Message, Ignore Helper, and Recovery

## Status

Accepted

## Context

Studio #38 completes the repository workspace check-in flow: show base-relative
local changes, ignore CAD backup files, collect an optional commit message that
PDM #103 accepts, recover when an interrupted check-in intent was marked
`failed` by PDM, and preserve local edits on errors/offline.

## Decision

- **Central workspace ignore helper:** `studio_core::is_ignored_workspace_path`
  is the single filter used by change detection and read-only cleanup. It
  ignores Studio metadata/temp files and CAD backups: `.FCBak` (any case and
  numbered `.FCBak1`), numbered FreeCAD `.FCStd1`/`.FCStd2` backups,
  `.FCStd.<suffix>` backup copies, `*~`, `~$*`, `.bak`, `.tmp`, `.swp`.
  `Workspace::detect_changes` therefore lists only base-relative modified,
  added, and deleted working files and never includes backup files.
- **Check-in dialog:** `CheckinDialog` shows the modified/new/deleted changes
  relative to the checked-out base and an optional message textarea. Input
  normalizes CRLF to LF and expands every tab to four spaces
  (`CHECKIN_MESSAGE_TAB_SPACES`), truncates to 4096 Unicode code points
  (`MAX_CHECKIN_MESSAGE_CHARS`, matching PDM #103), shows a live `n / 4096`
  counter, and omits blank messages. Core `normalize_checkin_message` applies
  the same tab/CRLF/max-4096 rules before forwarding `message` to PDM.
- **PDM message contract:** `CheckinRequest` sends optional `message` only when
  present; PDM remains authoritative for control characters and reserved
  `Parametron-Intent` lines and returns `invalid_message`, which Studio maps to
  a clear message while keeping the dialog and typed text open.
- **Failed-intent recovery:** the pending fingerprint includes the normalized
  message. If Studio reuses a restored pending key and PDM returns
  `idempotency_conflict` (PDM marks a previously interrupted attempt
  `failed`), Studio generates a fresh key, persists it in
  `pending_checkin.idempotency_key` before retrying, and retries once
  automatically. No manual idempotency-key input is exposed; if the retry also
  fails, local changes and the new pending key are preserved.
- **Success and failure semantics:** a successful check-in updates the local
  base commit and all changed file records, clears pending state, clears
  repo-scope lock metadata (PDM #107), and sets workspace files read-only on
  disk. Any network/PDM error leaves local files, changes, pending state, and
  dialog input intact for retry.
- **Offline badge:** while offline, the Repository workspace badge shows
  `OFFLINE` or `OFFLINE · CHECKED OUT` instead of `AVAILABLE`.
- **Scope:** no conflict-resolution UI, 3D/PDF preview, partial check-in,
  Terminal, or Runs is added.

## Consequences

- Backup files never trigger spurious changes or check-ins.
- Check-in messages are PDM-compatible and bounded before sending.
- Interrupted failed attempts recover automatically once without duplicate
  manual keys; local work is never discarded on failure.

## Verification

- Core tests cover the central ignore helper (including `.FCBak`, numbered
  `.FCStd1`, `.FCBak` copies, `*~`, `~$*`, metadata/temp), modified+new change
  detection with ignored backups, message normalization/max length and PDM
  request body, automatic key rotation after `idempotency_conflict`, read-only
  cleanup, and local base update.
- Frontend tests cover the check-in dialog changes summary, tab expansion,
  4096 truncation/counter, blank-message omission, preserved changes/message
  on failure with retry success, and offline badge text.
- Screenshots: workspace changes, check-in dialog with normalized message, and
  offline badge in dark/light 960×640 (`docs/screenshots/0019-*.png`).
