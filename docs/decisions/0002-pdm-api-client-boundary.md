# ADR 0002: Typed PDM API Client, Configuration, and Error Boundary

- Status: Accepted
- Date: 2026-12-26

## Context

All Studio features consume the Parametron PDM HTTP API. Authentication,
configuration, error handling, retry behavior, and secret redaction must be
centralized in the Rust backend before feature UIs add PDM calls. The client
must remain typed, deterministic, testable without network access, and free of
duplicated PDM business rules.

## Decision

- **Location:** the reusable client, configuration, auth token boundary, typed
  models, and error types live in `crates/studio-core` (`config`, `error`,
  `auth`, `pdm` modules). Tauri commands depend on this crate and expose only
  typed, credential-free IPC contracts (for example `validate_pdm_config`).
- **Configuration (`PdmClientConfig`):**
  - Requires a valid `http`/`https` base URL; rejects URL credentials, query
    strings, and fragments.
  - Rejects plaintext `http://` unless `allow_insecure_http(true)` is
    explicitly set for local development.
  - Applies configurable connect/request timeouts (defaults 5s/30s), an
    ASCII-safe User-Agent, and bounded safe-GET retries (default 1 retry,
    100ms base delay, max 5 retries).
  - Contains no credentials; tokens are injected per request.
- **Authentication boundary:** `TokenProvider` is injectable and returns
  `Option<SecretString>`. `SecretString` redacts Debug/Display output;
  protected requests fail deterministically with `authentication_required`
  when no token is configured instead of sending unauthenticated requests.
  Login/public health endpoints explicitly opt out of bearer auth.
- **HTTP behavior:** a single reqwest client (rustls TLS, redirects disabled)
  handles JSON endpoints; responses decode the PDM stable error envelope
  (`error.code`, `error.message`, optional `error.details`) and optional
  `X-Request-ID` into `PdmError`. Transport failures classify timeout/connect/
  redirect/protocol/other without interpolating raw request URLs.
- **Retry safety:** only safe GET requests retry on transient transport
  failures or retryable HTTP statuses (`429`, `502`, `503`, `504`). Mutating
  POST/PATCH/PUT/DELETE requests are never auto-retried so callers can apply
  PDM idempotency/conflict rules explicitly.
- **Endpoint coverage:** typed methods and request/response/query models cover
  the Studio-needed OpenAPI groups: health/readiness, auth/tokens/users,
  projects/repositories/quota/lifecycle, repository tree/files/download
  targets, commits/changes/diffs, checkout/check-in/locks/object upload
  targets, notifications/outbox/delivery observations, WorkItems/comments/
  relations/linked paths/attachments, pull requests/reviews/release, durable
  records/packages, and project audit events. Shared `get_json`, query, post,
  patch, put, and delete primitives remain available for future endpoints.
- **Presigned transfer boundary:** presigned PUT/GET helpers resolve relative
  PDM URLs against the configured base URL, never attach a bearer token, and
  suppress raw URL/query data from error output. Errors expose only operation
  and HTTP status classification.
- **Redaction:** API error details recursively redact sensitive keys (tokens,
  passwords, secrets, credentials, authorization, cookies, URLs/signatures/
  queries), free-form messages redact `Bearer ...` tokens and URL query
  strings, and all Debug output omits request/response secrets.

## Tests and consequences

Hermetic Rust tests in `studio-core` use a local fake HTTP server (no external
network) and cover auth header injection/omission, health/login flows, error
envelopes/details/request IDs, pagination/query/path encoding, safe GET retry
versus non-retried POST, timeout classification, presigned transfer without
bearer tokens, secret redaction in Debug/Display/errors, and typed endpoint
round trips across the supported groups.

Authentication UI/secure token storage (Task #3/next auth task), local cache,
SSE streaming, and feature UIs remain separate tasks. PDM authorization,
policy, quota, and workflow rules remain server-owned; Studio only maps and
surfaces PDM errors.

## Related architecture

- [Architecture and Invariants](../development/architecture.md)
- [Testing Strategy](../development/testing-strategy.md)
- [Local Development](../development/local-development.md)
- [ADR 0001: Tauri v2, Rust backend, React/TypeScript/Vite frontend](0001-tauri-v2-rust-react-web-frontend.md)
- [PDM Design Manifest](https://github.com/parametron-io/parametron-docs/blob/main/docs/pdm/manifest.md)
