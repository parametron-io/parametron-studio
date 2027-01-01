# ADR 0043: The Users Page for Administrators

## Status

Accepted

## Context

An admin adds people, gives them a role, helps with a password and deactivates
accounts. PDM has the requests for this (parametron-pdm#152). Studio had one
small form for a new user on the Teams page of a project.

## Decision

- `studio-core` loads all pages of the list. Search, filters and their numbers
  are worked out in Studio. The built-in server account is in no number.
- There is one dialog for a new user. The Teams page opens it for admins, with
  the project and the team chosen. The command `user_create` is gone.
- Rust makes the temporary password with the random numbers of the operating
  system: groups of four, without characters that look alike, at least 14
  characters and at least as long as the settings ask. When there are no random
  numbers, there is no password and no weaker replacement.
- A password is shown once, and only when it was not sent by email. If the server
  made the user but could not send the email, it is shown as well, because nobody
  would know it otherwise. A dialog that shows a password closes only with its
  buttons.
- Requests that set a password are sent once and never repeated.
- The server address of the email is the one Studio uses. The choice is off with
  its reason for a local address, for an address with a path (PDM accepts only
  scheme, host and port), and when the server cannot send email.
- "Sign out everywhere" ends sessions and access tokens, so the page names both
  numbers and the button is off only when both are zero. A server without
  `access_tokens` (parametron-pdm#165) shows only the computers.
- The email is asked for only while its choice is shown as on, also when the
  server loses its email while the dialog is open.
- Adding to a team is a second request. If it fails, the user exists, and only the
  team is tried again.
- The signed-in person is identified by the number of the account, not by the
  username. So a new username of one's own keeps the page open.

## Consequences

- No password is in a file, in the history, in an error or in the diagnostics
  log. IPC errors carry no text of the server besides a code and the shortest
  length of a password.
- The server does not say which field is taken when two admins choose the same
  name at the same moment. Studio then names both fields.
