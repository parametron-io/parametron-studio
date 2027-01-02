# ADR 0048: Webhooks Page for Administrators

## Status

Accepted

## Context

An admin tells other programs what happens in any project (parametron-pdm#156). The
server never returns a secret, and an address often has a key in it. A test takes up
to 20 seconds, and the server tries a failed message again on its own.

## Decision

- Address and secret are redacted in debug output. Of the details of an error only
  `field` and `failure_code` go to the page, to show the reason at the right field.
- The page checks only what the mockup asks for. Whether an address may be used is
  for the server to say, also for `http://`, which a development server can allow.
- Saving sends only what has changed. An empty secret is not sent and so stays. "Remove
  the secret" appears only when there is one.
- The switch moves at once. When the server refuses, it goes back and the reason
  stands under the row.
- While a test runs, its row shows "Waiting". The answer becomes the last delivery of
  the row at once, and then the list is loaded again.
- Reasons are sentences in `features/webhooks/webhookText.ts`. The code, or the status
  that the other side answered, stands under "Details". A waiting message with a
  reason is one that the server tries again.
- A webhook that someone else deleted leaves the list. Deleting it again is no error.

## Consequences

- A reason that the server adds later shows only "Failed", with its text under
  "Details", until Studio has a sentence for it.
- An event that the server adds later is listed by its code and stays when the
  webhook is saved, but it cannot be chosen.
