use serde_json::{json, Value};

use super::*;
use crate::error::TransportErrorKind;
use crate::pdm::tests::{FakeResponse, FakeServer, RecordedRequest};

const KEY: &str = "join-k7qf2-m9xr4-tz3hw-8bncp";
const IMAGE: &str = "ghcr.io/parametron-io/parametron-runner:0.2.0";

fn runner(id: i64, phase: &str) -> Value {
    json!({
        "id": id, "name": format!("runner-{id}"), "os": "", "engine_version": "",
        "adapters": [], "license_slots": 0, "status": "offline", "phase": phase,
        "joined_at": null, "join_expires_at": "2026-12-31T13:00:00Z", "version": "",
        "cad_version": "", "check": null, "project": null, "current_job": null,
        "created_at": "2026-12-31T12:00:00Z"
    })
}

fn page(runners: Vec<Value>, total: usize) -> FakeResponse {
    FakeResponse::json(
        200,
        json!({
            "runners": runners, "total": total, "limit": 200, "offset": 0,
            "runner_image": IMAGE, "storage_origin": null
        }),
    )
}

fn issue() -> FakeResponse {
    FakeResponse::json(
        201,
        json!({"runner": runner(7, "waiting"), "join_key": KEY, "expires_at": "2026-12-31T13:00:00Z"}),
    )
}

fn refused(status: u16, code: &str) -> FakeResponse {
    FakeResponse::json(
        status,
        json!({"error": {"code": code, "message": "refused"}}),
    )
}

fn client(server: &FakeServer) -> PdmClient {
    PdmClient::with_static_token(server.config(), Some("pdp_sess_x")).expect("client")
}

fn start(address: &str) -> RunnerStart {
    RunnerStart {
        server_address: address.to_string(),
        allow_commands: false,
    }
}

fn good_start() -> RunnerStart {
    start("https://pdm.acme.example")
}

fn lines(server: &FakeServer) -> Vec<String> {
    let line = |request: &RecordedRequest| format!("{} {}", request.method, request.path);
    server.requests().iter().map(line).collect()
}

/// Every request of this module, with its error.
async fn all_errors(client: &PdmClient) -> Vec<(&'static str, RunnerError)> {
    let start = good_start();
    vec![
        ("list", list_runners(client).await.expect_err("list")),
        ("get", get_runner(client, 7).await.expect_err("get")),
        (
            "create",
            create_runner(client, "office", None, &start)
                .await
                .expect_err("create"),
        ),
        (
            "reconnect",
            reconnect_runner(client, 7, &start)
                .await
                .expect_err("reconnect"),
        ),
        (
            "check",
            request_runner_check(client, 7).await.expect_err("check"),
        ),
        (
            "remove",
            remove_runner(client, 7).await.expect_err("remove"),
        ),
        (
            "update",
            runner_update_command(client, 7).await.expect_err("update"),
        ),
    ]
}

#[tokio::test]
async fn list_follows_all_pages() {
    let server = FakeServer::start(|request| match request.path.as_str() {
        "/api/v1/runners?limit=200&offset=0" => {
            page((1..=200).map(|id| runner(id, "ready")).collect(), 401)
        }
        // A server that gives fewer than asked for.
        "/api/v1/runners?limit=200&offset=200" => {
            page((201..=300).map(|id| runner(id, "ready")).collect(), 401)
        }
        _ => page((301..=401).map(|id| runner(id, "ready")).collect(), 401),
    });
    let list = list_runners(&client(&server)).await.expect("list");
    let ids: Vec<i64> = list.runners.iter().map(|runner| runner.id).collect();
    assert_eq!(ids, (1..=401).collect::<Vec<i64>>());
    assert_eq!(list.runner_image, IMAGE);
    assert_eq!(list.storage_origin, None);
    assert_eq!(
        lines(&server),
        [
            "GET /api/v1/runners?limit=200&offset=0",
            "GET /api/v1/runners?limit=200&offset=200",
            "GET /api/v1/runners?limit=200&offset=300",
        ]
    );
}

#[tokio::test]
async fn list_ends_when_runners_were_removed_between_two_pages() {
    let server = FakeServer::start(|request| {
        if request.path.ends_with("offset=0") {
            page(vec![runner(1, "ready")], 2)
        } else {
            page(Vec::new(), 2)
        }
    });
    let list = list_runners(&client(&server)).await.expect("list");
    assert_eq!(list.runners.len(), 1);
    assert_eq!(server.requests().len(), 2);
}

#[tokio::test]
async fn list_reads_every_phase_and_field() {
    let server = FakeServer::start(|_| {
        let phases = [
            "waiting",
            "join_expired",
            "offline",
            "update_needed",
            "checking",
            "problem",
            "working",
            "ready",
            "paused",
        ];
        let mut runners: Vec<Value> = (1..).zip(phases).map(|(id, p)| runner(id, p)).collect();
        runners[5]["check"] =
            json!({"status": "failed", "code": "freecad_failed", "detail": "exit 1"});
        runners[6]["project"] = json!({"id": 3, "slug": "gearbox", "name": "Gearbox"});
        runners[6]["current_job"] = json!({
            "id": 12, "project": {"slug": "gearbox", "name": "Gearbox"},
            "repo": {"slug": "housing", "name": "Housing"}
        });
        runners[6]["last_heartbeat_at"] = json!("2026-12-31T12:30:00Z");
        FakeResponse::json(
            200,
            json!({
                "runners": runners, "total": 9, "limit": 200, "offset": 0,
                "runner_image": IMAGE, "storage_origin": "https://files.acme.example:443"
            }),
        )
    });
    let list = list_runners(&client(&server)).await.expect("list");
    let phases: Vec<RunnerPhase> = list.runners.iter().map(|runner| runner.phase).collect();
    assert_eq!(
        phases,
        [
            RunnerPhase::Waiting,
            RunnerPhase::JoinExpired,
            RunnerPhase::Offline,
            RunnerPhase::UpdateNeeded,
            RunnerPhase::Checking,
            RunnerPhase::Problem,
            RunnerPhase::Working,
            RunnerPhase::Ready,
            RunnerPhase::Unknown,
        ]
    );
    let check = list.runners[5].check.as_ref().expect("check");
    assert_eq!(
        (check.status.as_str(), check.code.as_str()),
        ("failed", "freecad_failed")
    );
    let working = &list.runners[6];
    assert_eq!(working.project.as_ref().map(|p| p.id), Some(3));
    let job = working.current_job.as_ref().expect("job");
    assert_eq!((job.id, job.repo.slug.as_str()), (12, "housing"));
    assert_eq!(
        working.last_heartbeat_at.as_deref(),
        Some("2026-12-31T12:30:00Z")
    );
    assert_eq!(
        list.storage_origin.as_deref(),
        Some("https://files.acme.example:443")
    );
}

#[tokio::test]
async fn create_sends_the_contract_and_gives_the_command_once() {
    for (project_id, body) in [
        (None, json!({"name": "office-runner", "project_id": null})),
        (Some(3), json!({"name": "office-runner", "project_id": 3})),
    ] {
        let server = FakeServer::start(|request| match request.method.as_str() {
            "GET" => page(Vec::new(), 0),
            _ => issue(),
        });
        let start = RunnerStart {
            allow_commands: true,
            ..good_start()
        };
        let made = create_runner(&client(&server), "office-runner", project_id, &start)
            .await
            .expect("create");
        assert_eq!(made.runner.phase, RunnerPhase::Waiting);
        assert_eq!(made.expires_at, "2026-12-31T13:00:00Z");
        let command = made.command.expose_secret();
        assert!(command.starts_with("docker run "));
        assert!(command.contains(&format!("PARAMETRON_JOIN_KEY={KEY} ")));
        assert!(command.contains("PARAMETRON_ALLOW_COMMANDS=true"));
        assert!(command.ends_with(IMAGE));
        assert!(!format!("{made:?}").contains(KEY));

        assert_eq!(
            lines(&server),
            [
                "GET /api/v1/runners?limit=1&offset=0",
                "POST /api/v1/runners/join-keys",
            ]
        );
        let sent: Value = serde_json::from_str(&server.requests()[1].body).expect("body");
        assert_eq!(sent, body);
    }
}

#[tokio::test]
async fn single_runner_requests_use_their_paths() {
    let server = FakeServer::start(|request| match request.path.as_str() {
        "/api/v1/runners?limit=1&offset=0" => page(Vec::new(), 0),
        "/api/v1/runners/7/join-key" => issue(),
        "/api/v1/runners/7/check" => FakeResponse::json(202, runner(7, "checking")),
        "/api/v1/runners/7/revoke" => FakeResponse::json(200, runner(7, "offline")),
        _ => FakeResponse::json(200, runner(7, "ready")),
    });
    let client = client(&server);
    let ready = get_runner(&client, 7).await.expect("get");
    assert_eq!(ready.phase, RunnerPhase::Ready);
    let checking = request_runner_check(&client, 7).await.expect("check");
    assert_eq!(checking.phase, RunnerPhase::Checking);
    let made = reconnect_runner(&client, 7, &good_start())
        .await
        .expect("reconnect");
    assert!(made
        .command
        .expose_secret()
        .starts_with("docker rm -f parametron-runner\ndocker run "));
    let update = runner_update_command(&client, 7).await.expect("update");
    assert!(!update.contains("PARAMETRON_JOIN_KEY"));
    remove_runner(&client, 7).await.expect("remove");
    assert_eq!(
        lines(&server),
        [
            "GET /api/v1/runners/7",
            "POST /api/v1/runners/7/check",
            "GET /api/v1/runners?limit=1&offset=0",
            "POST /api/v1/runners/7/join-key",
            "GET /api/v1/runners/7",
            "GET /api/v1/runners?limit=1&offset=0",
            "POST /api/v1/runners/7/revoke",
        ]
    );
    assert!(server
        .requests()
        .iter()
        .all(|request| request.body.is_empty() && request.headers.contains_key("authorization")));
}

#[tokio::test]
async fn the_update_keeps_the_setting_of_the_runner_for_commands() {
    for (capabilities, allowed) in [
        (Some(json!(["engine", "shell"])), true),
        (Some(json!(["engine"])), false),
        (None, false),
    ] {
        let mut reported = runner(7, "update_needed");
        if let Some(capabilities) = capabilities {
            reported["capabilities"] = capabilities;
        }
        let server = FakeServer::start(move |request| match request.path.as_str() {
            "/api/v1/runners/7" => FakeResponse::json(200, reported.clone()),
            _ => page(vec![reported.clone()], 1),
        });
        let client = client(&server);
        let list = list_runners(&client).await.expect("list");
        assert_eq!(list.runners[0].allows_commands, allowed);
        let one = get_runner(&client, 7).await.expect("get");
        assert_eq!(one.allows_commands, allowed);
        let image = RunnerImage::parse(IMAGE).expect("image");
        assert_eq!(
            runner_update_command(&client, 7).await.expect("update"),
            update_runner_command(&image, allowed)
        );
    }
}

#[tokio::test]
async fn error_codes_of_the_server_are_passed_on() {
    for (status, code) in [
        (400, "invalid_request"),
        (400, "invalid_runner_name"),
        (401, "unauthorized"),
        (403, "forbidden"),
        (403, "runner_revoked"),
        (404, "not_found"),
        (409, "runner_exists"),
        (500, "storage_failed"),
    ] {
        let server = FakeServer::start(move |_| refused(status, code));
        for (request, error) in all_errors(&client(&server)).await {
            assert_eq!(error.code(), code, "{request}");
            assert_eq!(error.request_id(), Some("req-test-1"), "{request}");
        }
    }
}

#[tokio::test]
async fn a_refused_key_request_is_sent_once() {
    for (status, code) in [(409, "runner_exists"), (503, "unavailable")] {
        let server = FakeServer::start(move |request| match request.method.as_str() {
            "GET" => page(Vec::new(), 0),
            _ => refused(status, code),
        });
        let client = client(&server);
        let created = create_runner(&client, "office", None, &good_start()).await;
        assert_eq!(created.expect_err("create").code(), code);
        let made = reconnect_runner(&client, 7, &good_start()).await;
        assert_eq!(made.expect_err("reconnect").code(), code);
        assert_eq!(server.requests().len(), 4);
    }
}

#[tokio::test]
async fn an_older_server_is_too_old_for_every_request() {
    // What a server from before the contract answers: the list and the runner
    // have no new fields, and it does not know the new paths.
    let server = FakeServer::start(|request| {
        let mut old = runner(7, "ready");
        old.as_object_mut().expect("object").remove("phase");
        match (request.method.as_str(), request.path.as_str()) {
            ("GET", "/api/v1/runners/7") => FakeResponse::json(200, old),
            ("GET", _) => FakeResponse::json(
                200,
                json!({"runners": [old], "total": 1, "limit": 200, "offset": 0}),
            ),
            ("POST", "/api/v1/runners/7/revoke") => FakeResponse::json(200, old),
            ("POST", "/api/v1/runners/join-keys") => FakeResponse::text(405, "Method Not Allowed"),
            _ => FakeResponse::text(404, "404 page not found"),
        }
    });
    let client = client(&server);
    let start = good_start();
    for error in [
        list_runners(&client).await.expect_err("list"),
        get_runner(&client, 7).await.expect_err("get"),
        create_runner(&client, "office", None, &start)
            .await
            .expect_err("create"),
        reconnect_runner(&client, 7, &start)
            .await
            .expect_err("reconnect"),
        request_runner_check(&client, 7).await.expect_err("check"),
        runner_update_command(&client, 7).await.expect_err("update"),
        client
            .create_runner_join_key(&CreateRunnerJoinKeyRequest {
                name: "office".to_string(),
                project_id: None,
            })
            .await
            .expect_err("join key")
            .into(),
    ] {
        assert_eq!(error, RunnerError::ServerTooOld);
        assert_eq!(error.code(), "server_too_old");
        assert_eq!(
            error.to_string(),
            "This server is too old for this. Update it first."
        );
    }
    // Removing is older than the contract, so it works.
    remove_runner(&client, 7).await.expect("remove");

    let server = FakeServer::start(|_| FakeResponse::text(404, "404 page not found"));
    let client = PdmClient::with_static_token(server.config(), Some("pdp_sess_x")).expect("client");
    for (request, error) in all_errors(&client).await {
        assert_eq!(error, RunnerError::ServerTooOld, "{request}");
    }
}

#[tokio::test]
async fn a_bad_address_or_image_makes_no_key() {
    let server = FakeServer::start(|_| page(Vec::new(), 0));
    let api = client(&server);
    for (address, code) in [
        (
            "https://pdm.acme.example;id",
            "invalid_runner_server_address",
        ),
        ("http://localhost:8080", "local_runner_server_address"),
    ] {
        let created = create_runner(&api, "office", None, &start(address)).await;
        let made = reconnect_runner(&api, 7, &start(address)).await;
        for error in [created.expect_err("create"), made.expect_err("reconnect")] {
            assert_eq!(error.code(), code);
            assert!(!error.to_string().contains(address));
        }
    }
    assert!(server.requests().is_empty());

    let server = FakeServer::start(|request| match request.path.as_str() {
        "/api/v1/runners/7" => FakeResponse::json(200, runner(7, "ready")),
        _ => FakeResponse::json(
            200,
            json!({"runners": [], "total": 0, "runner_image": "x:1; id"}),
        ),
    });
    let api = client(&server);
    let start = good_start();
    for error in [
        create_runner(&api, "office", None, &start)
            .await
            .expect_err("create"),
        reconnect_runner(&api, 7, &start)
            .await
            .expect_err("reconnect"),
        runner_update_command(&api, 7).await.expect_err("update"),
    ] {
        assert_eq!(error.code(), "invalid_runner_image");
    }
    assert!(server
        .requests()
        .iter()
        .all(|request| request.method == "GET"));
}

#[tokio::test]
async fn the_key_is_in_no_error() {
    let mut unsafe_key = json!({"runner": runner(7, "waiting"), "expires_at": "now"});
    unsafe_key["join_key"] = json!(format!("{KEY};id"));
    let mut without_date = json!({"runner": runner(7, "waiting"), "join_key": KEY});
    without_date["expires_at"] = json!(null);
    for answer in [unsafe_key, without_date] {
        let server = FakeServer::start(move |request| match request.method.as_str() {
            "GET" => page(Vec::new(), 0),
            _ => FakeResponse::json(201, answer.clone()),
        });
        let error = create_runner(&client(&server), "office", None, &good_start())
            .await
            .expect_err("answer");
        assert_eq!(error.code(), "invalid_response");
        assert!(!format!("{error:?} {error}").contains(KEY));
    }
}

#[tokio::test]
async fn no_connection_is_not_an_old_server() {
    let server = FakeServer::start(|_| FakeResponse::text(502, "bad gateway"));
    for (request, error) in all_errors(&client(&server)).await {
        assert_eq!(error.code(), "unexpected_status", "{request}");
    }
    let config = crate::config::PdmClientConfig::builder("http://127.0.0.1:1")
        .allow_insecure_http(true)
        .build()
        .expect("config");
    let client = PdmClient::with_static_token(config, Some("pdp_sess_x")).expect("client");
    for (request, error) in all_errors(&client).await {
        assert_eq!(
            error.code(),
            TransportErrorKind::Connect.code(),
            "{request}"
        );
    }
}
