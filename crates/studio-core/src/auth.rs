//! Injectable bearer-token boundary and secret-safe token wrapper.

use std::fmt;
use std::sync::Arc;

use serde::{Deserialize, Serialize};

/// Secret string whose Debug/Display output is always redacted.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct SecretString(String);

impl SecretString {
    #[must_use]
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    /// Access the raw secret only at the boundary that must use it.
    #[must_use]
    pub fn expose_secret(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

impl fmt::Display for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

impl From<String> for SecretString {
    fn from(value: String) -> Self {
        Self(value)
    }
}

impl From<&str> for SecretString {
    fn from(value: &str) -> Self {
        Self(value.to_string())
    }
}

/// Auth boundary used by the PDM client. Later tasks back this with the OS
/// credential store instead of a static in-memory token.
pub trait TokenProvider: Send + Sync {
    fn token(&self) -> Option<SecretString>;

    /// Optional hook invoked by the PDM client when an authenticated request
    /// receives HTTP 401 so session storage can be invalidated safely.
    fn on_unauthorized(&self) {}
}

/// Static token provider for tests, command wrappers, and simple sessions.
pub struct StaticTokenProvider {
    token: Option<SecretString>,
}

impl StaticTokenProvider {
    #[must_use]
    pub fn new(token: impl Into<SecretString>) -> Self {
        Self {
            token: Some(token.into()),
        }
    }

    #[must_use]
    pub fn none() -> Self {
        Self { token: None }
    }
}

impl TokenProvider for StaticTokenProvider {
    fn token(&self) -> Option<SecretString> {
        self.token.clone()
    }
}

/// Shared token provider handle.
pub type SharedTokenProvider = Arc<dyn TokenProvider>;

/// Convenience constructor for a static token provider.
#[must_use]
pub fn static_token_provider(token: impl Into<SecretString>) -> SharedTokenProvider {
    Arc::new(StaticTokenProvider::new(token))
}

/// Convenience constructor for an unauthenticated/public request provider.
#[must_use]
pub fn no_token_provider() -> SharedTokenProvider {
    Arc::new(StaticTokenProvider::none())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_string_debug_and_display_are_redacted() {
        let secret = SecretString::new("pdp_api_secret-value");
        assert_eq!(secret.expose_secret(), "pdp_api_secret-value");
        assert_eq!(format!("{secret}"), "[REDACTED]");
        assert_eq!(format!("{secret:?}"), "[REDACTED]");
        assert_eq!(
            serde_json::to_string(&secret).expect("serialize"),
            "\"pdp_api_secret-value\""
        );
        let decoded: SecretString =
            serde_json::from_str("\"pdp_api_secret-value\"").expect("deserialize");
        assert_eq!(decoded, secret);
    }

    #[test]
    fn token_providers_return_optional_tokens() {
        let provider = StaticTokenProvider::new("pdp_runner_token");
        assert_eq!(
            provider
                .token()
                .map(|token| token.expose_secret().to_string()),
            Some("pdp_runner_token".to_string())
        );
        assert!(StaticTokenProvider::none().token().is_none());
    }
}
