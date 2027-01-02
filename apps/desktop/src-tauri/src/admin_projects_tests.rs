use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::*;
use crate::tests::{session_store, start_server};

fn request<T: serde::de::DeserializeOwned>(base_url: &str, mut fields: Value) -> T {
    fields["connection"] =
        json!({"baseUrl": base_url, "allowInsecureHttp": true, "requestTimeoutMs": 2000});
    serde_json::from_value(fields).expect("request")
}

const PROJECT: &str = r#"{"id":1,"slug":"gearbox","name":"Gearbox","owner":{"id":2,"username":"selin.oz","disabled":false},"visibility":"internal","archived":false,"repositories":1,"max_repositories":null,"storage_used_bytes":5,"storage_limit_bytes":20,"last_change_at":"l","blocked_repositories":1"#;

#[tokio::test]
async fn the_pages_get_what_the_server_says() {
    let (base_url, _handle) = start_server(|method, path| {
        let answer = match (method, path) {
            ("GET", "/api/v1/admin/projects?limit=200&offset=0") => {
                format!(r#"{{"projects":[{PROJECT}}}],"total":1}}"#)
            }
            ("GET", "/api/v1/admin/projects/gearbox") => format!(
                r#"{PROJECT},"approvals":1,"ask_again":false,"repository_list":[{{"id":7,"slug":"housing","name":"housing","size_bytes":9,"visibility":"private","visibility_follows_project":false,"max_file_bytes":null,"delete_merged_branch":true,"archived":false,"last_change_at":null,"checked_out":[{{"user_id":3,"user":"mert.demir","since":"s","disabled":true}}]}}]}}"#
            ),
            ("GET", "/api/v1/projects/gearbox") => {
                r#"{"id":1,"slug":"gearbox","name":"Gearbox","configRepoId":70}"#.to_string()
            }
            ("GET", "/api/v1/repos/70/pull-requests?state=open") => {
                r#"{"work_items":[{"id":1,"repo_id":70,"number":4,"title":"t","source_branch":"approval-settings"}]}"#
                    .to_string()
            }
            _ => return (404, r#"{"error":{"code":"not_found","message":"no"}}"#.to_string()),
        };
        (200, answer)
    });
    let state = AuthState::with_store(session_store(&base_url));
    let project = json!({
        "id": 1, "slug": "gearbox", "name": "Gearbox",
        "owner": {"id": 2, "username": "selin.oz"}, "visibility": "internal", "archived": false,
        "repositories": 1, "storageUsedBytes": 5, "storageLimitBytes": 20, "lastChangeAt": "l",
        "blockedRepositories": 1
    });
    let page: AdminProjectRequest = request(&base_url, json!({"project": "gearbox"}));
    let list = admin_projects_list_impl(&state, page.connection.clone())
        .await
        .expect("list");
    assert_eq!(
        serde_json::to_value(list).expect("json"),
        json!({"projects": [project]})
    );
    let detail = admin_project_get_impl(&state, page).await.expect("detail");
    assert_eq!(
        serde_json::to_value(detail).expect("json"),
        json!({
            "project": project, "approvals": 1, "askAgain": false, "approvalsPullRequest": 4,
            "repositories": [{
                "id": 7, "slug": "housing", "name": "housing", "sizeBytes": 9,
                "visibility": "private", "visibilityFollowsProject": false,
                "deleteMergedBranch": true, "archived": false,
                "checkedOut": [
                    {"userId": 3, "username": "mert.demir", "since": "s", "disabled": true}
                ]
            }]
        })
    );
}

#[tokio::test]
async fn every_change_reaches_its_request() {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&seen);
    let (base_url, _handle) = start_server(move |method, path| {
        log.lock().expect("log").push(format!("{method} {path}"));
        let answer = match (method, path) {
            ("PATCH", "/api/v1/admin/projects/gearbox") => {
                format!(r#"{PROJECT},"approvals":1,"ask_again":false,"repository_list":[]}}"#)
            }
            ("GET", _) => r#"{"team":"managers","needed":1,"ask_again":true}"#.to_string(),
            ("PUT", _) => r#"{"number":4}"#.to_string(),
            ("DELETE", _) => {
                r#"{"project_id":1,"slug":"gearbox","name":"g","deleted_at":"d"}"#.to_string()
            }
            (_, path) if path.ends_with("/release") => r#"{"released":true}"#.to_string(),
            (_, path) if path.contains("/repos/") => {
                r#"{"id":7,"projectId":1,"slug":"housing"}"#.to_string()
            }
            _ => r#"{"id":1,"slug":"gearbox","name":"Gearbox"}"#.to_string(),
        };
        (200, answer)
    });
    let state = AuthState::with_store(session_store(&base_url));
    let made = admin_project_create_impl(
        &state,
        request(
            &base_url,
            json!({"slug": "gearbox", "name": "Gearbox", "ownerId": 3}),
        ),
    )
    .await
    .expect("create");
    assert_eq!(made.slug, "gearbox");
    admin_project_update_impl(
        &state,
        request(&base_url, json!({"project": "gearbox", "name": "Gear"})),
    )
    .await
    .expect("update");
    let change = admin_project_approvals_impl(
        &state,
        request(
            &base_url,
            json!({"project": "gearbox", "approvals": 2, "askAgain": true}),
        ),
    )
    .await
    .expect("approvals");
    assert_eq!(change.pull_request, 4);
    for fields in [
        json!({"project": "gearbox", "archived": true}),
        json!({"project": "gearbox", "repository": "housing", "archived": false}),
    ] {
        admin_project_archive_impl(&state, request(&base_url, fields))
            .await
            .expect("archive");
    }
    admin_repository_update_impl(
        &state,
        request(
            &base_url,
            json!({"project": "gearbox", "repository": "housing", "visibility": "project"}),
        ),
    )
    .await
    .expect("repository");
    admin_repository_release_impl(
        &state,
        request(
            &base_url,
            json!({"project": "gearbox", "repository": "housing", "userId": 3}),
        ),
    )
    .await
    .expect("release");
    admin_project_delete_impl(&state, request(&base_url, json!({"project": "gearbox"})))
        .await
        .expect("delete");
    assert_eq!(
        *seen.lock().expect("log"),
        [
            "POST /api/v1/projects",
            "PATCH /api/v1/admin/projects/gearbox",
            "GET /api/v1/projects/gearbox/settings/approval",
            "PUT /api/v1/projects/gearbox/settings/approval",
            "POST /api/v1/projects/gearbox/archive",
            "POST /api/v1/projects/gearbox/repos/housing/unarchive",
            "PATCH /api/v1/projects/gearbox/repos/housing",
            "POST /api/v1/admin/projects/gearbox/repositories/housing/release",
            "DELETE /api/v1/projects/gearbox",
        ]
    );
}

#[test]
fn no_limit_is_not_the_same_as_no_change() {
    let some: AdminProjectUpdateRequest = request(
        "http://x",
        json!({"project": "gearbox", "storageLimitBytes": null}),
    );
    assert_eq!(some.storage_limit_bytes, Some(None));
    assert_eq!(some.max_repositories, None);
    let other: AdminRepositoryUpdateRequest = request(
        "http://x",
        json!({"project": "gearbox", "repository": "housing", "maxFileBytes": 5}),
    );
    assert_eq!(other.max_file_bytes, Some(Some(5)));
}

#[tokio::test]
async fn only_the_repositories_in_the_way_are_passed_on() {
    for (code, details) in [
        (
            "visibility_exceeds_project",
            Some(json!({"repositories": ["housing"]})),
        ),
        ("project_has_active_locks", None),
    ] {
        let (base_url, _handle) = start_server(move |_, _| {
            (
                409,
                format!(
                    r#"{{"error":{{"code":"{code}","message":"no","details":{{"repositories":["housing"],"path":"/data"}}}}}}"#
                ),
            )
        });
        let state = AuthState::with_store(session_store(&base_url));
        let error = admin_project_update_impl(
            &state,
            request(
                &base_url,
                json!({"project": "gearbox", "visibility": "private"}),
            ),
        )
        .await
        .expect_err("refused");
        assert_eq!(error.code, code);
        assert_eq!(error.details, details);
    }
}
