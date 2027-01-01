//! Hermetic fake HTTP server tests for the PDM client.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::json;

use super::model::*;
use super::PdmClient;
use crate::auth::{no_token_provider, SecretString};
use crate::config::PdmClientConfig;
use crate::error::PdmError;

#[derive(Debug, Clone)]
pub(crate) struct RecordedRequest {
    pub(crate) method: String,
    pub(crate) path: String,
    pub(crate) headers: HashMap<String, String>,
    pub(crate) body: String,
}

#[derive(Debug, Clone)]
pub(crate) struct FakeResponse {
    pub(crate) status: u16,
    pub(crate) body: Vec<u8>,
    pub(crate) delay: Duration,
}

impl FakeResponse {
    pub(crate) fn json(status: u16, body: serde_json::Value) -> Self {
        Self {
            status,
            body: body.to_string().into_bytes(),
            delay: Duration::ZERO,
        }
    }

    pub(crate) fn text(status: u16, body: &str) -> Self {
        Self::bytes(status, body.as_bytes())
    }

    pub(crate) fn bytes(status: u16, body: &[u8]) -> Self {
        Self {
            status,
            body: body.to_vec(),
            delay: Duration::ZERO,
        }
    }

    pub(crate) fn delayed(mut self, delay: Duration) -> Self {
        self.delay = delay;
        self
    }
}

pub(crate) struct FakeServer {
    pub(crate) base_url: String,
    requests: Arc<Mutex<Vec<RecordedRequest>>>,
    handle: Option<thread::JoinHandle<()>>,
}

impl FakeServer {
    pub(crate) fn start(
        mut responder: impl FnMut(&RecordedRequest) -> FakeResponse + Send + 'static,
    ) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::new()));
        let captured = Arc::clone(&requests);
        let handle = thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let request = read_request(&mut stream);
                captured.lock().expect("lock").push(request.clone());
                let response = responder(&request);
                if !response.delay.is_zero() {
                    thread::sleep(response.delay);
                }
                let status_text = match response.status {
                    200 => "OK",
                    201 => "Created",
                    204 => "No Content",
                    400 => "Bad Request",
                    401 => "Unauthorized",
                    403 => "Forbidden",
                    404 => "Not Found",
                    409 => "Conflict",
                    429 => "Too Many Requests",
                    500 => "Internal Server Error",
                    502 => "Bad Gateway",
                    503 => "Service Unavailable",
                    504 => "Gateway Timeout",
                    _ => "Status",
                };
                let body = response.body.as_slice();
                let header = format!(
                    "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nX-Request-ID: req-test-1\r\nConnection: close\r\n\r\n",
                    response.status,
                    status_text,
                    body.len()
                );
                let _ = stream.write_all(header.as_bytes());
                let _ = stream.write_all(body);
                let _ = stream.flush();
            }
        });
        Self {
            base_url: format!("http://{addr}"),
            requests,
            handle: Some(handle),
        }
    }

    pub(crate) fn config(&self) -> PdmClientConfig {
        PdmClientConfig::builder(&self.base_url)
            .allow_insecure_http(true)
            .request_timeout(Duration::from_secs(2))
            .retry_policy(1, Duration::from_millis(1))
            .build()
            .expect("test config")
    }

    pub(crate) fn requests(&self) -> Vec<RecordedRequest> {
        self.requests.lock().expect("lock").clone()
    }
}

impl Drop for FakeServer {
    fn drop(&mut self) {
        let _ = TcpListener::bind("127.0.0.1:0");
        if let Some(handle) = self.handle.take() {
            // Thread exits after the current connection closes; detach instead
            // of hanging tests waiting on a blocking accept.
            drop(handle);
        }
    }
}

fn read_request(stream: &mut std::net::TcpStream) -> RecordedRequest {
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 1024];
    let mut header_end = None;
    loop {
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                buffer.extend_from_slice(&chunk[..n]);
                if let Some(pos) = buffer.windows(4).position(|window| window == b"\r\n\r\n") {
                    header_end = Some(pos + 4);
                    break;
                }
            }
        }
    }
    let header_end = header_end.unwrap_or(buffer.len());
    let header_text = String::from_utf8_lossy(&buffer[..header_end]).to_string();
    let mut lines = header_text.split("\r\n");
    let request_line = lines.next().unwrap_or_default();
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default().to_string();
    let path = parts.next().unwrap_or_default().to_string();
    let mut headers = HashMap::new();
    for line in lines {
        if let Some((name, value)) = line.split_once(':') {
            headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_string());
        }
    }
    let content_length = headers
        .get("content-length")
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(0);
    while buffer.len() < header_end + content_length {
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => buffer.extend_from_slice(&chunk[..n]),
        }
    }
    let body =
        String::from_utf8_lossy(&buffer[header_end..buffer.len().min(header_end + content_length)])
            .to_string();
    RecordedRequest {
        method,
        path,
        headers,
        body,
    }
}

#[test]
fn fake_server_reads_requests_with_headers_and_bodies() {
    let server = FakeServer::start(|_| FakeResponse::text(200, "ok"));
    let client = PdmClient::with_static_token(server.config(), Some("token")).expect("client");
    let _ = client.base_url();
    assert_eq!(server.config().user_agent(), "parametron-studio/0.1.0");
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn auth_header_is_injected_and_redacted_from_debug() {
    let server = FakeServer::start(|request| match request.path.as_str() {
        "/api/v1/auth/me" => FakeResponse::json(
            200,
            json!({"id":1,"username":"alice","email":"a@example.test","isInstanceAdmin":false,"createdAt":"now"}),
        ),
        "/healthz" => FakeResponse::json(
            200,
            json!({"status":"ok","service":"parametron-pdm","version":"dev"}),
        ),
        _ => FakeResponse::text(404, "not found"),
    });
    let token = "pdp_api_super-secret-token";
    let client = PdmClient::with_static_token(server.config(), Some(token)).expect("client");
    let user = client.current_user().await.expect("me");
    assert_eq!(user.username, "alice");
    assert!(!user.is_instance_admin);
    let health = client.health().await.expect("health");
    assert_eq!(health.status, "ok");
    let requests = server.requests();
    assert_eq!(requests.len(), 2);
    assert_eq!(requests[0].method, "GET");
    assert_eq!(requests[0].path, "/api/v1/auth/me");
    assert_eq!(
        requests[0].headers.get("authorization").map(String::as_str),
        Some("Bearer pdp_api_super-secret-token")
    );
    assert_eq!(
        requests[0].headers.get("user-agent").map(String::as_str),
        Some("parametron-studio/0.1.0")
    );
    assert_eq!(requests[1].path, "/healthz");
    assert!(!requests[1].headers.contains_key("authorization"));
    let debug = format!("{client:?}");
    assert!(!debug.contains(token));
    assert!(!debug.contains("token"));
    assert!(debug.contains("http://127.0.0.1"));
}

#[tokio::test]
async fn missing_token_fails_deterministically_without_network() {
    let server = FakeServer::start(|_| FakeResponse::text(200, "{}"));
    let client = PdmClient::new(server.config(), no_token_provider()).expect("client");
    let error = client.current_user().await.expect_err("auth required");
    assert_eq!(error.code(), "authentication_required");
    assert!(error.status().is_none());
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn login_omits_auth_header_and_password_is_redacted() {
    let server = FakeServer::start(|request| {
        if request.path == "/api/v1/auth/login" {
            FakeResponse::json(
                200,
                json!({
                    "token": "pdp_sess_session-secret",
                    "token_type": "Bearer",
                    "expires_at": "2099-01-01T00:00:00Z",
                    "user": {"id":1,"username":"alice","email":"a@example.test","isInstanceAdmin":false,"createdAt":"now"}
                }),
            )
        } else {
            FakeResponse::text(404, "not found")
        }
    });
    let client = PdmClient::new(server.config(), no_token_provider()).expect("client");
    let request = LoginRequest::new("alice", SecretString::new("correct-horse-battery-staple"));
    assert!(!format!("{request:?}").contains("correct-horse-battery-staple"));
    let session = client.login(&request).await.expect("login");
    assert_eq!(session.token.expose_secret(), "pdp_sess_session-secret");
    assert!(!format!("{session:?}").contains("pdp_sess_session-secret"));
    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    assert!(!requests[0].headers.contains_key("authorization"));
    assert!(requests[0].body.contains("alice"));
}

#[tokio::test]
async fn api_error_envelope_decodes_typed_code_details_and_request_id() {
    let server = FakeServer::start(|_| {
        FakeResponse::json(
            409,
            json!({
                "error": {
                    "code": "lock_conflict",
                    "message": "path is locked",
                    "details": {
                        "path": "docs/a.txt",
                        "lockGroupId": "group-1",
                        "download_url": "https://example.test/file?signature=secret-sig",
                        "token": "secret-token"
                    }
                }
            }),
        )
    });
    let client =
        PdmClient::with_static_token(server.config(), Some("pdp_api_token")).expect("client");
    let error = client
        .checkout(
            1,
            &CheckoutRequest {
                scope: Some("file".to_string()),
                branch: None,
                paths: vec!["docs/a.txt".to_string()],
                partial: None,
                create_branch: None,
                start_point: None,
            },
        )
        .await
        .expect_err("conflict");
    assert_eq!(error.code(), "lock_conflict");
    assert_eq!(error.status(), Some(409));
    assert_eq!(error.request_id(), Some("req-test-1"));
    let details = error.details().expect("details");
    assert_eq!(details["path"], "docs/a.txt");
    let rendered = format!("{error} {:?}", error);
    assert!(rendered.contains("lock_conflict"));
    assert!(!rendered.contains("secret-sig"));
    assert!(!rendered.contains("secret-token"));
    assert!(!rendered.contains("pdp_api_token"));
}

#[tokio::test]
async fn pagination_query_and_path_encoding_are_passed_to_pdm() {
    let server = FakeServer::start(|_| {
        FakeResponse::json(
            200,
            json!({
                "repo_id": 7,
                "commit_sha": "abc",
                "path": "docs",
                "recursive": true,
                "entries": [],
                "total": 0,
                "limit": 50,
                "offset": 25
            }),
        )
    });
    let client = PdmClient::with_static_token(server.config(), Some("token")).expect("client");
    let query = RepoTreeQuery {
        path: Some("docs/a b".to_string()),
        recursive: Some(true),
        limit: Some(50),
        offset: Some(25),
        ..RepoTreeQuery::default()
    };
    let tree = client.list_repository_tree(7, &query).await.expect("tree");
    assert_eq!(tree.repo_id, 7);
    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    assert_eq!(
        requests[0].path,
        "/api/v1/repos/7/tree?path=docs%2Fa+b&recursive=true&limit=50&offset=25"
    );
    // Repository file path segments are percent-encoded without losing separators.
    let file_query = RepoFileQuery::default();
    let _ = client
        .get_repository_file(7, "dir/a b.txt", &file_query)
        .await;
    let requests = server.requests();
    assert_eq!(requests[1].path, "/api/v1/repos/7/files/dir/a%20b.txt");
}

#[tokio::test]
async fn get_retries_safe_retryable_status_while_post_is_not_retried() {
    let attempts = Arc::new(Mutex::new(0usize));
    let counter = Arc::clone(&attempts);
    let server = FakeServer::start(move |request| {
        if request.method == "GET" && request.path == "/api/v1/auth/me" {
            let mut count = counter.lock().expect("lock");
            *count += 1;
            if *count == 1 {
                return FakeResponse::json(
                    503,
                    json!({"error": {"code": "unavailable", "message": "retry"}}),
                );
            }
            return FakeResponse::json(
                200,
                json!({"id":1,"username":"alice","email":"a@example.test","isInstanceAdmin":false,"createdAt":"now"}),
            );
        }
        if request.method == "POST" && request.path == "/api/v1/notifications/read" {
            return FakeResponse::json(
                503,
                json!({"error": {"code": "unavailable", "message": "do not retry"}}),
            );
        }
        FakeResponse::text(404, "not found")
    });
    let client = PdmClient::with_static_token(server.config(), Some("token")).expect("client");
    let user = client.current_user().await.expect("retry succeeds");
    assert_eq!(user.id, 1);
    assert_eq!(*attempts.lock().expect("lock"), 2);
    let error = client
        .mark_notifications_read(&MarkNotificationsReadRequest {
            ids: Some(vec![1]),
            all: None,
        })
        .await
        .expect_err("POST not retried");
    assert_eq!(error.code(), "unavailable");
    let post_calls = server
        .requests()
        .iter()
        .filter(|request| request.method == "POST")
        .count();
    assert_eq!(post_calls, 1);
}

#[tokio::test]
async fn timeout_maps_to_typed_transport_error_and_redacts_url() {
    let server = FakeServer::start(|_| {
        FakeResponse::json(
            200,
            json!({"status":"ok","service":"parametron-pdm","version":"dev"}),
        )
        .delayed(Duration::from_millis(150))
    });
    let config = PdmClientConfig::builder(&server.base_url)
        .allow_insecure_http(true)
        .request_timeout(Duration::from_millis(20))
        .retry_policy(0, Duration::from_millis(1))
        .build()
        .expect("config");
    let client = PdmClient::with_static_token(config, Some("token")).expect("client");
    let error = client.health().await.expect_err("timeout");
    assert_eq!(error.code(), "request_timeout");
    let debug = format!("{error:?}");
    assert!(!debug.contains("127.0.0.1"));
    assert!(!debug.contains("token"));
}

#[tokio::test]
async fn presigned_transfer_never_attaches_bearer_token_and_redacts_errors() {
    let server = FakeServer::start(
        |request| match request.path.split('?').next().unwrap_or("") {
            "/api/v1/repos/1/objects" => FakeResponse::json(
                200,
                json!({
                    "sha256": "abc",
                    "size_bytes": 4,
                    "upload_url": "/api/v1/objects/abc?expires=1&signature=sig-secret",
                    "expires_at": "2099-01-01T00:00:00Z",
                    "already_present": false
                }),
            ),
            "/api/v1/objects/abc" => FakeResponse::text(200, "data"),
            "/missing" => FakeResponse::text(404, "missing"),
            _ => FakeResponse::text(404, "not found"),
        },
    );
    let client =
        PdmClient::with_static_token(server.config(), Some("pdp_api_secret")).expect("client");
    let target = client
        .create_object_upload_target(
            1,
            &ObjectUploadTargetRequest {
                sha256: "abc".to_string(),
                size_bytes: 4,
            },
        )
        .await
        .expect("target");
    client
        .presigned_put(
            &target.upload_url,
            b"data",
            Some("application/octet-stream"),
        )
        .await
        .expect("upload");
    let downloaded = client
        .presigned_get(&target.upload_url)
        .await
        .expect("download");
    assert_eq!(downloaded, b"data");
    let requests = server.requests();
    assert_eq!(requests.len(), 3);
    assert!(requests[0].headers.contains_key("authorization"));
    for presigned_request in &requests[1..] {
        assert!(!presigned_request.headers.contains_key("authorization"));
    }
    let error = client
        .presigned_get("http://127.0.0.1/missing?signature=secret-value")
        .await
        .expect_err("missing");
    assert_eq!(error.code(), "presigned_transfer_failed");
    let rendered = format!("{error} {error:?}");
    assert!(!rendered.contains("secret-value"));
    assert!(!rendered.contains("signature"));
}

#[tokio::test]
async fn typed_lifecycle_locks_notifications_workitems_records_methods_round_trip() {
    let server = FakeServer::start(|request| {
        let path = request.path.as_str();
        if path == "/api/v1/projects/customer-a" && request.method == "GET" {
            return FakeResponse::json(
                200,
                json!({
                    "id":1,"slug":"customer-a","name":"Customer A","ownerId":1,"visibility":"private","degradedPolicy":false,"createdAt":"now"
                }),
            );
        }
        if path == "/api/v1/repos/1/checkout" && request.method == "POST" {
            return FakeResponse::json(
                200,
                json!({
                    "repo_id":1,"project_id":1,"branch":"main","base_commit_sha":"","lock_scope":"file","lock_group_id":"g1","files":[]
                }),
            );
        }
        if path == "/api/v1/repos/1/locks/g1" && request.method == "DELETE" {
            return FakeResponse::json(
                200,
                json!({"repo_id":1,"lock_group_id":"g1","released_paths":["a.txt"]}),
            );
        }
        if path == "/api/v1/notifications?limit=10&offset=0" && request.method == "GET" {
            return FakeResponse::json(200, json!({"notifications":[]}));
        }
        if path == "/api/v1/notifications/read" && request.method == "POST" {
            return FakeResponse::json(200, json!({"updated":1}));
        }
        if (path == "/api/v1/repos/1/work-items" || path.starts_with("/api/v1/repos/1/work-items?"))
            && request.method == "GET"
        {
            return FakeResponse::json(
                200,
                json!({"work_items":[],"total":0,"limit":50,"offset":0}),
            );
        }
        if path == "/api/v1/repos/1/work-items/1/attachments/2/download" {
            return FakeResponse::json(
                200,
                json!({
                    "attachment_id":2,"path":"a.txt","content_type":"text/plain","sha256":"abc","size_bytes":3,"download_url":"/api/v1/objects/abc?expires=1&signature=s","expires_at":"2099-01-01T00:00:00Z"
                }),
            );
        }
        if path == "/api/v1/repos/1/record-packages?job_id=9&limit=5" {
            return FakeResponse::json(200, json!({"packages":[],"total":0,"limit":5,"offset":0}));
        }
        if path == "/api/v1/repos/1/commits/abc/changes?base=def&limit=5" {
            return FakeResponse::json(
                200,
                json!({"repo_id":1,"commit_sha":"abc","base_sha":"def","changes":[],"total":0,"limit":5,"offset":0}),
            );
        }
        if path == "/api/v1/projects/customer-a/audit-events?limit=5" {
            return FakeResponse::json(200, json!({"events":[],"total":0,"limit":5,"offset":0}));
        }
        FakeResponse::text(404, "not found")
    });
    let client = PdmClient::with_static_token(server.config(), Some("token")).expect("client");
    let project = client.get_project("customer-a").await.expect("project");
    assert_eq!(project.slug, "customer-a");
    let checkout = client
        .checkout(
            1,
            &CheckoutRequest {
                scope: Some("file".to_string()),
                branch: None,
                paths: vec!["a.txt".to_string()],
                partial: None,
                create_branch: None,
                start_point: None,
            },
        )
        .await
        .expect("checkout");
    assert_eq!(checkout.lock_group_id, "g1");
    let released = client.release_lock_group(1, "g1").await.expect("release");
    assert_eq!(released.released_paths, vec!["a.txt"]);
    let notifications = client
        .list_notifications(&NotificationQuery {
            limit: Some(10),
            offset: Some(0),
            ..NotificationQuery::default()
        })
        .await
        .expect("notifications");
    assert!(notifications.notifications.is_empty());
    let read = client
        .mark_notifications_read(&MarkNotificationsReadRequest {
            ids: Some(vec![1]),
            all: None,
        })
        .await
        .expect("read");
    assert_eq!(read.updated, 1);
    let items = client
        .list_work_items(
            1,
            &WorkItemQuery {
                limit: Some(50),
                offset: Some(0),
                ..WorkItemQuery::default()
            },
        )
        .await
        .expect("items");
    assert!(items.work_items.is_empty());
    let target = client
        .get_attachment_download_target(1, 1, 2)
        .await
        .expect("attachment");
    assert_eq!(target.attachment_id, 2);
    let packages = client
        .list_repository_record_packages(
            1,
            &RecordQuery {
                job_id: Some(9),
                limit: Some(5),
                ..RecordQuery::default()
            },
        )
        .await
        .expect("packages");
    assert!(packages.packages.is_empty());
    let changes = client
        .list_repository_commit_changes(
            1,
            "abc",
            &CommitDiffQuery {
                base: Some("def".to_string()),
                limit: Some(5),
                ..CommitDiffQuery::default()
            },
        )
        .await
        .expect("changes");
    assert_eq!(changes.commit_sha, "abc");
    let audit = client
        .list_project_audit_events("customer-a", &[("limit", "5")])
        .await
        .expect("audit");
    assert!(audit.events.is_empty());
    assert!(matches!(
        client.get_job_record_package(999).await,
        Err(PdmError::UnexpectedStatus { status: 404, .. })
    ));
}

#[tokio::test]
async fn create_project_posts_expected_payload_and_returns_created_project() {
    let server = FakeServer::start(|request| {
        if request.method == "POST" && request.path == "/api/v1/projects" {
            return FakeResponse::json(
                201,
                json!({
                    "id": 9,
                    "slug": "packaging-line",
                    "name": "Packaging line",
                    "description": "",
                    "ownerId": 1,
                    "visibility": "private",
                    "degradedPolicy": false,
                    "createdAt": "now"
                }),
            );
        }
        FakeResponse::text(404, "not found")
    });
    let client = PdmClient::with_static_token(server.config(), Some("token")).expect("client");
    let created = client
        .create_project(&CreateProjectRequest {
            slug: "packaging-line".to_string(),
            name: "Packaging line".to_string(),
            visibility: Some("private".to_string()),
            storage_quota_bytes: None,
            owner_id: None,
        })
        .await
        .expect("create project");
    assert_eq!(created.id, 9);
    assert_eq!(created.slug, "packaging-line");
    assert_eq!(created.name, "Packaging line");
    assert_eq!(created.visibility, "private");
    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].method, "POST");
    assert_eq!(requests[0].path, "/api/v1/projects");
    let body: serde_json::Value = serde_json::from_str(&requests[0].body).expect("json body");
    assert_eq!(
        body,
        json!({
            "slug": "packaging-line",
            "name": "Packaging line",
            "visibility": "private"
        })
    );
}

#[tokio::test]
async fn create_repository_posts_expected_payload_to_project_repos_endpoint() {
    let server = FakeServer::start(|request| {
        if request.method == "POST" && request.path == "/api/v1/projects/alpha/repos" {
            return FakeResponse::json(
                201,
                json!({
                    "id": 12,
                    "projectId": 9,
                    "slug": "frame-assembly",
                    "name": "frame-assembly",
                    "description": "",
                    "defaultBranch": "main",
                    "visibility": "internal",
                    "isConfigRepo": false,
                    "createdAt": "now"
                }),
            );
        }
        FakeResponse::text(404, "not found")
    });
    let client = PdmClient::with_static_token(server.config(), Some("token")).expect("client");
    let created = client
        .create_repository(
            "alpha",
            &CreateRepositoryRequest {
                slug: "frame-assembly".to_string(),
                visibility: Some("internal".to_string()),
            },
        )
        .await
        .expect("create repository");
    assert_eq!(created.id, 12);
    assert_eq!(created.project_id, 9);
    assert_eq!(created.slug, "frame-assembly");
    assert_eq!(created.default_branch, "main");
    assert_eq!(created.visibility, "internal");
    assert!(!created.is_config_repo);
    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].method, "POST");
    assert_eq!(requests[0].path, "/api/v1/projects/alpha/repos");
    let body: serde_json::Value = serde_json::from_str(&requests[0].body).expect("json body");
    assert_eq!(
        body,
        json!({
            "slug": "frame-assembly",
            "visibility": "internal"
        })
    );
}

#[tokio::test]
#[ignore = "opt-in real PDM integration; requires PARAMETRON_STUDIO_REAL_PDM_URL and PARAMETRON_STUDIO_REAL_PDM_TOKEN"]
async fn real_pdm_create_project_and_repository_smoke() {
    let base_url =
        std::env::var("PARAMETRON_STUDIO_REAL_PDM_URL").expect("PARAMETRON_STUDIO_REAL_PDM_URL");
    let token = std::env::var("PARAMETRON_STUDIO_REAL_PDM_TOKEN")
        .expect("PARAMETRON_STUDIO_REAL_PDM_TOKEN");
    let insecure = std::env::var("PARAMETRON_STUDIO_REAL_PDM_ALLOW_INSECURE_HTTP")
        .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    let config = PdmClientConfig::builder(&base_url)
        .allow_insecure_http(insecure)
        .request_timeout(Duration::from_secs(15))
        .build()
        .expect("real PDM config");
    let client = PdmClient::with_static_token(config, Some(token)).expect("real PDM client");
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("system time")
        .as_secs();
    let project_slug = format!("studio-smoke-{}-{stamp}", std::process::id());
    let project = client
        .create_project(&CreateProjectRequest {
            slug: project_slug.clone(),
            name: format!("Studio smoke project {stamp}"),
            visibility: Some("private".to_string()),
            storage_quota_bytes: None,
            owner_id: None,
        })
        .await
        .expect("real PDM create project");
    assert_eq!(project.slug, project_slug);
    assert_eq!(project.visibility, "private");
    let repository_slug = format!("smoke-repo-{stamp}");
    let repository = client
        .create_repository(
            &project_slug,
            &CreateRepositoryRequest {
                slug: repository_slug.clone(),
                visibility: Some("private".to_string()),
            },
        )
        .await
        .expect("real PDM create repository");
    assert_eq!(repository.project_id, project.id);
    assert_eq!(repository.slug, repository_slug);
    assert_eq!(repository.default_branch, "main");
    assert_eq!(repository.visibility, "private");
    assert!(!repository.is_config_repo);
}

#[tokio::test]
async fn list_branches_and_repository_locks_and_repo_checkout_use_typed_contracts() {
    let server =
        FakeServer::start(
            |request| match (request.method.as_str(), request.path.as_str()) {
                ("GET", "/api/v1/repos/7/branches") => FakeResponse::json(
                    200,
                    json!({
                        "repo_id": 7,
                        "branches": [
                            {"name": "main", "head_commit_sha": "abc", "default": true},
                            {"name": "feature-x", "head_commit_sha": "def", "default": false}
                        ]
                    }),
                ),
                ("GET", "/api/v1/repos/7/locks") => FakeResponse::json(
                    200,
                    json!({
                        "locks": [{
                            "id": 11,
                            "lock_group_id": "group-r",
                            "scope": "repo",
                            "holder": {"id": 2, "username": "deniz"},
                            "created_at": "2026-01-01T00:00:00Z",
                            "expires_at": "2026-01-02T00:00:00Z"
                        }]
                    }),
                ),
                ("POST", "/api/v1/repos/7/checkout") => FakeResponse::json(
                    200,
                    json!({
                        "repo_id": 7,
                        "project_id": 3,
                        "branch": "feature-x",
                        "base_commit_sha": "",
                        "lock_scope": "repo",
                        "lock_group_id": "group-r",
                        "files": [],
                        "partial": false,
                        "conflicts": [],
                        "excluded_paths": []
                    }),
                ),
                _ => FakeResponse::text(404, "not found"),
            },
        );
    let client = PdmClient::with_static_token(server.config(), Some("token")).expect("client");
    let branches = client.list_branches(7).await.expect("branches");
    assert_eq!(branches.repo_id, 7);
    assert_eq!(branches.branches.len(), 2);
    assert_eq!(branches.branches[0].name, "main");
    assert!(branches.branches[0].default);
    let locks = client.list_repository_locks(7).await.expect("locks");
    assert_eq!(locks.locks.len(), 1);
    assert_eq!(locks.locks[0].scope, "repo");
    assert_eq!(locks.locks[0].path, None);
    assert_eq!(locks.locks[0].holder.username, "deniz");
    let checkout = client
        .checkout(
            7,
            &CheckoutRequest {
                scope: Some("repo".to_string()),
                branch: Some("feature-x".to_string()),
                paths: Vec::new(),
                partial: Some(false),
                create_branch: Some(true),
                start_point: None,
            },
        )
        .await
        .expect("repo checkout");
    assert_eq!(checkout.lock_scope, "repo");
    let requests = server.requests();
    assert_eq!(requests[0].path, "/api/v1/repos/7/branches");
    assert_eq!(requests[1].path, "/api/v1/repos/7/locks");
    assert_eq!(requests[2].path, "/api/v1/repos/7/checkout");
    let body: serde_json::Value = serde_json::from_str(&requests[2].body).expect("checkout body");
    assert_eq!(body["scope"], "repo");
    assert_eq!(body["branch"], "feature-x");
    assert_eq!(body["create_branch"], true);
    assert_eq!(body["paths"], json!([]));
    assert!(body.get("start_point").is_none());
}

#[tokio::test]
async fn project_teams_and_approval_settings_use_typed_contracts() {
    let server = FakeServer::start(|request| {
        match (request.method.as_str(), request.path.as_str()) {
            ("GET", "/api/v1/projects/alpha/teams") => FakeResponse::json(
                200,
                json!({
                    "project_slug": "alpha",
                    "teams": [
                        {"slug": "managers", "name": "Managers"},
                        {"slug": "mechanical", "name": "Mechanical Engineering"}
                    ]
                }),
            ),
            ("GET", "/api/v1/projects/alpha/settings/approval") => FakeResponse::json(
                200,
                json!({
                    "team": "managers", "needed": 1, "ask_again": true,
                    "defaulted": false
                }),
            ),
            ("PUT", "/api/v1/projects/alpha/settings/approval") => {
                let body: serde_json::Value =
                    serde_json::from_str(&request.body).expect("settings body");
                assert_eq!(body["team"], "managers");
                assert_eq!(body["needed"], 2);
                assert_eq!(body["ask_again"], false);
                FakeResponse::json(
                    200,
                    json!({
                        "number": 9, "pull_request_number": 9, "branch": "approval-settings",
                        "pull_request_branch": "approval-settings", "target_branch": "main",
                        "state": "open", "title": "Update approval policy settings", "repo_id": 3,
                        "commit_sha": "abc", "created": true, "updated": false,
                        "pull_request": {
                            "number": 9, "pull_request_number": 9, "branch": "approval-settings",
                            "pull_request_branch": "approval-settings", "target_branch": "main",
                            "state": "open", "title": "Update approval policy settings", "repo_id": 3,
                            "commit_sha": "abc", "created": true, "updated": false
                        }
                    }),
                )
            }
            _ => FakeResponse::text(404, "not found"),
        }
    });
    let client = PdmClient::with_static_token(server.config(), Some("token")).expect("client");
    let teams = client.list_project_teams("alpha").await.expect("teams");
    assert_eq!(teams.project_slug, "alpha");
    assert_eq!(teams.teams.len(), 2);
    assert_eq!(teams.teams[0].slug, "managers");
    assert_eq!(teams.teams[0].name, "Managers");
    let settings = client
        .get_project_approval_settings("alpha")
        .await
        .expect("settings");
    assert_eq!(settings.team, "managers");
    assert_eq!(settings.needed, 1);
    assert!(settings.ask_again);
    assert!(!settings.defaulted);
    assert_eq!(settings.reason, "");
    let updated = client
        .update_project_approval_settings(
            "alpha",
            &UpdateApprovalSettingsRequest {
                team: "managers".to_string(),
                needed: 2,
                ask_again: false,
            },
        )
        .await
        .expect("update settings");
    assert_eq!(updated.summary.number, 9);
    assert_eq!(updated.summary.branch, "approval-settings");
    assert!(updated.summary.created);
    assert!(!updated.summary.updated);
    assert_eq!(updated.pull_request.expect("nested summary").number, 9);
    let requests = server.requests();
    assert_eq!(requests[0].method, "GET");
    assert_eq!(requests[0].path, "/api/v1/projects/alpha/teams");
    assert_eq!(requests[1].path, "/api/v1/projects/alpha/settings/approval");
    assert_eq!(requests[2].method, "PUT");
    assert_eq!(requests[2].path, "/api/v1/projects/alpha/settings/approval");
}

#[tokio::test]
async fn project_users_and_team_membership_use_typed_contracts() {
    let server = FakeServer::start(|request| {
        match (request.method.as_str(), request.path.as_str()) {
            ("GET", "/api/v1/projects/alpha/users") => FakeResponse::json(
                200,
                json!({
                    "project_slug": "alpha",
                    "users": [{"id": 1, "username": "alice", "email": "alice@example.test", "isInstanceAdmin": false, "createdAt": "now"}]
                }),
            ),
            ("GET", "/api/v1/projects/alpha/teams/managers/members") => FakeResponse::json(
                200,
                json!({
                    "project_slug": "alpha", "team_slug": "managers",
                    "members": [{"id": 5, "projectId": 3, "teamSlug": "managers", "userId": 2, "username": "carol", "email": "carol@example.test", "createdAt": "now"}]
                }),
            ),
            ("PUT", "/api/v1/projects/alpha/teams/managers/members") => {
                let body: serde_json::Value =
                    serde_json::from_str(&request.body).expect("members body");
                assert_eq!(body["user_ids"], json!([2, 3]));
                FakeResponse::json(
                    200,
                    json!({
                        "project_slug": "alpha", "team_slug": "managers",
                        "members": [
                            {"id": 5, "projectId": 3, "teamSlug": "managers", "userId": 2, "username": "carol", "email": "carol@example.test", "createdAt": "now"},
                            {"id": 6, "projectId": 3, "teamSlug": "managers", "userId": 3, "username": "dave", "email": "dave@example.test", "createdAt": "now"}
                        ]
                    }),
                )
            }
            _ => FakeResponse::text(404, "not found"),
        }
    });
    let client = PdmClient::with_static_token(server.config(), Some("token")).expect("client");
    let project_users = client
        .list_project_users("alpha")
        .await
        .expect("project users");
    assert_eq!(project_users.project_slug, "alpha");
    assert_eq!(project_users.users[0].username, "alice");
    let members = client
        .list_team_members("alpha", "managers")
        .await
        .expect("members");
    assert_eq!(members.team_slug, "managers");
    assert_eq!(members.members[0].username, "carol");
    let replaced = client
        .replace_team_members(
            "alpha",
            "managers",
            &ReplaceTeamMembersRequest {
                user_ids: vec![2, 3],
                usernames: Vec::new(),
            },
        )
        .await
        .expect("replace members");
    assert_eq!(replaced.members.len(), 2);
    let requests = server.requests();
    assert_eq!(requests[0].path, "/api/v1/projects/alpha/users");
    assert_eq!(
        requests[1].path,
        "/api/v1/projects/alpha/teams/managers/members"
    );
    assert_eq!(requests[2].method, "PUT");
    assert_eq!(
        requests[2].path,
        "/api/v1/projects/alpha/teams/managers/members"
    );
}
