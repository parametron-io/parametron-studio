use std::time::Duration;

use serde_json::{json, Value};

use super::*;
use crate::pdm::model::{AdminServerProblem, AdminServerState, AdminServerUsage};
use crate::pdm::tests::{FakeResponse, FakeServer, RecordedRequest};

fn client(server: &FakeServer) -> PdmClient {
    PdmClient::with_static_token(server.config(), Some("pdp_sess_x")).expect("client")
}

fn refused(status: u16, code: &str) -> FakeResponse {
    FakeResponse::json(
        status,
        json!({"error": {"code": code, "message": "refused"}}),
    )
}

fn status() -> Value {
    json!({
        "version": "0.2.0", "commit": "28dec77", "built_at": "2026-12-30T10:00:00Z",
        "started_at": "2026-12-23T08:00:00Z",
        "disk": {"used_bytes": 1, "total_bytes": 2}, "memory": null,
        "database": {"status": "working", "type": "sqlite", "size_bytes": 1},
        "storage": {"status": "not_checked", "type": "local", "address": null, "bucket": null,
                    "access_key_set": false, "used_bytes": 0, "checked_at": null, "error": null},
        "email": {"status": "not_working", "host": "smtp.acme.example", "port": 587,
                  "encryption": "starttls", "from": "parametron@acme.example",
                  "username_set": true, "password_set": true, "last_sent_at": null,
                  "checked_at": "2026-12-31T12:00:00Z",
                  "error": {"code": "smtp_auth_failed", "message": "email server authentication failed"}}
    })
}

#[tokio::test]
async fn reads_the_status_with_everything_that_can_be_missing() {
    let server = FakeServer::start(|_| FakeResponse::json(200, status()));
    let answer = admin_server(&client(&server)).await.expect("status");
    assert_eq!(answer.version.as_deref(), Some("0.2.0"));
    assert_eq!(
        answer.disk,
        Some(AdminServerUsage {
            used_bytes: 1,
            total_bytes: 2
        })
    );
    assert_eq!(answer.memory, None);
    assert_eq!(answer.storage.status, AdminServerState::NotChecked);
    assert_eq!(answer.storage.address, None);
    assert_eq!(
        answer.email.error,
        Some(AdminServerProblem {
            code: "smtp_auth_failed".to_string()
        })
    );
    assert_eq!(server.requests()[0].path, "/api/v1/admin/server");
}

#[tokio::test]
async fn a_state_of_a_newer_server_is_unknown() {
    let server = FakeServer::start(|_| {
        let mut body = status();
        body["storage"]["status"] = json!("repairing");
        body["email"]["status"] = json!("not_set_up");
        FakeResponse::json(200, body)
    });
    let answer = admin_server(&client(&server)).await.expect("status");
    assert_eq!(answer.storage.status, AdminServerState::Unknown);
    assert_eq!(answer.email.status, AdminServerState::NotSetUp);
}

#[tokio::test]
async fn tests_send_what_the_contract_says_and_give_both_answers() {
    let server = FakeServer::start(|request| {
        if request.path.contains("storage") {
            FakeResponse::json(200, json!({"ok": true, "duration_ms": 84}))
        } else {
            FakeResponse::json(
                200,
                json!({"ok": false, "error": {"code": "smtp_recipient_rejected", "message": "x"}}),
            )
        }
    });
    let client = client(&server);
    let storage = test_server_storage(&client).await.expect("storage");
    assert_eq!((storage.ok, storage.duration_ms), (true, Some(84)));
    let email = test_server_email(&client, " elif@acme.example ")
        .await
        .expect("email");
    assert!(!email.ok);
    assert_eq!(email.error.expect("error").code, "smtp_recipient_rejected");

    let requests = server.requests();
    let line = |request: &RecordedRequest| format!("{} {}", request.method, request.path);
    assert_eq!(
        requests.iter().map(line).collect::<Vec<_>>(),
        [
            "POST /api/v1/admin/server/storage/test",
            "POST /api/v1/admin/server/email/test",
        ]
    );
    assert_eq!(
        serde_json::from_str::<Value>(&requests[1].body).expect("body"),
        json!({"to": "elif@acme.example"})
    );
}

/// A test may take 30 seconds, longer than other requests.
#[tokio::test]
async fn tests_wait_longer_than_other_requests() {
    let server = FakeServer::start(|_| FakeResponse {
        delay: Duration::from_millis(600),
        ..FakeResponse::json(200, json!({"ok": true, "duration_ms": 600}))
    });
    let config = crate::PdmClientConfig::builder(&server.base_url)
        .allow_insecure_http(true)
        .request_timeout(Duration::from_millis(200))
        .build()
        .expect("config");
    let client = PdmClient::with_static_token(config, Some("pdp_sess_x")).expect("client");
    assert!(test_server_storage(&client).await.expect("storage").ok);
    assert!(
        test_server_email(&client, "elif@acme.example")
            .await
            .expect("email")
            .ok
    );
    assert_eq!(server.requests().len(), 2);
}

#[tokio::test]
async fn errors_keep_their_code_and_an_old_server_is_recognized() {
    for (status, code) in [
        (403, "forbidden"),
        (409, "test_running"),
        (409, "email_not_set_up"),
        (400, "invalid_request"),
    ] {
        let server = FakeServer::start(move |_| refused(status, code));
        let client = client(&server);
        let errors = [
            admin_server(&client).await.expect_err("status"),
            test_server_storage(&client).await.expect_err("storage"),
            test_server_email(&client, "a@b").await.expect_err("email"),
        ];
        for error in errors {
            assert_eq!(error.code(), code);
            assert_eq!(error.request_id(), Some("req-test-1"));
        }
    }
    let server = FakeServer::start(|_| FakeResponse {
        body: b"404 page not found".to_vec(),
        ..FakeResponse::json(404, json!({}))
    });
    let error = admin_server(&client(&server)).await.expect_err("old");
    assert_eq!(error, AdminServerError::ServerTooOld);
    assert_eq!(error.code(), "server_too_old");
    assert_eq!(
        error.to_string(),
        "This server is too old for this. Update it first."
    );
}
