use serde_json::json;

use super::*;
use crate::tests::{session_store, start_server};

const ANSWER: &str = r#"{"revision":"a1","settings":{"version":1,"company":null,"tasks":{"later":null}},"has_logo":false,"text":"version: 1\n"}"#;

fn connection(base_url: String) -> AuthConnectionRequest {
    AuthConnectionRequest {
        base_url,
        allow_insecure_http: true,
        request_timeout_ms: Some(2000),
    }
}

#[tokio::test]
async fn commands_map_the_contract() {
    let (base_url, _handle) = start_server(|method, path| {
        match (method, path) {
        ("GET" | "PUT", "/api/v1/admin/settings")
        | ("PUT", "/api/v1/admin/settings/logo")
        | ("DELETE", "/api/v1/admin/settings/logo?revision=a1") => (200, ANSWER.to_string()),
        ("GET", "/api/v1/admin/activity?group=server&limit=50") => (
            200,
            r#"{"events":[{"id":9,"at":"t","action":"server.settings_updated","group":"server","actor":{"id":1,"username":"elif.kaya"},"project":null,"repository":null,"details":{}}],"next_before":null}"#.to_string(),
        ),
        _ => (404, r#"{"error":{"code":"not_found","message":"no"}}"#.to_string()),
    }
    });
    let state = AuthState::with_store(session_store(&base_url));
    let connection = connection(base_url);
    let expected = json!({
        "revision": "a1", "hasLogo": false, "text": "version: 1\n",
        "settings": {"version": 1, "company": null, "tasks": {"later": null}}
    });
    let got = admin_settings_get_impl(&state, connection.clone())
        .await
        .expect("get");
    assert_eq!(serde_json::to_value(&got).expect("json"), expected);
    let saved = admin_settings_save_impl(
        &state,
        AdminSettingsSaveRequest {
            connection: connection.clone(),
            revision: got.revision,
            settings: got.settings,
        },
    )
    .await
    .expect("save");
    assert_eq!(serde_json::to_value(saved).expect("json"), expected);
    for logo_base64 in [Some("iVBORw0=".to_string()), None] {
        let answer = admin_settings_logo_impl(
            &state,
            AdminSettingsLogoRequest {
                connection: connection.clone(),
                revision: Some("a1".to_string()),
                logo_base64,
            },
        )
        .await
        .expect("logo");
        assert_eq!(serde_json::to_value(answer).expect("json"), expected);
    }
    let by = admin_settings_changed_by_impl(&state, connection)
        .await
        .expect("name");
    assert_eq!(
        serde_json::to_value(by).expect("json"),
        json!({"user": {"id": 1, "username": "elif.kaya"}})
    );
}

#[tokio::test]
async fn errors_name_the_setting_and_nothing_else() {
    let (base_url, _handle) = start_server(|_, _| {
        (
            400,
            r#"{"error":{"code":"invalid_settings","message":"must be a valid branch name","details":{"field":"defaults.repository.main_branch","reason":"must be a valid branch name","path":"/data"}}}"#.to_string(),
        )
    });
    let state = AuthState::with_store(session_store(&base_url));
    let error = admin_settings_save_impl(
        &state,
        AdminSettingsSaveRequest {
            connection: connection(base_url),
            revision: None,
            settings: json!({}),
        },
    )
    .await
    .expect_err("refused");
    assert_eq!(error.code, "invalid_settings");
    assert_eq!(
        error.details,
        Some(json!({"field": "defaults.repository.main_branch"}))
    );
}
