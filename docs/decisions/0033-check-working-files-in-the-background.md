# ADR 0033: Check Working Files in the Background

## Status

Accepted. Changes the automatic refresh of
[ADR 0020](0020-open-in-freecad-and-automatic-change-refresh.md).

## Context

While the Workspace tab is open, it asks for the local changes every second. Each
time, Studio computed the SHA-256 of every working file on the main thread. With
a file of more than 1 GB the window was frozen most of the time.

## Decision

- **Threads:** `workspace_load` works on a blocking thread, never on the main
  thread. Check-in, checkout and the look into the cache before a download also
  read whole files on a blocking thread, not on an async thread.
- **Remembered values:** Studio keeps the SHA-256 of each working file together
  with its size, change time and, on Unix, its inode. A file is only read again
  when one of them is different. This is kept in memory only
  (`WorkingFileMemory`).
- **Quick changes:** two changes close together can have the same change time. A
  file is therefore read again when its change time was less than 2 seconds
  before the last read. A change time in the future counts as settled when the
  same time was already seen 2 seconds before the last read, so such a file is
  not read forever.
- **Check-in never uses remembered values.** It reads every file, as before.
- **One refresh at a time:** the tab does not start a refresh while one is
  running. An answer for another repository, user or server is ignored, and so is
  an answer that is older than a finished action such as a check-in or a release.
  When the tab is closed and opened again during a check, the new check waits for
  the running one and uses its values.
- **First look:** the tab first loads only the metadata (`metadataOnly`), so the
  file list and the actions are there at once. Until the files are checked,
  `changes` is missing in the answer and the tab shows "Checking the files…".

## Consequences

- A file whose content changes while its size, change time and inode stay the same
  is not shown as changed. A check-in still finds it.
- After a start of Studio, every file is read once.
- Watching folders through the operating system and progress in percent are not
  part of this.
