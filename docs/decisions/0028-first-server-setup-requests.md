# ADR 0028: Requests for the First Setup of a Server

## Status

Accepted

## Context

A new PDM server can be set up from Studio with a code from its log. The
contract is
[parametron-pdm#122](https://github.com/parametron-io/parametron-pdm/issues/122).
This decision covers the client and the commands. It adds no screens.

## Decision

- **Commands:** `setup_status`, `setup_verify` and `setup_complete`. None needs a
  sign-in, and only `setup_complete` uses the OS credential store.
- **Older servers:** when `GET /api/v1/setup` answers 404, Studio asks
  `/healthz`. A PDM server is `unsupported`, any other server gives the error
  `not_a_pdm_server`. An answer that is not from the contract, such as a web
  page, gets the same check.
- **Logo:** PNG or JPEG, recognised by content, at most 1 MiB, passed on as a
  `data:` URL. A logo that cannot be used is left out.
- **Credential store first:** `setup_complete` writes and removes a harmless
  entry before the request. Reading is not enough, because a locked store can
  still answer "no entry". Without this the server could be set up and nobody
  signed in.
- **No repeats:** the POST requests are sent once.
- **Errors:** the code of the server, `details.field` (only the names of the
  contract) and `details.retry_after_seconds` reach the frontend. The text of
  the server does not, because it answers a request with a code and a password.

## Consequences

- The setup code and the password are redacted in Debug output and appear in no
  error, event or diagnostics entry. The session token stays in Rust.
- The screens choose their own text for each error code.

## Verification

Rust tests with the fake PDM server cover every status and error code of the
contract, an old server, a server that is not PDM, bad logos, a timeout and a
locked credential store.
