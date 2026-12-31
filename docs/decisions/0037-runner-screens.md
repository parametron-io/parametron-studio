# ADR 0037: Screens for Runners

## Status

Accepted. Builds on the requests of [ADR 0036](0036-runner-requests.md).

## Context

An instance administrator adds a runner with one command and wants to see it
become ready, or see why it does not. The approved design is
[mockup.html](../design/runners/mockup.html).

## Decision

- **Way in:** "Admin" in the top bar, only for instance administrators. The top bar
  stays the one of the app.
- **One request for all pages:** `runners_list` has everything a page needs. The
  Connect page asks every 3 seconds, the others every 15 seconds, none while the
  window is hidden.
- **Only the newest request counts.** An answer is dropped when a newer request has
  started, when the runner was changed here, or when the page or the server is gone.
- **One address per runner.** Its `phase` decides between the Connect page and the
  runner page. A runner that becomes ready while the Connect page is open stays
  there.
- **The command with the join key** lives only in the state of these pages. It is
  dropped when the page is left, and as soon as the runner has connected or the key
  has expired. It is never in the history, so going back does not show it.
- **A new command** asks for the address again, because the server does not know it.
  The permission for repository commands starts as the runner has it.
- **"Repository commands"** says "Not known yet" until the runner has connected once,
  because the server does not know it before.
- **File storage** counts as reached only with the result of the FreeCAD test. The
  runner tests the storage first, but reports both together.
- **Without a connection** the last list stays. Buttons and fields keep the focus and
  the text, do nothing, and are described by the message at the top.
- **After an error of the server** the last list stays too, with the error above it.

## Consequences

- When the Connect page is opened without the command, "Nothing has arrived yet" is not
  shown. It names the address of the server, and that is gone with the command.
- A runner that someone else removes while its page is open leads back to the list.

## Verification

Frontend tests cover every phase, late answers, a refresh while someone types, and
the key after leaving. The pictures in [screenshots](../design/runners/screenshots)
show the desktop app next to the mockup.
