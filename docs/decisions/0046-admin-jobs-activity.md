# ADR 0046: Jobs and Activity for Administrators

## Status

Accepted

## Context

An admin sees every job and every change on the server (parametron-pdm#154). Both
lists are long and grow at the top while someone reads them. The server sends a
change as an action code with details, not as a sentence.

## Decision

- Both lists load 50 entries and then 50 more with "Show older". A refresh asks
  again for everything that is shown, page by page down to the oldest entry, so a
  job in the middle shows its new status.
- New entries appear at the top. The page moves its scroll position by the same
  height, so the row that someone reads stays where it is.
- The jobs refresh every 5 seconds while one waits or runs, otherwise every 15.
- "Cancel" and "Try again" follow `can_cancel` and `can_retry` of the server.
  Studio has no rule of its own.
- `features/activity/activityText.ts` is the only file with sentences for actions.
  `activityContract.json` is the list of actions of the server, and a test fails
  when one of them has no sentence. An action that is not in the file becomes
  "Did something this Studio does not know", with the code under "Details".
- A change without a person shows "Server".
- A deleted project or repository shows its name without a link. People and
  runners are links only while the server still lists them.
- The search runs on the server. It looks at names and at action codes, not at the
  sentences of Studio.

## Consequences

- A new action of the server needs a sentence here and an entry in
  `activityContract.json`. Until then it shows the general sentence.
- Searching for words of a sentence, such as "storage limit", can find nothing.
- The server has no time for "waits again". A job that was tried again shows the
  time since it was first added.
