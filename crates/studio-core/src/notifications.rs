//! Notification inbox queries, read-state updates, and SSE stream runner.
//!
//! Recipient filtering and visibility/RBAC stay server-side in PDM; Studio only
//! requests the authenticated actor's notifications, preserves server ordering,
//! deduplicates streamed notification ids, and reconnects with bounded backoff.

use std::collections::{HashSet, VecDeque};
use std::fmt;
use std::time::Duration;

use crate::error::PdmError;
use crate::pdm::client::NotificationSseEvent;
use crate::pdm::model::{
    MarkNotificationsReadRequest, MarkNotificationsReadResult, Notification, NotificationQuery,
};
use crate::pdm::PdmClient;

/// Default initial reconnect delay for notification SSE.
pub const DEFAULT_NOTIFICATION_RECONNECT_BASE_DELAY: Duration = Duration::from_millis(500);
/// Default maximum reconnect delay for notification SSE.
pub const DEFAULT_NOTIFICATION_RECONNECT_MAX_DELAY: Duration = Duration::from_secs(30);
const UNREAD_SCAN_LIMIT: u32 = 200;
const SEEN_NOTIFICATION_CAPACITY: usize = 2048;

/// Stable notification service error classification.
#[derive(Debug, Clone, PartialEq)]
pub enum NotificationError {
    Pdm(PdmError),
    InvalidRequest(&'static str),
}

impl NotificationError {
    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::Pdm(error) => error.code(),
            Self::InvalidRequest(_) => "invalid_request",
        }
    }
}

impl fmt::Display for NotificationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Pdm(error) => write!(f, "{error}"),
            Self::InvalidRequest(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for NotificationError {}

impl From<PdmError> for NotificationError {
    fn from(value: PdmError) -> Self {
        Self::Pdm(value)
    }
}

/// Bounded unread notification count derived from the read=false list view.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnreadCount {
    pub count: usize,
    pub capped: bool,
}

/// Notification list page plus unread counter.
#[derive(Debug, Clone, PartialEq)]
pub struct NotificationList {
    pub notifications: Vec<Notification>,
    pub unread_count: usize,
    pub unread_count_capped: bool,
}

/// Typed stream lifecycle/event output for the frontend/backend task.
#[derive(Debug, Clone, PartialEq)]
pub enum NotificationStreamEvent {
    Connecting,
    Connected,
    Heartbeat,
    Notification(Notification),
    Reconnecting {
        retry_in_ms: u64,
        error_code: String,
    },
    AuthFailed {
        code: String,
    },
    Stopped,
}

/// Reconnect/backoff configuration for the SSE runner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NotificationStreamOptions {
    pub reconnect_base_delay: Duration,
    pub reconnect_max_delay: Duration,
}

impl Default for NotificationStreamOptions {
    fn default() -> Self {
        Self {
            reconnect_base_delay: DEFAULT_NOTIFICATION_RECONNECT_BASE_DELAY,
            reconnect_max_delay: DEFAULT_NOTIFICATION_RECONNECT_MAX_DELAY,
        }
    }
}

/// Read-only inbox/read-state facade and SSE stream runner.
#[derive(Clone, Debug)]
pub struct NotificationService {
    client: PdmClient,
}

impl NotificationService {
    #[must_use]
    pub fn new(client: PdmClient) -> Self {
        Self { client }
    }

    #[must_use]
    pub fn client(&self) -> &PdmClient {
        &self.client
    }

    /// List recipient notifications with filters/pagination and compute the
    /// bounded unread counter via a read=false scan (server filtering owns
    /// recipient/visibility checks).
    pub async fn list(
        &self,
        query: &NotificationQuery,
    ) -> Result<NotificationList, NotificationError> {
        let response = self.client.list_notifications(query).await?;
        let unread = self.unread_count().await?;
        Ok(NotificationList {
            notifications: response.notifications,
            unread_count: unread.count,
            unread_count_capped: unread.capped,
        })
    }

    /// Count unread recipient notifications (up to 200 scanned; capped=true
    /// when the server page is full).
    pub async fn unread_count(&self) -> Result<UnreadCount, NotificationError> {
        let response = self
            .client
            .list_notifications(&NotificationQuery {
                project_id: None,
                event_type: None,
                read: Some(false),
                limit: Some(UNREAD_SCAN_LIMIT),
                offset: Some(0),
            })
            .await?;
        let count = response.notifications.len();
        Ok(UnreadCount {
            count,
            capped: count >= UNREAD_SCAN_LIMIT as usize,
        })
    }

    /// Mark selected ids or all recipient notifications read. Exactly one of
    /// `ids` (non-empty) or `all=true` is required.
    pub async fn mark_read(
        &self,
        ids: Option<Vec<i64>>,
        all: bool,
    ) -> Result<MarkNotificationsReadResult, NotificationError> {
        let request = match (ids, all) {
            (Some(ids), false) => {
                if ids.is_empty() {
                    return Err(NotificationError::InvalidRequest(
                        "ids must contain at least one notification id",
                    ));
                }
                if ids.iter().any(|id| *id <= 0) {
                    return Err(NotificationError::InvalidRequest(
                        "notification ids must be positive integers",
                    ));
                }
                let mut sorted = ids;
                sorted.sort_unstable();
                sorted.dedup();
                MarkNotificationsReadRequest {
                    ids: Some(sorted),
                    all: None,
                }
            }
            (None, true) => MarkNotificationsReadRequest {
                ids: None,
                all: Some(true),
            },
            _ => {
                return Err(NotificationError::InvalidRequest(
                    "provide either ids or all=true",
                ))
            }
        };
        Ok(self.client.mark_notifications_read(&request).await?)
    }

    /// Run the SSE notification stream until cancelled, reconnecting with
    /// bounded exponential backoff on transport/5xx failures. Auth failures
    /// (401/403/missing token) surface `AuthFailed` and stop reconnecting.
    /// Notification ids are deduplicated across reconnects.
    pub async fn run_stream<F>(
        &self,
        mut cancel: tokio::sync::watch::Receiver<bool>,
        options: NotificationStreamOptions,
        mut emit: F,
    ) -> Result<(), PdmError>
    where
        F: FnMut(NotificationStreamEvent) + Send,
    {
        let mut attempt: u32 = 0;
        let mut seen = SeenNotifications::default();
        loop {
            if *cancel.borrow() {
                emit(NotificationStreamEvent::Stopped);
                return Ok(());
            }
            emit(NotificationStreamEvent::Connecting);
            let mut stream = match self.client.open_notification_stream().await {
                Ok(stream) => stream,
                Err(error) => {
                    if is_terminal_auth_error(&error) {
                        emit(NotificationStreamEvent::AuthFailed {
                            code: error.code().to_string(),
                        });
                        return Ok(());
                    }
                    attempt = attempt.saturating_add(1);
                    let delay = backoff_delay(options, attempt);
                    emit(NotificationStreamEvent::Reconnecting {
                        retry_in_ms: delay.as_millis() as u64,
                        error_code: error.code().to_string(),
                    });
                    if sleep_or_cancelled(&mut cancel, delay).await {
                        emit(NotificationStreamEvent::Stopped);
                        return Ok(());
                    }
                    continue;
                }
            };
            let mut connected = false;
            let disconnect_code;
            loop {
                let next = tokio::select! {
                    biased;
                    changed = cancel.changed() => {
                        if changed.is_err() || *cancel.borrow() {
                            emit(NotificationStreamEvent::Stopped);
                            return Ok(());
                        }
                        continue;
                    }
                    event = stream.next_event() => event,
                };
                match next {
                    Ok(Some(NotificationSseEvent::Connected)) => {
                        connected = true;
                        attempt = 0;
                        emit(NotificationStreamEvent::Connected);
                    }
                    Ok(Some(NotificationSseEvent::Heartbeat)) => {
                        emit(NotificationStreamEvent::Heartbeat);
                    }
                    Ok(Some(NotificationSseEvent::Notification(notification))) => {
                        let notification = *notification;
                        if seen.insert(notification.id) {
                            emit(NotificationStreamEvent::Notification(notification));
                        }
                    }
                    Ok(None) => {
                        disconnect_code = "stream_closed".to_string();
                        break;
                    }
                    Err(error) => {
                        if is_terminal_auth_error(&error) {
                            emit(NotificationStreamEvent::AuthFailed {
                                code: error.code().to_string(),
                            });
                            return Ok(());
                        }
                        disconnect_code = error.code().to_string();
                        break;
                    }
                }
            }
            if *cancel.borrow() {
                emit(NotificationStreamEvent::Stopped);
                return Ok(());
            }
            if connected {
                attempt = 1;
            } else {
                attempt = attempt.saturating_add(1);
            }
            let delay = backoff_delay(options, attempt);
            emit(NotificationStreamEvent::Reconnecting {
                retry_in_ms: delay.as_millis() as u64,
                error_code: disconnect_code,
            });
            if sleep_or_cancelled(&mut cancel, delay).await {
                emit(NotificationStreamEvent::Stopped);
                return Ok(());
            }
        }
    }
}

fn is_terminal_auth_error(error: &PdmError) -> bool {
    error.is_unauthorized()
        || error.status() == Some(403)
        || matches!(error, PdmError::MissingAuthentication)
        || matches!(error, PdmError::Api { code, .. } if code == "forbidden" || code == "authentication_required")
}

fn backoff_delay(options: NotificationStreamOptions, attempt: u32) -> Duration {
    let exponent = attempt.saturating_sub(1).min(31);
    let base = options.reconnect_base_delay.max(Duration::from_millis(1));
    base.saturating_mul(1u32 << exponent)
        .min(options.reconnect_max_delay.max(base))
}

async fn sleep_or_cancelled(
    cancel: &mut tokio::sync::watch::Receiver<bool>,
    delay: Duration,
) -> bool {
    if *cancel.borrow() {
        return true;
    }
    tokio::select! {
        biased;
        _ = tokio::time::sleep(delay) => false,
        changed = cancel.changed() => changed.is_err() || *cancel.borrow(),
    }
}

#[derive(Default)]
struct SeenNotifications {
    ids: HashSet<i64>,
    order: VecDeque<i64>,
}

impl SeenNotifications {
    fn insert(&mut self, id: i64) -> bool {
        if !self.ids.insert(id) {
            return false;
        }
        self.order.push_back(id);
        while self.order.len() > SEEN_NOTIFICATION_CAPACITY {
            if let Some(oldest) = self.order.pop_front() {
                self.ids.remove(&oldest);
            }
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::{no_token_provider, static_token_provider, SecretString, TokenProvider};
    use crate::config::PdmClientConfig;
    use crate::pdm::tests::{FakeResponse, FakeServer};
    use serde_json::json;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    use std::thread;

    fn client_for(base_url: &str, token: Option<&str>) -> PdmClient {
        let config = PdmClientConfig::builder(base_url)
            .allow_insecure_http(true)
            .request_timeout(Duration::from_secs(2))
            .retry_policy(0, Duration::from_millis(1))
            .build()
            .expect("config");
        match token {
            Some(token) => PdmClient::new(config, static_token_provider(token)).expect("client"),
            None => PdmClient::new(config, no_token_provider()).expect("client"),
        }
    }

    fn notification_json(id: i64, event_type: &str, is_read: bool) -> serde_json::Value {
        json!({
            "id": id,
            "project_id": 1,
            "repo_id": 7,
            "recipient_user_id": 1,
            "event_type": event_type,
            "actor_id": 2,
            "target_type": "work_item",
            "target_id": format!("{id}"),
            "summary_payload": {"summary": format!("notification {id}")},
            "is_read": is_read,
            "read_at": null,
            "created_at": "2026-01-01T00:00:00Z"
        })
    }

    #[tokio::test]
    async fn list_forwards_filters_pagination_and_computes_unread_counter() {
        let server = FakeServer::start(|request| {
            match request.path.as_str() {
                "/api/v1/notifications?read=false&limit=200&offset=0" => FakeResponse::json(
                    200,
                    json!({"notifications": [notification_json(3, "issue.opened", false), notification_json(2, "issue.opened", false)]}),
                ),
                "/api/v1/notifications?project_id=1&event_type=issue.opened&read=false&limit=2&offset=1" => FakeResponse::json(
                    200,
                    json!({"notifications": [notification_json(2, "issue.opened", false), notification_json(1, "issue.opened", true)]}),
                ),
                "/api/v1/notifications/read" if request.method == "POST" => {
                    let parsed: serde_json::Value = serde_json::from_str(&request.body).expect("read body");
                    if parsed.get("all") == Some(&json!(true))
                        || parsed.get("ids") == Some(&json!([2, 3]))
                    {
                        FakeResponse::json(200, json!({"updated": 2}))
                    } else {
                        FakeResponse::json(400, json!({"error":{"code":"invalid_request","message":"bad"}}))
                    }
                }
                _ => FakeResponse::json(404, json!({"error":{"code":"not_found","message":"not found"}})),
            }
        });
        let service =
            NotificationService::new(client_for(&server.base_url, Some("pdp_sess_notifications")));
        let list = service
            .list(&NotificationQuery {
                project_id: Some(1),
                event_type: Some("issue.opened".to_string()),
                read: Some(false),
                limit: Some(2),
                offset: Some(1),
            })
            .await
            .expect("list");
        assert_eq!(list.notifications.len(), 2);
        assert_eq!(list.notifications[0].id, 2);
        assert_eq!(list.unread_count, 2);
        assert!(!list.unread_count_capped);
        let requests = server.requests();
        assert_eq!(requests[0].path, "/api/v1/notifications?project_id=1&event_type=issue.opened&read=false&limit=2&offset=1");
        assert_eq!(
            requests[1].path,
            "/api/v1/notifications?read=false&limit=200&offset=0"
        );
        assert_eq!(
            requests[0].headers.get("authorization").map(String::as_str),
            Some("Bearer pdp_sess_notifications")
        );

        let read = service
            .mark_read(Some(vec![3, 2, 2]), false)
            .await
            .expect("mark ids");
        assert_eq!(read.updated, 2);
        let all = service.mark_read(None, true).await.expect("mark all");
        assert_eq!(all.updated, 2);
        assert_eq!(
            service
                .mark_read(None, false)
                .await
                .expect_err("invalid")
                .code(),
            "invalid_request"
        );
        assert_eq!(
            service
                .mark_read(Some(vec![]), false)
                .await
                .expect_err("empty")
                .code(),
            "invalid_request"
        );
        assert_eq!(
            service
                .mark_read(Some(vec![1]), true)
                .await
                .expect_err("both")
                .code(),
            "invalid_request"
        );
    }

    #[tokio::test]
    async fn unread_counter_marks_capped_when_full_page() {
        let notifications: Vec<serde_json::Value> = (0..200)
            .map(|index| notification_json(index + 1, "issue.opened", false))
            .collect();
        let server = FakeServer::start(move |_| {
            FakeResponse::json(200, json!({"notifications": notifications}))
        });
        let service = NotificationService::new(client_for(&server.base_url, Some("token")));
        let unread = service.unread_count().await.expect("unread");
        assert_eq!(unread.count, 200);
        assert!(unread.capped);
    }

    struct ScriptServer {
        base_url: String,
        requests: Arc<Mutex<Vec<String>>>,
        attempts: Arc<Mutex<usize>>,
    }

    enum Script {
        Sse(Vec<(Duration, String)>),
        Status(u16, String),
    }

    impl ScriptServer {
        fn start(scripts: Vec<Script>) -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
            let addr = listener.local_addr().expect("addr");
            let requests = Arc::new(Mutex::new(Vec::new()));
            let captured = Arc::clone(&requests);
            let attempts = Arc::new(Mutex::new(0usize));
            let attempt_counter = Arc::clone(&attempts);
            thread::spawn(move || {
                for stream in listener.incoming() {
                    let Ok(mut stream) = stream else { break };
                    let mut buffer = Vec::new();
                    let mut chunk = [0u8; 1024];
                    while !buffer.windows(4).any(|window| window == b"\r\n\r\n") {
                        match stream.read(&mut chunk) {
                            Ok(0) | Err(_) => break,
                            Ok(read) => buffer.extend_from_slice(&chunk[..read]),
                        }
                    }
                    let head = String::from_utf8_lossy(&buffer).to_string();
                    let mut lines = head.split("\r\n");
                    let request_line = lines.next().unwrap_or_default().to_string();
                    let authorization = lines
                        .find_map(|line| {
                            line.split_once(':').and_then(|(name, value)| {
                                name.trim()
                                    .eq_ignore_ascii_case("authorization")
                                    .then(|| value.trim().to_string())
                            })
                        })
                        .unwrap_or_default();
                    captured
                        .lock()
                        .expect("requests")
                        .push(format!("{request_line}|{authorization}"));
                    let index = {
                        let mut counter = attempt_counter.lock().expect("attempts");
                        let current = *counter;
                        *counter += 1;
                        current
                    };
                    let script = scripts
                        .get(index)
                        .or_else(|| scripts.last())
                        .expect("script");
                    match script {
                        Script::Status(status, body) => {
                            let header = format!(
                                "HTTP/1.1 {status} Error\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                body.len()
                            );
                            let _ = stream.write_all(header.as_bytes());
                            let _ = stream.write_all(body.as_bytes());
                            let _ = stream.flush();
                        }
                        Script::Sse(parts) => {
                            let header = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n";
                            let _ = stream.write_all(header.as_bytes());
                            let _ = stream.flush();
                            for (delay, part) in parts {
                                if !delay.is_zero() {
                                    thread::sleep(*delay);
                                }
                                if stream.write_all(part.as_bytes()).is_err() {
                                    break;
                                }
                                let _ = stream.flush();
                            }
                        }
                    }
                }
            });
            Self {
                base_url: format!("http://{addr}"),
                requests,
                attempts,
            }
        }
    }

    fn sse_handshake() -> String {
        ": connected\n\n".to_string()
    }

    fn sse_notification_frame(notification: serde_json::Value) -> String {
        format!("event: notification\ndata: {notification}\n\n")
    }

    #[tokio::test]
    async fn sse_handshake_event_ordering_reconnect_and_deduplication() {
        let notification1 = notification_json(1, "issue.opened", false);
        let notification2 = notification_json(2, "comment.created", false);
        let server = ScriptServer::start(vec![
            Script::Sse(vec![
                (Duration::ZERO, sse_handshake()),
                (
                    Duration::from_millis(5),
                    format!(
                        ": keepalive\n\n{}",
                        sse_notification_frame(notification1.clone())
                    ),
                ),
                (
                    Duration::from_millis(5),
                    sse_notification_frame(notification1.clone()),
                ),
            ]),
            Script::Sse(vec![
                (Duration::ZERO, sse_handshake()),
                (
                    Duration::from_millis(10),
                    sse_notification_frame(notification2.clone()),
                ),
            ]),
        ]);
        let service = NotificationService::new(client_for(&server.base_url, Some("pdp_sess_sse")));
        let (cancel_tx, cancel_rx) = tokio::sync::watch::channel(false);
        let events = Arc::new(Mutex::new(Vec::<String>::new()));
        let captured = Arc::clone(&events);
        let returned_events = Arc::clone(&events);
        let task = tokio::spawn(async move {
            let result = service
                .run_stream(
                    cancel_rx,
                    NotificationStreamOptions {
                        reconnect_base_delay: Duration::from_millis(10),
                        reconnect_max_delay: Duration::from_millis(50),
                    },
                    |event| {
                        let label = match event {
                            NotificationStreamEvent::Connecting => "connecting".to_string(),
                            NotificationStreamEvent::Connected => "connected".to_string(),
                            NotificationStreamEvent::Heartbeat => "heartbeat".to_string(),
                            NotificationStreamEvent::Notification(n) => {
                                format!("notification:{}", n.id)
                            }
                            NotificationStreamEvent::Reconnecting {
                                retry_in_ms,
                                error_code,
                            } => format!("reconnecting:{error_code}:{retry_in_ms}"),
                            NotificationStreamEvent::AuthFailed { code } => {
                                format!("auth_failed:{code}")
                            }
                            NotificationStreamEvent::Stopped => "stopped".to_string(),
                        };
                        captured.lock().expect("events").push(label);
                    },
                )
                .await;
            (result, returned_events)
        });
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        loop {
            let snapshot = task_events(&events);
            if snapshot.iter().any(|event| event == "notification:2") {
                break;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "timed out events={snapshot:?}"
            );
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let _ = cancel_tx.send(true);
        let (result, events_result) = task.await.expect("join");
        assert!(result.is_ok());
        let events = task_events(&events_result);
        assert_eq!(
            events.iter().filter(|event| *event == "connected").count(),
            2
        );
        assert_eq!(
            events.iter().filter(|event| *event == "connecting").count(),
            2
        );
        assert_eq!(
            events
                .iter()
                .filter(|event| *event == "notification:1")
                .count(),
            1
        );
        assert_eq!(
            events
                .iter()
                .filter(|event| *event == "notification:2")
                .count(),
            1
        );
        assert!(events.iter().any(|event| event == "heartbeat"));
        assert!(events
            .iter()
            .any(|event| event.starts_with("reconnecting:stream_closed")));
        assert_eq!(events.last().map(String::as_str), Some("stopped"));
        let order: Vec<&String> = events
            .iter()
            .filter(|event| *event == "notification:1" || *event == "notification:2")
            .collect();
        assert_eq!(order, vec!["notification:1", "notification:2"]);
        let requests = server.requests.lock().expect("requests").clone();
        assert_eq!(requests.len(), 2);
        assert!(requests.iter().all(|request| request
            .starts_with("GET /api/v1/notifications/stream HTTP/1.1|Bearer pdp_sess_sse")));
    }

    fn task_events(events: &Arc<Mutex<Vec<String>>>) -> Vec<String> {
        events.lock().expect("events").clone()
    }

    struct CountingTokenProvider {
        unauthorized: AtomicUsize,
    }
    impl TokenProvider for CountingTokenProvider {
        fn token(&self) -> Option<SecretString> {
            Some(SecretString::new("pdp_sess_expired"))
        }
        fn on_unauthorized(&self) {
            self.unauthorized.fetch_add(1, Ordering::SeqCst);
        }
    }

    #[tokio::test]
    async fn sse_401_invalidates_token_and_stops_without_reconnect() {
        let server = ScriptServer::start(vec![Script::Status(
            401,
            r#"{"error":{"code":"unauthorized","message":"token expired"}}"#.to_string(),
        )]);
        let config = PdmClientConfig::builder(&server.base_url)
            .allow_insecure_http(true)
            .request_timeout(Duration::from_secs(2))
            .retry_policy(0, Duration::from_millis(1))
            .build()
            .expect("config");
        let provider = Arc::new(CountingTokenProvider {
            unauthorized: AtomicUsize::new(0),
        });
        let client = PdmClient::new(config, provider.clone()).expect("client");
        let service = NotificationService::new(client);
        let (cancel_tx, cancel_rx) = tokio::sync::watch::channel(false);
        let mut events = Vec::new();
        service
            .run_stream(
                cancel_rx,
                NotificationStreamOptions {
                    reconnect_base_delay: Duration::from_millis(5),
                    reconnect_max_delay: Duration::from_millis(20),
                },
                |event| events.push(event),
            )
            .await
            .expect("stream terminal auth returns ok");
        assert!(matches!(
            events.last(),
            Some(NotificationStreamEvent::AuthFailed { code }) if code == "unauthorized"
        ));
        assert_eq!(provider.unauthorized.load(Ordering::SeqCst), 1);
        assert_eq!(*server.attempts.lock().expect("attempts"), 1);
        drop(cancel_tx);
    }

    #[tokio::test]
    async fn sse_missing_token_fails_deterministically_without_network() {
        let server =
            ScriptServer::start(vec![Script::Status(500, "should not connect".to_string())]);
        let service = NotificationService::new(client_for(&server.base_url, None));
        let (_cancel_tx, cancel_rx) = tokio::sync::watch::channel(false);
        let mut events = Vec::new();
        service
            .run_stream(cancel_rx, NotificationStreamOptions::default(), |event| {
                events.push(event)
            })
            .await
            .expect("missing auth terminal");
        assert_eq!(
            events,
            vec![
                NotificationStreamEvent::Connecting,
                NotificationStreamEvent::AuthFailed {
                    code: "authentication_required".to_string()
                }
            ]
        );
        assert_eq!(*server.attempts.lock().expect("attempts"), 0);
    }

    #[tokio::test]
    async fn sse_non_stream_content_type_is_invalid_response_and_reconnects() {
        let server = FakeServer::start(|_| FakeResponse::text(200, "not sse"));
        let service = NotificationService::new(client_for(&server.base_url, Some("token")));
        let (cancel_tx, cancel_rx) = tokio::sync::watch::channel(false);
        let mut events = Vec::new();
        let cancel_handle = cancel_tx.clone();
        let runner = tokio::spawn(async move {
            let result = service
                .run_stream(
                    cancel_rx,
                    NotificationStreamOptions {
                        reconnect_base_delay: Duration::from_millis(5),
                        reconnect_max_delay: Duration::from_millis(10),
                    },
                    |event| events.push(event),
                )
                .await;
            (result, events)
        });
        tokio::time::sleep(Duration::from_millis(30)).await;
        let _ = cancel_handle.send(true);
        let (result, events) = runner.await.expect("join");
        assert!(result.is_ok());
        assert!(events.iter().any(|event| matches!(event, NotificationStreamEvent::Reconnecting { error_code, .. } if error_code == "invalid_response")));
        assert_eq!(events.last(), Some(&NotificationStreamEvent::Stopped));
    }
}
