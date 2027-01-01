use std::hash::{BuildHasher, Hasher, RandomState};

use serde_json::{json, Value};

use super::*;
use crate::pdm::tests::{FakeResponse, FakeServer};

fn client(server: &FakeServer) -> PdmClient {
    PdmClient::with_static_token(server.config(), Some("pdp_sess_x")).expect("client")
}

fn user(id: i64, username: &str) -> Value {
    json!({
        "id": id, "username": username, "email": format!("{username}@acme.example"),
        "role": "manager", "project_limit": 5, "project_limit_source": "default",
        "projects_owned": 1, "projects_count": 2, "created_at": "c", "last_sign_in_at": null,
        "disabled": false, "must_change_password": true, "sessions": 0, "server_account": false
    })
}

fn settings(min_length: u32) -> Value {
    json!({"revision": "1", "has_logo": false, "text": "", "settings": {
        "version": 1, "company": null,
        "defaults": {"user": {"role": "member", "max_projects": null, "session_hours": 12,
                              "min_password_length": min_length, "change_temporary_password": true}}
    }})
}

fn email_status(status: &str) -> Value {
    json!({
        "version": null, "commit": null, "built_at": null, "started_at": null,
        "disk": null, "memory": null,
        "database": {"status": "working", "type": "sqlite", "size_bytes": null},
        "storage": {"status": "working", "type": "local"},
        "email": {"status": status}
    })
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

fn a_password() -> SecretString {
    SecretString::new(RandomState::new().build_hasher().finish().to_string())
}

fn new_user(send_email: bool) -> NewUser {
    NewUser {
        username: " derya ".to_string(),
        email: " derya@acme.example ".to_string(),
        password: a_password(),
        role: "member".to_string(),
        must_change_password: true,
        send_email,
    }
}

#[tokio::test]
async fn all_pages_are_read_and_nobody_comes_twice() {
    let server = FakeServer::start(|request| {
        let users = if request.path.contains("offset=0") {
            vec![user(1, "ayse"), user(2, "elif")]
        } else {
            vec![user(2, "elif"), user(3, "mert")]
        };
        FakeResponse::json(200, json!({"users": users, "total": 4}))
    });
    let users = admin_users(&client(&server)).await.expect("users");
    let names: Vec<_> = users.iter().map(|user| user.username.as_str()).collect();
    assert_eq!(names, ["ayse", "elif", "mert"]);
    assert_eq!(users[0].project_limit, Some(5));
    assert_eq!(
        lines(&server),
        [
            "GET /api/v1/admin/users?limit=200&offset=0",
            "GET /api/v1/admin/users?limit=200&offset=2",
        ]
    );
}

#[tokio::test]
async fn an_empty_page_ends_the_list() {
    let server = FakeServer::start(|_| FakeResponse::json(200, json!({"users": [], "total": 9})));
    let users = admin_users(&client(&server)).await.expect("users");
    assert!(users.is_empty());
    assert_eq!(server.requests().len(), 1);
}

#[tokio::test]
async fn one_user_has_projects_and_what_is_checked_out() {
    let server = FakeServer::start(|_| {
        let mut answer = user(3, "mert");
        answer["projects"] = json!([{"id": 1, "slug": "gearbox", "name": "Gearbox",
            "owner": true, "archived": false, "teams": [{"slug": "eng", "name": "Engineering"}]}]);
        answer["checked_out"] =
            json!([{"project": "gearbox", "repository": "housing", "since": "s"}]);
        FakeResponse::json(200, answer)
    });
    let detail = admin_user(&client(&server), 3).await.expect("user");
    assert_eq!(detail.user.username, "mert");
    assert_eq!(detail.projects[0].teams[0].name, "Engineering");
    assert_eq!(detail.checked_out[0].repository, "housing");
    assert_eq!(lines(&server), ["GET /api/v1/admin/users/3"]);
}

#[tokio::test]
async fn options_say_why_no_email_can_be_sent() {
    let options = |status: &'static str| async move {
        let server = FakeServer::start(move |request| {
            FakeResponse::json(
                200,
                if request.path.ends_with("settings") {
                    settings(12)
                } else {
                    email_status(status)
                },
            )
        });
        user_options(&client(&server)).await.expect("options")
    };
    let none = options("not_set_up").await;
    assert_eq!(none.email, SignInEmail::NotSetUp);
    assert_eq!(none.defaults.max_projects, None);
    assert_eq!(none.defaults.min_password_length, 12);
    // The fake server has a local address.
    assert_eq!(options("working").await.email, SignInEmail::LocalAddress);
}

#[test]
fn the_address_in_the_email_is_the_one_studio_uses() {
    let address = |base_url: &str| {
        let config = crate::PdmClientConfig::builder(base_url)
            .allow_insecure_http(true)
            .build()
            .expect("config");
        email_address(&PdmClient::with_static_token(config, Some("x")).expect("client"))
    };
    for (base_url, sent) in [
        ("https://pdm.acme.example", "https://pdm.acme.example"),
        ("https://pdm.acme.example/", "https://pdm.acme.example"),
        ("http://10.0.0.4:8080", "http://10.0.0.4:8080"),
    ] {
        assert_eq!(address(base_url), Ok(sent.to_string()));
    }
    for base_url in [
        "http://localhost:8080",
        "http://127.0.0.1",
        "http://[::1]:80",
    ] {
        assert_eq!(address(base_url), Err(RunnerAddressError::Local));
    }
    assert_eq!(
        address("https://acme.example/pdm"),
        Err(RunnerAddressError::Invalid)
    );
}

#[test]
fn passwords_are_long_enough_and_have_no_letters_that_look_alike() {
    for (min_length, length) in [(0, 14), (8, 14), (14, 14), (15, 19), (20, 24), (64, 64)] {
        let password = new_temporary_password(min_length).expect("password");
        let text = password.expose_secret();
        assert_eq!(text.len(), length, "for at least {min_length}");
        for group in text.split('-') {
            assert_eq!(group.len(), PASSWORD_GROUP);
            assert!(group.bytes().all(|byte| PASSWORD_LETTERS.contains(&byte)));
        }
        assert!(!format!("{password:?}").contains(text));
    }
    for alike in b"il1o0IO" {
        assert!(!PASSWORD_LETTERS.contains(alike));
    }
    let many: BTreeSet<String> = (0..500)
        .map(|_| {
            new_temporary_password(8)
                .expect("password")
                .expose_secret()
                .to_string()
        })
        .collect();
    assert_eq!(many.len(), 500);
    let used: BTreeSet<u8> = many.iter().flat_map(|text| text.bytes()).collect();
    assert_eq!(used.len(), PASSWORD_LETTERS.len() + 1);
}

#[tokio::test]
async fn a_new_user_is_sent_once_with_what_the_contract_says() {
    let server = FakeServer::start(|_| {
        FakeResponse::json(
            201,
            json!({"id": 9, "username": "derya", "email": "not_requested",
                   "must_change_password": true}),
        )
    });
    let person = new_user(false);
    let password = person.password.expose_secret().to_string();
    let created = create_user(&client(&server), person).await.expect("user");
    assert_eq!(
        (created.id, created.email),
        (9, AdminUserEmail::NotRequested)
    );
    assert_eq!(lines(&server), ["POST /api/v1/admin/users"]);
    assert_eq!(
        body(&server.requests()[0].body),
        json!({"username": "derya", "email": "derya@acme.example", "password": password,
               "role": "member", "must_change_password": true, "send_email": false})
    );
}

/// The server is asked nothing else, and refuses the whole request.
#[tokio::test]
async fn a_local_address_is_never_put_in_an_email() {
    let server = FakeServer::start(|_| refused(400, "invalid_request"));
    create_user(&client(&server), new_user(true))
        .await
        .expect_err("refused");
    let sent = body(&server.requests()[0].body);
    assert_eq!(sent["send_email"], json!(true));
    assert_eq!(sent.get("server_address"), None);
}

#[tokio::test]
async fn a_temporary_password_is_given_back_unless_it_was_emailed() {
    for (email, shown) in [("not_requested", true), ("failed", true), ("sent", false)] {
        let server = FakeServer::start(move |request| {
            FakeResponse::json(
                200,
                if request.method == "GET" {
                    settings(20)
                } else {
                    json!({"id": 3, "email": email})
                },
            )
        });
        let set = set_temporary_password(&client(&server), 3, false)
            .await
            .expect("password");
        assert_eq!(
            lines(&server),
            [
                "GET /api/v1/admin/settings",
                "POST /api/v1/admin/users/3/password"
            ]
        );
        let sent = body(&server.requests()[1].body);
        let password = sent["password"].as_str().expect("password").to_string();
        assert_eq!(password.len(), 24);
        assert!(!format!("{set:?}").contains(&password));
        assert_eq!(
            set.password.map(|set| set.expose_secret().to_string()),
            shown.then_some(password)
        );
    }
}

#[tokio::test]
async fn changes_send_only_what_changed() {
    let server = FakeServer::start(|_| FakeResponse::json(200, json!({"id": 3})));
    let client = client(&server);
    for (changes, sent) in [
        (
            AdminUpdateUserRequest {
                username: Some("m".to_string()),
                ..Default::default()
            },
            json!({"username": "m"}),
        ),
        (
            AdminUpdateUserRequest {
                role: Some("manager".to_string()),
                project_limit: Some(None),
                ..Default::default()
            },
            json!({"role": "manager", "project_limit": null}),
        ),
        (
            AdminUpdateUserRequest {
                project_limit: Some(Some(7)),
                ..Default::default()
            },
            json!({"project_limit": 7}),
        ),
        (
            AdminUpdateUserRequest {
                project_limit_default: Some(true),
                ..Default::default()
            },
            json!({"project_limit_default": true}),
        ),
    ] {
        update_user(&client, 3, &changes).await.expect("changed");
        let last = server.requests().pop().expect("request");
        assert_eq!(
            (last.method.as_str(), last.path.as_str()),
            ("PATCH", "/api/v1/admin/users/3")
        );
        assert_eq!(body(&last.body), sent);
    }
}

#[tokio::test]
async fn sign_out_and_deactivate_follow_the_contract() {
    let server = FakeServer::start(|request| {
        FakeResponse::json(
            200,
            if request.path.ends_with("sign-out") {
                json!({"sessions": 1, "tokens": 2})
            } else {
                json!({"id": 3, "username": "mert", "email": "m@a", "isInstanceAdmin": false,
                       "disabled": true, "createdAt": "c"})
            },
        )
    });
    let client = client(&server);
    let ended = sign_out_user(&client, 3).await.expect("signed out");
    assert_eq!((ended.sessions, ended.tokens), (1, 2));
    deactivate_user(&client, 3, true).await.expect("off");
    deactivate_user(&client, 3, false).await.expect("off");
    reactivate_user(&client, 3).await.expect("on");
    assert_eq!(
        lines(&server),
        [
            "POST /api/v1/admin/users/3/sign-out",
            "POST /api/v1/users/3/disable",
            "POST /api/v1/users/3/disable",
            "POST /api/v1/users/3/enable",
        ]
    );
    assert_eq!(
        body(&server.requests()[1].body),
        json!({"release_locks": true})
    );
    assert_eq!(
        body(&server.requests()[2].body),
        json!({"release_locks": false})
    );
}

#[tokio::test]
async fn a_team_keeps_its_members() {
    let server = FakeServer::start(|_| {
        FakeResponse::json(
            200,
            json!({"project_slug": "gearbox", "team_slug": "eng", "members": [
                {"id": 1, "projectId": 1, "teamSlug": "eng", "userId": 3, "username": "mert",
                 "email": "m@a", "createdAt": "c"}]}),
        )
    });
    let client = client(&server);
    add_to_team(&client, "gearbox", "eng", 9)
        .await
        .expect("added");
    assert_eq!(
        body(&server.requests()[1].body),
        json!({"user_ids": [3, 9]})
    );
    // Someone who is in the team already needs no change.
    add_to_team(&client, "gearbox", "eng", 3)
        .await
        .expect("there");
    assert_eq!(
        lines(&server),
        [
            "GET /api/v1/projects/gearbox/teams/eng/members",
            "PUT /api/v1/projects/gearbox/teams/eng/members",
            "GET /api/v1/projects/gearbox/teams/eng/members",
        ]
    );
}

#[tokio::test]
async fn a_release_ends_only_the_locks_of_this_person() {
    let server = FakeServer::start(|request| {
        let lock = |id: i64, group: &str, holder: i64| {
            json!({"id": id, "lock_group_id": group, "scope": "file", "path": "a",
                   "holder": {"id": holder, "username": "u"}, "created_at": "c"})
        };
        match (request.method.as_str(), request.path.as_str()) {
            ("GET", path) if path.ends_with("/locks") => FakeResponse::json(
                200,
                json!({"locks": [lock(1, "g1", 3), lock(2, "g1", 3), lock(3, "g2", 4), lock(4, "g3", 3)]}),
            ),
            ("DELETE", path) if path.ends_with("g3") => refused(404, "not_found"),
            ("DELETE", _) => FakeResponse::json(200, json!({"repo_id": 8, "lock_group_id": "g1"})),
            _ => FakeResponse::json(
                200,
                json!({"id": 8, "projectId": 1, "slug": "housing", "name": "Housing",
                       "description": "", "defaultBranch": "main", "visibility": "project",
                       "isConfigRepo": false, "createdAt": "c"}),
            ),
        }
    });
    release_checked_out(&client(&server), 3, "gearbox", "housing")
        .await
        .expect("released");
    let deleted: Vec<_> = lines(&server)
        .into_iter()
        .filter(|line| line.starts_with("DELETE"))
        .collect();
    assert_eq!(
        deleted,
        [
            "DELETE /api/v1/repos/8/locks/g1",
            "DELETE /api/v1/repos/8/locks/g3",
        ]
    );
}

fn refused(status: u16, code: &str) -> FakeResponse {
    FakeResponse::json(
        status,
        json!({"error": {"code": code, "message": "refused"}}),
    )
}

#[tokio::test]
async fn every_error_keeps_its_code_and_never_shows_a_password() {
    for (status, code) in [
        (400, "invalid_username"),
        (400, "invalid_email"),
        (400, "invalid_password"),
        (400, "invalid_request"),
        (403, "forbidden"),
        (404, "not_found"),
        (409, "user_exists"),
        (409, "self_lockout"),
        (409, "server_account"),
        (409, "user_disabled"),
        (409, "email_not_set_up"),
    ] {
        let server = FakeServer::start(move |_| refused(status, code));
        let client = client(&server);
        let person = new_user(false);
        let password = person.password.expose_secret().to_string();
        let errors = [
            admin_users(&client).await.expect_err("list"),
            admin_user(&client, 3).await.expect_err("one"),
            user_options(&client).await.expect_err("options"),
            create_user(&client, person).await.expect_err("create"),
            update_user(&client, 3, &AdminUpdateUserRequest::default())
                .await
                .expect_err("update"),
            set_temporary_password(&client, 3, false)
                .await
                .expect_err("password"),
            sign_out_user(&client, 3).await.expect_err("sign out"),
            deactivate_user(&client, 3, true).await.expect_err("off"),
            reactivate_user(&client, 3).await.expect_err("on"),
            add_to_team(&client, "p", "t", 3).await.expect_err("team"),
            release_checked_out(&client, 3, "p", "r")
                .await
                .expect_err("release"),
        ];
        for error in errors {
            assert_eq!(error.code(), code);
            assert!(!format!("{error:?} {error}").contains(&password));
        }
    }
    let old = FakeServer::start(|_| FakeResponse {
        body: b"404 page not found".to_vec(),
        ..FakeResponse::json(404, json!({}))
    });
    assert_eq!(
        admin_users(&client(&old)).await.expect_err("old").code(),
        "server_too_old"
    );
}
