use serde_json::{json, Value};

use super::*;
use crate::pdm::tests::{FakeResponse, FakeServer};

fn client(server: &FakeServer) -> PdmClient {
    PdmClient::with_static_token(server.config(), Some("pdp_sess_x")).expect("client")
}

fn backup() -> Value {
    json!({
        "id": "backup", "schedule": {"every": "day", "at": "02:30", "keep": 7},
        "running": true,
        "last_run": {
            "started_at": "a", "finished_at": "b", "result": "ok", "error": null,
            "summary": {"size_bytes": 36_507_222_016_i64, "kept": 7}
        },
        "next_run_at": "n", "unavailable": null
    })
}

fn server_with(company: Value) -> FakeServer {
    FakeServer::start(move |request| match request.path.as_str() {
        "/api/v1/admin/tasks" => FakeResponse::json(
            200,
            json!({"tasks": [
                backup(),
                {
                    "id": "recovery", "schedule": null, "running": false, "last_run": null,
                    "next_run_at": null, "unavailable": null
                }
            ]}),
        ),
        _ => FakeResponse::json(
            200,
            json!({
                "revision": null, "settings": {"company": company}, "has_logo": false, "text": ""
            }),
        ),
    })
}

#[tokio::test]
async fn the_tasks_come_with_the_clock_that_they_follow() {
    let server = server_with(json!({"name": "Acme", "time_zone": "Europe/Istanbul"}));
    let tasks = admin_tasks(&client(&server)).await.expect("tasks");
    assert_eq!(tasks.time_zone, "Europe/Istanbul");
    assert_eq!(tasks.tasks.len(), 2);
    let run = tasks.tasks[0].last_run.clone().expect("run");
    let summary = run.summary.expect("summary");
    assert_eq!(summary.size_bytes, Some(36_507_222_016));
    assert_eq!(summary.files, None);
    assert!(tasks.tasks[1].schedule.is_none());

    for company in [Value::Null, json!({"time_zone": ""})] {
        let tasks = admin_tasks(&client(&server_with(company)))
            .await
            .expect("tasks");
        assert_eq!(tasks.time_zone, "UTC");
    }
}

#[tokio::test]
async fn a_task_is_run_and_gets_a_schedule() {
    let server = FakeServer::start(|request| {
        if request.method == "PUT" {
            FakeResponse::json(200, backup())
        } else {
            FakeResponse::json(202, json!({}))
        }
    });
    let client = client(&server);
    run_task(&client, "backup").await.expect("run");
    let schedule = |keep| SaveTaskScheduleRequest {
        every: "day".to_string(),
        at: "02:30".to_string(),
        keep,
    };
    let task = save_schedule(&client, "backup", &schedule(Some(7)))
        .await
        .expect("schedule");
    assert_eq!(task.id, "backup");
    save_schedule(&client, "check_files", &schedule(None))
        .await
        .expect("schedule");

    let requests = server.requests();
    let paths: Vec<_> = requests
        .iter()
        .map(|request| format!("{} {}", request.method, request.path))
        .collect();
    assert_eq!(
        paths,
        [
            "POST /api/v1/admin/tasks/backup/run",
            "PUT /api/v1/admin/tasks/backup/schedule",
            "PUT /api/v1/admin/tasks/check_files/schedule",
        ]
    );
    let body =
        |index: usize| -> Value { serde_json::from_str(&requests[index].body).expect("json") };
    assert_eq!(body(1), json!({"every": "day", "at": "02:30", "keep": 7}));
    // The server refuses "keep" for the others.
    assert_eq!(body(2), json!({"every": "day", "at": "02:30"}));
}

#[tokio::test]
async fn refusals_keep_their_code() {
    for (status, code) in [
        (400, "invalid_request"),
        (403, "forbidden"),
        (404, "not_found"),
        (409, "task_running"),
        (409, "no_backup_folder"),
        (409, "task_fixed"),
        (409, "settings_busy"),
    ] {
        let server = FakeServer::start(move |_| {
            FakeResponse::json(status, json!({"error": {"code": code, "message": "no"}}))
        });
        let client = client(&server);
        let schedule = SaveTaskScheduleRequest {
            every: "never".to_string(),
            at: "02:30".to_string(),
            keep: None,
        };
        let errors = [
            admin_tasks(&client).await.expect_err("tasks"),
            run_task(&client, "backup").await.expect_err("run"),
            save_schedule(&client, "backup", &schedule)
                .await
                .expect_err("schedule"),
        ];
        for error in errors {
            assert_eq!(error.code(), code);
        }
    }
}

#[tokio::test]
async fn a_server_without_tasks_is_too_old() {
    let server = FakeServer::start(|request| {
        if request.path == "/api/v1/admin/settings" {
            FakeResponse::json(
                200,
                json!({"revision": null, "settings": {}, "has_logo": false, "text": ""}),
            )
        } else {
            FakeResponse::text(404, "404 page not found")
        }
    });
    let error = admin_tasks(&client(&server)).await.expect_err("too old");
    assert_eq!(error, AdminServerError::ServerTooOld);
}
