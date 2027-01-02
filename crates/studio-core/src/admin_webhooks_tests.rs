use serde_json::{json, Value};

use super::*;
use crate::pdm::tests::{FakeResponse, FakeServer};

const ADDRESS: &str = "https://chat.acme.example/hooks/k3y";

fn client(server: &FakeServer) -> PdmClient {
    PdmClient::with_static_token(server.config(), Some("pdp_sess_x")).expect("client")
}

fn webhook() -> Value {
    json!({
        "id": 4, "name": "Team chat", "url": ADDRESS, "events": ["pr.merged", "pr.opened"],
        "enabled": true, "has_secret": true,
        "last_delivery": {"at": "a", "status": "waiting", "error": "webhook returned status 500"}
    })
}

fn create() -> CreateAdminWebhookRequest {
    CreateAdminWebhookRequest {
        name: "Team chat".to_string(),
        url: ADDRESS.into(),
        events: vec!["pr.opened".to_string()],
        secret: None,
    }
}

#[tokio::test]
async fn every_request_sends_only_what_it_should() {
    let server = FakeServer::start(|request| match request.method.as_str() {
        "GET" => FakeResponse::json(200, json!({"webhooks": [webhook()]})),
        "POST" => FakeResponse::json(201, webhook()),
        _ => FakeResponse::json(200, webhook()),
    });
    let client = client(&server);
    let list = admin_webhooks(&client).await.expect("list");
    assert_eq!(list[0].url.expose_secret(), ADDRESS);
    assert!(list[0].has_secret);
    create_webhook(&client, &create()).await.expect("create");
    let secret = CreateAdminWebhookRequest {
        secret: Some("s3cret".into()),
        ..create()
    };
    create_webhook(&client, &secret).await.expect("create");
    let changes = [
        UpdateAdminWebhookRequest {
            enabled: Some(false),
            ..Default::default()
        },
        UpdateAdminWebhookRequest {
            name: Some("Chat".to_string()),
            secret: Some(Some("new".into())),
            ..Default::default()
        },
        UpdateAdminWebhookRequest {
            url: Some("https://b.example".into()),
            events: Some(vec!["job.failed".to_string()]),
            secret: Some(None),
            ..Default::default()
        },
    ];
    for change in &changes {
        update_webhook(&client, 4, change).await.expect("update");
    }
    delete_webhook(&client, 4).await.expect("delete");

    let requests: Vec<(String, Value)> = server
        .requests()
        .iter()
        .map(|request| {
            (
                format!("{} {}", request.method, request.path),
                serde_json::from_str(&request.body).unwrap_or(Value::Null),
            )
        })
        .collect();
    let path = |method: &str| format!("{method} /api/v1/admin/webhooks");
    let one = |method: &str| format!("{method} /api/v1/admin/webhooks/4");
    let new = json!({"name": "Team chat", "url": ADDRESS, "events": ["pr.opened"]});
    let mut with_secret = new.clone();
    with_secret["secret"] = json!("s3cret");
    assert_eq!(
        requests,
        [
            (path("GET"), Value::Null),
            (path("POST"), new),
            (path("POST"), with_secret),
            (one("PATCH"), json!({"enabled": false})),
            (one("PATCH"), json!({"name": "Chat", "secret": "new"})),
            (
                one("PATCH"),
                json!({"url": "https://b.example", "events": ["job.failed"], "secret": null})
            ),
            (one("DELETE"), Value::Null),
        ]
    );
}

#[tokio::test]
async fn a_test_says_what_went_wrong_like_the_list_does() {
    for (answer, expected) in [
        (json!({"ok": true}), None),
        (
            json!({"ok": false, "error": {
                "code": "webhook_delivery_failed", "message": "webhook returned status 404"
            }}),
            Some("webhook returned status 404"),
        ),
        (
            json!({"ok": false, "error": {
                "code": "webhook_timeout", "message": "webhook request timed out"
            }}),
            Some("webhook_timeout: webhook request timed out"),
        ),
        (json!({"ok": false}), Some("")),
    ] {
        let server = FakeServer::start(move |_| FakeResponse::json(200, answer.clone()));
        let result = test_webhook(&client(&server), 4).await.expect("test");
        assert_eq!(result.as_deref(), expected);
        let request = &server.requests()[0];
        assert_eq!(request.method, "POST");
        assert_eq!(request.path, "/api/v1/admin/webhooks/4/test");
    }
}

#[tokio::test]
async fn refusals_keep_their_code_and_an_old_server_is_named() {
    for (status, code) in [
        (400, "invalid_request"),
        (400, "invalid_webhook_endpoint"),
        (400, "invalid_events"),
        (403, "forbidden"),
        (404, "not_found"),
        (409, "webhook_disabled"),
    ] {
        let server = FakeServer::start(move |_| {
            FakeResponse::json(status, json!({"error": {"code": code, "message": "no"}}))
        });
        let client = client(&server);
        let change = UpdateAdminWebhookRequest::default();
        for error in [
            admin_webhooks(&client).await.expect_err("list"),
            create_webhook(&client, &create()).await.expect_err("new"),
            update_webhook(&client, 4, &change).await.expect_err("save"),
            delete_webhook(&client, 4).await.expect_err("delete"),
            test_webhook(&client, 4).await.expect_err("test"),
        ] {
            assert_eq!(error.code(), code);
        }
    }
    let old = FakeServer::start(|_| FakeResponse::text(404, "404 page not found"));
    let error = admin_webhooks(&client(&old)).await.expect_err("too old");
    assert_eq!(error, AdminServerError::ServerTooOld);
}

#[test]
fn address_and_secret_stay_out_of_debug_output() {
    let stored: AdminWebhook = serde_json::from_value(webhook()).expect("webhook");
    let new = CreateAdminWebhookRequest {
        secret: Some("s3cret".into()),
        ..create()
    };
    let change = UpdateAdminWebhookRequest {
        url: Some(ADDRESS.into()),
        secret: Some(Some("s3cret".into())),
        ..Default::default()
    };
    let shown = format!("{stored:?} {new:?} {change:?}");
    assert!(
        !shown.contains("k3y") && !shown.contains("s3cret"),
        "{shown}"
    );
}
