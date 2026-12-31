# ADR 0030: Screens for the First Setup of a Server

## Status

Accepted. Builds on the requests of
[ADR 0028](0028-first-server-setup-requests.md) and the connect screen of
[ADR 0029](0029-connect-to-a-server-and-company-sign-in.md).

## Context

A new PDM server has no company and no administrator. The approved design is
[mockup.html](../design/first-setup/mockup.html), the answers of the server are in
parametron-io/parametron-pdm#122.

## Decision

- **Five steps:** code, company, administrator, way of working, check. Only the
  code is sent before "Finish setup". One request runs at a time.
- **Code and passwords** live only in the state of the setup screen. They are
  cleared when the setup finishes, is left or belongs to someone else. The other
  entries stay in memory for the same server, so "Back" to the server address
  keeps them.
- **Errors are chosen by code and field.** The text of the server is never shown,
  because it answers a request with secrets.
- **After an error in one entry**, Continue leads back to the last step.
- **No clear answer to "Finish setup":** the setup may be saved. When the server
  says it is set up, Studio signs in once with the typed account before it says
  that someone else was faster. This also covers a password vault that fails
  after the server has saved. When that sign-in gets no answer, the result stays
  "not clear".
- **After an error in the last step** the focus goes to the message, because the
  button is below the visible part of a small window.

## Consequences

- The limits of the server are also checked in Studio, so most mistakes show
  before anything is sent. The server still decides.
- After the setup, "Set up this computer" opens on a computer without a work
  folder. See [ADR 0031](0031-set-up-this-computer.md).

## Verification

Frontend tests cover every answer. The screenshots in
[screenshots](../design/first-setup/screenshots) show the desktop app next to the
mockup.
