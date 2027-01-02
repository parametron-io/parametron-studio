use serde_json::{json, Value};

use super::*;
use crate::pdm::tests::{FakeResponse, FakeServer};

fn client(server: &FakeServer) -> PdmClient {
    PdmClient::with_static_token(server.config(), Some("pdp_sess_x")).expect("client")
}

fn place(name: &str) -> Value {
    json!({"id": 1, "slug": name, "name": name, "deleted": false})
}

fn job(id: i64) -> Value {
    json!({
        "id": id, "status": "queued", "project": place("gearbox"), "repository": place("housing"),
        "runner": null, "workflow_name": "build", "commit_sha": "c", "created_at": "t",
        "started_at": null, "finished_at": null, "failure": null,
        "can_cancel": true, "can_retry": false
    })
}

fn event(id: i64) -> Value {
    json!({
        "id": id, "at": "t", "action": "project.created", "group": "projects", "actor": null,
        "project": place("gearbox"), "repository": null, "details": {"slug": "gearbox"}
    })
}

/// A server with the entries `total` to 1, which answers as the contract says.
fn server_with(total: i64) -> FakeServer {
    FakeServer::start(move |request| {
        let number = |name: &str| {
            let (_, query) = request.path.split_once('?')?;
            query
                .split('&')
                .find_map(|pair| pair.strip_prefix(name)?.strip_prefix('='))
                .map(|value| value.parse::<i64>().expect("number"))
        };
        let limit = number("limit").expect("limit");
        let first = number("before").map_or(total, |before| before - 1);
        let ids: Vec<i64> = (1..=first).rev().take(limit as usize).collect();
        let next = ids.last().filter(|last| **last > 1);
        FakeResponse::json(
            200,
            if request.path.starts_with("/api/v1/admin/jobs") {
                json!({
                    "jobs": ids.iter().map(|id| job(*id)).collect::<Vec<_>>(), "next_before": next,
                    "counts": {"queued": 2, "running": 1, "passed": 9, "failed": 0, "canceled": 0}
                })
            } else {
                json!({
                    "events": ids.iter().map(|id| event(*id)).collect::<Vec<_>>(),
                    "next_before": next
                })
            },
        )
    })
}

fn paths(server: &FakeServer) -> Vec<String> {
    server
        .requests()
        .iter()
        .map(|request| request.path.clone())
        .collect()
}

#[tokio::test]
async fn jobs_come_in_parts() {
    let server = server_with(500);
    let client = client(&server);
    let ids = |entries: &Entries<AdminJob>| (entries.items[0].id, entries.items.len());

    let (newest, counts) = admin_jobs(&client, Part::Newest).await.expect("newest");
    assert_eq!((ids(&newest), newest.more), ((500, 50), true));
    assert_eq!((counts.queued, counts.running), (2, 1));
    let (older, _) = admin_jobs(&client, Part::Before(451)).await.expect("older");
    assert_eq!((ids(&older), older.more), ((450, 50), true));
    // Everything down to 250 needs two requests, and the rest of the second is left out.
    let (again, _) = admin_jobs(&client, Part::DownTo(250)).await.expect("again");
    assert_eq!((ids(&again), again.more), ((500, 251), true));
    // The last one that is shown ends a page.
    let (again, _) = admin_jobs(&client, Part::DownTo(301)).await.expect("again");
    assert_eq!((ids(&again), again.more), ((500, 200), true));
    assert_eq!(
        paths(&server),
        [
            "/api/v1/admin/jobs?limit=50",
            "/api/v1/admin/jobs?limit=50&before=451",
            "/api/v1/admin/jobs?limit=200",
            "/api/v1/admin/jobs?limit=200&before=301",
            "/api/v1/admin/jobs?limit=200",
        ]
    );
}

#[tokio::test]
async fn the_end_of_a_list_is_known() {
    let server = server_with(20);
    let client = client(&server);
    // This is an older server, which does not say since when a job waits.
    for part in [Part::Newest, Part::DownTo(1)] {
        let (jobs, _) = admin_jobs(&client, part).await.expect("jobs");
        assert_eq!((jobs.items.len(), jobs.more), (20, false), "{part:?}");
        assert_eq!(jobs.items[0].queued_at, None);
    }
    let empty = server_with(0);
    let (jobs, _) = admin_jobs(&self::client(&empty), Part::Newest)
        .await
        .expect("jobs");
    assert_eq!((jobs.items.len(), jobs.more), (0, false));
}

#[tokio::test]
async fn activity_is_filtered_by_the_server() {
    let server = server_with(3);
    let client = client(&server);
    let filter = ActivityFilter {
        group: "projects".to_string(),
        search: "mert & co".to_string(),
    };
    let events = admin_activity(&client, Part::Before(3), &filter)
        .await
        .expect("events");
    assert_eq!(events.items.len(), 2);
    assert_eq!(events.items[0].details, json!({"slug": "gearbox"}));
    admin_activity(&client, Part::DownTo(2), &ActivityFilter::default())
        .await
        .expect("events");
    assert_eq!(
        paths(&server),
        [
            "/api/v1/admin/activity?limit=50&before=3&group=projects&q=mert+%26+co",
            "/api/v1/admin/activity?limit=200",
        ]
    );
}

#[tokio::test]
async fn a_job_is_cancelled_and_tried_again() {
    let server = FakeServer::start(|_| FakeResponse::json(200, json!({"id": 41})));
    let client = client(&server);
    cancel_job(&client, 41).await.expect("cancel");
    retry_job(&client, 41).await.expect("retry");
    assert_eq!(
        paths(&server),
        ["/api/v1/jobs/41/cancel", "/api/v1/jobs/41/retry"]
    );
    assert!(server
        .requests()
        .iter()
        .all(|request| request.method == "POST"));
}

#[tokio::test]
async fn refusals_keep_their_code_and_changes_are_sent_once() {
    for (status, code) in [
        (400, "invalid_request"),
        (403, "forbidden"),
        (404, "not_found"),
        (409, "invalid_job_state"),
        (409, "repository_archived"),
        (500, "storage_failed"),
    ] {
        let server = FakeServer::start(move |_| {
            FakeResponse::json(status, json!({"error": {"code": code, "message": "no"}}))
        });
        let client = client(&server);
        let error = cancel_job(&client, 1).await.expect_err("cancel");
        assert_eq!(error.code(), code);
        let error = retry_job(&client, 1).await.expect_err("retry");
        assert_eq!(error.code(), code);
        assert_eq!(server.requests().len(), 2, "{code}");
        let error = admin_jobs(&client, Part::Newest).await.expect_err("jobs");
        assert_eq!(error.code(), code);
        let error = admin_activity(&client, Part::Newest, &ActivityFilter::default())
            .await
            .expect_err("activity");
        assert_eq!(error.code(), code);
    }
}

#[tokio::test]
async fn an_old_server_is_named() {
    let server = FakeServer::start(|_| FakeResponse::text(404, "404 page not found"));
    let client = client(&server);
    let jobs = admin_jobs(&client, Part::Newest).await.expect_err("jobs");
    let activity = admin_activity(&client, Part::Newest, &ActivityFilter::default())
        .await
        .expect_err("activity");
    for error in [jobs, activity] {
        assert_eq!(error, AdminServerError::ServerTooOld);
    }
}
