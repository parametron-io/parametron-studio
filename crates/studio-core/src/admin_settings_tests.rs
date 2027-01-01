use serde_json::json;

use super::*;
use crate::pdm::tests::{FakeResponse, FakeServer};

fn client(server: &FakeServer) -> PdmClient {
    PdmClient::with_static_token(server.config(), Some("pdp_sess_x")).expect("client")
}

/// With a key that Studio does not know.
fn values() -> Value {
    json!({
        "version": 1, "company": null,
        "defaults": {"project": {"approvals": 1, "storage_limit_gb": null, "later": [1, "x"]}},
        "tasks": {"backup": {"every": "day"}}
    })
}

fn answer(revision: Value) -> Value {
    json!({"revision": revision, "settings": values(), "has_logo": true, "text": "version: 1\n"})
}

fn body(text: &str) -> Value {
    serde_json::from_str(text).expect("body")
}

#[tokio::test]
async fn every_request_sends_what_the_contract_says() {
    let server = FakeServer::start(|request| {
        FakeResponse::json(
            200,
            answer(if request.method == "GET" {
                Value::Null
            } else {
                json!("b2")
            }),
        )
    });
    let client = client(&server);

    let first = server_settings(&client).await.expect("get");
    assert_eq!(first.revision, None);
    assert_eq!(first.settings, values());
    assert!(first.has_logo);
    assert_eq!(first.text, "version: 1\n");

    let saved = save_settings(&client, None, values()).await.expect("save");
    assert_eq!(saved.revision.as_deref(), Some("b2"));
    save_logo(&client, saved.revision, "iVBORw0=".to_string())
        .await
        .expect("logo");
    remove_logo(&client, Some("b2")).await.expect("remove");
    remove_logo(&client, None).await.expect("remove");

    let requests = server.requests();
    let lines: Vec<String> = requests
        .iter()
        .map(|request| format!("{} {}", request.method, request.path))
        .collect();
    assert_eq!(
        lines,
        [
            "GET /api/v1/admin/settings",
            "PUT /api/v1/admin/settings",
            "PUT /api/v1/admin/settings/logo",
            "DELETE /api/v1/admin/settings/logo?revision=b2",
            "DELETE /api/v1/admin/settings/logo",
        ]
    );
    assert_eq!(
        body(&requests[1].body),
        json!({"revision": null, "settings": values()})
    );
    assert_eq!(
        body(&requests[2].body),
        json!({"revision": "b2", "logo_base64": "iVBORw0="})
    );
}

#[tokio::test]
async fn refusals_keep_their_code_and_are_not_repeated() {
    for (status, code) in [
        (409, "settings_changed"),
        (409, "settings_busy"),
        (400, "invalid_settings"),
        (403, "forbidden"),
        (500, "storage_failed"),
    ] {
        let server = FakeServer::start(move |_| {
            FakeResponse::json(
                status,
                json!({"error": {"code": code, "message": "no", "details": {"field": "company.name"}}}),
            )
        });
        let client = client(&server);
        let error = save_settings(&client, None, values())
            .await
            .expect_err("refused");
        assert_eq!(error.code(), code);
        let error = save_logo(&client, None, String::new())
            .await
            .expect_err("refused");
        assert_eq!(error.code(), code);
        let error = remove_logo(&client, None).await.expect_err("refused");
        assert_eq!(error.code(), code);
        assert_eq!(server.requests().len(), 3);
    }
}

#[tokio::test]
async fn a_server_without_the_requests_is_too_old() {
    let server = FakeServer::start(|_| FakeResponse::text(404, "404 page not found"));
    let error = server_settings(&client(&server))
        .await
        .expect_err("too old");
    assert_eq!(error.code(), "server_too_old");
}

#[tokio::test]
async fn the_name_comes_from_the_newest_change_of_the_settings() {
    let event = |action: &str, actor: Value| {
        json!({
            "id": 1, "at": "t", "action": action, "group": "server", "actor": actor,
            "project": null, "repository": null, "details": {}
        })
    };
    let elif = json!({"id": 1, "username": "elif.kaya"});
    for (events, name) in [
        (
            json!([
                event("backup.created", Value::Null),
                event("server.logo_updated", elif),
                event(
                    "server.settings_updated",
                    json!({"id": 2, "username": "mert"})
                ),
            ]),
            Some((1, "elif.kaya".to_string())),
        ),
        (json!([event("server.settings_updated", Value::Null)]), None),
        (json!([]), None),
    ] {
        let server = FakeServer::start(move |_| {
            FakeResponse::json(200, json!({"events": events, "next_before": null}))
        });
        let actor = last_changed_by(&client(&server)).await;
        assert_eq!(actor.map(|actor| (actor.id, actor.username)), name);
        assert_eq!(
            server.requests()[0].path,
            "/api/v1/admin/activity?group=server&limit=50"
        );
    }
    let server = FakeServer::start(|_| FakeResponse::text(404, "404 page not found"));
    assert_eq!(last_changed_by(&client(&server)).await, None);
}
