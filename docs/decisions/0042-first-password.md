# ADR 0042: A New Password at the First Sign-in

## Status

Accepted

## Context

An admin gives out temporary passwords. Until the person chose their own, PDM
refuses everything but `/auth/me`, the change itself and the sign-out with
`403 password_change_required`. This can also start while Studio is open.

## Decision

- `mustChangePassword` of the signed-in user opens one screen in front of
  everything else. For the rest of Studio the person counts as not signed in, so
  no page, check or stream sends a request. An open page stays behind the screen
  and goes on afterwards.
- `invoke` tells the app about `password_change_required` from any command. The
  app then asks `/auth/me`, which also has the shortest length.
- The temporary password from the sign-in stays in the memory of the web page
  until the change is done or the session ends. After a restart, or when the
  server refuses it, the screen asks for it in a third field.
- `auth_change_password` is sent once. When no answer came, the server may have
  changed the password all the same. The next try, and the first one after a
  restart, therefore asks `/auth/me` first. If the change is done already, the
  normal start follows. Studio then says that the earlier password counts, unless
  the same one was typed again.

## Consequences

- No password is in the credential store, in a file, in an error or in the
  diagnostics log. The credential store keeps only that a change is due.
- A server that does not know temporary passwords works as before.
