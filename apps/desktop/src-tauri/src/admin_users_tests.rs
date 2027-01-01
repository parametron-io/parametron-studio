use std::hash::{BuildHasher, Hasher, RandomState};

use serde_json::json;

use super::*;
use crate::tests::{session_store, start_server};

const USER: &str = r#""id":3,"username":"mert","email":"mert@acme.example","role":"manager","project_limit":null,"project_limit_source":"own","projects_owned":1,"projects_count":2,"created_at":"c","last_sign_in_at":"s","disabled":false,"must_change_password":false,"sessions":2,"access_tokens":3,"server_account":false"#;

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
        let answer = match (method, path) {
            ("GET", "/api/v1/admin/users?limit=200&offset=0") => {
                format!(r#"{{"users":[{{{USER}}}],"total":1}}"#)
            }
            ("GET", "/api/v1/admin/users/3") => format!(
                r#"{{{USER},"projects":[{{"id":1,"slug":"gearbox","name":"Gearbox","owner":true,"archived":false,"teams":[{{"slug":"eng","name":"Engineering"}}]}}],"checked_out":[{{"project":"gearbox","repository":"housing","since":"s"}}]}}"#
            ),
            ("GET", "/api/v1/admin/settings") => r#"{"settings":{"defaults":{"user":{"role":"member","max_projects":5,"min_password_length":8,"session_hours":12,"change_temporary_password":true}}}}"#.to_string(),
            ("GET", "/api/v1/admin/server") => r#"{"database":{"status":"working","type":"sqlite"},"storage":{"status":"working","type":"local"},"email":{"status":"not_set_up"}}"#.to_string(),
            ("POST", "/api/v1/admin/users/3/sign-out") => r#"{"sessions":1,"tokens":2}"#.to_string(),
            ("PATCH", "/api/v1/admin/users/3") => r#"{"id":3}"#.to_string(),
            _ => return (404, r#"{"error":{"code":"not_found","message":"no"}}"#.to_string()),
        };
        (200, answer)
    });
    let state = AuthState::with_store(session_store(&base_url));
    let connection = connection(base_url);
    let one = AdminUserRequest {
        connection: connection.clone(),
        user_id: 3,
    };
    let user = json!({
        "id": 3, "username": "mert", "email": "mert@acme.example", "role": "manager",
        "ownProjectLimit": true, "projectsOwned": 1, "projectsCount": 2, "createdAt": "c",
        "lastSignInAt": "s", "disabled": false, "sessions": 2, "accessTokens": 3, "serverAccount": false
    });
    let list = admin_users_list_impl(&state, connection.clone())
        .await
        .expect("list");
    assert_eq!(
        serde_json::to_value(list).expect("json"),
        json!({"users": [user]})
    );
    let detail = admin_user_get_impl(&state, one.clone()).await.expect("one");
    assert_eq!(
        serde_json::to_value(detail).expect("json"),
        json!({
            "user": user,
            "projects": [{"slug": "gearbox", "name": "Gearbox", "owner": true,
                          "teams": ["Engineering"]}],
            "checkedOut": [{"project": "gearbox", "repository": "housing", "since": "s"}]
        })
    );
    let options = admin_user_options_impl(&state, connection.clone())
        .await
        .expect("options");
    assert_eq!(
        serde_json::to_value(options).expect("json"),
        json!({"role": "member", "maxProjects": 5, "minPasswordLength": 8,
               "changeTemporaryPassword": true, "email": "not_set_up"})
    );
    let ended = admin_user_sign_out_impl(&state, one.clone())
        .await
        .expect("out");
    assert_eq!(
        serde_json::to_value(ended).expect("json"),
        json!({"sessions": 1, "tokens": 2})
    );
    for limit in [
        json!({"kind": "default"}),
        json!({"kind": "none"}),
        json!({"kind": "own", "projects": 7}),
    ] {
        let request = serde_json::from_value(json!({
            "connection": connection, "userId": 3, "projectLimit": limit
        }))
        .expect("request");
        admin_user_update_impl(&state, request).await.expect("set");
    }
    assert_eq!(
        admin_user_reactivate_impl(&state, one)
            .await
            .expect_err("gone")
            .code,
        "not_found"
    );
}

#[tokio::test]
async fn a_temporary_password_is_in_no_debug_output_and_no_error() {
    let (base_url, _handle) = start_server(|_, _| {
        (
            400,
            r#"{"error":{"code":"invalid_password","message":"password must be between 12 and 256 characters","details":{"minLength":12,"maxLength":256}}}"#.to_string(),
        )
    });
    let state = AuthState::with_store(session_store(&base_url));
    let password = RandomState::new().build_hasher().finish().to_string();
    let request = AdminUserCreateRequest {
        connection: connection(base_url),
        username: "derya".to_string(),
        email: "derya@acme.example".to_string(),
        password: password.clone(),
        role: "member".to_string(),
        must_change_password: true,
        send_email: false,
    };
    let error = admin_user_create_impl(&state, request.clone())
        .await
        .expect_err("short");
    assert_eq!(error.code, "invalid_password");
    assert_eq!(error.details, Some(json!({"minLength": 12})));
    let set = AdminUserPasswordSetResponse {
        email: AdminUserEmailIpc::NotRequested,
        password: Some(password.clone()),
    };
    assert!(!format!("{request:?} {error:?} {set:?}").contains(&password));

    let made = admin_password_new(AdminPasswordNewRequest { min_length: 8 }).expect("made");
    assert_eq!(made.password.len(), 14);
    assert!(!format!("{made:?}").contains(&made.password));
}
