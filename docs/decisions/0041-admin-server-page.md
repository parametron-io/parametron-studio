# ADR 0041: The Admin Server Page

## Status

Accepted

## Context

Administrators need to see how their server is set up and whether file storage
and email work. PDM answers this with one request, and has one request each to
test the storage and to send a test email. The values come from `compose.yaml`,
so Studio cannot change them.

## Decision

- The page is read only. `admin_server_get`, `admin_server_storage_test` and
  `admin_server_email_test` are its only commands.
- A test may take the server 30 seconds. Studio waits up to 60 seconds for it,
  whatever the limit for other requests is, and sends it only once: a second try
  could send a second email.
- Studio has a sentence and a step to take for every `storage_*` and `smtp_*`
  code, and a general one for a code it does not know. The code itself is in the
  closed "Details".
- The result of a test and the status are two things. When the mail server
  refuses the address (`smtp_recipient_rejected`), the result is an error and
  the status stays "Working", because the mail server works.
- After a test, the page shows the new status at once and then asks the server
  again. A result goes away when a later check of the server says otherwise.
- "Copy details" is built from the same lines as the page. A line that is marked
  `private` (address, bucket, mail server, sender) is left out.
- A server without these requests answers 404 without a PDM error. The page then
  says that the server is too old.

## Consequences

- Passwords and keys are never in the answer, only whether they are set.
- A new line on the page that names a host or a person has to be marked
  `private` in `features/admin/serverText.ts`.
- "Last backup" is not on the page until the tasks page exists.
