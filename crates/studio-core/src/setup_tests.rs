use std::sync::Arc;
use std::time::Duration;

use serde_json::json;

use super::*;
use crate::credentials::{CredentialStore, CredentialStoreError, InMemoryCredentialStore};
use crate::pdm::model::{
    CompleteSetupRequest, SetupAdministratorInput, SetupCheck, SetupCompanyInput,
};
use crate::pdm::tests::{FakeResponse, FakeServer};
use crate::session::{credential_store_key, AuthManager};

const CODE: &str = "K7QF-2M9X";
const PASSWORD: &str = "a-very-long-pass";
const TOKEN: &str = "pdp_sess_setup-secret";
const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";
const JPEG: &[u8] = &[0xff, 0xd8, 0xff, 0xe0, 1, 2];

fn error_answer(status: u16, code: &str, details: serde_json::Value) -> FakeResponse {
    // The server text repeats the secrets to prove that it goes nowhere.
    let message = format!("bad {CODE} {PASSWORD}");
    let mut error = json!({"code": code, "message": message});
    if !details.is_null() {
        error["details"] = details;
    }
    FakeResponse::json(status, json!({ "error": error }))
}

fn health(service: &str) -> FakeResponse {
    FakeResponse::json(
        200,
        json!({"status":"ok","service":service,"version":"0.1.0"}),
    )
}

fn session_answer() -> FakeResponse {
    FakeResponse::json(
        201,
        json!({
            "token": TOKEN,
            "token_type": "Bearer",
            "expires_at": "2099-01-01T00:00:00Z",
            "user": {"id":1,"username":"elif.kaya","email":"elif@acme.example","isInstanceAdmin":true,"createdAt":"now"}
        }),
    )
}

fn complete_request(logo_base64: Option<&str>) -> CompleteSetupRequest {
    CompleteSetupRequest {
        code: CODE.into(),
        company: SetupCompanyInput {
            name: "Acme Machinery".to_string(),
            time_zone: "Europe/Istanbul".to_string(),
            logo_base64: logo_base64.map(str::to_string),
        },
        administrator: SetupAdministratorInput {
            username: "elif.kaya".to_string(),
            email: "elif@acme.example".to_string(),
            password: PASSWORD.into(),
        },
        approvals: 1,
    }
}

fn assert_no_secret(text: &str) {
    for secret in [CODE, PASSWORD, TOKEN] {
        assert!(!text.contains(secret), "{text}");
    }
}

async fn status_with_logo(logo: FakeResponse) -> SetupStatus {
    let server = FakeServer::start(move |request| match request.path.as_str() {
        "/api/v1/setup" => FakeResponse::json(
            200,
            json!({"state":"done","company":{"name":"Acme","has_logo":true}}),
        ),
        "/api/v1/setup/logo" => logo.clone(),
        _ => FakeResponse::text(404, "not found"),
    });
    setup_status(server.config()).await.expect("status")
}

fn acme(logo: Option<String>) -> SetupStatus {
    SetupStatus::Done(Some(SetupCompany {
        name: "Acme".to_string(),
        logo,
    }))
}

#[tokio::test]
async fn status_reads_required_and_done_without_sign_in() {
    for (answer, expected) in [
        (json!({"state":"required"}), SetupStatus::Required),
        (json!({"state":"done"}), SetupStatus::Done(None)),
        (
            json!({"state":"done","company":{"name":"Acme","has_logo":false}}),
            acme(None),
        ),
    ] {
        let server = FakeServer::start(move |_| FakeResponse::json(200, answer.clone()));
        assert_eq!(setup_status(server.config()).await, Ok(expected));
        let requests = server.requests();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].path, "/api/v1/setup");
        assert!(!requests[0].headers.contains_key("authorization"));
    }
}

#[tokio::test]
async fn logo_becomes_a_data_url_from_its_content() {
    for (bytes, mime) in [(PNG, "image/png"), (JPEG, "image/jpeg")] {
        let expected = format!("data:{mime};base64,{}", STANDARD.encode(bytes));
        assert_eq!(
            status_with_logo(FakeResponse::bytes(200, bytes)).await,
            acme(Some(expected))
        );
    }
}

#[tokio::test]
async fn logo_of_exactly_one_mebibyte_is_kept() {
    let mut largest = PNG.to_vec();
    largest.resize(MAX_SETUP_LOGO_BYTES, 0);
    let SetupStatus::Done(Some(company)) =
        status_with_logo(FakeResponse::bytes(200, &largest)).await
    else {
        panic!("company expected");
    };
    assert!(company.logo.is_some());
}

#[tokio::test]
async fn logo_that_cannot_be_used_is_left_out() {
    let mut too_large = PNG.to_vec();
    too_large.resize(MAX_SETUP_LOGO_BYTES + 1, 0);
    for logo in [
        FakeResponse::bytes(200, &too_large),
        FakeResponse::text(200, "<svg xmlns='http://www.w3.org/2000/svg'/>"),
        FakeResponse::bytes(200, b"GIF89a"),
        FakeResponse::bytes(200, b""),
        FakeResponse::text(404, "not found"),
        FakeResponse::bytes(500, PNG),
        FakeResponse::bytes(200, PNG).delayed(Duration::from_millis(2300)),
    ] {
        assert_eq!(status_with_logo(logo).await, acme(None));
    }
}

#[tokio::test]
async fn old_server_is_unsupported() {
    // PDM 0.1.0 answers an unknown address with plain text.
    for not_found in [
        FakeResponse::text(404, "404 page not found\n"),
        error_answer(404, "not_found", serde_json::Value::Null),
    ] {
        let server = FakeServer::start(move |request| match request.path.as_str() {
            "/healthz" => health("parametron-pdm"),
            _ => not_found.clone(),
        });
        assert_eq!(
            setup_status(server.config()).await,
            Ok(SetupStatus::Unsupported)
        );
    }
}

#[tokio::test]
async fn server_that_is_not_pdm_is_named() {
    for (setup, healthz) in [
        (FakeResponse::text(404, "no"), FakeResponse::text(404, "no")),
        (FakeResponse::text(404, "no"), health("another-service")),
        (
            FakeResponse::text(404, "no"),
            FakeResponse::text(200, "<html>"),
        ),
        // A web page that answers every address.
        (
            FakeResponse::text(200, "<html>"),
            FakeResponse::text(200, "<html>"),
        ),
    ] {
        let server = FakeServer::start(move |request| match request.path.as_str() {
            "/healthz" => healthz.clone(),
            _ => setup.clone(),
        });
        let error = setup_status(server.config()).await.expect_err("not PDM");
        assert_eq!(error, SetupError::NotAPdmServer);
        assert_eq!(error.code(), "not_a_pdm_server");
    }
}

#[tokio::test]
async fn other_status_failures_keep_their_own_code() {
    let server = FakeServer::start(|request| match request.path.as_str() {
        "/healthz" => health("parametron-pdm"),
        _ => FakeResponse::json(200, json!({"state":"something_new"})),
    });
    let error = setup_status(server.config()).await.expect_err("state");
    assert_eq!(error.code(), "invalid_response");

    let server =
        FakeServer::start(|_| error_answer(500, "internal_error", serde_json::Value::Null));
    let error = setup_status(server.config()).await.expect_err("500");
    assert_eq!(error.code(), "internal_error");

    let config = PdmClientConfig::builder("http://127.0.0.1:1")
        .allow_insecure_http(true)
        .retry_policy(0, Duration::from_millis(1))
        .build()
        .expect("config");
    let error = setup_status(config).await.expect_err("no answer");
    assert_eq!(error.code(), "connect_failed");
}

#[tokio::test]
async fn verify_returns_the_three_checks() {
    let server = FakeServer::start(|_| {
        FakeResponse::json(
            200,
            json!({"checks":{"database":"ok","storage":"error","email":"not_configured"}}),
        )
    });
    let checks = verify_setup_code(server.config(), CODE.into())
        .await
        .expect("checks");
    assert_eq!(
        (checks.database, checks.storage, checks.email),
        (SetupCheck::Ok, SetupCheck::Error, SetupCheck::NotConfigured)
    );
    let requests = server.requests();
    assert_eq!(requests[0].method, "POST");
    assert_eq!(requests[0].path, "/api/v1/setup/verify");
    assert!(!requests[0].headers.contains_key("authorization"));
    assert_eq!(requests[0].body, json!({ "code": CODE }).to_string());
}

/// Every error of the contract, with what must reach the frontend.
fn contract_errors() -> Vec<(
    FakeResponse,
    &'static str,
    Option<&'static str>,
    Option<u64>,
)> {
    let none = serde_json::Value::Null;
    let mut errors = vec![
        (
            error_answer(403, "invalid_setup_code", none.clone()),
            "invalid_setup_code",
            None,
            None,
        ),
        (
            error_answer(429, "setup_code_locked", json!({"retry_after_seconds": 42})),
            "setup_code_locked",
            None,
            Some(42),
        ),
        (
            error_answer(409, "setup_already_done", none.clone()),
            "setup_already_done",
            None,
            None,
        ),
        (
            error_answer(400, "invalid_request", none),
            "invalid_request",
            None,
            None,
        ),
        // A field outside the contract is not passed on.
        (
            error_answer(400, "invalid_request", json!({ "field": CODE })),
            "invalid_request",
            None,
            None,
        ),
    ];
    for field in ["administrator.username", "administrator.email"] {
        errors.push((
            error_answer(409, "user_exists", json!({ "field": field })),
            "user_exists",
            Some(field),
            None,
        ));
    }
    for field in SETUP_FIELDS {
        errors.push((
            error_answer(400, "invalid_request", json!({ "field": field })),
            "invalid_request",
            Some(field),
            None,
        ));
    }
    errors
}

fn assert_contract_error(
    error: &SetupError,
    code: &str,
    field: Option<&str>,
    retry_after: Option<u64>,
) {
    assert_eq!(error.code(), code);
    assert_eq!(error.field(), field);
    assert_eq!(error.retry_after_seconds(), retry_after);
    assert_eq!(error.request_id(), Some("req-test-1"));
    assert_no_secret(&format!("{error} {error:?}"));
}

#[tokio::test]
async fn verify_and_complete_map_every_contract_error_and_never_repeat() {
    for (answer, code, field, retry_after) in contract_errors() {
        let server = FakeServer::start(move |_| answer.clone());
        let error = verify_setup_code(server.config(), CODE.into())
            .await
            .expect_err("verify");
        assert_contract_error(&error, code, field, retry_after);
        assert_eq!(server.requests().len(), 1);

        let store = Arc::new(InMemoryCredentialStore::new());
        let manager = AuthManager::new(server.config(), store.clone()).expect("manager");
        let error: SetupError = manager
            .complete_setup(&complete_request(None))
            .await
            .expect_err("complete")
            .into();
        assert_contract_error(&error, code, field, retry_after);
        assert_eq!(server.requests().len(), 2);
        assert!(store.is_empty());
        assert!(!manager.status().authenticated);
    }
}

#[tokio::test]
async fn requests_that_time_out_are_not_repeated() {
    let server =
        FakeServer::start(|_| FakeResponse::text(503, "busy").delayed(Duration::from_millis(300)));
    let config = PdmClientConfig::builder(&server.base_url)
        .allow_insecure_http(true)
        .request_timeout(Duration::from_millis(100))
        .retry_policy(2, Duration::from_millis(1))
        .build()
        .expect("config");
    let error = verify_setup_code(config.clone(), CODE.into())
        .await
        .expect_err("verify");
    assert_eq!(error.code(), "request_timeout");
    let manager =
        AuthManager::new(config, Arc::new(InMemoryCredentialStore::new())).expect("manager");
    let error = manager
        .complete_setup(&complete_request(None))
        .await
        .expect_err("complete");
    assert_eq!(error.code(), "request_timeout");
    tokio::time::sleep(Duration::from_millis(700)).await;
    assert_eq!(server.requests().len(), 2);
}

#[tokio::test]
async fn complete_sends_the_contract_body_and_signs_in() {
    let server = FakeServer::start(|_| session_answer());
    let store = Arc::new(InMemoryCredentialStore::new());
    let manager = AuthManager::new(server.config(), store.clone()).expect("manager");
    let status = manager
        .complete_setup(&complete_request(Some("aGVsbG8=")))
        .await
        .expect("complete");
    assert!(status.authenticated);
    assert_eq!(
        status.user.as_ref().map(|user| user.username.as_str()),
        Some("elif.kaya")
    );
    assert_no_secret(&serde_json::to_string(&status).expect("json"));

    let key = credential_store_key(manager.base_url());
    assert_eq!(store.keys(), vec![key.clone()]);
    let stored = store.load(&key).expect("load").expect("stored");
    assert!(stored.expose_secret().contains(TOKEN));
    assert!(!stored.expose_secret().contains(PASSWORD));

    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].method, "POST");
    assert_eq!(requests[0].path, "/api/v1/setup");
    assert!(!requests[0].headers.contains_key("authorization"));
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&requests[0].body).expect("body"),
        json!({
            "code": CODE,
            "company": {"name":"Acme Machinery","time_zone":"Europe/Istanbul","logo_base64":"aGVsbG8="},
            "administrator": {"username":"elif.kaya","email":"elif@acme.example","password":PASSWORD},
            "approvals": 1
        })
    );
    assert_no_secret(&format!("{:?}", complete_request(None)));
}

#[tokio::test]
async fn nothing_is_sent_when_the_credential_store_is_locked() {
    /// Like a locked Secret Service: reading finds nothing, writing fails.
    struct LockedStore;
    impl CredentialStore for LockedStore {
        fn load(&self, _key: &str) -> Result<Option<SecretString>, CredentialStoreError> {
            Ok(None)
        }
        fn save(&self, _key: &str, _value: &SecretString) -> Result<(), CredentialStoreError> {
            Err(CredentialStoreError::OperationFailed)
        }
        fn delete(&self, _key: &str) -> Result<(), CredentialStoreError> {
            Ok(())
        }
    }
    let server = FakeServer::start(|_| session_answer());
    let manager = AuthManager::new(server.config(), Arc::new(LockedStore)).expect("manager");
    let error = manager
        .complete_setup(&complete_request(None))
        .await
        .expect_err("locked");
    assert_eq!(error.code(), "credential_store_operation_failed");
    assert!(server.requests().is_empty());
}
