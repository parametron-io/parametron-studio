use std::sync::Arc;
use std::time::Duration;

use studio_core::{
    AuthError, AuthManager, AuthStatus, AuthStatusReason, AuthTokenKind, CredentialStore,
    OsKeychainCredentialStore, PdmClientConfig,
};
use studio_ipc::{
    AuthApiTokenListResponse, AuthApiTokenSummary, AuthConnectionRequest, AuthIssueApiTokenRequest,
    AuthLoginRequest, AuthRevokeApiTokenRequest, AuthStatusReason as IpcAuthStatusReason,
    AuthStatusResponse, AuthTokenKindResponse, AuthUserSummary, IpcError, PdmClientConfigSummary,
    PingRequest, PingResponse, StudioEvent, ValidatePdmConfigRequest, EVENT_CHANNEL,
};
use tauri::Emitter;

/// Tauri-managed secure credential store state.
#[derive(Clone)]
pub(crate) struct AuthState {
    store: Arc<dyn CredentialStore>,
}

impl AuthState {
    fn os_keychain() -> Self {
        Self {
            store: Arc::new(OsKeychainCredentialStore::default()),
        }
    }

    #[cfg(test)]
    fn with_store(store: impl CredentialStore + 'static) -> Self {
        Self {
            store: Arc::new(store),
        }
    }
}

/// Scaffold IPC command proving typed frontend-to-Rust invocation without any
/// OS, credential, or network operation.
#[tauri::command]
fn ping(request: PingRequest) -> Result<PingResponse, IpcError> {
    let client = request.client.trim();
    if client.is_empty() {
        return Err(IpcError::new("invalid_request", "client must not be empty"));
    }
    Ok(PingResponse {
        pong: true,
        service: studio_core::PRODUCT_SLUG.to_string(),
        version: studio_core::foundation_version().to_string(),
        echo: client.to_string(),
    })
}

/// Validate PDM client configuration and return a redacted summary.
///
/// This command exposes the studio-core configuration/error layer to the
/// frontend without accepting or returning credentials.
#[tauri::command]
fn validate_pdm_config(
    request: ValidatePdmConfigRequest,
) -> Result<PdmClientConfigSummary, IpcError> {
    let mut builder =
        PdmClientConfig::builder(request.base_url).allow_insecure_http(request.allow_insecure_http);
    if let Some(timeout_ms) = request.request_timeout_ms {
        builder = builder.request_timeout(Duration::from_millis(timeout_ms));
    }
    let config = builder
        .build()
        .map_err(|error| IpcError::new(error.code(), error.to_string()))?;
    Ok(PdmClientConfigSummary {
        base_url: config.base_url().to_string(),
        allow_insecure_http: config.allow_insecure_http(),
        user_agent: config.user_agent().to_string(),
        connect_timeout_ms: config.connect_timeout().as_millis() as u64,
        request_timeout_ms: config.request_timeout().as_millis() as u64,
        max_retries: config.max_retries(),
    })
}

fn config_from_connection(connection: &AuthConnectionRequest) -> Result<PdmClientConfig, IpcError> {
    let mut builder = PdmClientConfig::builder(&connection.base_url)
        .allow_insecure_http(connection.allow_insecure_http);
    if let Some(timeout_ms) = connection.request_timeout_ms {
        builder = builder.request_timeout(Duration::from_millis(timeout_ms));
    }
    builder
        .build()
        .map_err(|error| IpcError::new(error.code(), error.to_string()))
}

fn map_auth_error(error: AuthError) -> IpcError {
    IpcError::new(error.code(), error.to_string())
}

fn manager_for(
    state: &AuthState,
    connection: &AuthConnectionRequest,
) -> Result<AuthManager, IpcError> {
    let config = config_from_connection(connection)?;
    AuthManager::new(config, Arc::clone(&state.store)).map_err(map_auth_error)
}

fn map_token_kind(kind: AuthTokenKind) -> AuthTokenKindResponse {
    match kind {
        AuthTokenKind::Session => AuthTokenKindResponse::Session,
        AuthTokenKind::ApiToken => AuthTokenKindResponse::ApiToken,
    }
}

fn map_reason(reason: AuthStatusReason) -> IpcAuthStatusReason {
    match reason {
        AuthStatusReason::SessionExpired => IpcAuthStatusReason::SessionExpired,
        AuthStatusReason::Unauthorized => IpcAuthStatusReason::Unauthorized,
        AuthStatusReason::LoggedOut => IpcAuthStatusReason::LoggedOut,
        AuthStatusReason::InvalidStoredCredential => IpcAuthStatusReason::InvalidStoredCredential,
        AuthStatusReason::BootstrapTokenRejected => IpcAuthStatusReason::BootstrapTokenRejected,
        AuthStatusReason::TokenRevoked => IpcAuthStatusReason::TokenRevoked,
    }
}

fn map_auth_status(status: AuthStatus) -> AuthStatusResponse {
    AuthStatusResponse {
        authenticated: status.authenticated,
        base_url: status.base_url,
        user: status.user.map(|user| AuthUserSummary {
            id: user.id,
            username: user.username,
            email: user.email,
            is_instance_admin: user.is_instance_admin,
            disabled: user.disabled,
            created_at: user.created_at,
        }),
        token_kind: status.token_kind.map(map_token_kind),
        expires_at: status.expires_at,
        reason: status.reason.map(map_reason),
    }
}

fn map_api_token(token: studio_core::AuthApiToken) -> AuthApiTokenSummary {
    AuthApiTokenSummary {
        id: token.id,
        user_id: token.user_id,
        name: token.name,
        prefix: token.prefix,
        created_at: token.created_at,
        expires_at: token.expires_at,
        revoked_at: token.revoked_at,
        last_used_at: token.last_used_at,
        active: token.active,
    }
}

async fn auth_login_impl(
    state: &AuthState,
    request: AuthLoginRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let status = manager
        .login(&request.username, &request.password)
        .await
        .map_err(map_auth_error)?;
    Ok(map_auth_status(status))
}

async fn auth_logout_impl(
    state: &AuthState,
    connection: AuthConnectionRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let manager = manager_for(state, &connection)?;
    let status = manager.logout().await.map_err(map_auth_error)?;
    Ok(map_auth_status(status))
}

fn auth_status_impl(
    state: &AuthState,
    connection: AuthConnectionRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let manager = manager_for(state, &connection)?;
    Ok(map_auth_status(manager.status()))
}

async fn auth_validate_session_impl(
    state: &AuthState,
    connection: AuthConnectionRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let manager = manager_for(state, &connection)?;
    let status = manager.validate_session().await.map_err(map_auth_error)?;
    Ok(map_auth_status(status))
}

async fn auth_issue_api_token_impl(
    state: &AuthState,
    request: AuthIssueApiTokenRequest,
) -> Result<AuthApiTokenSummary, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let issued = manager
        .issue_api_token(
            &request.name,
            request.expires_at.as_deref(),
            request.use_as_active,
        )
        .await
        .map_err(map_auth_error)?;
    Ok(map_api_token(issued))
}

async fn auth_list_api_tokens_impl(
    state: &AuthState,
    connection: AuthConnectionRequest,
) -> Result<AuthApiTokenListResponse, IpcError> {
    let manager = manager_for(state, &connection)?;
    let tokens = manager.list_api_tokens().await.map_err(map_auth_error)?;
    Ok(AuthApiTokenListResponse {
        tokens: tokens.into_iter().map(map_api_token).collect(),
    })
}

async fn auth_revoke_api_token_impl(
    state: &AuthState,
    request: AuthRevokeApiTokenRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let status = manager
        .revoke_api_token(request.token_id)
        .await
        .map_err(map_auth_error)?;
    Ok(map_auth_status(status))
}

fn emit_auth_changed(app: &tauri::AppHandle, status: &AuthStatusResponse) {
    let _ = app.emit(
        EVENT_CHANNEL,
        StudioEvent::AuthChanged {
            authenticated: status.authenticated,
            reason: status.reason.map(|reason| reason.code().to_string()),
        },
    );
}

#[tauri::command]
async fn auth_login(
    app: tauri::AppHandle,
    state: tauri::State<'_, AuthState>,
    request: AuthLoginRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let status = auth_login_impl(&state, request).await?;
    emit_auth_changed(&app, &status);
    Ok(status)
}

#[tauri::command]
async fn auth_logout(
    app: tauri::AppHandle,
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let status = auth_logout_impl(&state, request).await?;
    emit_auth_changed(&app, &status);
    Ok(status)
}

#[tauri::command]
fn auth_status(
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<AuthStatusResponse, IpcError> {
    auth_status_impl(&state, request)
}

#[tauri::command]
async fn auth_validate_session(
    app: tauri::AppHandle,
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let status = auth_validate_session_impl(&state, request).await?;
    emit_auth_changed(&app, &status);
    Ok(status)
}

#[tauri::command]
async fn auth_issue_api_token(
    app: tauri::AppHandle,
    state: tauri::State<'_, AuthState>,
    request: AuthIssueApiTokenRequest,
) -> Result<AuthApiTokenSummary, IpcError> {
    let connection = request.connection.clone();
    let issued = auth_issue_api_token_impl(&state, request).await?;
    if issued.active {
        if let Ok(status) = auth_status_impl(&state, connection) {
            emit_auth_changed(&app, &status);
        }
    }
    Ok(issued)
}

#[tauri::command]
async fn auth_list_api_tokens(
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<AuthApiTokenListResponse, IpcError> {
    auth_list_api_tokens_impl(&state, request).await
}

#[tauri::command]
async fn auth_revoke_api_token(
    app: tauri::AppHandle,
    state: tauri::State<'_, AuthState>,
    request: AuthRevokeApiTokenRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let status = auth_revoke_api_token_impl(&state, request).await?;
    emit_auth_changed(&app, &status);
    Ok(status)
}

/// Tauri desktop application entry point.
pub fn run() {
    tauri::Builder::default()
        .manage(AuthState::os_keychain())
        .invoke_handler(tauri::generate_handler![
            ping,
            validate_pdm_config,
            auth_login,
            auth_logout,
            auth_status,
            auth_validate_session,
            auth_issue_api_token,
            auth_list_api_tokens,
            auth_revoke_api_token
        ])
        .setup(|app| {
            let _ = app.emit(
                EVENT_CHANNEL,
                StudioEvent::BackendReady {
                    version: studio_core::foundation_version().to_string(),
                },
            );
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Parametron Studio");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;
    use studio_core::InMemoryCredentialStore;

    fn start_server(
        mut responder: impl FnMut(&str, &str) -> (u16, String) + Send + 'static,
    ) -> (String, thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let addr = listener.local_addr().expect("addr");
        let handle = thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut buffer = Vec::new();
                let mut chunk = [0u8; 1024];
                let mut header_end = None;
                loop {
                    match stream.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            buffer.extend_from_slice(&chunk[..n]);
                            if let Some(pos) = buffer.windows(4).position(|w| w == b"\r\n\r\n") {
                                header_end = Some(pos + 4);
                                break;
                            }
                        }
                    }
                }
                let header_end = header_end.unwrap_or(buffer.len());
                let head = String::from_utf8_lossy(&buffer[..header_end]).to_string();
                let mut lines = head.split("\r\n");
                let mut request_line = lines.next().unwrap_or_default().split_whitespace();
                let method = request_line.next().unwrap_or_default().to_string();
                let path = request_line.next().unwrap_or_default().to_string();
                let body_len = lines
                    .find_map(|line| {
                        line.split_once(':')
                            .filter(|(name, _)| name.trim().eq_ignore_ascii_case("content-length"))
                            .and_then(|(_, value)| value.trim().parse::<usize>().ok())
                    })
                    .unwrap_or(0);
                while buffer.len() < header_end + body_len {
                    match stream.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => buffer.extend_from_slice(&chunk[..n]),
                    }
                }
                let (status, body) = responder(&method, &path);
                let header = format!(
                    "HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(header.as_bytes());
                let _ = stream.write_all(body.as_bytes());
                let _ = stream.flush();
            }
        });
        (format!("http://{addr}"), handle)
    }

    #[test]
    fn ping_returns_typed_backend_response() {
        let response = ping(PingRequest {
            client: "web".to_string(),
        })
        .expect("ping succeeds");
        assert!(response.pong);
        assert_eq!(response.service, "parametron-studio");
        assert_eq!(response.version, studio_core::foundation_version());
        assert_eq!(response.echo, "web");
    }

    #[test]
    fn ping_rejects_empty_client() {
        let error = ping(PingRequest {
            client: "   ".to_string(),
        })
        .expect_err("empty client rejected");
        assert_eq!(error.code, "invalid_request");
    }

    #[test]
    fn validate_pdm_config_exposes_safe_summary_and_stable_errors() {
        let summary = validate_pdm_config(ValidatePdmConfigRequest {
            base_url: "https://pdm.example.test/".to_string(),
            allow_insecure_http: false,
            request_timeout_ms: Some(15000),
        })
        .expect("valid config");
        assert_eq!(summary.base_url, "https://pdm.example.test");
        assert!(!summary.allow_insecure_http);
        assert_eq!(summary.request_timeout_ms, 15000);
        assert!(summary.user_agent.starts_with("parametron-studio/"));

        let error = validate_pdm_config(ValidatePdmConfigRequest {
            base_url: "http://127.0.0.1:8080".to_string(),
            allow_insecure_http: false,
            request_timeout_ms: None,
        })
        .expect_err("insecure http rejected by default");
        assert_eq!(error.code, "insecure_http_rejected");

        let error = validate_pdm_config(ValidatePdmConfigRequest {
            base_url: "https://user:secret@example.test".to_string(),
            allow_insecure_http: false,
            request_timeout_ms: None,
        })
        .expect_err("url credentials rejected");
        assert_eq!(error.code, "url_credentials_not_allowed");
        assert!(!error.message.contains("secret"));
    }

    #[tokio::test]
    async fn auth_commands_login_status_logout_and_never_expose_tokens() {
        let (base_url, _handle) = start_server(|method, path| {
            match (method, path) {
            ("POST", "/api/v1/auth/login") => (
                200,
                r#"{"token":"pdp_sess_command-secret","token_type":"Bearer","expires_at":"2099-01-01T00:00:00Z","user":{"id":1,"username":"alice","email":"alice@example.test","isInstanceAdmin":false,"createdAt":"now"}}"#.to_string(),
            ),
            ("POST", "/api/v1/auth/logout") => (200, r#"{"revoked":true}"#.to_string()),
            _ => (
                404,
                r#"{"error":{"code":"not_found","message":"not found"}}"#.to_string(),
            ),
        }
        });
        let state = AuthState::with_store(InMemoryCredentialStore::new());
        let connection = AuthConnectionRequest {
            base_url,
            allow_insecure_http: true,
            request_timeout_ms: Some(2000),
        };
        let login = AuthLoginRequest {
            connection: connection.clone(),
            username: "alice".to_string(),
            password: "command-login-password".to_string(),
        };
        assert!(!format!("{login:?}").contains("command-login-password"));
        let status = auth_login_impl(&state, login).await.expect("login");
        assert!(status.authenticated);
        assert_eq!(status.user.as_ref().expect("user").username, "alice");
        let encoded = serde_json::to_string(&status).expect("status json");
        assert!(!encoded.contains("pdp_sess_command-secret"));
        assert!(!encoded.contains("pdp_sess_"));
        assert!(
            auth_status_impl(&state, connection.clone())
                .expect("status")
                .authenticated
        );
        let logout_status = auth_logout_impl(&state, connection.clone())
            .await
            .expect("logout");
        assert!(!logout_status.authenticated);
        assert_eq!(logout_status.reason, Some(IpcAuthStatusReason::LoggedOut));
        assert!(
            !auth_status_impl(&state, connection)
                .expect("status")
                .authenticated
        );
    }

    #[test]
    fn auth_status_reports_store_unavailable_without_plaintext_fallback() {
        struct UnavailableStore;
        impl CredentialStore for UnavailableStore {
            fn load(
                &self,
                _key: &str,
            ) -> Result<Option<studio_core::SecretString>, studio_core::CredentialStoreError>
            {
                Err(studio_core::CredentialStoreError::Unavailable)
            }
            fn save(
                &self,
                _key: &str,
                _value: &studio_core::SecretString,
            ) -> Result<(), studio_core::CredentialStoreError> {
                Err(studio_core::CredentialStoreError::Unavailable)
            }
            fn delete(&self, _key: &str) -> Result<(), studio_core::CredentialStoreError> {
                Err(studio_core::CredentialStoreError::Unavailable)
            }
        }
        let state = AuthState::with_store(UnavailableStore);
        let error = auth_status_impl(
            &state,
            AuthConnectionRequest {
                base_url: "https://pdm.example.test".to_string(),
                allow_insecure_http: false,
                request_timeout_ms: None,
            },
        )
        .expect_err("store unavailable");
        assert_eq!(error.code, "credential_store_unavailable");
    }
}
