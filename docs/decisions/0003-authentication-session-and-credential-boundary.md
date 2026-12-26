# ADR 0003: Authentication Session and OS-Secure Credential Boundary

- Status: Accepted
- Date: 2026-12-26

## Context

Studio needs user login, session expiry, logout, personal API-token management,
and secure persistence of bearer tokens without exposing raw credentials to
the React webview, browser storage, logs, crash output, or plaintext config
files. PDM owns login/password verification and token issuance; Studio owns
the local session lifecycle and secure storage boundary.

## Decision

- **Secure credential abstraction (`CredentialStore`):**
  - A pluggable `load`/`save`/`delete` trait stores one opaque JSON credential
    per PDM base URL under key `pdm-auth:<base_url>`.
  - Production uses `OsKeychainCredentialStore` backed by `keyring` v3:
    Linux Secret Service (`sync-secret-service`, `crypto-rust`), macOS
    Keychain (`apple-native`), Windows Credential Manager (`windows-native`).
  - `InMemoryCredentialStore` exists only for hermetic tests/dependency
    injection and is never selected as a production fallback.
  - If the OS store is unavailable, operations fail closed with
    `credential_store_unavailable`/`credential_store_operation_failed`. Studio
    never falls back to plaintext files, localStorage, web storage, or
    environment/log persistence.
- **Session authority (`AuthManager`):**
  - Holds PDM client configuration, one `CredentialStore`, in-memory auth state,
    and a `PdmClient` whose dynamic `TokenProvider` reads the active credential.
  - `login` calls PDM `/auth/login` without a bearer header, validates a
    non-empty non-bootstrap response token and RFC3339 session expiry, persists
    the credential (session token, user metadata, expiry) in the secure store,
    and returns credential-free status.
  - `logout` performs best-effort PDM `/auth/logout` with the current token,
    then always clears local state and deletes the secure-store entry; local
    logout succeeds if PDM is temporarily unreachable.
  - `status` performs local expiry checking (RFC3339 `expires_at` vs current UTC
    time) and discards expired stored credentials, returning unauthenticated
    status with reason `session_expired`; API tokens with no expiry remain valid
    until revoked/expired.
  - `validate_session` calls PDM `/auth/me`; HTTP 401 invalidates memory and
    secure store and returns unauthenticated status with reason `unauthorized`;
    transient network errors preserve the stored credential.
  - `PdmClient` invokes a token-provider `on_unauthorized` hook on any 401 for
    bearer-authenticated requests so arbitrary feature calls also clear invalid
    credentials safely. Login/public endpoints do not trigger this hook.
- **Personal API tokens:**
  - `issue_api_token` calls PDM `/auth/tokens`; the raw token is never returned
    to callers. If `use_as_active=true`, it is persisted as the active
    `api_token` credential with token id/expiry/user; otherwise raw token
    material is dropped immediately. `list_api_tokens` returns metadata and
    marks the active token; `revoke_api_token` revokes via PDM and clears local
    storage if the revoked token was active.
- **Bootstrap credential policy:**
  - Studio normal login/session code never accepts, persists, or exposes
    bootstrap tokens (`pdp_boot_*`). Login responses containing a bootstrap
    token fail `bootstrap_token_not_accepted`; stored bootstrap tokens are
    deleted on restore with reason `bootstrap_token_rejected`. One-time admin
    bootstrap remains outside normal Studio login (PDM admin/operator flow).
- **IPC surface (`studio-ipc` + Tauri commands):**
  - Typed commands: `auth_login`, `auth_logout`, `auth_status`,
    `auth_validate_session`, `auth_issue_api_token`, `auth_list_api_tokens`,
    `auth_revoke_api_token`; all connection config contains no credentials and
    responses are credential-free (`AuthStatusResponse`, `AuthApiTokenSummary`).
  - `AuthLoginRequest` accepts password over IPC but custom Debug redacts it and
    it is never persisted/returned/logged.
  - `StudioEvent::AuthChanged { authenticated, reason }` is emitted on
    login/logout/session validation/token activation/revocation.
  - The Tauri-managed `AuthState` holds the production OS-keychain store;
    desktop tests inject `InMemoryCredentialStore` and a local fake HTTP server.
- **Model notes:** credentials serialize as opaque JSON inside the OS store via
  `SecretString`; secret wrappers redact Debug/Display; PDM errors retain
  existing redaction; no raw tokens appear in statuses, token summaries, Tauri
  commands, or events.

## Tests and consequences

Hermetic tests cover fake credential-store persistence/round-trips, login and
credential-free status, stored credential restore/expiry clearing, bootstrap
token rejection/discard, logout remote revoke + local clearing, 401
`/auth/me` invalidation, OS-store save failure (no memory token retained), API
token issue/list/revoke without raw exposure, Tauri command login/status/logout
behavior, unchanged-store-unavailable fail-closed behavior, and frontend IPC
wrapper serialization with no token fields. No browser storage/localStorage or
plaintext credential file is used. PDM remains the authority for password
verification, session issuance, API token revocation, RBAC, and policy.

Future authentication UI and workspace/feature commands consume this boundary;
multi-account/profile management, OAuth/OIDC, MFA, and external secret managers
remain out of scope.

## Related architecture

- [Architecture and Invariants](../development/architecture.md)
- [Local Development](../development/local-development.md)
- [Testing Strategy](../development/testing-strategy.md)
- [ADR 0002: Typed PDM API Client, Configuration, and Error Boundary](0002-pdm-api-client-boundary.md)
- [PDM Design Manifest](https://github.com/parametron-io/parametron-docs/blob/main/docs/pdm/manifest.md)
