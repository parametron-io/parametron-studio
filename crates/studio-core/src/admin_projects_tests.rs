use serde_json::{json, Value};

use super::*;
use crate::pdm::tests::{FakeResponse, FakeServer};

fn client(server: &FakeServer) -> PdmClient {
    PdmClient::with_static_token(server.config(), Some("pdp_sess_x")).expect("client")
}

fn project(id: i64, name: &str) -> Value {
    json!({
        "id": id, "slug": name, "name": name,
        "owner": {"id": 1, "username": "elif.kaya", "disabled": false},
        "visibility": "private", "archived": false, "repositories": 2, "max_repositories": null,
        "storage_used_bytes": 5, "storage_limit_bytes": 20, "last_change_at": null,
        "blocked_repositories": 0
    })
}

fn detail() -> Value {
    let mut answer = project(1, "gearbox");
    answer["approvals"] = json!(2);
    answer["ask_again"] = json!(true);
    answer["repository_list"] = json!([{
        "id": 7, "slug": "housing", "name": "housing", "size_bytes": 9, "visibility": "private",
        "visibility_follows_project": true, "max_file_bytes": null, "delete_merged_branch": true,
        "archived": false, "last_change_at": "l",
        "checked_out": [{"user_id": 3, "user": "mert", "since": "s", "disabled": true}]
    }]);
    let mut config = answer["repository_list"][0].clone();
    config["id"] = json!(70);
    config["slug"] = json!(".parametron");
    answer["repository_list"]
        .as_array_mut()
        .expect("list")
        .insert(0, config);
    answer
}

/// The answer of the requests from before the contract.
fn plain_project() -> Value {
    json!({"id": 1, "slug": "gearbox", "name": "Gearbox", "configRepoId": 70})
}

fn refused(status: u16, code: &str) -> FakeResponse {
    FakeResponse::json(status, json!({"error": {"code": code, "message": "no"}}))
}

fn body(text: &str) -> Value {
    serde_json::from_str(text).expect("body")
}

/// Every line `METHOD path` that the server received.
fn lines(server: &FakeServer) -> Vec<String> {
    server
        .requests()
        .iter()
        .map(|request| format!("{} {}", request.method, request.path))
        .collect()
}

#[tokio::test]
async fn all_pages_are_read_and_no_project_comes_twice() {
    let server = FakeServer::start(|request| {
        let projects = if request.path.contains("offset=0") {
            vec![project(1, "a"), project(2, "b")]
        } else {
            vec![project(2, "b"), project(3, "c")]
        };
        FakeResponse::json(200, json!({"projects": projects, "total": 4}))
    });
    let projects = admin_projects(&client(&server)).await.expect("projects");
    let names: Vec<_> = projects.iter().map(|item| item.name.as_str()).collect();
    assert_eq!(names, ["a", "b", "c"]);
    assert_eq!(projects[0].max_repositories, None);
    assert_eq!(projects[0].storage_limit_bytes, Some(20));
    assert_eq!(
        lines(&server),
        [
            "GET /api/v1/admin/projects?limit=200&offset=0",
            "GET /api/v1/admin/projects?limit=200&offset=2",
        ]
    );
}

#[tokio::test]
async fn an_empty_page_ends_the_list() {
    let server =
        FakeServer::start(|_| FakeResponse::json(200, json!({"projects": [], "total": 9})));
    assert!(admin_projects(&client(&server))
        .await
        .expect("projects")
        .is_empty());
    assert_eq!(server.requests().len(), 1);
}

#[tokio::test]
async fn one_project_has_the_open_change_of_its_approvals() {
    for (branches, number) in [
        (vec![], None),
        (vec!["teams", "approval-settingsx"], None),
        (vec!["teams", "approval-settings"], Some(2)),
        (
            vec!["approval-settings-99", "x", "approval-settings"],
            Some(1),
        ),
    ] {
        let server = FakeServer::start(move |request| {
            FakeResponse::json(
                200,
                if request.path.starts_with("/api/v1/admin/") {
                    detail()
                } else if request.path.contains("pull-requests") {
                    let items: Vec<Value> = branches
                        .iter()
                        .zip(1..)
                        .map(|(branch, number)| {
                            json!({"id": number, "repo_id": 70, "number": number, "title": "t",
                                   "source_branch": branch})
                        })
                        .collect();
                    json!({"work_items": items, "total": items.len()})
                } else {
                    plain_project()
                },
            )
        });
        let page = admin_project(&client(&server), "gearbox")
            .await
            .expect("project");
        assert_eq!(page.approvals_pull_request, number);
        assert_eq!((page.detail.approvals, page.detail.ask_again), (2, true));
        // The configuration of the project is not one of its repositories.
        assert_eq!(page.detail.repository_list.len(), 1);
        let repository = &page.detail.repository_list[0];
        assert_eq!(repository.max_file_bytes, None);
        assert_eq!(repository.checked_out[0].user_id, 3);
        assert_eq!(
            lines(&server),
            [
                "GET /api/v1/admin/projects/gearbox",
                "GET /api/v1/projects/gearbox",
                "GET /api/v1/repos/70/pull-requests?state=open",
            ]
        );
    }
}

#[tokio::test]
async fn a_new_project_leaves_the_rest_to_the_defaults_of_the_server() {
    let server = FakeServer::start(|_| FakeResponse::json(201, plain_project()));
    let made = create_project(&client(&server), "gearbox".to_string(), " Gearbox ", 3)
        .await
        .expect("made");
    assert_eq!(made.slug, "gearbox");
    assert_eq!(lines(&server), ["POST /api/v1/projects"]);
    assert_eq!(
        body(&server.requests()[0].body),
        json!({"slug": "gearbox", "name": "Gearbox", "owner_id": 3})
    );
}

#[tokio::test]
async fn changes_send_only_what_changed() {
    let server = FakeServer::start(|_| FakeResponse::json(200, detail()));
    let client = client(&server);
    for (changes, sent) in [
        (
            AdminUpdateProjectRequest {
                name: Some("Gear".to_string()),
                owner_id: Some(3),
                ..Default::default()
            },
            json!({"name": "Gear", "owner_id": 3}),
        ),
        (
            AdminUpdateProjectRequest {
                visibility: Some("internal".to_string()),
                storage_limit_bytes: Some(None),
                max_repositories: Some(Some(10)),
                ..Default::default()
            },
            json!({"visibility": "internal", "storage_limit_bytes": null, "max_repositories": 10}),
        ),
    ] {
        update_project(&client, "gearbox", &changes)
            .await
            .expect("changed");
        let last = server.requests().pop().expect("request");
        assert_eq!(
            (last.method.as_str(), last.path.as_str()),
            ("PATCH", "/api/v1/admin/projects/gearbox")
        );
        assert_eq!(body(&last.body), sent);
    }
}

#[tokio::test]
async fn approvals_keep_the_team_and_name_the_pull_request() {
    let server = FakeServer::start(|request| {
        FakeResponse::json(
            200,
            if request.method == "GET" {
                json!({"team": "managers", "needed": 1, "ask_again": true, "defaulted": false})
            } else {
                json!({"number": 4, "pull_request_number": 4, "branch": "approval-settings",
                       "state": "open", "repo_id": 70, "created": true, "updated": false})
            },
        )
    });
    let number = update_approvals(&client(&server), "gearbox", 2, false)
        .await
        .expect("pull request");
    assert_eq!(number, 4);
    assert_eq!(
        lines(&server),
        [
            "GET /api/v1/projects/gearbox/settings/approval",
            "PUT /api/v1/projects/gearbox/settings/approval",
        ]
    );
    assert_eq!(
        body(&server.requests()[1].body),
        json!({"team": "managers", "needed": 2, "ask_again": false})
    );
}

#[tokio::test]
async fn archive_delete_and_repositories_follow_the_contract() {
    let server = FakeServer::start(|request| {
        FakeResponse::json(
            200,
            if request.method == "DELETE" {
                json!({"project_id": 1, "slug": "gearbox", "name": "g", "deleted_at": "d"})
            } else if request.path.contains("/release") {
                json!({"released": true})
            } else if request.path.contains("/repos/") {
                json!({"id": 7, "projectId": 1, "slug": "housing"})
            } else {
                plain_project()
            },
        )
    });
    let client = client(&server);
    for archived in [true, false] {
        set_project_archived(&client, "gearbox", archived)
            .await
            .expect("project");
        set_repository_archived(&client, "gearbox", "housing", archived)
            .await
            .expect("repository");
    }
    delete_project(&client, "gearbox").await.expect("deleted");
    release_repository(&client, "gearbox", "housing", 3)
        .await
        .expect("released");
    for changes in [
        UpdateRepositoryRequest {
            visibility_follows_project: Some(true),
            max_file_bytes: Some(None),
            ..Default::default()
        },
        UpdateRepositoryRequest {
            visibility: Some("private".to_string()),
            max_file_bytes: Some(Some(5)),
            delete_merged_branch: Some(false),
            ..Default::default()
        },
    ] {
        update_repository(&client, "gearbox", "housing", &changes)
            .await
            .expect("changed");
    }
    assert_eq!(
        lines(&server),
        [
            "POST /api/v1/projects/gearbox/archive",
            "POST /api/v1/projects/gearbox/repos/housing/archive",
            "POST /api/v1/projects/gearbox/unarchive",
            "POST /api/v1/projects/gearbox/repos/housing/unarchive",
            "DELETE /api/v1/projects/gearbox",
            "POST /api/v1/admin/projects/gearbox/repositories/housing/release",
            "PATCH /api/v1/projects/gearbox/repos/housing",
            "PATCH /api/v1/projects/gearbox/repos/housing",
        ]
    );
    let sent: Vec<Value> = server.requests()[4..]
        .iter()
        .map(|request| body(&request.body))
        .collect();
    assert_eq!(
        sent,
        [
            json!({"confirm": true, "force": true}),
            json!({"user_id": 3}),
            json!({"visibility_follows_project": true, "max_file_bytes": null}),
            json!({"visibility": "private", "max_file_bytes": 5, "delete_merged_branch": false}),
        ]
    );
}

#[tokio::test]
async fn refusals_keep_their_code() {
    for (status, code) in [
        (400, "invalid_request"),
        (400, "invalid_name"),
        (400, "invalid_visibility"),
        (400, "visibility_exceeds_project"),
        (403, "forbidden"),
        (404, "not_found"),
        (404, "user_not_found"),
        (409, "user_disabled"),
        (409, "server_account"),
    ] {
        let server = FakeServer::start(move |_| refused(status, code));
        let error = update_project(&client(&server), "gearbox", &Default::default())
            .await
            .expect_err("refused");
        assert_eq!(error.code(), code);
    }
    for (status, code) in [
        (409, "project_has_active_locks"),
        (409, "project_has_active_jobs"),
        (409, "project_has_open_pull_requests"),
        (403, "forbidden"),
        (404, "not_found"),
    ] {
        let server = FakeServer::start(move |_| refused(status, code));
        let error = delete_project(&client(&server), "gearbox")
            .await
            .expect_err("refused");
        assert_eq!(error.code(), code);
        assert_eq!(server.requests().len(), 1);
    }
    for code in ["not_found", "not_checked_out"] {
        let server = FakeServer::start(move |_| refused(404, code));
        let error = release_repository(&client(&server), "gearbox", "housing", 3)
            .await
            .expect_err("refused");
        assert_eq!(error.code(), code);
    }
    for (status, code) in [
        (400, "invalid_team"),
        (400, "invalid_needed"),
        (400, "invalid_policy"),
        (409, "project_archived"),
    ] {
        let server = FakeServer::start(move |request| {
            if request.method == "GET" {
                FakeResponse::json(200, json!({"team": "", "needed": 1, "ask_again": true}))
            } else {
                refused(status, code)
            }
        });
        let error = update_approvals(&client(&server), "gearbox", 2, true)
            .await
            .expect_err("refused");
        assert_eq!(error.code(), code);
    }
}

#[tokio::test]
async fn a_server_without_the_requests_is_too_old() {
    let server = FakeServer::start(|_| FakeResponse::text(404, "404 page not found"));
    let client = client(&server);
    let list = admin_projects(&client).await.expect_err("too old");
    assert_eq!(list.code(), "server_too_old");
    let page = admin_project(&client, "gearbox").await.expect_err("old");
    assert_eq!(page.code(), "server_too_old");
}
