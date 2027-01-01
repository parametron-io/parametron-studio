//! Typed PDM client errors and stable redaction helpers.

use std::fmt;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::config::ConfigError;

/// Stable transport error classification.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TransportErrorKind {
    Timeout,
    Connect,
    Certificate,
    Redirect,
    Protocol,
    Other,
}

impl TransportErrorKind {
    #[must_use]
    pub fn code(self) -> &'static str {
        match self {
            Self::Timeout => "request_timeout",
            Self::Connect => "connect_failed",
            Self::Certificate => "certificate_error",
            Self::Redirect => "redirect_rejected",
            Self::Protocol => "transport_protocol_error",
            Self::Other => "transport_error",
        }
    }

    #[must_use]
    pub fn retryable(self) -> bool {
        matches!(self, Self::Timeout | Self::Connect)
    }
}

/// PDM error envelope body (`{"error": {...}}`).
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct ApiErrorBody {
    pub code: String,
    #[serde(default)]
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

/// Top-level PDM API error envelope.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct ApiErrorEnvelope {
    pub error: ApiErrorBody,
}

/// Typed PDM client error. Debug/Display output is safe to log: bearer
/// tokens, passwords, sensitive detail keys, and URL query strings are
/// redacted or never stored.
#[derive(Clone, PartialEq)]
pub enum PdmError {
    Config(ConfigError),
    MissingAuthentication,
    RequestEncoding,
    Api {
        status: u16,
        code: String,
        message: String,
        details: Option<Value>,
        request_id: Option<String>,
    },
    UnexpectedStatus {
        status: u16,
        request_id: Option<String>,
    },
    InvalidResponse {
        status: u16,
        request_id: Option<String>,
    },
    Transport {
        kind: TransportErrorKind,
        status: Option<u16>,
        retryable: bool,
    },
    PresignedTransfer {
        operation: &'static str,
        status: Option<u16>,
        retryable: bool,
    },
    /// No data moved in an upload or download for the allowed time.
    TransferStalled {
        operation: &'static str,
        limit: Duration,
    },
    /// The whole upload was sent, but the answer did not come in time.
    UploadAnswerTimeout {
        limit: Duration,
    },
}

impl PdmError {
    /// Stable machine-readable error code.
    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::Config(error) => error.code(),
            Self::MissingAuthentication => "authentication_required",
            Self::RequestEncoding => "request_encoding_failed",
            Self::Api { code, .. } => code,
            Self::UnexpectedStatus { .. } => "unexpected_status",
            Self::InvalidResponse { .. } => "invalid_response",
            Self::Transport { kind, .. } => kind.code(),
            Self::PresignedTransfer { .. } => "presigned_transfer_failed",
            Self::TransferStalled { .. } => "transfer_stalled",
            Self::UploadAnswerTimeout { .. } => "upload_answer_timeout",
        }
    }

    #[must_use]
    pub fn status(&self) -> Option<u16> {
        match self {
            Self::Api { status, .. }
            | Self::UnexpectedStatus { status, .. }
            | Self::InvalidResponse { status, .. } => Some(*status),
            Self::Transport { status, .. } | Self::PresignedTransfer { status, .. } => *status,
            Self::Config(_)
            | Self::MissingAuthentication
            | Self::RequestEncoding
            | Self::TransferStalled { .. }
            | Self::UploadAnswerTimeout { .. } => None,
        }
    }

    #[must_use]
    pub fn details(&self) -> Option<&Value> {
        match self {
            Self::Api { details, .. } => details.as_ref(),
            _ => None,
        }
    }

    /// The numbers, and the file, of an answer that refuses because of a limit.
    /// Nothing else of `details` is passed on.
    #[must_use]
    pub fn limit_details(&self) -> Option<Value> {
        let keys: &[&str] = match self.code() {
            "project_limit_reached" => &["limit", "owned"],
            "repository_limit_reached" => &["limit"],
            "quota_exceeded" => &[
                "limit_bytes",
                "used_bytes",
                "reserved_bytes",
                "additional_bytes",
            ],
            "file_too_large" => &["path", "size_bytes", "limit_bytes"],
            _ => return None,
        };
        let details = self.details()?.as_object()?;
        let known: serde_json::Map<String, Value> = keys
            .iter()
            .filter_map(|key| {
                let value = details.get(*key)?;
                let fits = if *key == "path" {
                    value.is_string()
                } else {
                    value.is_i64()
                };
                fits.then(|| ((*key).to_string(), value.clone()))
            })
            .collect();
        (!known.is_empty()).then_some(Value::Object(known))
    }

    #[must_use]
    pub fn request_id(&self) -> Option<&str> {
        match self {
            Self::Api { request_id, .. }
            | Self::UnexpectedStatus { request_id, .. }
            | Self::InvalidResponse { request_id, .. } => request_id.as_deref(),
            _ => None,
        }
    }

    #[must_use]
    pub fn is_retryable(&self) -> bool {
        match self {
            Self::Transport { retryable, .. } | Self::PresignedTransfer { retryable, .. } => {
                *retryable
            }
            Self::Api { status, .. } => matches!(*status, 429 | 502 | 503 | 504),
            Self::TransferStalled { .. } | Self::UploadAnswerTimeout { .. } => true,
            _ => false,
        }
    }

    /// True when the request may have reached the server, but no answer from PDM
    /// came back: the limit was over, the connection broke, or a proxy answered.
    #[must_use]
    pub fn is_unanswered(&self) -> bool {
        match self {
            Self::Transport { kind, .. } => matches!(
                kind,
                TransportErrorKind::Timeout
                    | TransportErrorKind::Protocol
                    | TransportErrorKind::Other
            ),
            Self::InvalidResponse { .. } => true,
            Self::UnexpectedStatus { status, .. } => *status >= 500,
            _ => false,
        }
    }

    #[must_use]
    pub fn is_unauthorized(&self) -> bool {
        matches!(self, Self::Api { status: 401, .. })
    }
}

/// The text for a person. The code, the status, `details` and the request id
/// have their own accessors and are never part of it.
impl fmt::Display for PdmError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Config(error) => write!(f, "{error}"),
            Self::MissingAuthentication => f.write_str("You are not signed in."),
            Self::RequestEncoding => f.write_str("Studio could not write the request."),
            Self::Api { message, .. } if message.trim().is_empty() => {
                f.write_str("The server refused the request without a reason.")
            }
            Self::Api { message, .. } => f.write_str(&redact_text(message)),
            Self::UnexpectedStatus { .. } | Self::InvalidResponse { .. } => {
                f.write_str("The server sent an answer that Studio does not understand.")
            }
            Self::Transport { kind, .. } => f.write_str(match kind {
                TransportErrorKind::Timeout => "The server did not answer in time.",
                TransportErrorKind::Connect => "The server could not be reached.",
                TransportErrorKind::Certificate => {
                    "The certificate of the server could not be checked."
                }
                TransportErrorKind::Redirect => {
                    "The server sends Studio to another address. Check the server address."
                }
                TransportErrorKind::Protocol | TransportErrorKind::Other => {
                    "The connection to the server broke."
                }
            }),
            Self::PresignedTransfer { operation, .. } => {
                write!(f, "The {operation} of a file did not work.")
            }
            Self::TransferStalled { operation, limit } => write!(
                f,
                "The {operation} stopped because no data moved for {} seconds.",
                limit.as_secs()
            ),
            Self::UploadAnswerTimeout { limit } => write!(
                f,
                "The upload was sent, but the server did not answer within {} seconds.",
                limit.as_secs()
            ),
        }
    }
}

impl fmt::Debug for PdmError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Debug intentionally never exposes raw detail values or request URLs.
        f.debug_struct("PdmError")
            .field("code", &self.code())
            .field("status", &self.status())
            .field("request_id", &self.request_id())
            .finish()
    }
}

impl std::error::Error for PdmError {}

impl From<ConfigError> for PdmError {
    fn from(value: ConfigError) -> Self {
        Self::Config(value)
    }
}

fn sensitive_key(key: &str) -> bool {
    let key = key.to_ascii_lowercase();
    [
        "token",
        "password",
        "secret",
        "credential",
        "authorization",
        "cookie",
        "upload_url",
        "download_url",
        "presign",
        "signature",
        "query",
    ]
    .iter()
    .any(|needle| key.contains(needle))
}

/// Recursively redact sensitive values from API error details before logging.
#[must_use]
pub fn redacted_json(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut redacted = serde_json::Map::new();
            for (key, entry) in map {
                if sensitive_key(key) {
                    redacted.insert(key.clone(), Value::String("[REDACTED]".to_string()));
                } else {
                    redacted.insert(key.clone(), redacted_json(entry));
                }
            }
            Value::Object(redacted)
        }
        Value::Array(items) => Value::Array(items.iter().map(redacted_json).collect()),
        Value::String(text) => Value::String(redact_text(text)),
        other => other.clone(),
    }
}

/// Redact bearer tokens and URL query strings from free-form text.
#[must_use]
pub fn redact_text(text: &str) -> String {
    let mut result = String::with_capacity(text.len());
    let mut rest = text;
    while !rest.is_empty() {
        if let Some(index) = rest.to_ascii_lowercase().find("bearer ") {
            let (before, after) = rest.split_at(index);
            result.push_str(before);
            result.push_str("Bearer [REDACTED]");
            let token_end = after[7..]
                .find(|c: char| c.is_whitespace() || c == ',' || c == '"' || c == '\'')
                .map_or(after.len(), |offset| 7 + offset);
            rest = &after[token_end..];
            continue;
        }
        if let Some(index) = rest.find("://") {
            let (before, after_scheme) = rest.split_at(index + 3);
            let query_start = after_scheme.find('?');
            let end = after_scheme
                .find(|c: char| c.is_whitespace() || c == ')' || c == ']' || c == '"' || c == '\'')
                .unwrap_or(after_scheme.len());
            if let Some(query_offset) = query_start.filter(|offset| *offset < end) {
                result.push_str(before);
                result.push_str(&after_scheme[..query_offset]);
                result.push_str("?[REDACTED]");
                rest = &after_scheme[end..];
                continue;
            }
        }
        result.push_str(rest);
        break;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn api_error_display_and_debug_redact_sensitive_values() {
        let error = PdmError::Api {
            status: 409,
            code: "quota_exceeded".to_string(),
            message: "failed for Bearer super-secret-token at https://x.test/a?token=abc"
                .to_string(),
            details: Some(serde_json::json!({
                "download_url": "https://x.test/file?token=secret",
                "nested": {"password": "hunter2", "safe": "value"},
                "paths": ["a.txt"],
            })),
            request_id: Some("req-1".to_string()),
        };
        let display = error.to_string();
        let debug = format!("{error:?}");
        for rendered in [&display, &debug] {
            assert!(!rendered.contains("super-secret-token"));
            assert!(!rendered.contains("secret"));
            assert!(!rendered.contains("hunter2"));
        }
        assert_eq!(
            display,
            "failed for Bearer [REDACTED] at https://x.test/a?[REDACTED]"
        );
        assert!(debug.contains("quota_exceeded") && debug.contains("req-1"));
        assert!(!display.contains("?token=abc"));
        assert_eq!(error.code(), "quota_exceeded");
        assert_eq!(error.status(), Some(409));
        assert!(error.request_id() == Some("req-1"));
    }

    #[test]
    fn display_is_a_sentence_without_code_status_details_or_request_id() {
        let api = |message: &str| PdmError::Api {
            status: 409,
            code: "some_code".to_string(),
            message: message.to_string(),
            details: Some(serde_json::json!({"inner": 1})),
            request_id: Some("req-1".to_string()),
        };
        let request_id = || Some("req-1".to_string());
        let transport = |kind| PdmError::Transport {
            kind,
            status: Some(418),
            retryable: false,
        };
        assert_eq!(api("branch is busy").to_string(), "branch is busy");
        for error in [
            api(" "),
            PdmError::MissingAuthentication,
            PdmError::RequestEncoding,
            PdmError::UnexpectedStatus {
                status: 418,
                request_id: request_id(),
            },
            PdmError::InvalidResponse {
                status: 418,
                request_id: request_id(),
            },
            transport(TransportErrorKind::Timeout),
            transport(TransportErrorKind::Connect),
            transport(TransportErrorKind::Certificate),
            transport(TransportErrorKind::Redirect),
            transport(TransportErrorKind::Protocol),
            transport(TransportErrorKind::Other),
            PdmError::PresignedTransfer {
                operation: "upload",
                status: Some(418),
                retryable: false,
            },
        ] {
            let text = error.to_string();
            assert!(text.ends_with('.'), "{text}");
            for raw in [error.code(), "_", "req-1", "418", "{", "inner"] {
                assert!(!text.contains(raw), "{text}");
            }
        }
    }

    #[test]
    fn limit_details_pass_on_only_what_is_known() {
        let error = |code: &str, details: Value| PdmError::Api {
            status: 409,
            code: code.to_string(),
            message: String::new(),
            details: Some(details),
            request_id: None,
        };
        assert_eq!(
            error(
                "file_too_large",
                serde_json::json!({"path": "a.FCStd", "size_bytes": 3, "limit_bytes": "2", "upload_url": "https://x.test"})
            )
            .limit_details(),
            Some(serde_json::json!({"path": "a.FCStd", "size_bytes": 3}))
        );
        assert_eq!(
            error(
                "project_limit_reached",
                serde_json::json!({"limit": 5, "owned": 6})
            )
            .limit_details(),
            Some(serde_json::json!({"limit": 5, "owned": 6}))
        );
        assert_eq!(
            error("forbidden", serde_json::json!({"limit": 5})).limit_details(),
            None
        );
        assert_eq!(
            error("quota_exceeded", serde_json::json!({})).limit_details(),
            None
        );
    }

    #[test]
    fn transport_retry_classification() {
        let timeout = PdmError::Transport {
            kind: TransportErrorKind::Timeout,
            status: None,
            retryable: true,
        };
        assert_eq!(timeout.code(), "request_timeout");
        assert!(timeout.is_retryable());
        assert!(!timeout.is_unauthorized());
    }

    #[test]
    fn redact_text_preserves_safe_url_without_query() {
        let text = redact_text("connect https://example.test/path failed");
        assert_eq!(text, "connect https://example.test/path failed");
        let redacted = redact_text("download https://example.test/file?signature=abc&expires=1");
        assert_eq!(redacted, "download https://example.test/file?[REDACTED]");
    }
}
