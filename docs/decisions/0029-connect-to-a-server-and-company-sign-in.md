# ADR 0029: Connect to a Server First, Sign In to Its Company

## Status

Accepted. The setup of a new server is added by
[ADR 0030](0030-first-server-setup-screens.md), the work folder page is replaced
by [ADR 0031](0031-set-up-this-computer.md). Replaces the server question of the
first run and the "Change" form of sign-in in
[ADR 0015](0015-first-run-setup-settings-and-sign-in.md).

## Context

Studio asked for server, work folder and FreeCAD on one page and saved an
address without asking the server. The approved design is
[mockup.html](../design/first-setup/mockup.html).

## Decision

- **Order:** server address, sign-in, then the work folder. See
  [ADR 0031](0031-set-up-this-computer.md) for the last one.
- **Connect:** `setup_status` is asked first. The address is saved only after an
  answer. Errors are chosen by code. A redirect counts as "not a Parametron
  server", because PDM never answers with one.
- **Without encryption:** the permission is saved only for an `http://` address.
- **A server that is not set up:** its address is saved and the setup opens.
- **Company:** kept together with the address it came from, and shown only while
  that address is in use. When it cannot be asked, sign-in shows the host.
- **Change of server:** clears the user name, the password and the open page.
  Connecting to the same server again keeps the page of an expired session.
- **Covered pages:** a dialog under the sign-in does not react to the keyboard.

## Consequences

- A sign-in that ends after the server was changed is ignored.
- Settings still saves a new address without asking the server.

## Verification

Frontend tests cover every result of the connect screen, late answers, a server
without a company, and the return after an expired session. The screenshots in
[screenshots](../design/first-setup/screenshots) show the desktop app next to the
mockup.
