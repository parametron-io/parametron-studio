use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::*;
use crate::tests::{session_store, start_server};

const WEBHOOK: &str = r#"{"id":4,"name":"Team chat","url":"https://chat.acme.example/k3y","events":["pr.opened"],"enabled":true,"has_secret":true,"last_delivery":{"at":"a","status":"failed","error":"interrupted"}}"#;

fn request<T: serde::de::DeserializeOwned>(base_url: &str, mut fields: Value) -> T {
    fields["connection"] =
        json!({"baseUrl": base_url, "allowInsecureHttp": true, "requestTimeoutMs": 2000});
    serde_json::from_value(fields).expect("request")
}

#[tokio::test]
async fn every_command_reaches_its_request() {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&seen);
    let (base_url, _handle) = start_server(move |method, path| {
        log.lock().expect("log").push(format!("{method} {path}"));
        match (method, path) {
            ("GET", _) => (200, format!(r#"{{"webhooks":[{WEBHOOK}]}}"#)),
            (_, "/api/v1/admin/webhooks/4/test") => (
                200,
                r#"{"ok":false,"error":{"code":"webhook_timeout","message":"late"}}"#.to_string(),
            ),
            _ => (200, WEBHOOK.to_string()),
        }
    });
    let state = AuthState::with_store(session_store(&base_url));
    let connection = serde_json::from_value(
        json!({"baseUrl": base_url, "allowInsecureHttp": true, "requestTimeoutMs": 2000}),
    )
    .expect("connection");
    let shown = json!({
        "id": 4, "name": "Team chat", "url": "https://chat.acme.example/k3y",
        "events": ["pr.opened"], "enabled": true, "hasSecret": true,
        "lastDelivery": {"at": "a", "status": "failed", "error": "interrupted"}
    });
    let list = admin_webhooks_list_impl(&state, connection)
        .await
        .expect("list");
    assert_eq!(serde_json::to_value(list).expect("json"), json!([shown]));
    let new = json!({"name": "a", "url": "https://a.example", "events": ["pr.opened"]});
    admin_webhook_create_impl(&state, request(&base_url, new))
        .await
        .expect("create");
    let change = json!({"webhookId": 4, "enabled": false});
    admin_webhook_update_impl(&state, request(&base_url, change))
        .await
        .expect("update");
    let result = admin_webhook_test_impl(&state, request(&base_url, json!({"webhookId": 4})))
        .await
        .expect("test");
    assert_eq!(result.error.as_deref(), Some("webhook_timeout: late"));
    admin_webhook_delete_impl(&state, request(&base_url, json!({"webhookId": 4})))
        .await
        .expect("delete");
    assert_eq!(
        *seen.lock().expect("log"),
        [
            "GET /api/v1/admin/webhooks",
            "POST /api/v1/admin/webhooks",
            "PATCH /api/v1/admin/webhooks/4",
            "POST /api/v1/admin/webhooks/4/test",
            "DELETE /api/v1/admin/webhooks/4",
        ]
    );
}

#[tokio::test]
async fn a_refusal_names_the_field_and_nothing_else() {
    let (base_url, _handle) = start_server(|_, _| {
        (
            400,
            r#"{"error":{"code":"invalid_webhook_endpoint","message":"no","details":{"failure_code":"webhook_target_denied","url":"https://a.example/k3y"}}}"#.to_string(),
        )
    });
    let state = AuthState::with_store(session_store(&base_url));
    let change = json!({"webhookId": 4, "url": "https://a.example/k3y"});
    let error = admin_webhook_update_impl(&state, request(&base_url, change))
        .await
        .expect_err("refused");
    assert_eq!(
        error.details,
        Some(json!({"failure_code": "webhook_target_denied"}))
    );
}

#[test]
fn address_and_secret_stay_out_of_debug_output() {
    let fields = json!({
        "webhookId": 4, "name": "a", "url": "https://a.example/k3y", "events": [],
        "secret": "s3cret"
    });
    let create: AdminWebhookCreateRequest = request("https://pdm.example", fields.clone());
    let update: AdminWebhookUpdateRequest = request("https://pdm.example", fields);
    let webhook = map_webhook(serde_json::from_str(WEBHOOK).expect("webhook"));
    let shown = format!("{create:?} {update:?} {webhook:?}");
    assert!(
        !shown.contains("k3y") && !shown.contains("s3cret"),
        "{shown}"
    );
}
