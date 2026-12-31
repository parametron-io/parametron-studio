# ADR 0031: Set Up This Computer

## Status

Accepted. Replaces the first-run page of
[ADR 0015](0015-first-run-setup-settings-and-sign-in.md).

## Context

The work folder and the CAD applications belong to one computer, not to the
server. The approved design is [mockup.html](../design/first-setup/mockup.html).

## Decision

- **When:** after sign-in, while no work folder is saved. A computer that has one
  never shows the screen.
- **One save:** the work folder and a new FreeCAD path go to `settings.toml` in one
  request. When one of them is refused, neither is saved. A folder that cannot be
  created counts as a folder that cannot be written.
- **CAD applications** are a list with one row each. A saved path comes first and
  is not saved again, then a search, then "Not found". A refused file goes back to
  "Not found", because CAD is never required.
- **Read-only settings file without a work folder:** the folder is created and
  checked, and used until Studio closes. The next start asks again. FreeCAD can
  only come from the file, so its button is disabled and a line says why.
- **Company:** a server without a company, or without an answer, is named by its
  host.
- **No projects yet:** the title appears only after the server answered with an
  empty list. The number of approvals of new projects is not shown, because PDM
  does not tell it to Studio.

## Consequences

- Another CAD application needs a row in `ThisComputerScreen.tsx` and a way to
  search for it and save it.
- "Add your team" and "Turn on backups" of the mockup wait for the Admin area.

## Verification

Rust tests cover the folder, the common save and a folder that is only prepared.
Frontend tests cover each state of a row, the read-only file and both texts of the
Projects page. The screenshots in
[screenshots](../design/first-setup/screenshots) show the app next to the mockup.
