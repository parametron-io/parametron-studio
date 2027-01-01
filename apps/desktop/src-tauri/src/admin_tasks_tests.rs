use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::*;
use crate::tests::{session_store, start_server};

fn connection(base_url: &str) -> Value {
    json!({"baseUrl": base_url, "allowInsecureHttp": true, "requestTimeoutMs": 2000})
}

fn request<T: serde::de::DeserializeOwned>(base_url: &str, mut fields: Value) -> T {
    fields["connection"] = connection(base_url);
    serde_json::from_value(fields).expect("request")
}

const CHECK: &str = r#"{"id":"check_files","schedule":{"every":"sunday","at":"03:00","keep":null},"running":false,"last_run":{"started_at":"a","finished_at":"b","result":"ok","error":null,"summary":{"files":18204,"damaged":2}},"next_run_at":"n","unavailable":null}"#;

#[tokio::test]
async fn the_page_gets_what_the_server_says() {
    let (base_url, _handle) = start_server(|_, path| {
        let answer = if path == "/api/v1/admin/tasks" {
            format!(
                r#"{{"tasks":[{{"id":"backup","schedule":{{"every":"never","at":"02:30","keep":7}},"running":true,"last_run":{{"started_at":"a","finished_at":"b","result":"failed","error":"not_enough_space","summary":null}},"next_run_at":null,"unavailable":"no_backup_folder"}},{{"id":"recovery","schedule":null,"running":false,"last_run":null,"next_run_at":"n","unavailable":null}},{CHECK}]}}"#
            )
        } else {
            r#"{"revision":"r","settings":{"company":{"time_zone":"Europe/Istanbul"}},"has_logo":false,"text":"t"}"#.to_string()
        };
        (200, answer)
    });
    let state = AuthState::with_store(session_store(&base_url));
    let connection = serde_json::from_value(connection(&base_url)).expect("connection");
    let tasks = admin_tasks_list_impl(&state, connection)
        .await
        .expect("tasks");
    assert_eq!(
        serde_json::to_value(tasks).expect("json"),
        json!({
            "tasks": [
                {
                    "id": "backup", "schedule": {"every": "never", "at": "02:30", "keep": 7},
                    "running": true,
                    "lastRun": {
                        "startedAt": "a", "finishedAt": "b", "result": "failed",
                        "error": "not_enough_space"
                    },
                    "unavailable": "no_backup_folder"
                },
                {"id": "recovery", "running": false, "nextRunAt": "n"},
                {
                    "id": "check_files", "schedule": {"every": "sunday", "at": "03:00"},
                    "running": false,
                    "lastRun": {
                        "startedAt": "a", "finishedAt": "b", "result": "ok",
                        "files": 18204, "damaged": 2
                    },
                    "nextRunAt": "n"
                }
            ],
            "timeZone": "Europe/Istanbul"
        })
    );
}

#[tokio::test]
async fn every_change_reaches_its_request() {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&seen);
    let (base_url, _handle) = start_server(move |method, path| {
        log.lock().expect("log").push(format!("{method} {path}"));
        match path {
            "/api/v1/admin/tasks/check_files/run" => (202, "{}".to_string()),
            "/api/v1/admin/tasks/check_files/schedule" => (200, CHECK.to_string()),
            _ => (
                409,
                r#"{"error":{"code":"no_backup_folder","message":"no"}}"#.to_string(),
            ),
        }
    });
    let state = AuthState::with_store(session_store(&base_url));
    let run = |task: &str| request(&base_url, json!({"task": task}));
    admin_task_run_impl(&state, run("check_files"))
        .await
        .expect("run");
    let error = admin_task_run_impl(&state, run("backup"))
        .await
        .expect_err("no folder");
    assert_eq!(error.code, "no_backup_folder");
    let schedule = json!({"task": "check_files", "schedule": {"every": "sunday", "at": "03:00"}});
    let task = admin_task_schedule_impl(&state, request(&base_url, schedule))
        .await
        .expect("schedule");
    assert_eq!(task.schedule.expect("schedule").every, "sunday");
    assert_eq!(
        *seen.lock().expect("log"),
        [
            "POST /api/v1/admin/tasks/check_files/run",
            "POST /api/v1/admin/tasks/backup/run",
            "PUT /api/v1/admin/tasks/check_files/schedule",
        ]
    );
}
