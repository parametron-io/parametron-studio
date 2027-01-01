# ADR 0045: The Projects Page for Administrators

## Status

Accepted

## Context

An admin sees every project, changes its owner, limits and settings, and frees a
repository that someone has checked out (parametron-pdm#153). Most settings are
saved at once. The approvals are part of the project configuration, so a change
of them is a pull request in the settings repository.

## Decision

- Only the changes of the person are kept in the page, over what the server sent
  last. A refresh shows the rest anew and never removes a change.
- One save can need two requests: one for the project and one for the approvals.
  Both are sent, also when the first one fails. The message names the part that
  failed and only its changes stay.
- The server has no field for an approvals change that waits. Studio reads the
  open pull requests of the settings repository and looks for the branches that
  the server makes for it, `approval-settings` and `approval-settings-*`. With
  several, the oldest counts, as on the server.
- The server lists the settings repository too. Studio leaves it out by its id.
- The server has no field for the rule that an approval there has to come from the
  owner of the project, or from a team that may change its settings. It does not
  count the approval of an admin of the server (PDM ADR 0037). Studio adds the
  sentence to the missing approval when the repository has `isConfigRepo`.
- "Release" sends the id of the person. `not_checked_out` is not an error: the
  person checked in meanwhile, and the page says so. With several people each one
  has a button.
- An archived repository refuses every other change. Studio brings it back before
  it changes the rest, and archives it after the rest. When the second step fails
  the message says what is saved.
- A new project sends only name, identifier and owner. The server uses its
  defaults for the rest. The identifier is made from the name.
- 1 GB is 1024 MB, as on the server. A value that is not in a list is added to it.
- Names of projects on the page of a user open this page, and "Open project"
  leads from here to the normal page.

## Consequences

- A server that names the branch differently would hide the note about a waiting
  change. The change itself still works.
- Opening one project needs three requests, and the lists of users and settings.
