//! Authentication/session/API-token lifecycle and secure credential handling.
//!
//! The [`AuthManager`] is the Rust-side session authority for Studio. Raw
//! bearer tokens are kept in the OS-secure [`CredentialStore`] and in redacted
//! process memory; they never cross the Tauri IPC boundary.

use std::fmt;
use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;

use crate::auth::{SecretString, TokenProvider};
use crate::config::PdmClientConfig;
use crate::credentials::{CredentialStore, CredentialStoreError};
use crate::error::PdmError;
use crate::pdm::model::{
    APIToken, ChangePasswordRequest, CompleteSetupRequest, CreateAPITokenRequest, LoginRequest,
    User, UserSession,
};
use crate::pdm::PdmClient;

/// Kind of credential currently held by Studio.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthTokenKind {
    Session,
    ApiToken,
}

/// Deterministic reason for an unauthenticated/invalidated auth state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthStatusReason {
    SessionExpired,
    Unauthorized,
    LoggedOut,
    InvalidStoredCredential,
    BootstrapTokenRejected,
    TokenRevoked,
}

/// Credential-free frontend/status representation of the current auth state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    pub authenticated: bool,
    pub base_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user: Option<User>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token_kind: Option<AuthTokenKind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<AuthStatusReason>,
}

/// Credential-free personal API token metadata.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthApiToken {
    pub id: i64,
    pub user_id: i64,
    pub name: String,
    pub prefix: String,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revoked_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_used_at: Option<String>,
    pub active: bool,
}

impl AuthApiToken {
    fn from_record(record: APIToken, active: bool) -> Self {
        Self {
            id: record.id,
            user_id: record.user_id,
            name: record.name,
            prefix: record.prefix,
            created_at: record.created_at,
            expires_at: record.expires_at,
            revoked_at: record.revoked_at,
            last_used_at: record.last_used_at,
            active,
        }
    }
}

/// Authentication lifecycle error with stable classification. Message and
/// Debug output never include raw tokens, passwords, or credential store data.
#[derive(Debug, Clone, PartialEq)]
pub enum AuthError {
    Pdm(PdmError),
    CredentialStore(CredentialStoreError),
    InvalidStoredCredential,
    BootstrapTokenNotAccepted,
    NotAuthenticated,
    InvalidSessionResponse,
    SessionExpired,
}

impl AuthError {
    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::Pdm(error) => error.code(),
            Self::CredentialStore(error) => error.code(),
            Self::InvalidStoredCredential => "invalid_stored_credential",
            Self::BootstrapTokenNotAccepted => "bootstrap_token_not_accepted",
            Self::NotAuthenticated => "not_authenticated",
            Self::InvalidSessionResponse => "invalid_session_response",
            Self::SessionExpired => "session_expired",
        }
    }
}

impl fmt::Display for AuthError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Pdm(error) => write!(f, "{error}"),
            Self::CredentialStore(error) => write!(f, "{error}"),
            Self::InvalidStoredCredential => {
                write!(f, "stored credential is invalid and was discarded")
            }
            Self::BootstrapTokenNotAccepted => {
                write!(f, "bootstrap tokens are not accepted for Studio sessions")
            }
            Self::NotAuthenticated => write!(f, "authentication is required"),
            Self::InvalidSessionResponse => write!(
                f,
                "the server sent an answer to the sign-in that Studio does not understand"
            ),
            Self::SessionExpired => write!(f, "session has expired"),
        }
    }
}

impl std::error::Error for AuthError {}

impl From<PdmError> for AuthError {
    fn from(value: PdmError) -> Self {
        Self::Pdm(value)
    }
}

impl From<CredentialStoreError> for AuthError {
    fn from(value: CredentialStoreError) -> Self {
        Self::CredentialStore(value)
    }
}

/// Credential persisted in the OS-secure store (JSON serialized value).
/// Debug redacts the token via `SecretString`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct StoredCredential {
    base_url: String,
    token_kind: AuthTokenKind,
    token: SecretString,
    expires_at: Option<String>,
    user: User,
    token_id: Option<i64>,
}

#[derive(Debug, Default)]
struct AuthState {
    credential: Option<StoredCredential>,
    reason: Option<AuthStatusReason>,
}

/// Key used for the secure-store entry of one PDM base URL.
#[must_use]
pub fn credential_store_key(base_url: &str) -> String {
    format!("pdm-auth:{base_url}")
}

fn lock_state(state: &RwLock<AuthState>) -> std::sync::RwLockWriteGuard<'_, AuthState> {
    state
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn read_state(state: &RwLock<AuthState>) -> std::sync::RwLockReadGuard<'_, AuthState> {
    state
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

struct AuthTokenProvider {
    state: Arc<RwLock<AuthState>>,
    store: Arc<dyn CredentialStore>,
    key: String,
}

impl TokenProvider for AuthTokenProvider {
    fn token(&self) -> Option<SecretString> {
        read_state(&self.state)
            .credential
            .as_ref()
            .map(|credential| credential.token.clone())
    }

    fn on_unauthorized(&self) {
        let mut state = lock_state(&self.state);
        let had_credential = state.credential.take().is_some();
        state.reason = Some(AuthStatusReason::Unauthorized);
        drop(state);
        if had_credential {
            let _ = self.store.delete(&self.key);
        }
    }
}

/// Auth/session/API-token manager backed by an OS-secure credential store.
#[derive(Clone)]
pub struct AuthManager {
    config: PdmClientConfig,
    store: Arc<dyn CredentialStore>,
    state: Arc<RwLock<AuthState>>,
    client: PdmClient,
    key: String,
}

impl fmt::Debug for AuthManager {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AuthManager")
            .field("base_url", &self.config.base_url())
            .finish_non_exhaustive()
    }
}

impl AuthManager {
    /// Construct the manager, restore a stored credential if present and
    /// valid, and prepare the shared PDM client.
    pub fn new(
        config: PdmClientConfig,
        store: Arc<dyn CredentialStore>,
    ) -> Result<Self, AuthError> {
        let key = credential_store_key(config.base_url());
        let state = Arc::new(RwLock::new(AuthState::default()));
        let provider = Arc::new(AuthTokenProvider {
            state: Arc::clone(&state),
            store: Arc::clone(&store),
            key: key.clone(),
        });
        let client = PdmClient::new(config.clone(), provider)?;
        let manager = Self {
            config,
            store,
            state,
            client,
            key,
        };
        manager.restore()?;
        Ok(manager)
    }

    /// Shared authenticated PDM client for Studio feature commands. Any 401 it
    /// observes invalidates the in-memory and stored credential.
    #[must_use]
    pub fn client(&self) -> &PdmClient {
        &self.client
    }

    #[must_use]
    pub fn base_url(&self) -> &str {
        self.config.base_url()
    }

    /// Current status without network I/O. Expired credentials are discarded
    /// locally from the secure store before returning unauthenticated state.
    #[must_use]
    pub fn status(&self) -> AuthStatus {
        let expired = {
            let mut state = lock_state(&self.state);
            if state.credential.as_ref().is_some_and(|credential| {
                credential_is_expired(credential, OffsetDateTime::now_utc())
            }) {
                state.credential = None;
                state.reason = Some(AuthStatusReason::SessionExpired);
                true
            } else {
                false
            }
        };
        if expired {
            let _ = self.store.delete(&self.key);
        }
        self.status_snapshot()
    }

    /// Authenticate with username/password, persist the session token in the
    /// OS-secure store, and return credential-free status.
    pub async fn login(&self, username: &str, password: &str) -> Result<AuthStatus, AuthError> {
        let request = LoginRequest::new(username, SecretString::new(password));
        let session = self.client.login(&request).await?;
        self.start_session(session)
    }

    /// Finish the first setup of a server and sign its new administrator in.
    pub async fn complete_setup(
        &self,
        request: &CompleteSetupRequest,
    ) -> Result<AuthStatus, AuthError> {
        // Setup cannot be undone, so prove first that the session can be kept.
        // Reading is not enough: a locked store can still say "no entry".
        let probe_key = format!("{}:setup-check", self.key);
        self.store
            .save(&probe_key, &SecretString::new("setup-check"))?;
        self.store.delete(&probe_key)?;
        let session = self.client.complete_setup(request).await?;
        self.start_session(session)
    }

    /// Replace the password of the signed-in user. The server keeps this
    /// session and ends all others.
    pub async fn change_password(&self, current: &str, new: &str) -> Result<AuthStatus, AuthError> {
        if !self.status().authenticated {
            return Err(AuthError::NotAuthenticated);
        }
        self.client
            .change_password(&ChangePasswordRequest {
                current_password: SecretString::new(current),
                new_password: SecretString::new(new),
            })
            .await?;
        let updated = read_state(&self.state)
            .credential
            .clone()
            .map(|mut credential| {
                credential.user.must_change_password = Some(false);
                credential
            });
        if let Some(credential) = updated {
            self.persist_credential(&credential)?;
        }
        Ok(self.status_snapshot())
    }

    fn start_session(&self, session: UserSession) -> Result<AuthStatus, AuthError> {
        validate_non_bootstrap_token(&session.token)?;
        let parsed_expiry =
            parse_timestamp(&session.expires_at).ok_or(AuthError::InvalidSessionResponse)?;
        if parsed_expiry <= OffsetDateTime::now_utc() {
            return Err(AuthError::SessionExpired);
        }
        // `/auth/me` has these two at the user, a sign-in next to it.
        let mut user = session.user;
        user.must_change_password = session.must_change_password.or(user.must_change_password);
        user.min_password_length = session.min_password_length.or(user.min_password_length);
        let credential = StoredCredential {
            base_url: self.config.base_url().to_string(),
            token_kind: AuthTokenKind::Session,
            token: session.token,
            expires_at: Some(session.expires_at),
            user,
            token_id: None,
        };
        self.persist_credential(&credential)?;
        Ok(self.status_snapshot())
    }

    /// Best-effort remote logout followed by mandatory local credential
    /// clearing. Local logout succeeds even if PDM is temporarily unreachable.
    pub async fn logout(&self) -> Result<AuthStatus, AuthError> {
        let had_credential = read_state(&self.state).credential.is_some();
        if had_credential {
            let _ = self.client.logout().await;
        }
        {
            let mut state = lock_state(&self.state);
            state.credential = None;
            state.reason = Some(AuthStatusReason::LoggedOut);
        }
        self.store.delete(&self.key)?;
        Ok(self.status_snapshot())
    }

    /// Validate the current credential with PDM `/auth/me`. A 401 clears the
    /// local credential/store and returns an unauthenticated status with
    /// reason `unauthorized`; transient/network errors preserve credentials.
    pub async fn validate_session(&self) -> Result<AuthStatus, AuthError> {
        let current = self.status();
        if !current.authenticated {
            return Ok(current);
        }
        match self.client.current_user().await {
            Ok(user) => {
                let updated = {
                    let mut state = lock_state(&self.state);
                    let updated = state.credential.as_mut().map(|credential| {
                        credential.user = user;
                        credential.clone()
                    });
                    if updated.is_some() {
                        state.reason = None;
                    }
                    updated
                };
                if let Some(credential) = updated {
                    self.persist_credential(&credential)?;
                }
                Ok(self.status_snapshot())
            }
            Err(PdmError::Api { status: 401, .. }) => {
                {
                    let mut state = lock_state(&self.state);
                    state.credential = None;
                    state.reason = Some(AuthStatusReason::Unauthorized);
                }
                let _ = self.store.delete(&self.key);
                Ok(self.status_snapshot())
            }
            Err(error) => Err(AuthError::Pdm(error)),
        }
    }

    /// Issue a personal API token. Raw token material is never returned to
    /// callers: when `use_as_active` is true it is persisted in the secure
    /// store as the active API-token credential; otherwise it is dropped
    /// immediately after PDM returns it.
    pub async fn issue_api_token(
        &self,
        name: &str,
        expires_at: Option<&str>,
        use_as_active: bool,
    ) -> Result<AuthApiToken, AuthError> {
        let status = self.status();
        if !status.authenticated {
            return Err(AuthError::NotAuthenticated);
        }
        let request = CreateAPITokenRequest {
            name: name.to_string(),
            expires_at: expires_at.map(str::to_string),
        };
        let issued = self.client.issue_api_token(&request).await?;
        validate_non_bootstrap_token(&issued.token)?;
        let active = if use_as_active {
            let user = status.user.ok_or(AuthError::NotAuthenticated)?;
            let credential = StoredCredential {
                base_url: self.config.base_url().to_string(),
                token_kind: AuthTokenKind::ApiToken,
                token: issued.token,
                expires_at: issued.record.expires_at.clone(),
                user,
                token_id: Some(issued.record.id),
            };
            self.persist_credential(&credential)?;
            true
        } else {
            false
        };
        Ok(AuthApiToken::from_record(issued.record, active))
    }

    /// List personal API token metadata without raw token material.
    pub async fn list_api_tokens(&self) -> Result<Vec<AuthApiToken>, AuthError> {
        let response = self.client.list_api_tokens().await?;
        let active_id = {
            let state = read_state(&self.state);
            state.credential.as_ref().and_then(|credential| {
                (credential.token_kind == AuthTokenKind::ApiToken)
                    .then_some(credential.token_id)
                    .flatten()
            })
        };
        Ok(response
            .tokens
            .into_iter()
            .map(|record| {
                let active = active_id == Some(record.id);
                AuthApiToken::from_record(record, active)
            })
            .collect())
    }

    /// Revoke a personal API token via PDM; if it was the active credential,
    /// clear local secure storage safely and return unauthenticated status.
    pub async fn revoke_api_token(&self, token_id: i64) -> Result<AuthStatus, AuthError> {
        if !self.status().authenticated {
            return Err(AuthError::NotAuthenticated);
        }
        self.client.revoke_api_token(token_id).await?;
        let cleared = {
            let mut state = lock_state(&self.state);
            let matches_active = state.credential.as_ref().is_some_and(|credential| {
                credential.token_kind == AuthTokenKind::ApiToken
                    && credential.token_id == Some(token_id)
            });
            if matches_active {
                state.credential = None;
                state.reason = Some(AuthStatusReason::TokenRevoked);
            }
            matches_active
        };
        if cleared {
            self.store.delete(&self.key)?;
        }
        Ok(self.status_snapshot())
    }

    /// Persist a credential and replace active in-memory state only after the
    /// secure store write succeeds.
    fn persist_credential(&self, credential: &StoredCredential) -> Result<(), AuthError> {
        let encoded = serde_json::to_string(credential)
            .map_err(|_| AuthError::CredentialStore(CredentialStoreError::OperationFailed))?;
        self.store.save(&self.key, &SecretString::new(encoded))?;
        let mut state = lock_state(&self.state);
        state.credential = Some(credential.clone());
        state.reason = None;
        Ok(())
    }

    fn restore(&self) -> Result<(), AuthError> {
        let Some(stored) = self.store.load(&self.key)? else {
            return Ok(());
        };
        let credential = serde_json::from_str::<StoredCredential>(stored.expose_secret());
        let mut state = lock_state(&self.state);
        match credential {
            Ok(credential)
                if credential.base_url == self.config.base_url()
                    && !is_bootstrap_token(&credential.token) =>
            {
                if credential_is_expired(&credential, OffsetDateTime::now_utc()) {
                    state.reason = Some(AuthStatusReason::SessionExpired);
                    drop(state);
                    self.store.delete(&self.key)?;
                } else {
                    state.credential = Some(credential);
                    state.reason = None;
                }
            }
            Ok(credential) if is_bootstrap_token(&credential.token) => {
                state.reason = Some(AuthStatusReason::BootstrapTokenRejected);
                drop(state);
                self.store.delete(&self.key)?;
            }
            _ => {
                state.reason = Some(AuthStatusReason::InvalidStoredCredential);
                drop(state);
                self.store.delete(&self.key)?;
            }
        }
        Ok(())
    }

    fn status_snapshot(&self) -> AuthStatus {
        let state = read_state(&self.state);
        match state.credential.as_ref() {
            Some(credential) => AuthStatus {
                authenticated: true,
                base_url: self.config.base_url().to_string(),
                user: Some(credential.user.clone()),
                token_kind: Some(credential.token_kind),
                expires_at: credential.expires_at.clone(),
                reason: None,
            },
            None => AuthStatus {
                authenticated: false,
                base_url: self.config.base_url().to_string(),
                user: None,
                token_kind: None,
                expires_at: None,
                reason: state.reason,
            },
        }
    }
}

fn validate_non_bootstrap_token(token: &SecretString) -> Result<(), AuthError> {
    if token.expose_secret().trim().is_empty() {
        return Err(AuthError::InvalidSessionResponse);
    }
    if is_bootstrap_token(token) {
        return Err(AuthError::BootstrapTokenNotAccepted);
    }
    Ok(())
}

fn is_bootstrap_token(token: &SecretString) -> bool {
    token.expose_secret().starts_with("pdp_boot_")
}

fn parse_timestamp(value: &str) -> Option<OffsetDateTime> {
    OffsetDateTime::parse(value.trim(), &Rfc3339).ok()
}

fn credential_is_expired(credential: &StoredCredential, now: OffsetDateTime) -> bool {
    if let Some(expires_at) = &credential.expires_at {
        return parse_timestamp(expires_at).is_none_or(|expiry| expiry <= now);
    }
    credential.token_kind == AuthTokenKind::Session
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::credentials::InMemoryCredentialStore;
    use crate::pdm::tests::{FakeResponse, FakeServer};
    use serde_json::json;

    fn test_config(server: &FakeServer) -> PdmClientConfig {
        PdmClientConfig::builder(&server.base_url)
            .allow_insecure_http(true)
            .request_timeout(std::time::Duration::from_secs(2))
            .retry_policy(0, std::time::Duration::from_millis(1))
            .build()
            .expect("test config")
    }

    fn user_json() -> serde_json::Value {
        json!({"id":1,"username":"alice","email":"alice@example.test","isInstanceAdmin":false,"createdAt":"now"})
    }

    #[tokio::test]
    async fn login_persists_session_securely_and_status_is_credential_free() {
        let server = FakeServer::start(|request| match request.path.as_str() {
            "/api/v1/auth/login" => FakeResponse::json(
                200,
                json!({
                    "token": "pdp_sess_super-secret-session",
                    "token_type": "Bearer",
                    "expires_at": "2099-01-01T00:00:00Z",
                    "user": user_json()
                }),
            ),
            "/api/v1/auth/me" => FakeResponse::json(200, user_json()),
            _ => FakeResponse::text(404, "not found"),
        });
        let store = Arc::new(InMemoryCredentialStore::new());
        let manager = AuthManager::new(test_config(&server), store.clone()).expect("manager");
        assert!(!manager.status().authenticated);
        let status = manager
            .login("alice", "correct-horse-battery-staple")
            .await
            .expect("login");
        assert!(status.authenticated);
        assert_eq!(status.token_kind, Some(AuthTokenKind::Session));
        assert_eq!(status.user.as_ref().expect("user").username, "alice");
        assert_eq!(status.expires_at.as_deref(), Some("2099-01-01T00:00:00Z"));
        let rendered = format!("{status:?}");
        assert!(!rendered.contains("pdp_sess_super-secret-session"));
        assert!(!rendered.contains("correct-horse-battery-staple"));
        assert_eq!(store.len(), 1);
        let stored = store
            .load(&credential_store_key(manager.base_url()))
            .expect("load")
            .expect("stored");
        assert!(stored
            .expose_secret()
            .contains("pdp_sess_super-secret-session"));
        let requests = server.requests();
        assert_eq!(requests.len(), 1);
        assert!(!requests[0].headers.contains_key("authorization"));
        assert!(requests[0].body.contains("alice"));
        assert!(!requests[0].body.contains("pdp_sess_super-secret-session"));
    }

    #[tokio::test]
    async fn a_temporary_password_is_replaced_and_no_password_is_stored() {
        use std::collections::hash_map::RandomState;
        use std::hash::{BuildHasher, Hasher};
        // Made anew for every run: no password stands in the source.
        let random = || RandomState::new().build_hasher().finish().to_string();
        let (temporary, chosen) = (random(), random());
        let answers = Arc::new(std::sync::Mutex::new(vec![
            FakeResponse::json(200, json!({"changed": true})),
            FakeResponse::text(503, "no answer"),
        ]));
        let server = FakeServer::start(move |request| match request.path.as_str() {
            "/api/v1/auth/login" => FakeResponse::json(
                200,
                json!({
                    "token": "pdp_sess_x", "token_type": "Bearer",
                    "expires_at": "2099-01-01T00:00:00Z", "user": user_json(),
                    "must_change_password": true, "min_password_length": 12
                }),
            ),
            "/api/v1/auth/password" => answers.lock().expect("lock").pop().expect("answer"),
            _ => FakeResponse::text(404, "not found"),
        });
        let store = Arc::new(InMemoryCredentialStore::new());
        let manager = AuthManager::new(test_config(&server), store.clone()).expect("manager");
        let user = |status: AuthStatus| status.user.expect("user");
        let signed_in = user(manager.login("alice", &temporary).await.expect("login"));
        assert_eq!(signed_in.must_change_password, Some(true));
        assert_eq!(signed_in.min_password_length, Some(12));

        // Studio starts again: the flag is known, the temporary password is not.
        let manager = AuthManager::new(test_config(&server), store.clone()).expect("manager");
        assert_eq!(user(manager.status()).must_change_password, Some(true));

        let failed = manager.change_password(&temporary, &chosen).await;
        assert!(failed.is_err());
        assert_eq!(user(manager.status()).must_change_password, Some(true));
        let changed = manager
            .change_password(&temporary, &chosen)
            .await
            .expect("changed");
        assert_eq!(user(changed).must_change_password, Some(false));

        // The failed request was not sent again by itself.
        let requests = server.requests();
        assert_eq!(requests.len(), 3);
        assert_eq!(requests[2].headers["authorization"], "Bearer pdp_sess_x");
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&requests[2].body).expect("body"),
            json!({"current_password": temporary, "new_password": chosen})
        );
        let stored = store
            .load(&credential_store_key(manager.base_url()))
            .expect("load")
            .expect("stored");
        for password in [&temporary, &chosen] {
            assert!(!stored.expose_secret().contains(password.as_str()));
            assert!(!format!("{failed:?} {manager:?}").contains(password.as_str()));
        }
    }

    #[tokio::test]
    async fn restore_loaded_credential_and_expiry_clears_store() {
        let server = FakeServer::start(|_| FakeResponse::text(200, "unused"));
        let store = Arc::new(InMemoryCredentialStore::new());
        let config = test_config(&server);
        let key = credential_store_key(config.base_url());
        let valid = StoredCredential {
            base_url: config.base_url().to_string(),
            token_kind: AuthTokenKind::Session,
            token: SecretString::new("pdp_sess_valid"),
            expires_at: Some("2099-01-01T00:00:00Z".to_string()),
            user: serde_json::from_value(user_json()).expect("user"),
            token_id: None,
        };
        store
            .save(
                &key,
                &SecretString::new(serde_json::to_string(&valid).expect("json")),
            )
            .expect("save");
        let manager = AuthManager::new(config.clone(), store.clone()).expect("manager");
        let status = manager.status();
        assert!(status.authenticated);
        assert!(format!("{manager:?}").contains("AuthManager"));
        assert!(!format!("{manager:?}").contains("pdp_sess_valid"));

        let expired = StoredCredential {
            expires_at: Some("2000-01-01T00:00:00Z".to_string()),
            ..valid
        };
        store
            .save(
                &key,
                &SecretString::new(serde_json::to_string(&expired).expect("json")),
            )
            .expect("save expired");
        let manager = AuthManager::new(config, store.clone()).expect("manager");
        let status = manager.status();
        assert!(!status.authenticated);
        assert_eq!(status.reason, Some(AuthStatusReason::SessionExpired));
        assert!(store.is_empty());
    }

    #[tokio::test]
    async fn bootstrap_stored_tokens_are_rejected_and_not_persisted() {
        let server = FakeServer::start(|_| {
            FakeResponse::json(
                200,
                json!({
                    "token": "pdp_boot_should-not-persist",
                    "token_type": "Bearer",
                    "expires_at": "2099-01-01T00:00:00Z",
                    "user": user_json()
                }),
            )
        });
        let store = Arc::new(InMemoryCredentialStore::new());
        let manager = AuthManager::new(test_config(&server), store.clone()).expect("manager");
        let error = manager
            .login("alice", "password")
            .await
            .expect_err("bootstrap rejected");
        assert_eq!(error.code(), "bootstrap_token_not_accepted");
        assert!(store.is_empty());
        assert!(!manager.status().authenticated);

        // Stored bootstrap tokens are rejected on restore as well.
        let config = test_config(&server);
        let key = credential_store_key(config.base_url());
        let stored = StoredCredential {
            base_url: config.base_url().to_string(),
            token_kind: AuthTokenKind::ApiToken,
            token: SecretString::new("pdp_boot_stored-bootstrap"),
            expires_at: None,
            user: serde_json::from_value(user_json()).expect("user"),
            token_id: Some(1),
        };
        store
            .save(
                &key,
                &SecretString::new(serde_json::to_string(&stored).expect("json")),
            )
            .expect("save");
        let manager = AuthManager::new(config, store.clone()).expect("manager");
        assert_eq!(
            manager.status().reason,
            Some(AuthStatusReason::BootstrapTokenRejected)
        );
        assert!(store.is_empty());
    }

    #[tokio::test]
    async fn logout_revokes_remote_token_and_clears_secure_store() {
        let server = FakeServer::start(|request| match request.path.as_str() {
            "/api/v1/auth/login" => FakeResponse::json(
                200,
                json!({
                    "token": "pdp_sess_logout-secret",
                    "token_type": "Bearer",
                    "expires_at": "2099-01-01T00:00:00Z",
                    "user": user_json()
                }),
            ),
            "/api/v1/auth/logout" => FakeResponse::json(200, json!({"revoked":true})),
            _ => FakeResponse::text(404, "not found"),
        });
        let store = Arc::new(InMemoryCredentialStore::new());
        let manager = AuthManager::new(test_config(&server), store.clone()).expect("manager");
        manager.login("alice", "password").await.expect("login");
        let status = manager.logout().await.expect("logout");
        assert!(!status.authenticated);
        assert_eq!(status.reason, Some(AuthStatusReason::LoggedOut));
        assert!(store.is_empty());
        let requests = server.requests();
        assert_eq!(requests.len(), 2);
        assert_eq!(
            requests[1].headers.get("authorization").map(String::as_str),
            Some("Bearer pdp_sess_logout-secret")
        );
    }

    #[tokio::test]
    async fn unauthorized_me_and_store_save_failure_are_handled_safely() {
        let server = FakeServer::start(|request| match request.path.as_str() {
            "/api/v1/auth/login" => FakeResponse::json(
                200,
                json!({
                    "token": "pdp_sess_unauthorized-secret",
                    "token_type": "Bearer",
                    "expires_at": "2099-01-01T00:00:00Z",
                    "user": user_json()
                }),
            ),
            "/api/v1/auth/me" => FakeResponse::json(
                401,
                json!({"error":{"code":"unauthorized","message":"invalid session"}}),
            ),
            _ => FakeResponse::text(404, "not found"),
        });
        let store = Arc::new(InMemoryCredentialStore::new());
        let manager = AuthManager::new(test_config(&server), store.clone()).expect("manager");
        manager.login("alice", "password").await.expect("login");
        let status = manager.validate_session().await.expect("validate");
        assert!(!status.authenticated);
        assert_eq!(status.reason, Some(AuthStatusReason::Unauthorized));
        assert!(store.is_empty());
        let status_again = manager
            .validate_session()
            .await
            .expect("unauthenticated status");
        assert!(!status_again.authenticated);
        assert_eq!(status_again.reason, Some(AuthStatusReason::Unauthorized));

        // A secure-store failure aborts login without retaining the token in memory.
        struct FailingStore;
        impl CredentialStore for FailingStore {
            fn load(&self, _key: &str) -> Result<Option<SecretString>, CredentialStoreError> {
                Ok(None)
            }
            fn save(&self, _key: &str, _value: &SecretString) -> Result<(), CredentialStoreError> {
                Err(CredentialStoreError::Unavailable)
            }
            fn delete(&self, _key: &str) -> Result<(), CredentialStoreError> {
                Ok(())
            }
        }
        let failing =
            AuthManager::new(test_config(&server), Arc::new(FailingStore)).expect("manager");
        let error = failing
            .login("alice", "password")
            .await
            .expect_err("store failure");
        assert_eq!(error.code(), "credential_store_unavailable");
        assert!(!failing.status().authenticated);
        assert!(!format!("{error:?}").contains("unauthorized-secret"));
    }

    #[tokio::test]
    async fn issue_list_revoke_api_tokens_without_exposing_raw_tokens() {
        let server = FakeServer::start(|request| match request.path.as_str() {
            "/api/v1/auth/login" => FakeResponse::json(
                200,
                json!({
                    "token": "pdp_sess_session-secret",
                    "token_type": "Bearer",
                    "expires_at": "2099-01-01T00:00:00Z",
                    "user": user_json()
                }),
            ),
            "/api/v1/auth/tokens" if request.method == "POST" => FakeResponse::json(
                200,
                json!({
                    "id": 5, "user_id": 1, "name": "automation",
                    "prefix": "pdp_api_abcde", "created_at": "now",
                    "token": "pdp_api_issued-secret-token"
                }),
            ),
            "/api/v1/auth/tokens" if request.method == "GET" => FakeResponse::json(
                200,
                json!({"tokens":[{
                    "id": 5, "user_id": 1, "name": "automation",
                    "prefix": "pdp_api_abcde", "created_at": "now"
                }]}),
            ),
            "/api/v1/auth/tokens/5" if request.method == "DELETE" => {
                FakeResponse::json(200, json!({"revoked":true}))
            }
            _ => FakeResponse::text(404, "not found"),
        });
        let store = Arc::new(InMemoryCredentialStore::new());
        let manager = AuthManager::new(test_config(&server), store.clone()).expect("manager");
        manager.login("alice", "password").await.expect("login");
        let issued = manager
            .issue_api_token("automation", None, true)
            .await
            .expect("issue");
        assert_eq!(issued.id, 5);
        assert!(issued.active);
        let rendered = format!("{issued:?}");
        assert!(!rendered.contains("pdp_api_issued-secret-token"));
        let status = manager.status();
        assert_eq!(status.token_kind, Some(AuthTokenKind::ApiToken));
        let stored = store
            .load(&credential_store_key(manager.base_url()))
            .expect("load")
            .expect("stored");
        assert!(stored
            .expose_secret()
            .contains("pdp_api_issued-secret-token"));
        let tokens = manager.list_api_tokens().await.expect("list");
        assert_eq!(tokens.len(), 1);
        assert!(tokens[0].active);
        let revoke_status = manager.revoke_api_token(5).await.expect("revoke");
        assert!(!revoke_status.authenticated);
        assert_eq!(revoke_status.reason, Some(AuthStatusReason::TokenRevoked));
        assert!(store.is_empty());
        let requests = server.requests();
        let issue_req = requests
            .iter()
            .find(|r| r.method == "POST" && r.path == "/api/v1/auth/tokens")
            .expect("issue request");
        assert_eq!(
            issue_req.headers.get("authorization").map(String::as_str),
            Some("Bearer pdp_sess_session-secret")
        );
        let list_req = requests
            .iter()
            .find(|r| r.method == "GET" && r.path == "/api/v1/auth/tokens")
            .expect("list request");
        assert_eq!(
            list_req.headers.get("authorization").map(String::as_str),
            Some("Bearer pdp_api_issued-secret-token")
        );
    }
}
