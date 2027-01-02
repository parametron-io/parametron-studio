//! PDM HTTP client primitives and typed endpoint methods.
//!
//! Every request goes through [`PdmClient::send_json`] so authentication,
//! timeouts, retry-safety, error envelope decoding, and secret redaction stay
//! centralized.

use std::fmt;
use std::path::Path;
use std::time::Duration;

use bytes::Bytes;
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use reqwest::{Method, Url};
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;

use crate::auth::{no_token_provider, static_token_provider, SecretString, SharedTokenProvider};
use crate::certificates::TrustedAuthorities;
use crate::config::{ConfigError, PdmClientConfig};
use crate::error::{ApiErrorEnvelope, PdmError, TransportErrorKind};

use super::model::*;
use super::upload::{FileUploadError, UploadBody};

const PATH_SEGMENT_ENCODE_SET: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');

const RUNNERS_PATH: &str = "/api/v1/runners";
const ADMIN_SERVER_PATH: &str = "/api/v1/admin/server";
const ADMIN_USERS_PATH: &str = "/api/v1/admin/users";
const ADMIN_PROJECTS_PATH: &str = "/api/v1/admin/projects";
const ADMIN_SETTINGS_PATH: &str = "/api/v1/admin/settings";
const ADMIN_TASKS_PATH: &str = "/api/v1/admin/tasks";
const ADMIN_WEBHOOKS_PATH: &str = "/api/v1/admin/webhooks";
const ADMIN_LOGO_PATH: &str = "/api/v1/admin/settings/logo";

/// The server answers a test within 30 seconds. The rest is for a slow network.
const ADMIN_TEST_LIMIT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RequestAuth {
    Bearer,
    None,
}

/// Reusable typed PDM HTTP client.
#[derive(Clone)]
pub struct PdmClient {
    inner: reqwest::Client,
    /// For signed URLs and the notification stream: no limit for the total time.
    transfers: reqwest::Client,
    config: PdmClientConfig,
    tokens: SharedTokenProvider,
}

impl fmt::Debug for PdmClient {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PdmClient")
            .field("base_url", &self.config.base_url())
            .finish_non_exhaustive()
    }
}

/// Raw Server-Sent Events frames received from PDM's notification stream.
#[derive(Debug, Clone, PartialEq)]
pub enum NotificationSseEvent {
    Connected,
    Heartbeat,
    Notification(Box<Notification>),
}

/// Active SSE response reader for `GET /api/v1/notifications/stream`.
pub struct NotificationSseStream {
    response: reqwest::Response,
    buffer: Vec<u8>,
    event_name: Option<String>,
    data: String,
    status: u16,
    request_id: Option<String>,
    eof: bool,
}

impl fmt::Debug for NotificationSseStream {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NotificationSseStream")
            .field("status", &self.status)
            .finish_non_exhaustive()
    }
}

impl NotificationSseStream {
    /// Read the next parsed SSE event, returning `None` on clean EOF.
    pub async fn next_event(&mut self) -> Result<Option<NotificationSseEvent>, PdmError> {
        loop {
            if let Some(event) = self.process_buffered()? {
                return Ok(Some(event));
            }
            if self.eof {
                return Ok(None);
            }
            match self.response.chunk().await {
                Ok(Some(chunk)) => self.buffer.extend_from_slice(&chunk),
                Ok(None) => {
                    self.eof = true;
                    return Ok(None);
                }
                Err(error) => return Err(map_reqwest_error(error)),
            }
        }
    }

    fn process_buffered(&mut self) -> Result<Option<NotificationSseEvent>, PdmError> {
        loop {
            let Some(newline) = self.buffer.iter().position(|byte| *byte == b'\n') else {
                return Ok(None);
            };
            let mut line_bytes: Vec<u8> = self.buffer.drain(..=newline).collect();
            line_bytes.pop();
            if line_bytes.last() == Some(&b'\r') {
                line_bytes.pop();
            }
            let line = String::from_utf8_lossy(&line_bytes).to_string();
            if let Some(event) = self.process_line(&line)? {
                return Ok(Some(event));
            }
        }
    }

    fn process_line(&mut self, line: &str) -> Result<Option<NotificationSseEvent>, PdmError> {
        if line.is_empty() {
            let event_name = self.event_name.take();
            let data = std::mem::take(&mut self.data);
            if event_name.as_deref() == Some("notification") && !data.is_empty() {
                let notification: Notification =
                    serde_json::from_str(&data).map_err(|_| PdmError::InvalidResponse {
                        status: self.status,
                        request_id: self.request_id.clone(),
                    })?;
                return Ok(Some(NotificationSseEvent::Notification(Box::new(
                    notification,
                ))));
            }
            return Ok(None);
        }
        if let Some(comment) = line.strip_prefix(':') {
            let comment = comment.trim();
            if comment.starts_with("connected") {
                return Ok(Some(NotificationSseEvent::Connected));
            }
            if comment.starts_with("keepalive") {
                return Ok(Some(NotificationSseEvent::Heartbeat));
            }
            return Ok(None);
        }
        if let Some(rest) = line.strip_prefix("event:") {
            self.event_name = Some(rest.trim().to_string());
            return Ok(None);
        }
        if let Some(rest) = line.strip_prefix("data:") {
            let value = rest.strip_prefix(' ').unwrap_or(rest);
            if !self.data.is_empty() {
                self.data.push('\n');
            }
            self.data.push_str(value);
            return Ok(None);
        }
        Ok(None)
    }
}

impl PdmClient {
    /// Construct a client using validated configuration and a token provider.
    pub fn new(config: PdmClientConfig, tokens: SharedTokenProvider) -> Result<Self, PdmError> {
        Self::with_authorities(config, tokens, TrustedAuthorities::of_this_computer())
    }

    /// Same, but `trusted` is used in place of the list of this computer.
    pub(crate) fn with_authorities(
        config: PdmClientConfig,
        tokens: SharedTokenProvider,
        trusted: &TrustedAuthorities,
    ) -> Result<Self, PdmError> {
        let inner = build_http_client(&config, trusted, Some(config.request_timeout()))?;
        let transfers = build_http_client(&config, trusted, None)?;
        Ok(Self {
            inner,
            transfers,
            config,
            tokens,
        })
    }

    /// Construct a client with a static optional bearer token.
    pub fn with_static_token(
        config: PdmClientConfig,
        token: Option<impl Into<SecretString>>,
    ) -> Result<Self, PdmError> {
        let provider = match token {
            Some(token) => static_token_provider(token.into()),
            None => no_token_provider(),
        };
        Self::new(config, provider)
    }

    #[must_use]
    pub fn config(&self) -> &PdmClientConfig {
        &self.config
    }

    #[must_use]
    pub fn base_url(&self) -> &str {
        self.config.base_url()
    }

    // -----------------------------------------------------------------------
    // Shared request primitives
    // -----------------------------------------------------------------------

    /// Send an authenticated GET against an API-relative path without query.
    pub async fn get_json<T: DeserializeOwned>(&self, path: &str) -> Result<T, PdmError> {
        self.send_json(
            Method::GET,
            path,
            &[],
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    /// Send an authenticated GET with query pairs.
    pub async fn get_json_query<T: DeserializeOwned>(
        &self,
        path: &str,
        query: &[(&str, &str)],
    ) -> Result<T, PdmError> {
        let owned: Vec<(&str, String)> = query
            .iter()
            .map(|(key, value)| (*key, (*value).to_string()))
            .collect();
        self.send_json(
            Method::GET,
            path,
            &owned,
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    /// Send an authenticated POST with a JSON body.
    pub async fn post_json<T: DeserializeOwned, B: Serialize + ?Sized>(
        &self,
        path: &str,
        body: &B,
    ) -> Result<T, PdmError> {
        self.send_json(
            Method::POST,
            path,
            &[],
            Some(body),
            RequestAuth::Bearer,
            false,
        )
        .await
    }

    /// Send an authenticated POST whose answer may take long, because the server
    /// works on it. Without an answer the result is unknown.
    async fn post_json_long<T: DeserializeOwned, B: Serialize + ?Sized>(
        &self,
        path: &str,
        body: &B,
    ) -> Result<T, PdmError> {
        let url = self.config.endpoint_url(path, &[])?;
        let body = serde_json::to_vec(body).map_err(|_| PdmError::RequestEncoding)?;
        let limit = Some(self.config.long_answer_timeout());
        self.send_once(&Method::POST, url, Some(&body), RequestAuth::Bearer, limit)
            .await
    }

    /// Send an authenticated POST without a body.
    pub async fn post_no_body<T: DeserializeOwned>(&self, path: &str) -> Result<T, PdmError> {
        self.send_json(
            Method::POST,
            path,
            &[],
            None::<&()>,
            RequestAuth::Bearer,
            false,
        )
        .await
    }

    /// Send an authenticated PATCH with a JSON body.
    pub async fn patch_json<T: DeserializeOwned, B: Serialize + ?Sized>(
        &self,
        path: &str,
        body: &B,
    ) -> Result<T, PdmError> {
        self.send_json(
            Method::PATCH,
            path,
            &[],
            Some(body),
            RequestAuth::Bearer,
            false,
        )
        .await
    }

    /// Send an authenticated PUT with a JSON body.
    pub async fn put_json<T: DeserializeOwned, B: Serialize + ?Sized>(
        &self,
        path: &str,
        body: &B,
    ) -> Result<T, PdmError> {
        self.send_json(
            Method::PUT,
            path,
            &[],
            Some(body),
            RequestAuth::Bearer,
            false,
        )
        .await
    }

    /// Send an authenticated DELETE against an API-relative path.
    pub async fn delete_json<T: DeserializeOwned>(&self, path: &str) -> Result<T, PdmError> {
        self.send_json(
            Method::DELETE,
            path,
            &[],
            None::<&()>,
            RequestAuth::Bearer,
            false,
        )
        .await
    }

    async fn send_json<T: DeserializeOwned, B: Serialize + ?Sized>(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, String)],
        body: Option<&B>,
        auth: RequestAuth,
        retry_safe: bool,
    ) -> Result<T, PdmError> {
        let url = self.config.endpoint_url(path, query)?;
        let encoded_body = match body {
            Some(body) => Some(serde_json::to_vec(body).map_err(|_| PdmError::RequestEncoding)?),
            None => None,
        };
        let attempts = if retry_safe && method != Method::POST {
            self.config.max_retries() + 1
        } else {
            1
        };
        let mut last_error = PdmError::Transport {
            kind: TransportErrorKind::Other,
            status: None,
            retryable: false,
        };
        for attempt in 0..attempts {
            if attempt > 0 {
                let delay = self
                    .config
                    .retry_base_delay()
                    .saturating_mul(1u32 << (attempt - 1));
                if !delay.is_zero() {
                    tokio::time::sleep(delay).await;
                }
            }
            match self
                .send_once::<T>(&method, url.clone(), encoded_body.as_deref(), auth, None)
                .await
            {
                Ok(value) => return Ok(value),
                Err(error) => {
                    let retryable = error.is_retryable();
                    last_error = error;
                    if !retryable || attempt + 1 >= attempts {
                        break;
                    }
                }
            }
        }
        Err(last_error)
    }

    /// `limit` replaces the usual limit for the total time of the request.
    async fn send_once<T: DeserializeOwned>(
        &self,
        method: &Method,
        url: Url,
        body: Option<&[u8]>,
        auth: RequestAuth,
        limit: Option<Duration>,
    ) -> Result<T, PdmError> {
        let mut request = self.inner.request(method.clone(), url);
        if let Some(limit) = limit {
            request = request.timeout(limit);
        }
        request = request.header(reqwest::header::ACCEPT, "application/json");
        if let Some(body) = body {
            request = request
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(body.to_vec());
        }
        if auth == RequestAuth::Bearer {
            let token = self.tokens.token().ok_or(PdmError::MissingAuthentication)?;
            request = request.bearer_auth(token.expose_secret());
        }
        let response = request.send().await.map_err(map_reqwest_error)?;
        let status = response.status().as_u16();
        let request_id = response
            .headers()
            .get("x-request-id")
            .and_then(|value| value.to_str().ok())
            .map(str::to_string);
        if status == 401 && auth == RequestAuth::Bearer {
            self.tokens.on_unauthorized();
        }
        let bytes = response.bytes().await.map_err(map_reqwest_error)?;
        if (200..300).contains(&status) {
            if bytes.is_empty() {
                return Err(PdmError::InvalidResponse { status, request_id });
            }
            return serde_json::from_slice(&bytes)
                .map_err(|_| PdmError::InvalidResponse { status, request_id });
        }
        let envelope = serde_json::from_slice::<ApiErrorEnvelope>(&bytes);
        match envelope {
            Ok(envelope) => Err(PdmError::Api {
                status,
                code: envelope.error.code,
                message: envelope.error.message,
                details: envelope.error.details,
                request_id,
            }),
            Err(_) => Err(PdmError::UnexpectedStatus { status, request_id }),
        }
    }

    // -----------------------------------------------------------------------
    // Health
    // -----------------------------------------------------------------------

    pub async fn health(&self) -> Result<HealthStatus, PdmError> {
        self.send_json(
            Method::GET,
            "/healthz",
            &[],
            None::<&()>,
            RequestAuth::None,
            true,
        )
        .await
    }

    pub async fn readiness(&self) -> Result<ReadinessStatus, PdmError> {
        self.send_json(
            Method::GET,
            "/readyz",
            &[],
            None::<&()>,
            RequestAuth::None,
            true,
        )
        .await
    }

    // -----------------------------------------------------------------------
    // First setup (parametron-pdm#122)
    // -----------------------------------------------------------------------

    pub async fn setup_state(&self) -> Result<SetupStateResponse, PdmError> {
        self.send_json(
            Method::GET,
            "/api/v1/setup",
            &[],
            None::<&()>,
            RequestAuth::None,
            true,
        )
        .await
    }

    /// Read the company logo, and stop when it is larger than `max_bytes`.
    pub async fn setup_logo(&self, max_bytes: usize) -> Result<Vec<u8>, PdmError> {
        let url = self.config.endpoint_url("/api/v1/setup/logo", &[])?;
        let mut response = self
            .inner
            .get(url)
            .send()
            .await
            .map_err(map_reqwest_error)?;
        let status = response.status().as_u16();
        if status != 200 {
            return Err(PdmError::UnexpectedStatus {
                status,
                request_id: None,
            });
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(map_reqwest_error)? {
            if bytes.len() + chunk.len() > max_bytes {
                return Err(PdmError::InvalidResponse {
                    status,
                    request_id: None,
                });
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }

    pub async fn verify_setup(
        &self,
        request: &VerifySetupRequest,
    ) -> Result<VerifySetupResponse, PdmError> {
        self.send_json(
            Method::POST,
            "/api/v1/setup/verify",
            &[],
            Some(request),
            RequestAuth::None,
            false,
        )
        .await
    }

    pub async fn complete_setup(
        &self,
        request: &CompleteSetupRequest,
    ) -> Result<UserSession, PdmError> {
        self.send_json(
            Method::POST,
            "/api/v1/setup",
            &[],
            Some(request),
            RequestAuth::None,
            false,
        )
        .await
    }

    // -----------------------------------------------------------------------
    // Auth and users
    // -----------------------------------------------------------------------

    pub async fn login(&self, request: &LoginRequest) -> Result<UserSession, PdmError> {
        self.send_json(
            Method::POST,
            "/api/v1/auth/login",
            &[],
            Some(request),
            RequestAuth::None,
            false,
        )
        .await
    }

    pub async fn logout(&self) -> Result<LogoutResponse, PdmError> {
        self.send_json(
            Method::POST,
            "/api/v1/auth/logout",
            &[],
            None::<&()>,
            RequestAuth::Bearer,
            false,
        )
        .await
    }

    pub async fn current_user(&self) -> Result<User, PdmError> {
        self.get_json("/api/v1/auth/me").await
    }

    /// Sent once: a second try would meet the password that the first one set.
    pub async fn change_password(
        &self,
        request: &ChangePasswordRequest,
    ) -> Result<ChangePasswordResponse, PdmError> {
        self.post_json("/api/v1/auth/password", request).await
    }

    pub async fn issue_api_token(
        &self,
        request: &CreateAPITokenRequest,
    ) -> Result<IssuedAPIToken, PdmError> {
        self.post_json("/api/v1/auth/tokens", request).await
    }

    pub async fn list_api_tokens(&self) -> Result<APITokensResponse, PdmError> {
        self.get_json("/api/v1/auth/tokens").await
    }

    pub async fn revoke_api_token(&self, token_id: i64) -> Result<Value, PdmError> {
        self.delete_json(&format!("/api/v1/auth/tokens/{token_id}"))
            .await
    }

    pub async fn rotate_bootstrap_token(&self) -> Result<BootstrapTokenResult, PdmError> {
        self.post_no_body("/api/v1/auth/bootstrap/rotate").await
    }

    pub async fn disable_bootstrap_token(&self) -> Result<BootstrapStatus, PdmError> {
        self.post_no_body("/api/v1/auth/bootstrap/disable").await
    }

    pub async fn list_users(
        &self,
        limit: Option<u32>,
        offset: Option<u32>,
    ) -> Result<UserList, PdmError> {
        let mut query = Vec::new();
        if let Some(limit) = limit {
            query.push(("limit", limit.to_string()));
        }
        if let Some(offset) = offset {
            query.push(("offset", offset.to_string()));
        }
        self.send_json(
            Method::GET,
            "/api/v1/users",
            &query,
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    // -----------------------------------------------------------------------
    // Projects, repositories, quota, lifecycle
    // -----------------------------------------------------------------------

    pub async fn list_projects(
        &self,
        include_archived: bool,
    ) -> Result<ProjectsResponse, PdmError> {
        let mut query = Vec::new();
        if include_archived {
            query.push(("include_archived", "true".to_string()));
        }
        self.send_json(
            Method::GET,
            "/api/v1/projects",
            &query,
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn create_project(
        &self,
        request: &CreateProjectRequest,
    ) -> Result<Project, PdmError> {
        self.post_json("/api/v1/projects", request).await
    }

    pub async fn get_project(&self, project: &str) -> Result<Project, PdmError> {
        self.get_json(&project_path(project)).await
    }

    pub async fn update_project(
        &self,
        project: &str,
        request: &UpdateProjectRequest,
    ) -> Result<Project, PdmError> {
        self.patch_json(&project_path(project), request).await
    }

    pub async fn archive_project(&self, project: &str) -> Result<Project, PdmError> {
        self.post_no_body(&format!("{}/archive", project_path(project)))
            .await
    }

    pub async fn unarchive_project(&self, project: &str) -> Result<Project, PdmError> {
        self.post_no_body(&format!("{}/unarchive", project_path(project)))
            .await
    }

    pub async fn delete_project(
        &self,
        project: &str,
        request: &LifecycleDeleteRequest,
    ) -> Result<ProjectDeleteResult, PdmError> {
        self.send_json(
            Method::DELETE,
            &project_path(project),
            &[],
            Some(request),
            RequestAuth::Bearer,
            false,
        )
        .await
    }

    pub async fn get_project_storage_quota(
        &self,
        project: &str,
    ) -> Result<ProjectStorageUsage, PdmError> {
        self.get_json(&format!("{}/storage-quota", project_path(project)))
            .await
    }

    pub async fn update_project_storage_quota(
        &self,
        project: &str,
        storage_quota_bytes: Option<i64>,
    ) -> Result<ProjectStorageUsage, PdmError> {
        self.patch_json(
            &format!("{}/storage-quota", project_path(project)),
            &UpdateStorageQuotaRequest {
                storage_quota_bytes,
            },
        )
        .await
    }

    pub async fn validate_project_policy(
        &self,
        project: &str,
        files: Option<Value>,
    ) -> Result<PolicyValidationResult, PdmError> {
        let body = match files {
            Some(files) => serde_json::json!({ "files": files }),
            None => serde_json::json!({}),
        };
        self.post_json(&format!("{}/policy/validate", project_path(project)), &body)
            .await
    }

    pub async fn list_project_users(
        &self,
        project: &str,
    ) -> Result<ProjectUsersResponse, PdmError> {
        self.get_json(&format!("{}/users", project_path(project)))
            .await
    }

    pub async fn list_team_members(
        &self,
        project: &str,
        team: &str,
    ) -> Result<TeamMembersResult, PdmError> {
        self.get_json(&format!(
            "{}/teams/{}/members",
            project_path(project),
            encode_segment(team)
        ))
        .await
    }

    pub async fn replace_team_members(
        &self,
        project: &str,
        team: &str,
        request: &ReplaceTeamMembersRequest,
    ) -> Result<TeamMembersResult, PdmError> {
        self.put_json(
            &format!(
                "{}/teams/{}/members",
                project_path(project),
                encode_segment(team)
            ),
            request,
        )
        .await
    }

    pub async fn list_project_teams(
        &self,
        project: &str,
    ) -> Result<ProjectTeamsResponse, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/teams", project_path(project)),
            &[],
            None::<&()>,
            RequestAuth::Bearer,
            false,
        )
        .await
    }

    pub async fn get_project_approval_settings(
        &self,
        project: &str,
    ) -> Result<EffectiveApprovalPolicy, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/settings/approval", project_path(project)),
            &[],
            None::<&()>,
            RequestAuth::Bearer,
            false,
        )
        .await
    }

    pub async fn update_project_approval_settings(
        &self,
        project: &str,
        request: &UpdateApprovalSettingsRequest,
    ) -> Result<ApprovalSettingsUpdateResult, PdmError> {
        self.put_json(
            &format!("{}/settings/approval", project_path(project)),
            request,
        )
        .await
    }

    pub async fn list_repositories(
        &self,
        project: &str,
        include_archived: bool,
    ) -> Result<RepositoriesResponse, PdmError> {
        let mut query = Vec::new();
        if include_archived {
            query.push(("include_archived", "true".to_string()));
        }
        self.send_json(
            Method::GET,
            &format!("{}/repos", project_path(project)),
            &query,
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn create_repository(
        &self,
        project: &str,
        request: &CreateRepositoryRequest,
    ) -> Result<Repository, PdmError> {
        self.post_json(&format!("{}/repos", project_path(project)), request)
            .await
    }

    pub async fn get_repository(&self, project: &str, repo: &str) -> Result<Repository, PdmError> {
        self.get_json(&format!(
            "{}/repos/{}",
            project_path(project),
            encode_segment(repo)
        ))
        .await
    }

    pub async fn update_repository(
        &self,
        project: &str,
        repo: &str,
        request: &UpdateRepositoryRequest,
    ) -> Result<Repository, PdmError> {
        self.patch_json(
            &format!("{}/repos/{}", project_path(project), encode_segment(repo)),
            request,
        )
        .await
    }

    pub async fn archive_repository(
        &self,
        project: &str,
        repo: &str,
    ) -> Result<Repository, PdmError> {
        self.post_no_body(&format!(
            "{}/repos/{}/archive",
            project_path(project),
            encode_segment(repo)
        ))
        .await
    }

    pub async fn unarchive_repository(
        &self,
        project: &str,
        repo: &str,
    ) -> Result<Repository, PdmError> {
        self.post_no_body(&format!(
            "{}/repos/{}/unarchive",
            project_path(project),
            encode_segment(repo)
        ))
        .await
    }

    pub async fn delete_repository(
        &self,
        project: &str,
        repo: &str,
        request: &LifecycleDeleteRequest,
    ) -> Result<RepositoryDeleteResult, PdmError> {
        self.send_json(
            Method::DELETE,
            &format!("{}/repos/{}", project_path(project), encode_segment(repo)),
            &[],
            Some(request),
            RequestAuth::Bearer,
            false,
        )
        .await
    }

    // -----------------------------------------------------------------------
    // Read-only repository browsing, history, diffs
    // -----------------------------------------------------------------------

    pub async fn list_repository_tree(
        &self,
        repo_id: i64,
        query: &RepoTreeQuery,
    ) -> Result<RepoTreeResult, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/tree", repo_path(repo_id)),
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn get_repository_file(
        &self,
        repo_id: i64,
        path: &str,
        query: &RepoFileQuery,
    ) -> Result<RepoFileMetadata, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/files/{}", repo_path(repo_id), encode_repo_path(path)),
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn get_repository_file_download_target(
        &self,
        repo_id: i64,
        path: &str,
        query: &RepoFileQuery,
    ) -> Result<RepoFileDownloadTarget, PdmError> {
        let mut pairs = query.pairs();
        pairs.push(("path", path.to_string()));
        self.send_json(
            Method::GET,
            &format!("{}/file-download", repo_path(repo_id)),
            &pairs,
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn list_repository_commits(
        &self,
        repo_id: i64,
        query: &CommitListQuery,
    ) -> Result<RepoCommitList, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/commits", repo_path(repo_id)),
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn get_repository_commit(
        &self,
        repo_id: i64,
        commit_sha: &str,
    ) -> Result<RepoCommit, PdmError> {
        self.get_json(&format!(
            "{}/commits/{}",
            repo_path(repo_id),
            encode_segment(commit_sha)
        ))
        .await
    }

    pub async fn list_repository_commit_changes(
        &self,
        repo_id: i64,
        commit_sha: &str,
        query: &CommitDiffQuery,
    ) -> Result<RepoCommitChanges, PdmError> {
        self.send_json(
            Method::GET,
            &format!(
                "{}/commits/{}/changes",
                repo_path(repo_id),
                encode_segment(commit_sha)
            ),
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn get_repository_commit_diff(
        &self,
        repo_id: i64,
        commit_sha: &str,
        query: &CommitDiffQuery,
    ) -> Result<RepoDiffResult, PdmError> {
        self.send_json(
            Method::GET,
            &format!(
                "{}/commits/{}/diff",
                repo_path(repo_id),
                encode_segment(commit_sha)
            ),
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn compare_repository_commits(
        &self,
        repo_id: i64,
        query: &DiffQuery,
    ) -> Result<RepoDiffResult, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/diff", repo_path(repo_id)),
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    // -----------------------------------------------------------------------
    // Checkout / check-in / locks / object transfer
    // -----------------------------------------------------------------------

    pub async fn checkout(
        &self,
        repo_id: i64,
        request: &CheckoutRequest,
    ) -> Result<CheckoutResult, PdmError> {
        self.post_json(&format!("{}/checkout", repo_path(repo_id)), request)
            .await
    }

    pub async fn list_branches(&self, repo_id: i64) -> Result<BranchListResult, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/branches", repo_path(repo_id)),
            &[],
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn list_repository_locks(
        &self,
        repo_id: i64,
    ) -> Result<RepositoryLocksResponse, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/locks", repo_path(repo_id)),
            &[],
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn checkout_append(
        &self,
        repo_id: i64,
        request: &CheckoutAppendRequest,
    ) -> Result<CheckoutResult, PdmError> {
        self.post_json(&format!("{}/checkout/append", repo_path(repo_id)), request)
            .await
    }

    pub async fn checkin(
        &self,
        repo_id: i64,
        request: &CheckinRequest,
    ) -> Result<CheckinResult, PdmError> {
        self.post_json_long(&format!("{}/checkin", repo_path(repo_id)), request)
            .await
    }

    pub async fn heartbeat_locks(
        &self,
        repo_id: i64,
        request: &LockHeartbeatRequest,
    ) -> Result<LockHeartbeatResult, PdmError> {
        self.post_json(&format!("{}/locks/heartbeat", repo_path(repo_id)), request)
            .await
    }

    pub async fn transfer_lock(
        &self,
        repo_id: i64,
        lock_id: i64,
        request: &LockTransferRequest,
    ) -> Result<FileLock, PdmError> {
        self.post_json(
            &format!("{}/locks/{lock_id}/transfer", repo_path(repo_id)),
            request,
        )
        .await
    }

    pub async fn release_lock_group(
        &self,
        repo_id: i64,
        group: &str,
    ) -> Result<LockReleaseResult, PdmError> {
        self.delete_json(&format!(
            "{}/locks/{}",
            repo_path(repo_id),
            encode_segment(group)
        ))
        .await
    }

    pub async fn create_object_upload_target(
        &self,
        repo_id: i64,
        request: &ObjectUploadTargetRequest,
    ) -> Result<ObjectUploadTarget, PdmError> {
        self.post_json(&format!("{}/objects", repo_path(repo_id)), request)
            .await
    }

    /// Upload bytes to a presigned URL without attaching a bearer token.
    pub async fn presigned_put(
        &self,
        presigned_url: &str,
        bytes: &[u8],
        content_type: Option<&str>,
    ) -> Result<(), PdmError> {
        let body = UploadBody::from_bytes(Bytes::copy_from_slice(bytes));
        self.presigned_put_body(presigned_url, body, content_type)
            .await
    }

    /// Stream a file from disk to a presigned URL without attaching a bearer
    /// token and without holding the file in memory.
    ///
    /// `sha256` and `size` are what the caller computed before. If the file
    /// does not match them any more, its last bytes are never sent.
    pub async fn presigned_put_file(
        &self,
        presigned_url: &str,
        path: &Path,
        sha256: &str,
        size: u64,
        content_type: Option<&str>,
    ) -> Result<(), FileUploadError> {
        let (body, failure) = UploadBody::from_file(path, sha256, size);
        let result = self
            .presigned_put_body(presigned_url, body, content_type)
            .await;
        match failure.take() {
            Some(failure) => Err(failure),
            None => result.map_err(FileUploadError::Transfer),
        }
    }

    async fn presigned_put_body(
        &self,
        presigned_url: &str,
        body: UploadBody,
        content_type: Option<&str>,
    ) -> Result<(), PdmError> {
        let url = self.resolve_presigned_url(presigned_url)?;
        let progress = body.progress();
        let mut request = self
            .transfers
            .put(url)
            .header(reqwest::header::CONTENT_LENGTH, body.remaining())
            .body(reqwest::Body::wrap(body));
        if let Some(content_type) = content_type {
            request = request.header(reqwest::header::CONTENT_TYPE, content_type);
        }
        let sending = request.send();
        tokio::pin!(sending);
        let response = loop {
            let waiting = progress.waiting(
                self.config.transfer_stall_timeout(),
                self.config.upload_answer_timeout(),
            );
            if waiting.deadline <= tokio::time::Instant::now() {
                return Err(waiting.error);
            }
            tokio::select! {
                biased;
                result = &mut sending => break result.map_err(|error| transfer_error("upload", &error))?,
                () = tokio::time::sleep_until(waiting.deadline) => {}
            }
        };
        if response.status().is_success() {
            Ok(())
        } else {
            Err(PdmError::PresignedTransfer {
                operation: "upload",
                status: Some(response.status().as_u16()),
                retryable: false,
            })
        }
    }

    /// Download bytes from a presigned URL without attaching a bearer token.
    pub async fn presigned_get(&self, presigned_url: &str) -> Result<Vec<u8>, PdmError> {
        let mut bytes = Vec::new();
        self.presigned_get_stream(presigned_url, |chunk| {
            bytes.extend_from_slice(chunk);
            Ok(())
        })
        .await?;
        Ok(bytes)
    }

    /// Stream bytes from a presigned URL without attaching a bearer token.
    ///
    /// Chunks are delivered incrementally to `on_chunk` so large CAD objects
    /// can be written to disk and hashed without buffering the whole object in
    /// memory. The total time has no limit; the download stops when no data
    /// arrives for `transfer_stall_timeout`. Errors never expose the presigned
    /// URL or query string.
    pub async fn presigned_get_stream<F>(
        &self,
        presigned_url: &str,
        mut on_chunk: F,
    ) -> Result<u64, PdmError>
    where
        F: FnMut(&[u8]) -> Result<(), PdmError>,
    {
        let url = self.resolve_presigned_url(presigned_url)?;
        let limit = self.config.transfer_stall_timeout();
        let stalled = |_| PdmError::TransferStalled {
            operation: "download",
            limit,
        };
        let mut response = tokio::time::timeout(limit, self.transfers.get(url).send())
            .await
            .map_err(stalled)?
            .map_err(|error| transfer_error("download", &error))?;
        if !response.status().is_success() {
            return Err(PdmError::PresignedTransfer {
                operation: "download",
                status: Some(response.status().as_u16()),
                retryable: false,
            });
        }
        let mut total = 0u64;
        while let Some(chunk) = tokio::time::timeout(limit, response.chunk())
            .await
            .map_err(stalled)?
            .map_err(|error| transfer_error("download", &error))?
        {
            on_chunk(&chunk)?;
            total += chunk.len() as u64;
        }
        Ok(total)
    }

    fn resolve_presigned_url(&self, raw: &str) -> Result<Url, PdmError> {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
            return Err(PdmError::PresignedTransfer {
                operation: "request",
                status: None,
                retryable: false,
            });
        }
        let candidate = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            trimmed.to_string()
        } else if trimmed.starts_with('/') {
            format!("{}{}", self.config.base_url(), trimmed)
        } else {
            return Err(PdmError::PresignedTransfer {
                operation: "request",
                status: None,
                retryable: false,
            });
        };
        let url = Url::parse(&candidate).map_err(|_| PdmError::PresignedTransfer {
            operation: "request",
            status: None,
            retryable: false,
        })?;
        if !url.username().is_empty() || url.password().is_some() {
            return Err(PdmError::PresignedTransfer {
                operation: "request",
                status: None,
                retryable: false,
            });
        }
        if url.scheme() == "http" && !self.config.allow_insecure_http() {
            return Err(ConfigError::InsecureHttpRejected.into());
        }
        if url.scheme() != "http" && url.scheme() != "https" {
            return Err(PdmError::PresignedTransfer {
                operation: "request",
                status: None,
                retryable: false,
            });
        }
        Ok(url)
    }

    // -----------------------------------------------------------------------
    // Notifications and delivery observability
    // -----------------------------------------------------------------------

    pub async fn list_notifications(
        &self,
        query: &NotificationQuery,
    ) -> Result<NotificationsResponse, PdmError> {
        self.send_json(
            Method::GET,
            "/api/v1/notifications",
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn mark_notifications_read(
        &self,
        request: &MarkNotificationsReadRequest,
    ) -> Result<MarkNotificationsReadResult, PdmError> {
        self.post_json("/api/v1/notifications/read", request).await
    }

    /// Open the authenticated per-recipient SSE notification stream.
    ///
    /// Bearer auth comes from the token provider. A 401 invokes the provider's
    /// unauthorized hook so expired credentials are invalidated safely. The
    /// stream client has no total-request timeout so long-lived SSE stays open.
    pub async fn open_notification_stream(&self) -> Result<NotificationSseStream, PdmError> {
        let token = self.tokens.token().ok_or(PdmError::MissingAuthentication)?;
        let url = self
            .config
            .endpoint_url("/api/v1/notifications/stream", &[])?;
        let response = self
            .transfers
            .get(url)
            .bearer_auth(token.expose_secret())
            .header(reqwest::header::ACCEPT, "text/event-stream")
            .send()
            .await
            .map_err(map_reqwest_error)?;
        let status = response.status().as_u16();
        let request_id = response
            .headers()
            .get("x-request-id")
            .and_then(|value| value.to_str().ok())
            .map(str::to_string);
        if status == 401 {
            self.tokens.on_unauthorized();
        }
        if !(200..300).contains(&status) {
            let bytes = response.bytes().await.map_err(map_reqwest_error)?;
            let envelope = serde_json::from_slice::<ApiErrorEnvelope>(&bytes);
            return match envelope {
                Ok(envelope) => Err(PdmError::Api {
                    status,
                    code: envelope.error.code,
                    message: envelope.error.message,
                    details: envelope.error.details,
                    request_id,
                }),
                Err(_) => Err(PdmError::UnexpectedStatus { status, request_id }),
            };
        }
        let content_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default();
        if !content_type.starts_with("text/event-stream") {
            return Err(PdmError::InvalidResponse { status, request_id });
        }
        Ok(NotificationSseStream {
            response,
            buffer: Vec::new(),
            event_name: None,
            data: String::new(),
            status,
            request_id,
            eof: false,
        })
    }

    pub async fn list_project_outbox(
        &self,
        project: &str,
        query: &OutboxQuery,
    ) -> Result<NotificationOutboxObservationList, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/notification-outbox", project_path(project)),
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn list_project_deliveries(
        &self,
        project: &str,
        query: &DeliveryQuery,
    ) -> Result<NotificationDeliveryObservationList, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/notification-deliveries", project_path(project)),
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    // -----------------------------------------------------------------------
    // WorkItems, attachments, pull requests
    // -----------------------------------------------------------------------

    pub async fn list_work_items(
        &self,
        repo_id: i64,
        query: &WorkItemQuery,
    ) -> Result<WorkItemsResponse, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/work-items", repo_path(repo_id)),
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn create_issue(
        &self,
        repo_id: i64,
        request: &CreateIssueRequest,
    ) -> Result<WorkItem, PdmError> {
        self.post_json(&format!("{}/work-items", repo_path(repo_id)), request)
            .await
    }

    pub async fn get_work_item(&self, repo_id: i64, number: i64) -> Result<WorkItem, PdmError> {
        self.get_json(&format!("{}/work-items/{number}", repo_path(repo_id)))
            .await
    }

    pub async fn patch_work_item(
        &self,
        repo_id: i64,
        number: i64,
        request: &PatchWorkItemRequest,
    ) -> Result<WorkItem, PdmError> {
        self.patch_json(
            &format!("{}/work-items/{number}", repo_path(repo_id)),
            request,
        )
        .await
    }

    pub async fn close_work_item(&self, repo_id: i64, number: i64) -> Result<WorkItem, PdmError> {
        self.post_no_body(&format!("{}/work-items/{number}/close", repo_path(repo_id)))
            .await
    }

    pub async fn reopen_work_item(&self, repo_id: i64, number: i64) -> Result<WorkItem, PdmError> {
        self.post_no_body(&format!(
            "{}/work-items/{number}/reopen",
            repo_path(repo_id)
        ))
        .await
    }

    pub async fn list_work_item_comments(
        &self,
        repo_id: i64,
        number: i64,
    ) -> Result<CommentsResponse, PdmError> {
        self.get_json(&format!(
            "{}/work-items/{number}/comments",
            repo_path(repo_id)
        ))
        .await
    }

    pub async fn add_work_item_comment(
        &self,
        repo_id: i64,
        number: i64,
        request: &AddCommentRequest,
    ) -> Result<WorkItemComment, PdmError> {
        self.post_json(
            &format!("{}/work-items/{number}/comments", repo_path(repo_id)),
            request,
        )
        .await
    }

    pub async fn add_work_item_relation(
        &self,
        repo_id: i64,
        number: i64,
        request: &AddRelationRequest,
    ) -> Result<WorkItemRelation, PdmError> {
        self.post_json(
            &format!("{}/work-items/{number}/relations", repo_path(repo_id)),
            request,
        )
        .await
    }

    pub async fn remove_work_item_relation(
        &self,
        repo_id: i64,
        number: i64,
        relation_type: &str,
        target: i64,
    ) -> Result<Value, PdmError> {
        self.delete_json(&format!(
            "{}/work-items/{number}/relations/{}/{}",
            repo_path(repo_id),
            encode_segment(relation_type),
            target
        ))
        .await
    }

    pub async fn get_work_item_linked_paths(
        &self,
        repo_id: i64,
        number: i64,
    ) -> Result<LinkedPathsResult, PdmError> {
        self.get_json(&format!(
            "{}/work-items/{number}/linked-paths",
            repo_path(repo_id)
        ))
        .await
    }

    pub async fn set_work_item_linked_paths(
        &self,
        repo_id: i64,
        number: i64,
        request: &SetLinkedPathsRequest,
    ) -> Result<LinkedPathsResult, PdmError> {
        self.put_json(
            &format!("{}/work-items/{number}/linked-paths", repo_path(repo_id)),
            request,
        )
        .await
    }

    pub async fn list_work_item_attachments(
        &self,
        repo_id: i64,
        number: i64,
        query: &[(&str, &str)],
    ) -> Result<WorkItemAttachmentList, PdmError> {
        let owned: Vec<(&str, String)> = query
            .iter()
            .map(|(key, value)| (*key, (*value).to_string()))
            .collect();
        self.send_json(
            Method::GET,
            &format!("{}/work-items/{number}/attachments", repo_path(repo_id)),
            &owned,
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn create_attachment_upload_target(
        &self,
        repo_id: i64,
        number: i64,
        request: &WorkItemAttachmentRequest,
    ) -> Result<ObjectUploadTarget, PdmError> {
        self.post_json(
            &format!(
                "{}/work-items/{number}/attachments/upload-target",
                repo_path(repo_id)
            ),
            request,
        )
        .await
    }

    pub async fn create_attachment(
        &self,
        repo_id: i64,
        number: i64,
        request: &WorkItemAttachmentRequest,
    ) -> Result<WorkItemAttachment, PdmError> {
        self.post_json(
            &format!("{}/work-items/{number}/attachments", repo_path(repo_id)),
            request,
        )
        .await
    }

    pub async fn get_attachment(
        &self,
        repo_id: i64,
        number: i64,
        attachment_id: i64,
    ) -> Result<WorkItemAttachment, PdmError> {
        self.get_json(&format!(
            "{}/work-items/{number}/attachments/{attachment_id}",
            repo_path(repo_id)
        ))
        .await
    }

    pub async fn get_attachment_download_target(
        &self,
        repo_id: i64,
        number: i64,
        attachment_id: i64,
    ) -> Result<AttachmentDownloadTarget, PdmError> {
        self.get_json(&format!(
            "{}/work-items/{number}/attachments/{attachment_id}/download",
            repo_path(repo_id)
        ))
        .await
    }

    pub async fn delete_attachment(
        &self,
        repo_id: i64,
        number: i64,
        attachment_id: i64,
    ) -> Result<WorkItemAttachment, PdmError> {
        self.delete_json(&format!(
            "{}/work-items/{number}/attachments/{attachment_id}",
            repo_path(repo_id)
        ))
        .await
    }

    pub async fn list_pull_requests(
        &self,
        repo_id: i64,
        query: &[(&str, &str)],
    ) -> Result<WorkItemsResponse, PdmError> {
        let owned: Vec<(&str, String)> = query
            .iter()
            .map(|(key, value)| (*key, (*value).to_string()))
            .collect();
        self.send_json(
            Method::GET,
            &format!("{}/pull-requests", repo_path(repo_id)),
            &owned,
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn create_pull_request(
        &self,
        repo_id: i64,
        request: &CreatePullRequestRequest,
    ) -> Result<WorkItem, PdmError> {
        self.post_json(&format!("{}/pull-requests", repo_path(repo_id)), request)
            .await
    }

    pub async fn get_pull_request(&self, repo_id: i64, number: i64) -> Result<WorkItem, PdmError> {
        self.get_json(&format!("{}/pull-requests/{number}", repo_path(repo_id)))
            .await
    }

    pub async fn get_pull_request_diff(
        &self,
        repo_id: i64,
        number: i64,
        query: &PullRequestDiffQuery,
    ) -> Result<RepoDiffResult, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/pull-requests/{number}/diff", repo_path(repo_id)),
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn list_pull_request_reviews(
        &self,
        repo_id: i64,
        number: i64,
    ) -> Result<ReviewsResponse, PdmError> {
        self.get_json(&format!(
            "{}/pull-requests/{number}/reviews",
            repo_path(repo_id)
        ))
        .await
    }

    pub async fn request_pull_request_review(
        &self,
        repo_id: i64,
        number: i64,
    ) -> Result<PullRequestReviewRequestRecord, PdmError> {
        self.post_json(
            &format!(
                "{}/pull-requests/{number}/request-review",
                repo_path(repo_id)
            ),
            &serde_json::json!({}),
        )
        .await
    }

    pub async fn add_pull_request_review(
        &self,
        repo_id: i64,
        number: i64,
        request: &AddPullRequestReviewRequest,
    ) -> Result<WorkItemReview, PdmError> {
        self.post_json(
            &format!("{}/pull-requests/{number}/reviews", repo_path(repo_id)),
            request,
        )
        .await
    }

    pub async fn release_pull_request(
        &self,
        repo_id: i64,
        number: i64,
        request: &ReleasePullRequestRequest,
    ) -> Result<WorkItem, PdmError> {
        self.post_json_long(
            &format!("{}/pull-requests/{number}/release", repo_path(repo_id)),
            request,
        )
        .await
    }

    // -----------------------------------------------------------------------
    // Durable records, packages, audit evidence
    // -----------------------------------------------------------------------

    pub async fn list_repository_records(
        &self,
        repo_id: i64,
        query: &RecordQuery,
    ) -> Result<RecordListResponse, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/records", repo_path(repo_id)),
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn list_project_records(
        &self,
        project: &str,
        query: &RecordQuery,
    ) -> Result<RecordListResponse, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/records", project_path(project)),
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn get_repository_record(
        &self,
        repo_id: i64,
        record_id: i64,
    ) -> Result<NormalizedRecord, PdmError> {
        self.get_json(&format!("{}/records/{record_id}", repo_path(repo_id)))
            .await
    }

    pub async fn list_repository_record_packages(
        &self,
        repo_id: i64,
        query: &RecordQuery,
    ) -> Result<RecordPackageListResponse, PdmError> {
        self.send_json(
            Method::GET,
            &format!("{}/record-packages", repo_path(repo_id)),
            &query.pairs(),
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn get_repository_record_package(
        &self,
        repo_id: i64,
        package_id: i64,
    ) -> Result<RecordPackage, PdmError> {
        self.get_json(&format!(
            "{}/record-packages/{package_id}",
            repo_path(repo_id)
        ))
        .await
    }

    pub async fn get_job_record_package(&self, job_id: i64) -> Result<RecordPackage, PdmError> {
        self.get_json(&format!("/api/v1/jobs/{job_id}/record-package"))
            .await
    }

    pub async fn list_project_audit_events(
        &self,
        project: &str,
        query: &[(&str, &str)],
    ) -> Result<AuditEventsResponse, PdmError> {
        let owned: Vec<(&str, String)> = query
            .iter()
            .map(|(key, value)| (*key, (*value).to_string()))
            .collect();
        self.send_json(
            Method::GET,
            &format!("{}/audit-events", project_path(project)),
            &owned,
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    // -----------------------------------------------------------------------
    // Runners (parametron-pdm#132)
    // -----------------------------------------------------------------------

    pub async fn list_runners(&self, limit: u32, offset: u32) -> Result<RunnersResponse, PdmError> {
        self.get_json_query(
            RUNNERS_PATH,
            &[
                ("limit", &limit.to_string()),
                ("offset", &offset.to_string()),
            ],
        )
        .await
    }

    pub async fn get_runner(&self, runner_id: i64) -> Result<Runner, PdmError> {
        self.get_json(&format!("{RUNNERS_PATH}/{runner_id}")).await
    }

    pub async fn create_runner_join_key(
        &self,
        request: &CreateRunnerJoinKeyRequest,
    ) -> Result<RunnerJoinKeyResponse, PdmError> {
        self.post_json(&format!("{RUNNERS_PATH}/join-keys"), request)
            .await
    }

    pub async fn replace_runner_join_key(
        &self,
        runner_id: i64,
    ) -> Result<RunnerJoinKeyResponse, PdmError> {
        self.post_no_body(&format!("{RUNNERS_PATH}/{runner_id}/join-key"))
            .await
    }

    pub async fn request_runner_check(&self, runner_id: i64) -> Result<Runner, PdmError> {
        self.post_no_body(&format!("{RUNNERS_PATH}/{runner_id}/check"))
            .await
    }

    pub async fn revoke_runner(&self, runner_id: i64) -> Result<Runner, PdmError> {
        self.post_no_body(&format!("{RUNNERS_PATH}/{runner_id}/revoke"))
            .await
    }

    // -----------------------------------------------------------------------
    // Server status for administrators (parametron-pdm#151)
    // -----------------------------------------------------------------------

    pub async fn admin_server(&self) -> Result<AdminServer, PdmError> {
        self.get_json(ADMIN_SERVER_PATH).await
    }

    pub async fn test_admin_server_storage(&self) -> Result<AdminServerTest, PdmError> {
        self.post_admin_test("storage", None).await
    }

    pub async fn test_admin_server_email(
        &self,
        request: &AdminServerEmailTestRequest,
    ) -> Result<AdminServerTest, PdmError> {
        let body = serde_json::to_vec(request).map_err(|_| PdmError::RequestEncoding)?;
        self.post_admin_test("email", Some(&body)).await
    }

    /// Sent once: a second email or a second test would be wrong.
    async fn post_admin_test(
        &self,
        kind: &str,
        body: Option<&[u8]>,
    ) -> Result<AdminServerTest, PdmError> {
        let url = self
            .config
            .endpoint_url(&format!("{ADMIN_SERVER_PATH}/{kind}/test"), &[])?;
        let limit = Some(ADMIN_TEST_LIMIT);
        self.send_once(&Method::POST, url, body, RequestAuth::Bearer, limit)
            .await
    }

    // -----------------------------------------------------------------------
    // Users for administrators (parametron-pdm#152)
    // -----------------------------------------------------------------------

    pub async fn admin_users(&self, limit: u32, offset: usize) -> Result<AdminUserList, PdmError> {
        let (limit, offset) = (limit.to_string(), offset.to_string());
        self.get_json_query(ADMIN_USERS_PATH, &[("limit", &limit), ("offset", &offset)])
            .await
    }

    pub async fn admin_user(&self, user_id: i64) -> Result<AdminUserDetail, PdmError> {
        self.get_json(&format!("{ADMIN_USERS_PATH}/{user_id}"))
            .await
    }

    pub async fn admin_create_user(
        &self,
        request: &AdminCreateUserRequest,
    ) -> Result<AdminCreateUserResult, PdmError> {
        self.post_maybe_email(ADMIN_USERS_PATH, request).await
    }

    pub async fn admin_update_user(
        &self,
        user_id: i64,
        request: &AdminUpdateUserRequest,
    ) -> Result<Value, PdmError> {
        self.patch_json(&format!("{ADMIN_USERS_PATH}/{user_id}"), request)
            .await
    }

    pub async fn admin_set_password(
        &self,
        user_id: i64,
        request: &AdminSetPasswordRequest,
    ) -> Result<AdminSetPasswordResult, PdmError> {
        self.post_maybe_email(&format!("{ADMIN_USERS_PATH}/{user_id}/password"), request)
            .await
    }

    pub async fn admin_sign_out_user(&self, user_id: i64) -> Result<AdminSignOutResult, PdmError> {
        self.post_no_body(&format!("{ADMIN_USERS_PATH}/{user_id}/sign-out"))
            .await
    }

    pub async fn disable_user(
        &self,
        user_id: i64,
        request: &DisableUserRequest,
    ) -> Result<User, PdmError> {
        self.post_json(&format!("/api/v1/users/{user_id}/disable"), request)
            .await
    }

    pub async fn enable_user(&self, user_id: i64) -> Result<User, PdmError> {
        self.post_no_body(&format!("/api/v1/users/{user_id}/enable"))
            .await
    }

    pub async fn admin_projects(
        &self,
        limit: u32,
        offset: usize,
    ) -> Result<AdminProjectList, PdmError> {
        let (limit, offset) = (limit.to_string(), offset.to_string());
        self.get_json_query(
            ADMIN_PROJECTS_PATH,
            &[("limit", &limit), ("offset", &offset)],
        )
        .await
    }

    pub async fn admin_project(&self, project: &str) -> Result<AdminProjectDetail, PdmError> {
        self.get_json(&format!(
            "{ADMIN_PROJECTS_PATH}/{}",
            encode_segment(project)
        ))
        .await
    }

    pub async fn admin_update_project(
        &self,
        project: &str,
        request: &AdminUpdateProjectRequest,
    ) -> Result<AdminProjectDetail, PdmError> {
        self.patch_json(
            &format!("{ADMIN_PROJECTS_PATH}/{}", encode_segment(project)),
            request,
        )
        .await
    }

    /// Everything that one person has checked out in a repository.
    pub async fn admin_release_repository(
        &self,
        project: &str,
        repo: &str,
        request: &AdminReleaseRequest,
    ) -> Result<Value, PdmError> {
        self.post_json(
            &format!(
                "{ADMIN_PROJECTS_PATH}/{}/repositories/{}/release",
                encode_segment(project),
                encode_segment(repo)
            ),
            request,
        )
        .await
    }

    pub async fn admin_settings(&self) -> Result<AdminSettings, PdmError> {
        self.get_json(ADMIN_SETTINGS_PATH).await
    }

    pub async fn admin_server_settings(&self) -> Result<AdminServerSettings, PdmError> {
        self.get_json(ADMIN_SETTINGS_PATH).await
    }

    pub async fn save_admin_settings(
        &self,
        request: &SaveAdminSettingsRequest,
    ) -> Result<AdminServerSettings, PdmError> {
        self.put_json(ADMIN_SETTINGS_PATH, request).await
    }

    pub async fn save_admin_logo(
        &self,
        request: &SaveAdminLogoRequest,
    ) -> Result<AdminServerSettings, PdmError> {
        self.put_json(ADMIN_LOGO_PATH, request).await
    }

    pub async fn delete_admin_logo(
        &self,
        revision: Option<&str>,
    ) -> Result<AdminServerSettings, PdmError> {
        let query: Vec<(&str, String)> = revision
            .map(|revision| ("revision", revision.to_string()))
            .into_iter()
            .collect();
        self.send_json(
            Method::DELETE,
            ADMIN_LOGO_PATH,
            &query,
            None::<&()>,
            RequestAuth::Bearer,
            false,
        )
        .await
    }

    /// What was changed on the server, newest first. `query` has the filters.
    pub async fn admin_activity(
        &self,
        query: &[(&str, String)],
    ) -> Result<AdminActivityPage, PdmError> {
        self.get_admin_page("/api/v1/admin/activity", query).await
    }

    pub async fn admin_jobs(&self, query: &[(&str, String)]) -> Result<AdminJobsPage, PdmError> {
        self.get_admin_page("/api/v1/admin/jobs", query).await
    }

    async fn get_admin_page<T: DeserializeOwned>(
        &self,
        path: &str,
        query: &[(&str, String)],
    ) -> Result<T, PdmError> {
        self.send_json(
            Method::GET,
            path,
            query,
            None::<&()>,
            RequestAuth::Bearer,
            true,
        )
        .await
    }

    pub async fn cancel_job(&self, job: i64) -> Result<Value, PdmError> {
        self.post_no_body(&format!("/api/v1/jobs/{job}/cancel"))
            .await
    }

    /// Let a failed or cancelled job wait for a runner again.
    pub async fn retry_job(&self, job: i64) -> Result<Value, PdmError> {
        self.post_no_body(&format!("/api/v1/jobs/{job}/retry"))
            .await
    }

    pub async fn admin_tasks(&self) -> Result<AdminTaskList, PdmError> {
        self.get_json(ADMIN_TASKS_PATH).await
    }

    pub async fn run_admin_task(&self, task: &str) -> Result<Value, PdmError> {
        self.post_no_body(&format!("{ADMIN_TASKS_PATH}/{}/run", encode_segment(task)))
            .await
    }

    pub async fn save_admin_task_schedule(
        &self,
        task: &str,
        request: &SaveTaskScheduleRequest,
    ) -> Result<AdminTask, PdmError> {
        let path = format!("{ADMIN_TASKS_PATH}/{}/schedule", encode_segment(task));
        self.put_json(&path, request).await
    }

    pub async fn admin_webhooks(&self) -> Result<AdminWebhookList, PdmError> {
        self.get_json(ADMIN_WEBHOOKS_PATH).await
    }

    pub async fn create_admin_webhook(
        &self,
        request: &CreateAdminWebhookRequest,
    ) -> Result<AdminWebhook, PdmError> {
        self.post_json(ADMIN_WEBHOOKS_PATH, request).await
    }

    pub async fn update_admin_webhook(
        &self,
        webhook: i64,
        request: &UpdateAdminWebhookRequest,
    ) -> Result<AdminWebhook, PdmError> {
        self.patch_json(&format!("{ADMIN_WEBHOOKS_PATH}/{webhook}"), request)
            .await
    }

    pub async fn delete_admin_webhook(&self, webhook: i64) -> Result<Value, PdmError> {
        self.send_json(
            Method::DELETE,
            &format!("{ADMIN_WEBHOOKS_PATH}/{webhook}"),
            &[],
            None::<&()>,
            RequestAuth::Bearer,
            false,
        )
        .await
    }

    /// Sent once. The server waits up to 20 seconds for the other side.
    pub async fn test_admin_webhook(
        &self,
        webhook: i64,
    ) -> Result<AdminWebhookTestResult, PdmError> {
        let path = format!("{ADMIN_WEBHOOKS_PATH}/{webhook}/test");
        let url = self.config.endpoint_url(&path, &[])?;
        let limit = Some(ADMIN_TEST_LIMIT);
        self.send_once(&Method::POST, url, None, RequestAuth::Bearer, limit)
            .await
    }

    /// Sent once. The server answers after the email, which can take long, and
    /// without the answer nobody would know the password.
    async fn post_maybe_email<T: DeserializeOwned, B: Serialize>(
        &self,
        path: &str,
        body: &B,
    ) -> Result<T, PdmError> {
        let url = self.config.endpoint_url(path, &[])?;
        let body = serde_json::to_vec(body).map_err(|_| PdmError::RequestEncoding)?;
        let limit = Some(ADMIN_TEST_LIMIT);
        self.send_once(&Method::POST, url, Some(&body), RequestAuth::Bearer, limit)
            .await
    }
}

/// The settings of every connection of Studio.
fn build_http_client(
    config: &PdmClientConfig,
    trusted: &TrustedAuthorities,
    total_timeout: Option<Duration>,
) -> Result<reqwest::Client, PdmError> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(config.connect_timeout())
        .user_agent(config.user_agent())
        .redirect(reqwest::redirect::Policy::none());
    for authority in trusted.certificates() {
        builder = builder.add_root_certificate(authority.clone());
    }
    if let Some(timeout) = total_timeout {
        builder = builder.timeout(timeout);
    }
    builder.build().map_err(|_| PdmError::Transport {
        kind: TransportErrorKind::Other,
        status: None,
        retryable: false,
    })
}

fn encode_segment(segment: &str) -> String {
    utf8_percent_encode(segment, PATH_SEGMENT_ENCODE_SET).to_string()
}

fn encode_repo_path(path: &str) -> String {
    path.split('/')
        .map(encode_segment)
        .collect::<Vec<_>>()
        .join("/")
}

fn project_path(project: &str) -> String {
    format!("/api/v1/projects/{}", encode_segment(project))
}

fn repo_path(repo_id: i64) -> String {
    format!("/api/v1/repos/{repo_id}")
}

fn certificate_error_text(text: &str) -> bool {
    let lowered = text.to_ascii_lowercase();
    lowered.contains("certificate")
        || lowered.contains("unknownissuer")
        || lowered.contains("certnotvalid")
        || lowered.contains("invalid peer certificate")
        || lowered.contains("handshake failure")
}

fn is_certificate_error(error: &reqwest::Error) -> bool {
    if certificate_error_text(&error.to_string()) {
        return true;
    }
    let mut source = std::error::Error::source(error);
    while let Some(current) = source {
        if certificate_error_text(&current.to_string()) {
            return true;
        }
        source = current.source();
    }
    false
}

fn reqwest_error_kind(error: &reqwest::Error) -> TransportErrorKind {
    if error.is_timeout() {
        TransportErrorKind::Timeout
    } else if is_certificate_error(error) {
        TransportErrorKind::Certificate
    } else if error.is_connect() {
        TransportErrorKind::Connect
    } else if error.is_redirect() {
        TransportErrorKind::Redirect
    } else if error.is_request() || error.is_body() || error.is_decode() {
        TransportErrorKind::Protocol
    } else {
        TransportErrorKind::Other
    }
}

/// Error of a transfer with a signed URL. The URL is never kept.
fn transfer_error(operation: &'static str, error: &reqwest::Error) -> PdmError {
    PdmError::PresignedTransfer {
        operation,
        status: None,
        retryable: reqwest_error_kind(error).retryable(),
    }
}

fn map_reqwest_error(error: reqwest::Error) -> PdmError {
    let kind = reqwest_error_kind(&error);
    PdmError::Transport {
        kind,
        status: error.status().map(|status| status.as_u16()),
        retryable: kind.retryable(),
    }
}

#[cfg(test)]
mod certificate_classification_tests {
    use super::certificate_error_text;

    #[test]
    fn recognizes_certificate_failures_without_matching_plain_connect_errors() {
        assert!(certificate_error_text(
            "invalid peer certificate: UnknownIssuer"
        ));
        assert!(certificate_error_text("certificate verify failed"));
        assert!(!certificate_error_text(
            "tcp connect error: Connection refused"
        ));
    }
}
