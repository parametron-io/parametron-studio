//! Bounded, redacted local diagnostics log and export.
//!
//! Diagnostics intentionally capture only classified codes, components, request
//! correlation ids, and sanitized/truncated messages. Bearer tokens, secret
//! prefixes, URLs (including presigned query strings), credentials, control
//! characters, and raw payloads are never exported.

use std::collections::VecDeque;
use std::fmt;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;

const DEFAULT_CAPACITY: usize = 500;
const MAX_MESSAGE_CHARS: usize = 600;
const DIAGNOSTICS_DIR: &str = ".parametron";
const DIAGNOSTICS_SUBDIR: &str = "studio";
const DIAGNOSTICS_FILE: &str = "diagnostics-export.log";
static EXPORT_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Stable diagnostics error classification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DiagnosticsError {
    Io {
        operation: &'static str,
        kind: std::io::ErrorKind,
    },
    InvalidDestination,
    HomeUnavailable,
}

impl DiagnosticsError {
    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::Io { .. } => "diagnostics_io_failed",
            Self::InvalidDestination => "invalid_diagnostics_destination",
            Self::HomeUnavailable => "diagnostics_home_unavailable",
        }
    }
}

impl fmt::Display for DiagnosticsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io { operation, kind } => {
                write!(f, "diagnostics I/O failed during {operation}: {kind}")
            }
            Self::InvalidDestination => f.write_str("diagnostics destination path is invalid"),
            Self::HomeUnavailable => {
                f.write_str("home directory is unavailable for diagnostics export")
            }
        }
    }
}

impl std::error::Error for DiagnosticsError {}

/// One redacted diagnostic record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiagnosticEntry {
    pub sequence: u64,
    pub timestamp: String,
    pub level: String,
    pub component: String,
    pub code: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}

/// Bounded redacted diagnostics ring buffer.
#[derive(Debug, Clone)]
pub struct DiagnosticsLog {
    capacity: usize,
    next_sequence: u64,
    entries: VecDeque<DiagnosticEntry>,
}

impl Default for DiagnosticsLog {
    fn default() -> Self {
        Self::new(DEFAULT_CAPACITY)
    }
}

impl DiagnosticsLog {
    #[must_use]
    pub fn new(capacity: usize) -> Self {
        Self {
            capacity: capacity.max(1),
            next_sequence: 1,
            entries: VecDeque::new(),
        }
    }

    #[must_use]
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Record a sanitized diagnostic entry, dropping the oldest when bounded.
    pub fn record(
        &mut self,
        level: &str,
        component: &str,
        code: &str,
        message: Option<&str>,
        request_id: Option<&str>,
    ) -> &DiagnosticEntry {
        let entry = DiagnosticEntry {
            sequence: self.next_sequence,
            timestamp: current_timestamp(),
            level: sanitize_token(level, 24),
            component: sanitize_token(component, 64),
            code: sanitize_token(code, 96),
            message: message.map(|value| sanitize_diagnostic_text(value, MAX_MESSAGE_CHARS)),
            request_id: request_id
                .map(|value| sanitize_token(value, 128))
                .filter(|value| !value.is_empty()),
        };
        self.next_sequence += 1;
        if self.entries.len() >= self.capacity {
            self.entries.pop_front();
        }
        self.entries.push_back(entry);
        match self.entries.back() {
            Some(last) => last,
            None => unreachable!("entry was just pushed to VecDeque"),
        }
    }

    /// Record a panic location/redacted payload (Rust panic capture hook).
    pub fn record_panic(&mut self, location: &str, payload: &str) -> &DiagnosticEntry {
        let message = format!("panic at {}", sanitize_diagnostic_text(location, 240));
        let payload = sanitize_diagnostic_text(payload, 240);
        let message = if payload.is_empty() {
            message
        } else {
            format!("{message}: {payload}")
        };
        self.record("error", "rust-panic", "panic", Some(&message), None)
    }

    /// Snapshot entries in insertion order (oldest to newest).
    #[must_use]
    pub fn entries(&self) -> Vec<DiagnosticEntry> {
        self.entries.iter().cloned().collect()
    }

    /// Export redacted entries as JSON-lines atomically with fsync+rename.
    /// Messages are sanitized again at export time as defense in depth.
    pub fn export(&self, destination: &Path) -> Result<DiagnosticsExport, DiagnosticsError> {
        if destination.as_os_str().is_empty() {
            return Err(DiagnosticsError::InvalidDestination);
        }
        let parent = destination
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
            .ok_or(DiagnosticsError::InvalidDestination)?;
        fs::create_dir_all(parent).map_err(|error| DiagnosticsError::Io {
            operation: "create export directory",
            kind: error.kind(),
        })?;
        let mut encoded = Vec::new();
        for entry in &self.entries {
            let mut safe = entry.clone();
            safe.message = safe
                .message
                .map(|value| sanitize_diagnostic_text(&value, MAX_MESSAGE_CHARS));
            safe.request_id = safe.request_id.map(|value| sanitize_token(&value, 128));
            let line =
                serde_json::to_vec(&safe).map_err(|_| DiagnosticsError::InvalidDestination)?;
            encoded.extend_from_slice(&line);
            encoded.push(b'\n');
        }
        let counter = EXPORT_COUNTER.fetch_add(1, Ordering::Relaxed);
        let temp = parent.join(format!(".tmp-diagnostics-{}-{counter}", std::process::id()));
        let mut guard = TempGuard {
            path: temp.clone(),
            armed: true,
        };
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temp).map_err(|error| DiagnosticsError::Io {
            operation: "create export temp",
            kind: error.kind(),
        })?;
        file.write_all(&encoded)
            .map_err(|error| DiagnosticsError::Io {
                operation: "write export",
                kind: error.kind(),
            })?;
        file.sync_all().map_err(|error| DiagnosticsError::Io {
            operation: "sync export",
            kind: error.kind(),
        })?;
        drop(file);
        match fs::rename(&temp, destination) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                fs::remove_file(destination).map_err(|remove| DiagnosticsError::Io {
                    operation: "replace export",
                    kind: remove.kind(),
                })?;
                fs::rename(&temp, destination).map_err(|rename| DiagnosticsError::Io {
                    operation: "rename export",
                    kind: rename.kind(),
                })?;
            }
            Err(error) => {
                return Err(DiagnosticsError::Io {
                    operation: "rename export",
                    kind: error.kind(),
                })
            }
        }
        guard.armed = false;
        #[cfg(unix)]
        if let Ok(directory) = File::open(parent) {
            let _ = directory.sync_all();
        }
        Ok(DiagnosticsExport {
            entries: self.entries.len(),
            bytes: encoded.len(),
        })
    }
}

/// Export summary returned to the UI (no log contents).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiagnosticsExport {
    pub entries: usize,
    pub bytes: usize,
}

/// Default export path under a home directory.
#[must_use]
pub fn diagnostics_export_path_in_home(home: impl AsRef<Path>) -> PathBuf {
    home.as_ref()
        .join(DIAGNOSTICS_DIR)
        .join(DIAGNOSTICS_SUBDIR)
        .join(DIAGNOSTICS_FILE)
}

/// Resolve the default diagnostics export path from the OS home environment.
pub fn default_diagnostics_export_path() -> Result<PathBuf, DiagnosticsError> {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .ok_or(DiagnosticsError::HomeUnavailable)?;
    Ok(diagnostics_export_path_in_home(home))
}

/// Remove credential-like values, URLs/query strings, and control characters.
#[must_use]
pub fn sanitize_diagnostic_text(input: &str, max_chars: usize) -> String {
    let mut output = String::new();
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch.is_control() {
            if ch == '\n' || ch == '\r' || ch == '\t' {
                output.push(' ');
            }
            continue;
        }
        if ch == 'h' {
            let mut probe = String::from("h");
            let mut consumed = Vec::new();
            while let Some(&next) = chars.peek() {
                if probe.len() >= 8 {
                    break;
                }
                if next.is_ascii_alphanumeric() || matches!(next, ':' | '/' | '.') {
                    probe.push(next);
                    consumed.push(chars.next());
                } else {
                    break;
                }
            }
            let lower = probe.to_ascii_lowercase();
            if lower.starts_with("http://") || lower.starts_with("https://") {
                output.push_str("[redacted-url]");
                while let Some(&next) = chars.peek() {
                    if next.is_whitespace() || matches!(next, ')' | ']' | ',' | '"' | '\'') {
                        break;
                    }
                    chars.next();
                }
                continue;
            }
            output.push_str(&probe);
            for consumed_char in consumed.into_iter().skip(1) {
                // probe already included consumed chars
                let _ = consumed_char;
            }
            continue;
        }
        output.push(ch);
    }
    let redacted = redact_sensitive_tokens(&output);
    truncate_chars(&redacted, max_chars)
}

fn redact_sensitive_tokens(input: &str) -> String {
    let mut output = String::with_capacity(input.len());
    for token in input.split_whitespace() {
        if !output.is_empty() {
            output.push(' ');
        }
        let trimmed = token.trim_matches(|c: char| matches!(c, ',' | ';' | ')' | ']' | '"' | '\''));
        let lowered = trimmed.to_ascii_lowercase();
        let sensitive = lowered.starts_with("pdp_sess_")
            || lowered.starts_with("pdp_api_")
            || lowered.starts_with("pdp_boot_")
            || lowered.starts_with("bearer:")
            || lowered.contains("signature=")
            || lowered.contains("token=")
            || lowered.contains("password=")
            || lowered.contains("secret=")
            || lowered.contains("authorization=")
            || lowered.contains("access_key=");
        if sensitive || (lowered.contains("bearer") && trimmed.len() > 7) {
            output.push_str("[REDACTED]");
        } else {
            output.push_str(token);
        }
    }
    output
}

fn sanitize_token(value: &str, max_chars: usize) -> String {
    let cleaned: String = value
        .chars()
        .filter(|ch| !ch.is_control() && *ch != '\r' && *ch != '\n')
        .collect();
    truncate_chars(&redact_sensitive_tokens(cleaned.trim()), max_chars)
}

fn truncate_chars(value: &str, max_chars: usize) -> String {
    if value.chars().count() <= max_chars {
        return value.to_string();
    }
    value
        .chars()
        .take(max_chars.saturating_sub(3))
        .collect::<String>()
        + "..."
}

fn current_timestamp() -> String {
    let now = SystemTime::now();
    match now.duration_since(UNIX_EPOCH) {
        Ok(duration) => OffsetDateTime::from_unix_timestamp(duration.as_secs() as i64)
            .ok()
            .and_then(|value| value.format(&Rfc3339).ok())
            .unwrap_or_else(|| "1970-01-01T00:00:00Z".to_string()),
        Err(_) => "1970-01-01T00:00:00Z".to_string(),
    }
}

struct TempGuard {
    path: PathBuf,
    armed: bool,
}

impl Drop for TempGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestDir {
        path: PathBuf,
    }
    impl TestDir {
        fn new(tag: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "parametron-studio-diagnostics-{tag}-{}-{}",
                std::process::id(),
                EXPORT_COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).expect("dir");
            Self { path }
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn sanitizes_tokens_urls_credentials_and_bounds_messages() {
        let sanitized = sanitize_diagnostic_text(
            "failed request https://pdm.example.test/objects/x?signature=abc123 Authorization: Bearer pdp_sess_secret password=hunter2 token=abc pdp_api_xyz",
            500,
        );
        assert!(!sanitized.contains("pdp_sess_secret"));
        assert!(!sanitized.contains("pdp_api_xyz"));
        assert!(!sanitized.contains("hunter2"));
        assert!(!sanitized.contains("signature=abc123"));
        assert!(!sanitized.contains("https://"));
        assert!(sanitized.contains("[redacted-url]"));
        let long = "x".repeat(1000);
        let bounded = sanitize_diagnostic_text(&long, 20);
        assert!(bounded.len() <= 20);
        assert!(bounded.ends_with("..."));
    }

    #[test]
    fn ring_buffer_is_bounded_and_export_redacts_panic_and_entries() {
        let dir = TestDir::new("export");
        let mut log = DiagnosticsLog::new(3);
        for index in 0..5 {
            log.record(
                "error",
                "pdm",
                &format!("code-{index}"),
                Some("request failed https://pdm.example.test/x?signature=secret pdp_sess_leak"),
                Some("req-123"),
            );
        }
        assert_eq!(log.len(), 3);
        let entries = log.entries();
        assert_eq!(entries[0].sequence, 3);
        assert_eq!(entries[2].sequence, 5);
        assert_eq!(entries[0].request_id.as_deref(), Some("req-123"));
        log.record_panic(
            "src/lib.rs:10:5",
            "Bearer pdp_api_secret https://example.test/a?token=xyz",
        );
        let export = log
            .export(&dir.path.join("out/diagnostics.log"))
            .expect("export");
        assert_eq!(export.entries, 3);
        let text = fs::read_to_string(dir.path.join("out/diagnostics.log")).expect("read");
        assert!(!text.contains("pdp_sess_leak"));
        assert!(!text.contains("pdp_api_secret"));
        assert!(!text.contains("https://"));
        assert!(!text.contains("signature="));
        assert!(text.contains("[REDACTED]") || text.contains("[redacted-url]"));
        assert_eq!(text.lines().count(), 3);
        assert!(text.contains("rust-panic"));
        assert!(text.contains("req-123"));

        assert_eq!(
            log.export(Path::new("")).expect_err("empty").code(),
            "invalid_diagnostics_destination"
        );
        assert_eq!(
            diagnostics_export_path_in_home(dir.path.join("home")),
            dir.path
                .join("home/.parametron/studio/diagnostics-export.log")
        );
    }
}
