# ADR 0044: The Settings Page for Administrators

## Status

Accepted

## Context

An admin changes the company and what new projects, repositories and users start
with. PDM keeps these settings in one file, `server.yaml`, with a revision
(parametron-pdm#149, parametron-pdm#150). A save replaces all of them, and the
server refuses a save with a missing key or an old revision.

## Decision

- The settings stay as the server sent them, in Rust and in the web page. The
  changes of the person are kept apart, by the path of their key. A save puts them
  on top of everything that came from the server, so keys that Studio does not
  know go back unchanged.
- A new revision from a refresh or from `settings_changed` replaces the values
  below the changes. A change that is now the same as the saved value is gone. One
  that both made is marked, with the value of the other person.
- `settings_changed` has no name. Studio reads the newest event of
  `GET /api/v1/admin/activity?group=server` (parametron-pdm#154). A server without
  it, or any other failure, gives "Someone".
- "2 GB" is 2048 MB, the unit of the server, and not 2000 as in the mockup.
- The logo has its own request and is saved at once. It needs a company name, so
  the button is off with its reason until one is saved.
- Leaving with open changes asks first: the menu, every link, the back button and
  signing out.
- The company is read again when the settings have a new revision and after
  signing out, so that a new name or logo needs no restart.
- The dialog for a new repository sends no visibility unless one was chosen.

## Consequences

- A setting that a newer server adds is kept, but not shown.
- With a server that has no activity request, a change by someone else is always
  from "Someone".
- Closing the window of Studio does not ask about open changes.
