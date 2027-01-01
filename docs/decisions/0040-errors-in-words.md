# ADR 0040: Errors in Words, the Code in "Details"

## Status

Accepted

## Context

Many screens showed the error code of the server as the title, and some showed
its `details` as JSON. The message had the same problem: the text of a
`PdmError` joined the status, the code, the message, the `details` and the
request id, and every command passed that text to the web page.

## Decision

- The text (`Display`) of a `PdmError` is for a person: the message of the
  server with secrets removed, or a sentence of Studio when there was no answer.
  Code and request id travel in their own fields of `IpcError`. `Debug` still
  has code, status and request id.
- `errorViewOf` in `lib/errors.ts` makes what a screen shows: a title that says
  what the person was doing, the sentence that the screen has for the code, or
  else the message of the server.
- `ErrorMessage`, `ErrorNote` and `ErrorDetails` in `ui/` are the only parts that
  show it. Code and request id are in a closed "Details". The admin pages use
  the same part.
- `details` is never shown as it is. What helps becomes a sentence: wrong
  fields, conflicts, limits, and the reasons before a merge
  (`features/workflow/blockerText.ts`). The rest is not shown.
- In a dialog only the body scrolls, so title and buttons stay in view.

## Consequences

- The code still decides what happens: sign in again, offline, conflicts and
  limits work as before, and the diagnostics log keeps code and request id.
- A new code of the server needs no change in Studio. It shows the title, the
  message of the server and "Details".
- A new screen has to add its title to `catalogue.errors.titles`.
