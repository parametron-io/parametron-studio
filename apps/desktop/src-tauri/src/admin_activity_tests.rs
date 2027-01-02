use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::*;
use crate::tests::{session_store, start_server};

fn request<T: serde::de::DeserializeOwned>(base_url: &str, mut fields: Value) -> T {
    fields["connection"] =
        json!({"baseUrl": base_url, "allowInsecureHttp": true, "requestTimeoutMs": 2000});
    serde_json::from_value(fields).expect("request")
}

const PLACES: &str = r#""project":{"id":1,"slug":"gearbox","name":"Gearbox","deleted":false},"repository":{"id":7,"slug":"housing","name":"housing","deleted":true}"#;

#[tokio::test]
async fn the_pages_get_what_the_server_says() {
    let (base_url, _handle) = start_server(|_, path| {
        let answer = match path {
            "/api/v1/admin/jobs?limit=50" => format!(
                r#"{{"jobs":[{{"id":41,"status":"failed",{PLACES},"runner":{{"id":3,"name":"lab"}},"workflow_name":"w","commit_sha":"c","created_at":"a","queued_at":"q","started_at":"b","finished_at":"d","failure":{{"code":"x","message":"m"}},"can_cancel":false,"can_retry":true}}],"next_before":41,"counts":{{"queued":2,"running":1,"passed":0,"failed":1,"canceled":0}}}}"#
            ),
            "/api/v1/admin/activity?limit=50&group=projects&q=mert" => format!(
                r#"{{"events":[{{"id":9,"at":"a","action":"repo.checkin","group":"projects","actor":{{"id":2,"username":"mert"}},{PLACES},"details":{{"branch":"main"}}}},{{"id":8,"at":"a","action":"backup.created","group":"server","actor":null,"project":null,"repository":null,"details":{{}}}}],"next_before":null}}"#
            ),
            _ => {
                return (
                    404,
                    r#"{"error":{"code":"not_found","message":"no"}}"#.to_string(),
                )
            }
        };
        (200, answer)
    });
    let state = AuthState::with_store(session_store(&base_url));
    let project = json!({"id": 1, "slug": "gearbox", "name": "Gearbox", "deleted": false});
    let repository = json!({"id": 7, "slug": "housing", "name": "housing", "deleted": true});
    let jobs = admin_jobs_list_impl(&state, request(&base_url, json!({})))
        .await
        .expect("jobs");
    assert_eq!(
        serde_json::to_value(jobs).expect("json"),
        json!({
            "items": [{
                "id": 41, "status": "failed", "project": project, "repository": repository,
                "runner": {"id": 3, "name": "lab"}, "createdAt": "a", "queuedAt": "q", "startedAt": "b",
                "finishedAt": "d", "failure": {"code": "x", "message": "m"},
                "canCancel": false, "canRetry": true
            }],
            "more": true, "open": 3
        })
    );
    let filter = json!({"group": "projects", "search": "mert"});
    let events = admin_activity_list_impl(&state, request(&base_url, filter))
        .await
        .expect("activity");
    assert_eq!(
        serde_json::to_value(events).expect("json"),
        json!({
            "items": [
                {
                    "id": 9, "at": "a", "action": "repo.checkin", "group": "projects",
                    "actor": {"id": 2, "username": "mert"}, "project": project,
                    "repository": repository, "details": {"branch": "main"}
                },
                {"id": 8, "at": "a", "action": "backup.created", "group": "server", "details": {}}
            ],
            "more": false
        })
    );
}

#[tokio::test]
async fn every_part_and_change_reaches_its_request() {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&seen);
    let (base_url, _handle) = start_server(move |method, path| {
        log.lock().expect("log").push(format!("{method} {path}"));
        let refused = r#"{"error":{"code":"invalid_job_state","message":"no"}}"#;
        match path {
            "/api/v1/jobs/41/cancel" => (200, "{}".to_string()),
            _ => (409, refused.to_string()),
        }
    });
    let state = AuthState::with_store(session_store(&base_url));
    let job = || request::<AdminJobRequest>(&base_url, json!({"job": 41}));
    admin_job_cancel_impl(&state, job()).await.expect("cancel");
    let error = admin_job_retry_impl(&state, job())
        .await
        .expect_err("retry");
    assert_eq!(error.code, "invalid_job_state");
    for fields in [json!({"before": 5}), json!({"downTo": 5})] {
        admin_jobs_list_impl(&state, request(&base_url, fields))
            .await
            .expect_err("jobs");
    }
    assert_eq!(
        *seen.lock().expect("log"),
        [
            "POST /api/v1/jobs/41/cancel",
            "POST /api/v1/jobs/41/retry",
            "GET /api/v1/admin/jobs?limit=50&before=5",
            "GET /api/v1/admin/jobs?limit=200",
        ]
    );
}
