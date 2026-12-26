//! Typed IPC contract between the Rust desktop backend and the React frontend.
//!
//! The wire contract is intentionally small at scaffold time: commands accept
//! and return typed request/response structs and events are tagged payloads.
//! Feature tasks add commands through this crate so TypeScript bindings and
//! Rust handlers remain explicit and secrets never cross the boundary.

use std::fmt;

use serde::{Deserialize, Serialize};

/// Event channel used for backend-to-frontend notifications.
pub const EVENT_CHANNEL: &str = "studio://event";

/// Request payload for the scaffold `ping` command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PingRequest {
    pub client: String,
}

/// Typed response returned by the scaffold `ping` command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PingResponse {
    pub pong: bool,
    pub service: String,
    pub version: String,
    pub echo: String,
}

/// Stable IPC error envelope returned to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IpcError {
    pub code: String,
    pub message: String,
}

impl IpcError {
    /// Create a deterministic IPC error.
    #[must_use]
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

impl fmt::Display for IpcError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for IpcError {}

/// Request to validate PDM client configuration without storing credentials.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidatePdmConfigRequest {
    pub base_url: String,
    #[serde(default)]
    pub allow_insecure_http: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_timeout_ms: Option<u64>,
}

/// Redacted summary of validated PDM client configuration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdmClientConfigSummary {
    pub base_url: String,
    pub allow_insecure_http: bool,
    pub user_agent: String,
    pub connect_timeout_ms: u64,
    pub request_timeout_ms: u64,
    pub max_retries: u32,
}

/// Connection parameters for auth commands. Contains no credentials.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthConnectionRequest {
    pub base_url: String,
    #[serde(default)]
    pub allow_insecure_http: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_timeout_ms: Option<u64>,
}

/// Login command request. Password is accepted over IPC but never persisted,
/// logged, or returned; custom Debug output redacts it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthLoginRequest {
    pub connection: AuthConnectionRequest,
    pub username: String,
    pub password: String,
}

impl fmt::Debug for AuthLoginRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AuthLoginRequest")
            .field("connection", &self.connection)
            .field("username", &self.username)
            .field("password", &"[REDACTED]")
            .finish()
    }
}

/// Credential-free user summary returned by auth commands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthUserSummary {
    pub id: i64,
    pub username: String,
    pub email: String,
    pub is_instance_admin: bool,
    #[serde(default)]
    pub disabled: bool,
    pub created_at: String,
}

/// Credential-free authentication status returned to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatusResponse {
    pub authenticated: bool,
    pub base_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user: Option<AuthUserSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token_kind: Option<AuthTokenKindResponse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<AuthStatusReason>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthTokenKindResponse {
    Session,
    ApiToken,
}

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

impl AuthStatusReason {
    #[must_use]
    pub fn code(self) -> &'static str {
        match self {
            Self::SessionExpired => "session_expired",
            Self::Unauthorized => "unauthorized",
            Self::LoggedOut => "logged_out",
            Self::InvalidStoredCredential => "invalid_stored_credential",
            Self::BootstrapTokenRejected => "bootstrap_token_rejected",
            Self::TokenRevoked => "token_revoked",
        }
    }
}

/// Credential-free API token metadata returned to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthApiTokenSummary {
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthApiTokenListResponse {
    pub tokens: Vec<AuthApiTokenSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthIssueApiTokenRequest {
    pub connection: AuthConnectionRequest,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<String>,
    #[serde(default)]
    pub use_as_active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthRevokeApiTokenRequest {
    pub connection: AuthConnectionRequest,
    pub token_id: i64,
}

/// Typed backend event payloads delivered on [`EVENT_CHANNEL`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum StudioEvent {
    /// Emitted once the Rust backend has finished setup.
    BackendReady { version: String },
    /// Emitted after login/logout/session validation/token changes.
    AuthChanged {
        authenticated: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ping_request_round_trips() {
        let request = PingRequest {
            client: "web".to_string(),
        };
        let encoded = serde_json::to_string(&request).expect("encode request");
        assert_eq!(encoded, r#"{"client":"web"}"#);
        let decoded: PingRequest = serde_json::from_str(&encoded).expect("decode request");
        assert_eq!(decoded, request);
    }

    #[test]
    fn ping_response_round_trips_with_camel_case_fields() {
        let response = PingResponse {
            pong: true,
            service: "parametron-studio".to_string(),
            version: "0.1.0".to_string(),
            echo: "web".to_string(),
        };
        let encoded = serde_json::to_string(&response).expect("encode response");
        assert!(encoded.contains(r#""pong":true"#));
        assert!(encoded.contains(r#""service":"parametron-studio""#));
        let decoded: PingResponse = serde_json::from_str(&encoded).expect("decode response");
        assert_eq!(decoded, response);
    }

    #[test]
    fn backend_ready_event_has_tagged_kind() {
        let event = StudioEvent::BackendReady {
            version: "0.1.0".to_string(),
        };
        let encoded = serde_json::to_string(&event).expect("encode event");
        assert_eq!(encoded, r#"{"kind":"backend-ready","version":"0.1.0"}"#);
        let decoded: StudioEvent = serde_json::from_str(&encoded).expect("decode event");
        assert_eq!(decoded, event);
    }

    #[test]
    fn auth_types_serialize_without_secret_material() {
        let login = AuthLoginRequest {
            connection: AuthConnectionRequest {
                base_url: "https://pdm.example.test".to_string(),
                allow_insecure_http: false,
                request_timeout_ms: Some(15000),
            },
            username: "alice".to_string(),
            password: "correct-horse-battery".to_string(),
        };
        assert!(!format!("{login:?}").contains("correct-horse-battery"));
        assert!(serde_json::to_string(&login)
            .expect("serialize")
            .contains("correct-horse-battery"));

        let status = AuthStatusResponse {
            authenticated: false,
            base_url: "https://pdm.example.test".to_string(),
            user: None,
            token_kind: None,
            expires_at: None,
            reason: Some(AuthStatusReason::Unauthorized),
        };
        let encoded = serde_json::to_string(&status).expect("status");
        assert!(encoded.contains(r#""reason":"unauthorized""#));
        assert!(!encoded.contains("token"));
    }

    #[test]
    fn auth_changed_event_has_tagged_kind() {
        let event = StudioEvent::AuthChanged {
            authenticated: false,
            reason: Some("unauthorized".to_string()),
        };
        let encoded = serde_json::to_string(&event).expect("encode event");
        assert_eq!(
            encoded,
            r#"{"kind":"auth-changed","authenticated":false,"reason":"unauthorized"}"#
        );
    }

    #[test]
    fn ipc_error_displays_code_and_message() {
        let error = IpcError::new("invalid_request", "client must not be empty");
        assert_eq!(
            error.to_string(),
            "invalid_request: client must not be empty"
        );
        let encoded = serde_json::to_string(&error).expect("encode error");
        assert_eq!(
            encoded,
            r#"{"code":"invalid_request","message":"client must not be empty"}"#
        );
    }
}
