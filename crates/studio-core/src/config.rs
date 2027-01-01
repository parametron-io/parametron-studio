//! PDM client configuration and deterministic URL policy.

use std::fmt;
use std::time::Duration;

use reqwest::Url;

pub const DEFAULT_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
pub const DEFAULT_REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
/// How long an upload or download with a signed URL may stand still.
pub const DEFAULT_TRANSFER_STALL_TIMEOUT: Duration = Duration::from_secs(60);
/// How long the answer may take after the last byte of an upload.
pub const DEFAULT_UPLOAD_ANSWER_TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// How long the server may work on a check-in or a merge before it answers.
pub const DEFAULT_LONG_ANSWER_TIMEOUT: Duration = Duration::from_secs(5 * 60);
pub const DEFAULT_MAX_RETRIES: u32 = 1;
pub const DEFAULT_RETRY_BASE_DELAY: Duration = Duration::from_millis(100);
pub const MAX_RETRIES_LIMIT: u32 = 5;

/// Deterministic client configuration validation error.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ConfigError {
    #[error("base URL is invalid")]
    InvalidBaseUrl,
    #[error("base URL scheme must be http or https")]
    UnsupportedScheme,
    #[error("base URL credentials are not allowed")]
    CredentialsNotAllowed,
    #[error("base URL query/fragment is not allowed")]
    QueryOrFragmentNotAllowed,
    #[error("HTTPS is required unless insecure HTTP is allowed for this connection")]
    InsecureHttpRejected,
    #[error("timeouts must be positive")]
    InvalidTimeout,
    #[error("user agent must be non-empty and must not contain control characters")]
    InvalidUserAgent,
    #[error("max retries must be within 0..=5")]
    InvalidRetryPolicy,
}

impl ConfigError {
    /// Stable machine-readable configuration error code.
    #[must_use]
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidBaseUrl => "invalid_base_url",
            Self::UnsupportedScheme => "unsupported_url_scheme",
            Self::CredentialsNotAllowed => "url_credentials_not_allowed",
            Self::QueryOrFragmentNotAllowed => "url_query_or_fragment_not_allowed",
            Self::InsecureHttpRejected => "insecure_http_rejected",
            Self::InvalidTimeout => "invalid_timeout",
            Self::InvalidUserAgent => "invalid_user_agent",
            Self::InvalidRetryPolicy => "invalid_retry_policy",
        }
    }
}

/// Immutable PDM HTTP client configuration.
///
/// The configuration contains no credentials. Authentication is supplied by
/// an injectable token provider at request time. Plaintext HTTP is rejected
/// unless `allow_insecure_http` is explicitly enabled for local development.
#[derive(Clone, PartialEq, Eq)]
pub struct PdmClientConfig {
    base_url: String,
    connect_timeout: Duration,
    request_timeout: Duration,
    transfer_stall_timeout: Duration,
    upload_answer_timeout: Duration,
    long_answer_timeout: Duration,
    user_agent: String,
    allow_insecure_http: bool,
    max_retries: u32,
    retry_base_delay: Duration,
}

impl fmt::Debug for PdmClientConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PdmClientConfig")
            .field("base_url", &self.base_url)
            .field("connect_timeout", &self.connect_timeout)
            .field("request_timeout", &self.request_timeout)
            .field("transfer_stall_timeout", &self.transfer_stall_timeout)
            .field("upload_answer_timeout", &self.upload_answer_timeout)
            .field("long_answer_timeout", &self.long_answer_timeout)
            .field("user_agent", &self.user_agent)
            .field("allow_insecure_http", &self.allow_insecure_http)
            .field("max_retries", &self.max_retries)
            .field("retry_base_delay", &self.retry_base_delay)
            .finish()
    }
}

impl PdmClientConfig {
    /// Start building a configuration for a PDM base URL.
    #[must_use]
    pub fn builder(base_url: impl Into<String>) -> PdmClientConfigBuilder {
        PdmClientConfigBuilder {
            base_url: base_url.into(),
            connect_timeout: DEFAULT_CONNECT_TIMEOUT,
            request_timeout: DEFAULT_REQUEST_TIMEOUT,
            transfer_stall_timeout: DEFAULT_TRANSFER_STALL_TIMEOUT,
            upload_answer_timeout: DEFAULT_UPLOAD_ANSWER_TIMEOUT,
            long_answer_timeout: DEFAULT_LONG_ANSWER_TIMEOUT,
            user_agent: format!("parametron-studio/{}", crate::foundation_version()),
            allow_insecure_http: false,
            max_retries: DEFAULT_MAX_RETRIES,
            retry_base_delay: DEFAULT_RETRY_BASE_DELAY,
        }
    }

    /// Parse and validate a base URL with secure defaults.
    pub fn parse(base_url: impl Into<String>) -> Result<Self, ConfigError> {
        Self::builder(base_url).build()
    }

    /// Normalized base URL without trailing slash (`scheme://host[:port][path]`).
    #[must_use]
    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    #[must_use]
    pub fn connect_timeout(&self) -> Duration {
        self.connect_timeout
    }

    #[must_use]
    pub fn request_timeout(&self) -> Duration {
        self.request_timeout
    }

    /// Longest pause without any data in a transfer with a signed URL. Such
    /// transfers have no limit for their total time.
    #[must_use]
    pub fn transfer_stall_timeout(&self) -> Duration {
        self.transfer_stall_timeout
    }

    /// Longest wait for the answer after the last byte of an upload.
    #[must_use]
    pub fn upload_answer_timeout(&self) -> Duration {
        self.upload_answer_timeout
    }

    /// Longest wait for the answer to a check-in or a merge, in place of
    /// [`Self::request_timeout`].
    #[must_use]
    pub fn long_answer_timeout(&self) -> Duration {
        self.long_answer_timeout
    }

    #[must_use]
    pub fn user_agent(&self) -> &str {
        &self.user_agent
    }

    #[must_use]
    pub fn allow_insecure_http(&self) -> bool {
        self.allow_insecure_http
    }

    #[must_use]
    pub fn max_retries(&self) -> u32 {
        self.max_retries
    }

    #[must_use]
    pub fn retry_base_delay(&self) -> Duration {
        self.retry_base_delay
    }

    /// Construct an absolute endpoint URL for an API-relative path and query.
    pub(crate) fn endpoint_url(
        &self,
        path: &str,
        query: &[(&str, String)],
    ) -> Result<Url, ConfigError> {
        if path.is_empty()
            || !path.starts_with('/')
            || path.contains('?')
            || path.contains('#')
            || path.chars().any(char::is_control)
        {
            return Err(ConfigError::InvalidBaseUrl);
        }
        let mut url = Url::parse(&format!("{}{}", self.base_url, path))
            .map_err(|_| ConfigError::InvalidBaseUrl)?;
        if !query.is_empty() {
            {
                let mut pairs = url.query_pairs_mut();
                for (key, value) in query {
                    if key.is_empty() || key.chars().any(char::is_control) {
                        return Err(ConfigError::InvalidBaseUrl);
                    }
                    pairs.append_pair(key, value);
                }
            }
        }
        Ok(url)
    }
}

/// Builder for [`PdmClientConfig`].
#[derive(Debug, Clone)]
pub struct PdmClientConfigBuilder {
    base_url: String,
    connect_timeout: Duration,
    request_timeout: Duration,
    transfer_stall_timeout: Duration,
    upload_answer_timeout: Duration,
    long_answer_timeout: Duration,
    user_agent: String,
    allow_insecure_http: bool,
    max_retries: u32,
    retry_base_delay: Duration,
}

impl PdmClientConfigBuilder {
    #[must_use]
    pub fn connect_timeout(mut self, timeout: Duration) -> Self {
        self.connect_timeout = timeout;
        self
    }

    #[must_use]
    pub fn request_timeout(mut self, timeout: Duration) -> Self {
        self.request_timeout = timeout;
        self
    }

    #[must_use]
    pub fn transfer_stall_timeout(mut self, timeout: Duration) -> Self {
        self.transfer_stall_timeout = timeout;
        self
    }

    #[must_use]
    pub fn upload_answer_timeout(mut self, timeout: Duration) -> Self {
        self.upload_answer_timeout = timeout;
        self
    }

    #[must_use]
    pub fn long_answer_timeout(mut self, timeout: Duration) -> Self {
        self.long_answer_timeout = timeout;
        self
    }

    #[must_use]
    pub fn user_agent(mut self, user_agent: impl Into<String>) -> Self {
        self.user_agent = user_agent.into();
        self
    }

    /// Explicit local-development opt-in for plaintext `http://` PDM URLs.
    #[must_use]
    pub fn allow_insecure_http(mut self, allow: bool) -> Self {
        self.allow_insecure_http = allow;
        self
    }

    #[must_use]
    pub fn retry_policy(mut self, max_retries: u32, base_delay: Duration) -> Self {
        self.max_retries = max_retries;
        self.retry_base_delay = base_delay;
        self
    }

    /// Validate and build the configuration.
    pub fn build(self) -> Result<PdmClientConfig, ConfigError> {
        if self.connect_timeout.is_zero()
            || self.request_timeout.is_zero()
            || self.transfer_stall_timeout.is_zero()
            || self.upload_answer_timeout.is_zero()
            || self.long_answer_timeout.is_zero()
        {
            return Err(ConfigError::InvalidTimeout);
        }
        if self.user_agent.trim().is_empty()
            || self
                .user_agent
                .chars()
                .any(|c| c.is_control() || !c.is_ascii())
        {
            return Err(ConfigError::InvalidUserAgent);
        }
        if self.max_retries > MAX_RETRIES_LIMIT {
            return Err(ConfigError::InvalidRetryPolicy);
        }
        let parsed = Url::parse(self.base_url.trim()).map_err(|_| ConfigError::InvalidBaseUrl)?;
        let scheme = parsed.scheme().to_ascii_lowercase();
        if scheme != "http" && scheme != "https" {
            return Err(ConfigError::UnsupportedScheme);
        }
        if !parsed.username().is_empty() || parsed.password().is_some() {
            return Err(ConfigError::CredentialsNotAllowed);
        }
        if parsed.query().is_some() || parsed.fragment().is_some() {
            return Err(ConfigError::QueryOrFragmentNotAllowed);
        }
        if scheme == "http" && !self.allow_insecure_http {
            return Err(ConfigError::InsecureHttpRejected);
        }
        if parsed.host_str().is_none() {
            return Err(ConfigError::InvalidBaseUrl);
        }
        let mut normalized = parsed.origin().ascii_serialization();
        let path = parsed.path().trim_end_matches('/');
        if !path.is_empty() {
            normalized.push_str(path);
        }
        Ok(PdmClientConfig {
            base_url: normalized,
            connect_timeout: self.connect_timeout,
            request_timeout: self.request_timeout,
            transfer_stall_timeout: self.transfer_stall_timeout,
            upload_answer_timeout: self.upload_answer_timeout,
            long_answer_timeout: self.long_answer_timeout,
            user_agent: self.user_agent,
            allow_insecure_http: self.allow_insecure_http,
            max_retries: self.max_retries,
            retry_base_delay: self.retry_base_delay,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn https_config_defaults_are_secure() {
        let config =
            PdmClientConfig::parse("https://pdm.example.test/base/").expect("valid config");
        assert_eq!(config.base_url(), "https://pdm.example.test/base");
        assert_eq!(config.connect_timeout(), DEFAULT_CONNECT_TIMEOUT);
        assert_eq!(config.request_timeout(), DEFAULT_REQUEST_TIMEOUT);
        assert_eq!(config.transfer_stall_timeout(), Duration::from_secs(60));
        assert_eq!(config.upload_answer_timeout(), Duration::from_secs(300));
        assert_eq!(config.long_answer_timeout(), Duration::from_secs(300));
        assert_eq!(config.max_retries(), DEFAULT_MAX_RETRIES);
        assert!(!config.allow_insecure_http());
        assert!(config.user_agent().starts_with("parametron-studio/"));
    }

    #[test]
    fn insecure_http_requires_explicit_opt_in() {
        assert_eq!(
            PdmClientConfig::parse("http://127.0.0.1:8080"),
            Err(ConfigError::InsecureHttpRejected)
        );
        let config = PdmClientConfig::builder("http://127.0.0.1:8080/")
            .allow_insecure_http(true)
            .build()
            .expect("local dev config");
        assert_eq!(config.base_url(), "http://127.0.0.1:8080");
        assert!(config.allow_insecure_http());
    }

    #[test]
    fn rejects_credentials_query_fragment_and_bad_scheme() {
        assert_eq!(
            PdmClientConfig::parse("https://user:pass@example.test"),
            Err(ConfigError::CredentialsNotAllowed)
        );
        assert_eq!(
            PdmClientConfig::parse("https://example.test?token=secret"),
            Err(ConfigError::QueryOrFragmentNotAllowed)
        );
        assert_eq!(
            PdmClientConfig::parse("https://example.test#fragment"),
            Err(ConfigError::QueryOrFragmentNotAllowed)
        );
        assert_eq!(
            PdmClientConfig::parse("file:///tmp/pdm"),
            Err(ConfigError::UnsupportedScheme)
        );
        assert_eq!(
            PdmClientConfig::parse("not a url"),
            Err(ConfigError::InvalidBaseUrl)
        );
    }

    #[test]
    fn rejects_invalid_timeouts_user_agent_and_retries() {
        assert_eq!(
            PdmClientConfig::builder("https://example.test")
                .connect_timeout(Duration::ZERO)
                .build(),
            Err(ConfigError::InvalidTimeout)
        );
        assert_eq!(
            PdmClientConfig::builder("https://example.test")
                .request_timeout(Duration::ZERO)
                .build(),
            Err(ConfigError::InvalidTimeout)
        );
        assert_eq!(
            PdmClientConfig::builder("https://example.test")
                .transfer_stall_timeout(Duration::ZERO)
                .build(),
            Err(ConfigError::InvalidTimeout)
        );
        assert_eq!(
            PdmClientConfig::builder("https://example.test")
                .upload_answer_timeout(Duration::ZERO)
                .build(),
            Err(ConfigError::InvalidTimeout)
        );
        assert_eq!(
            PdmClientConfig::builder("https://example.test")
                .long_answer_timeout(Duration::ZERO)
                .build(),
            Err(ConfigError::InvalidTimeout)
        );
        assert_eq!(
            PdmClientConfig::builder("https://example.test")
                .user_agent("bad\nagent")
                .build(),
            Err(ConfigError::InvalidUserAgent)
        );
        assert_eq!(
            PdmClientConfig::builder("https://example.test")
                .retry_policy(6, Duration::from_millis(1))
                .build(),
            Err(ConfigError::InvalidRetryPolicy)
        );
    }

    #[test]
    fn endpoint_url_preserves_base_path_and_encodes_query() {
        let config = PdmClientConfig::parse("https://pdm.example.test/prefix").expect("config");
        let url = config
            .endpoint_url(
                "/api/v1/projects/customer-a/repos",
                &[
                    ("limit", "50".to_string()),
                    ("include_archived", "true".to_string()),
                ],
            )
            .expect("url");
        assert_eq!(
            url.as_str(),
            "https://pdm.example.test/prefix/api/v1/projects/customer-a/repos?limit=50&include_archived=true"
        );
        assert!(config.endpoint_url("/api/v1/x?token=1", &[]).is_err());
    }

    #[test]
    fn config_debug_does_not_include_credentials() {
        let config = PdmClientConfig::parse("https://example.test").expect("config");
        let debug = format!("{config:?}");
        assert!(!debug.contains("password"));
        assert!(!debug.contains("token"));
    }
}
