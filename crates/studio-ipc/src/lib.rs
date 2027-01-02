//! Typed IPC contract between the Rust desktop backend and the React frontend.
//!
//! The wire contract is intentionally small at scaffold time: commands accept
//! and return typed request/response structs and events are tagged payloads.
//! Feature tasks add commands through this crate so TypeScript bindings and
//! Rust handlers remain explicit and secrets never cross the boundary.

use std::fmt;

use serde::{Deserialize, Serialize};

/// Event channel used for backend-to-frontend notifications.
pub const EVENT_CHANNEL: &str = "studio://event";

/// Request payload for the scaffold `ping` command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PingRequest {
    pub client: String,
}

/// Typed response returned by the scaffold `ping` command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PingResponse {
    pub pong: bool,
    pub service: String,
    pub version: String,
    pub echo: String,
}

/// Studio application version sourced from the synced package version.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioVersionResponse {
    pub version: String,
}

/// Typed request for the PDM `/healthz` health status/version.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdmHealthRequest {
    pub connection: AuthConnectionRequest,
}

/// Typed safesubset of PDM `/healthz` response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdmHealthResponse {
    pub status: String,
    pub service: String,
    pub version: String,
}

/// Stable IPC error envelope returned to the frontend.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IpcError {
    pub code: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub details: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}

impl IpcError {
    /// Create a deterministic IPC error without structured details.
    #[must_use]
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            details: None,
            request_id: None,
        }
    }

    /// Create a deterministic IPC error with sanitized structured details
    /// (validation diagnostics, merge conflicts, workflow guards).
    #[must_use]
    pub fn with_details(
        code: impl Into<String>,
        message: impl Into<String>,
        details: serde_json::Value,
    ) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            details: Some(details),
            request_id: None,
        }
    }

    /// Attach a PDM request correlation id (safe opaque server id).
    #[must_use]
    pub fn with_request_id(mut self, request_id: Option<String>) -> Self {
        self.request_id = request_id.filter(|value| !value.trim().is_empty());
        self
    }
}

impl fmt::Display for IpcError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for IpcError {}

/// Request to validate PDM client configuration without storing credentials.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidatePdmConfigRequest {
    pub base_url: String,
    #[serde(default)]
    pub allow_insecure_http: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_timeout_ms: Option<u64>,
}

/// Redacted summary of validated PDM client configuration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdmClientConfigSummary {
    pub base_url: String,
    pub allow_insecure_http: bool,
    pub user_agent: String,
    pub connect_timeout_ms: u64,
    pub request_timeout_ms: u64,
    pub max_retries: u32,
}

/// Connection parameters for auth commands. Contains no credentials.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthConnectionRequest {
    pub base_url: String,
    #[serde(default)]
    pub allow_insecure_http: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_timeout_ms: Option<u64>,
}

/// Login command request. Password is accepted over IPC but never persisted,
/// logged, or returned; custom Debug output redacts it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthLoginRequest {
    pub connection: AuthConnectionRequest,
    pub username: String,
    pub password: String,
}

/// Passwords are only passed on to the server. Debug output redacts them.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthChangePasswordRequest {
    pub connection: AuthConnectionRequest,
    pub current_password: String,
    pub new_password: String,
}

impl fmt::Debug for AuthChangePasswordRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AuthChangePasswordRequest")
            .field("connection", &self.connection)
            .field("current_password", &"[REDACTED]")
            .field("new_password", &"[REDACTED]")
            .finish()
    }
}

impl fmt::Debug for AuthLoginRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AuthLoginRequest")
            .field("connection", &self.connection)
            .field("username", &self.username)
            .field("password", &"[REDACTED]")
            .finish()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SetupStateIpc {
    Required,
    Done,
    Unsupported,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupCompanyIpc {
    pub name: String,
    /// The logo as a `data:` URL.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupStatusResponse {
    pub state: SetupStateIpc,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub company: Option<SetupCompanyIpc>,
}

/// The setup code is accepted over IPC but never persisted, logged, or
/// returned; custom Debug output redacts it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupVerifyRequest {
    pub connection: AuthConnectionRequest,
    pub code: String,
}

impl fmt::Debug for SetupVerifyRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SetupVerifyRequest")
            .field("connection", &self.connection)
            .field("code", &"[REDACTED]")
            .finish()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SetupCheckIpc {
    Ok,
    Error,
    NotConfigured,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupChecksResponse {
    pub database: SetupCheckIpc,
    pub storage: SetupCheckIpc,
    pub email: SetupCheckIpc,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupCompanyInputIpc {
    pub name: String,
    pub time_zone: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo_base64: Option<String>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupAdministratorIpc {
    pub username: String,
    pub email: String,
    pub password: String,
}

impl fmt::Debug for SetupAdministratorIpc {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SetupAdministratorIpc")
            .field("username", &self.username)
            .field("email", &self.email)
            .field("password", &"[REDACTED]")
            .finish()
    }
}

/// Finish the setup. Code and password are redacted like in
/// [`SetupVerifyRequest`] and [`AuthLoginRequest`].
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupCompleteRequest {
    pub connection: AuthConnectionRequest,
    pub code: String,
    pub company: SetupCompanyInputIpc,
    pub administrator: SetupAdministratorIpc,
    pub approvals: u8,
}

impl fmt::Debug for SetupCompleteRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SetupCompleteRequest")
            .field("connection", &self.connection)
            .field("code", &"[REDACTED]")
            .field("company", &self.company.name)
            .field("administrator", &self.administrator)
            .field("approvals", &self.approvals)
            .finish()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RunnerPhaseIpc {
    Waiting,
    JoinExpired,
    Offline,
    UpdateNeeded,
    Checking,
    Problem,
    Working,
    Ready,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerCheckIpc {
    pub status: String,
    pub code: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerProjectIpc {
    pub id: i64,
    pub slug: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerJobPlaceIpc {
    pub slug: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerCurrentJobIpc {
    pub id: i64,
    pub project: RunnerJobPlaceIpc,
    pub repo: RunnerJobPlaceIpc,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerIpc {
    pub id: i64,
    pub name: String,
    pub phase: RunnerPhaseIpc,
    pub os: String,
    pub version: String,
    pub cad_version: String,
    /// Runs commands written in repositories.
    pub allows_commands: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub check: Option<RunnerCheckIpc>,
    /// Absent when the runner works for all projects.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<RunnerProjectIpc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_job: Option<RunnerCurrentJobIpc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub joined_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub join_expires_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_heartbeat_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revoked_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnersListResponse {
    pub runners: Vec<RunnerIpc>,
    pub runner_image: String,
    /// Absent when the server keeps the files itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub storage_origin: Option<String>,
}

/// For the commands about one existing runner.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerRequest {
    pub connection: AuthConnectionRequest,
    pub runner_id: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerCreateRequest {
    pub connection: AuthConnectionRequest,
    pub name: String,
    /// Absent for all projects.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<i64>,
    /// Address of the server as the computer of the runner reaches it.
    pub server_address: String,
    pub allow_commands: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerReconnectRequest {
    pub connection: AuthConnectionRequest,
    pub runner_id: i64,
    pub server_address: String,
    pub allow_commands: bool,
}

/// The command holds the join key, because a person has to copy it. It is
/// returned once and never persisted or logged; Debug output redacts it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerConnectResponse {
    pub runner: RunnerIpc,
    pub command: String,
    pub expires_at: String,
}

impl fmt::Debug for RunnerConnectResponse {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RunnerConnectResponse")
            .field("runner", &self.runner)
            .field("command", &"[REDACTED]")
            .field("expires_at", &self.expires_at)
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerUpdateCommandResponse {
    pub command: String,
}

/// State of a part of the server. `not_set_up` is only for email.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AdminServerStateIpc {
    Working,
    NotWorking,
    NotChecked,
    NotSetUp,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminServerUsageIpc {
    pub used_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminServerDatabaseIpc {
    pub status: AdminServerStateIpc,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminServerStorageIpc {
    pub status: AdminServerStateIpc,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub address: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bucket: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access_key_set: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub used_bytes: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminServerEmailIpc {
    pub status: AdminServerStateIpc,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encryption: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password_set: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_sent_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
}

/// Status of the server for administrators. What the server cannot read is absent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminServerResponse {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub built_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disk: Option<AdminServerUsageIpc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory: Option<AdminServerUsageIpc>,
    pub database: AdminServerDatabaseIpc,
    pub storage: AdminServerStorageIpc,
    pub email: AdminServerEmailIpc,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminServerEmailTestRequest {
    pub connection: AuthConnectionRequest,
    pub to: String,
}

/// The test ran. Without `ok` it failed, and `error_code` says why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminServerTestResponse {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
}

/// A user as administrators see it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserIpc {
    pub id: i64,
    pub username: String,
    pub email: String,
    /// `admin`, `manager` or `member`.
    pub role: String,
    /// The limit that counts. Missing means no limit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_limit: Option<i64>,
    /// The limit is set for this person, not the default of the server.
    pub own_project_limit: bool,
    pub projects_owned: i64,
    pub projects_count: i64,
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_sign_in_at: Option<String>,
    pub disabled: bool,
    pub sessions: i64,
    /// Access tokens that work now. Missing when the server does not say it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access_tokens: Option<i64>,
    /// The account of the server itself.
    pub server_account: bool,
}

/// Settings of a server. `settings` has the names of the server, and every key
/// that it sent, because it wants all of them back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminSettingsResponse {
    /// Absent until the settings are saved for the first time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<String>,
    pub settings: serde_json::Value,
    pub has_logo: bool,
    /// `server.yaml` as it is saved.
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminSettingsSaveRequest {
    pub connection: AuthConnectionRequest,
    #[serde(default)]
    pub revision: Option<String>,
    pub settings: serde_json::Value,
}

/// Without `logo_base64` the logo is removed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminSettingsLogoRequest {
    pub connection: AuthConnectionRequest,
    #[serde(default)]
    pub revision: Option<String>,
    #[serde(default)]
    pub logo_base64: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminSettingsChangedByResponse {
    /// Absent when the server does not tell it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user: Option<AdminSettingsPersonIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminSettingsPersonIpc {
    pub id: i64,
    pub username: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUsersResponse {
    pub users: Vec<AdminUserIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserProjectIpc {
    pub slug: String,
    pub name: String,
    pub owner: bool,
    /// Names of the teams.
    pub teams: Vec<String>,
}

/// One repository. `project` and `repository` are slugs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserCheckedOutIpc {
    pub project: String,
    pub repository: String,
    pub since: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserDetailResponse {
    pub user: AdminUserIpc,
    pub projects: Vec<AdminUserProjectIpc>,
    pub checked_out: Vec<AdminUserCheckedOutIpc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SignInEmailIpc {
    Ready,
    NotSetUp,
    LocalAddress,
    UnusableAddress,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserOptionsResponse {
    pub role: String,
    /// Missing means no limit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_projects: Option<i64>,
    pub min_password_length: u32,
    pub change_temporary_password: bool,
    pub email: SignInEmailIpc,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserRequest {
    pub connection: AuthConnectionRequest,
    pub user_id: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminPasswordNewRequest {
    pub min_length: u32,
}

/// Debug output redacts the password.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminPasswordNewResponse {
    pub password: String,
}

impl fmt::Debug for AdminPasswordNewResponse {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AdminPasswordNewResponse")
            .field("password", &"[REDACTED]")
            .finish()
    }
}

/// Debug output redacts the password.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserCreateRequest {
    pub connection: AuthConnectionRequest,
    pub username: String,
    pub email: String,
    pub password: String,
    pub role: String,
    pub must_change_password: bool,
    pub send_email: bool,
}

impl fmt::Debug for AdminUserCreateRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AdminUserCreateRequest")
            .field("connection", &self.connection)
            .field("username", &self.username)
            .field("email", &self.email)
            .field("password", &"[REDACTED]")
            .field("role", &self.role)
            .field("must_change_password", &self.must_change_password)
            .field("send_email", &self.send_email)
            .finish()
    }
}

/// `failed`: the change was made, but the email did not go out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AdminUserEmailIpc {
    Sent,
    Failed,
    NotRequested,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserCreateResponse {
    pub id: i64,
    pub email: AdminUserEmailIpc,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserAddToTeamRequest {
    pub connection: AuthConnectionRequest,
    pub user_id: i64,
    pub project: String,
    pub team: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(tag = "kind")]
pub enum ProjectLimitIpc {
    Default,
    None,
    Own { projects: i64 },
}

/// Only what is set is changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserUpdateRequest {
    pub connection: AuthConnectionRequest,
    pub user_id: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_limit: Option<ProjectLimitIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserPasswordSetRequest {
    pub connection: AuthConnectionRequest,
    pub user_id: i64,
    pub send_email: bool,
}

/// Debug output redacts the password.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserPasswordSetResponse {
    pub email: AdminUserEmailIpc,
    /// Missing when the email went out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
}

impl fmt::Debug for AdminUserPasswordSetResponse {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AdminUserPasswordSetResponse")
            .field("email", &self.email)
            .field("password", &self.password.as_ref().map(|_| "[REDACTED]"))
            .finish()
    }
}

/// How many were still valid.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserSignOutResponse {
    pub sessions: i64,
    pub tokens: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserDeactivateRequest {
    pub connection: AuthConnectionRequest,
    pub user_id: i64,
    pub release_checked_out: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserReleaseRequest {
    pub connection: AuthConnectionRequest,
    pub user_id: i64,
    pub project: String,
    pub repository: String,
}

/// Which entries of a list to load: the newest, the ones `before` an entry, or
/// again all `down_to` an entry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminJobsRequest {
    pub connection: AuthConnectionRequest,
    #[serde(default)]
    pub before: Option<i64>,
    #[serde(default)]
    pub down_to: Option<i64>,
}

/// As `AdminJobsRequest`. Without `group` and `search` it is everything.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminActivityRequest {
    pub connection: AuthConnectionRequest,
    #[serde(default)]
    pub before: Option<i64>,
    #[serde(default)]
    pub down_to: Option<i64>,
    #[serde(default)]
    pub group: String,
    #[serde(default)]
    pub search: String,
}

/// A project or repository. A deleted one keeps its name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminPlaceIpc {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub deleted: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminJobRunnerIpc {
    pub id: i64,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminJobFailureIpc {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminJobIpc {
    pub id: i64,
    pub status: String,
    pub project: AdminPlaceIpc,
    pub repository: AdminPlaceIpc,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runner: Option<AdminJobRunnerIpc>,
    pub created_at: String,
    /// Since when it waits. Absent with an older server.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub queued_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failure: Option<AdminJobFailureIpc>,
    pub can_cancel: bool,
    pub can_retry: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminJobsResponse {
    /// Newest first.
    pub items: Vec<AdminJobIpc>,
    /// There are older ones.
    pub more: bool,
    /// Of all jobs, those that wait or run.
    pub open: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminJobRequest {
    pub connection: AuthConnectionRequest,
    pub job: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminActivityEventIpc {
    pub id: i64,
    pub at: String,
    pub action: String,
    pub group: String,
    /// Absent when it was the server itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub actor: Option<AdminSettingsPersonIpc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<AdminPlaceIpc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repository: Option<AdminPlaceIpc>,
    /// As the server sends it. The keys depend on the action.
    pub details: serde_json::Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminActivityResponse {
    /// Newest first.
    pub items: Vec<AdminActivityEventIpc>,
    /// There are older ones.
    pub more: bool,
}

/// A run of a task that is over. Each task fills in its own numbers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminTaskRunIpc {
    pub started_at: String,
    pub finished_at: String,
    /// `ok` or `failed`.
    pub result: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub files: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub damaged: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminTaskScheduleIpc {
    /// `never`, `day` or `sunday`.
    pub every: String,
    /// `HH:MM`.
    pub at: String,
    /// Only for the backup.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keep: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminTaskIpc {
    pub id: String,
    /// Absent when it cannot be changed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schedule: Option<AdminTaskScheduleIpc>,
    pub running: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_run: Option<AdminTaskRunIpc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_run_at: Option<String>,
    /// Why it cannot run, such as `no_backup_folder`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unavailable: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminTasksResponse {
    pub tasks: Vec<AdminTaskIpc>,
    /// The schedules follow this clock.
    pub time_zone: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminTaskRunRequest {
    pub connection: AuthConnectionRequest,
    pub task: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminTaskScheduleRequest {
    pub connection: AuthConnectionRequest,
    pub task: String,
    pub schedule: AdminTaskScheduleIpc,
}

/// A webhook for every project. The secret never comes back from the server.
/// Debug output redacts the address, which often has a key in it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminWebhookIpc {
    pub id: i64,
    pub name: String,
    pub url: String,
    pub events: Vec<String>,
    pub enabled: bool,
    pub has_secret: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_delivery: Option<AdminWebhookDeliveryIpc>,
}

impl fmt::Debug for AdminWebhookIpc {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AdminWebhookIpc")
            .field("id", &self.id)
            .field("name", &self.name)
            .field("url", &"[REDACTED]")
            .field("events", &self.events)
            .field("enabled", &self.enabled)
            .field("has_secret", &self.has_secret)
            .field("last_delivery", &self.last_delivery)
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminWebhookDeliveryIpc {
    pub at: String,
    /// `delivered`, `failed` or `waiting`.
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Debug output redacts address and secret.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminWebhookCreateRequest {
    pub connection: AuthConnectionRequest,
    pub name: String,
    pub url: String,
    pub events: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret: Option<String>,
}

impl fmt::Debug for AdminWebhookCreateRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AdminWebhookCreateRequest")
            .field("connection", &self.connection)
            .field("name", &self.name)
            .field("url", &"[REDACTED]")
            .field("events", &self.events)
            .field("secret", &self.secret.as_ref().map(|_| "[REDACTED]"))
            .finish()
    }
}

/// What is missing stays as it is. Debug output redacts address and secret.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminWebhookUpdateRequest {
    pub connection: AuthConnectionRequest,
    pub webhook_id: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub events: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret: Option<String>,
    /// Instead of `secret`.
    #[serde(default)]
    pub remove_secret: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
}

impl fmt::Debug for AdminWebhookUpdateRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AdminWebhookUpdateRequest")
            .field("connection", &self.connection)
            .field("webhook_id", &self.webhook_id)
            .field("name", &self.name)
            .field("url", &self.url.as_ref().map(|_| "[REDACTED]"))
            .field("events", &self.events)
            .field("secret", &self.secret.as_ref().map(|_| "[REDACTED]"))
            .field("remove_secret", &self.remove_secret)
            .field("enabled", &self.enabled)
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminWebhookRequest {
    pub connection: AuthConnectionRequest,
    pub webhook_id: i64,
}

/// Without `error` the message was delivered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminWebhookTestResponse {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// A project as administrators see it. Missing limits mean no limit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminProjectIpc {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub owner: AdminSettingsPersonIpc,
    pub visibility: String,
    pub archived: bool,
    pub repositories: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_repositories: Option<i64>,
    pub storage_used_bytes: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub storage_limit_bytes: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_change_at: Option<String>,
    /// Repositories that a deactivated user has checked out.
    pub blocked_repositories: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminProjectsResponse {
    pub projects: Vec<AdminProjectIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminProjectCheckedOutIpc {
    pub user_id: i64,
    pub username: String,
    pub since: String,
    /// The user is deactivated.
    pub disabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminProjectRepositoryIpc {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub size_bytes: i64,
    pub visibility: String,
    pub visibility_follows_project: bool,
    /// Missing means no limit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_file_bytes: Option<i64>,
    pub delete_merged_branch: bool,
    pub archived: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_change_at: Option<String>,
    pub checked_out: Vec<AdminProjectCheckedOutIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminProjectDetailResponse {
    pub project: AdminProjectIpc,
    pub approvals: i64,
    pub ask_again: bool,
    pub repositories: Vec<AdminProjectRepositoryIpc>,
    /// Number of the open pull request with a change of the approvals.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approvals_pull_request: Option<i64>,
}

/// `project` is a slug.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminProjectRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminProjectCreateRequest {
    pub connection: AuthConnectionRequest,
    pub slug: String,
    pub name: String,
    pub owner_id: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminProjectCreateResponse {
    pub slug: String,
    pub name: String,
}

/// Keeps `null` (no limit) apart from a missing field (no change).
fn null_is_a_value<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::deserialize(deserializer).map(Some)
}

/// Only what is there is changed. `null` is no limit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminProjectUpdateRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visibility: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner_id: Option<i64>,
    #[serde(
        default,
        deserialize_with = "null_is_a_value",
        skip_serializing_if = "Option::is_none"
    )]
    pub storage_limit_bytes: Option<Option<i64>>,
    #[serde(
        default,
        deserialize_with = "null_is_a_value",
        skip_serializing_if = "Option::is_none"
    )]
    pub max_repositories: Option<Option<i64>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminProjectApprovalsRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
    pub approvals: i64,
    pub ask_again: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminProjectApprovalsResponse {
    pub pull_request: i64,
}

/// Without `repository` the whole project.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminProjectArchiveRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    pub archived: bool,
}

/// Only what is there is changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminRepositoryUpdateRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
    pub repository: String,
    /// `project` follows the project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visibility: Option<String>,
    /// `null` is no limit.
    #[serde(
        default,
        deserialize_with = "null_is_a_value",
        skip_serializing_if = "Option::is_none"
    )]
    pub max_file_bytes: Option<Option<i64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delete_merged_branch: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminRepositoryReleaseRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
    pub repository: String,
    pub user_id: i64,
}

/// Credential-free user summary returned by auth commands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthUserSummary {
    pub id: i64,
    pub username: String,
    pub email: String,
    pub is_instance_admin: bool,
    #[serde(default)]
    pub disabled: bool,
    pub created_at: String,
    /// Missing from a server without roles.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub can_create_projects: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub projects_owned: Option<i64>,
    /// With `projects_owned`, a missing value means no limit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_limit: Option<i64>,
    /// The password is temporary and has to be replaced before anything else.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub must_change_password: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_password_length: Option<u32>,
}

/// Credential-free authentication status returned to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatusResponse {
    pub authenticated: bool,
    pub base_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user: Option<AuthUserSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token_kind: Option<AuthTokenKindResponse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<AuthStatusReason>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthTokenKindResponse {
    Session,
    ApiToken,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthStatusReason {
    SessionExpired,
    Unauthorized,
    LoggedOut,
    InvalidStoredCredential,
    BootstrapTokenRejected,
    TokenRevoked,
}

impl AuthStatusReason {
    #[must_use]
    pub fn code(self) -> &'static str {
        match self {
            Self::SessionExpired => "session_expired",
            Self::Unauthorized => "unauthorized",
            Self::LoggedOut => "logged_out",
            Self::InvalidStoredCredential => "invalid_stored_credential",
            Self::BootstrapTokenRejected => "bootstrap_token_rejected",
            Self::TokenRevoked => "token_revoked",
        }
    }
}

/// Credential-free API token metadata returned to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthApiTokenSummary {
    pub id: i64,
    pub user_id: i64,
    pub name: String,
    pub prefix: String,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revoked_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_used_at: Option<String>,
    pub active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthApiTokenListResponse {
    pub tokens: Vec<AuthApiTokenSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthIssueApiTokenRequest {
    pub connection: AuthConnectionRequest,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<String>,
    #[serde(default)]
    pub use_as_active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthRevokeApiTokenRequest {
    pub connection: AuthConnectionRequest,
    pub token_id: i64,
}

// ---------------------------------------------------------------------------
// Read-only repository browsing DTOs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseProjectsRequest {
    pub connection: AuthConnectionRequest,
    #[serde(default)]
    pub include_archived: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseProject {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub owner_id: i64,
    pub visibility: String,
    pub config_repo_id: Option<i64>,
    pub degraded_policy: bool,
    pub storage_quota_bytes: Option<i64>,
    pub archived_at: Option<String>,
    pub deleted_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseProjectsResponse {
    pub projects: Vec<BrowseProject>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateProjectRequest {
    pub connection: AuthConnectionRequest,
    pub name: String,
    pub slug: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visibility: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRepositoryRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
    pub slug: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visibility: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserIpc {
    pub id: i64,
    pub username: String,
    pub email: String,
    pub is_instance_admin: bool,
    pub disabled: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsersListRequest {
    pub connection: AuthConnectionRequest,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsersListResponse {
    pub users: Vec<UserIpc>,
    pub total: usize,
    pub limit: usize,
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectUsersRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectUsersResponse {
    pub project_slug: String,
    pub users: Vec<UserIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTeamMemberIpc {
    pub id: i64,
    pub project_id: i64,
    pub team_slug: String,
    pub user_id: i64,
    pub username: String,
    pub email: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assigned_by: Option<i64>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamMembersListRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
    pub team: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamMembersReplaceRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
    pub team: String,
    #[serde(default)]
    pub user_ids: Vec<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamMembersResponse {
    pub project_slug: String,
    pub team_slug: String,
    pub members: Vec<ProjectTeamMemberIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTeamsRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTeamIpc {
    pub slug: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTeamsResponse {
    pub project_slug: String,
    pub teams: Vec<ProjectTeamIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectStorageRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectStorageResponse {
    pub used_bytes: i64,
    /// Missing means no limit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit_bytes: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalSettingsGetRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectiveApprovalPolicyIpc {
    pub team: String,
    pub needed: i64,
    pub ask_again: bool,
    pub defaulted: bool,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectApprovalSettingsUpdateRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
    pub team: String,
    pub needed: i64,
    pub ask_again: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalSettingsPRSummaryIpc {
    pub number: i64,
    pub pull_request_number: i64,
    pub branch: String,
    pub pull_request_branch: String,
    pub target_branch: String,
    pub state: String,
    pub title: String,
    pub repo_id: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit_sha: Option<String>,
    pub created: bool,
    pub updated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectApprovalSettingsUpdateResponse {
    #[serde(flatten)]
    pub summary: ApprovalSettingsPRSummaryIpc,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pull_request: Option<ApprovalSettingsPRSummaryIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseRepositoriesRequest {
    pub connection: AuthConnectionRequest,
    pub project: String,
    #[serde(default)]
    pub include_archived: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseRepository {
    pub id: i64,
    pub project_id: i64,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub default_branch: String,
    pub visibility: String,
    pub is_config_repo: bool,
    pub forked_from_repo_id: Option<i64>,
    pub forked_from_label: String,
    pub forked_from_sha: String,
    pub archived_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseRepositoriesResponse {
    pub repositories: Vec<BrowseRepository>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseTreeRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default)]
    pub recursive: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseTreeEntry {
    pub path: String,
    pub name: String,
    pub entry_type: String,
    pub sha256: Option<String>,
    pub size_bytes: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseTreeResponse {
    pub repo_id: i64,
    pub branch: Option<String>,
    pub commit_sha: String,
    pub path: String,
    pub recursive: bool,
    pub entries: Vec<BrowseTreeEntry>,
    pub total: usize,
    pub limit: usize,
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseFileRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseFileMetadata {
    pub repo_id: i64,
    pub branch: Option<String>,
    pub commit_sha: String,
    pub path: String,
    pub sha256: String,
    pub size_bytes: i64,
    pub binary: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseFileContentResponse {
    #[serde(flatten)]
    pub metadata: BrowseFileMetadata,
    pub cache_hit: bool,
    pub repaired_corrupt: bool,
    pub bytes_downloaded: u64,
    pub text_content: Option<String>,
    pub text_truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseCommitsRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseCommit {
    pub sha: String,
    pub tree_sha: String,
    pub parents: Vec<String>,
    pub author_name: String,
    pub author_email: String,
    pub authored_at: String,
    pub committer_name: String,
    pub committer_email: String,
    pub committed_at: String,
    pub subject: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseCommitListResponse {
    pub repo_id: i64,
    pub branch: Option<String>,
    pub start_commit_sha: String,
    pub commits: Vec<BrowseCommit>,
    pub total: usize,
    pub limit: usize,
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseCommitRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub commit_sha: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseCommitChangesRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub commit_sha: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseChangedPath {
    pub path: String,
    pub change_type: String,
    pub binary: bool,
    pub old_sha256: Option<String>,
    pub old_size_bytes: i64,
    pub new_sha256: Option<String>,
    pub new_size_bytes: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseCommitChangesResponse {
    pub repo_id: i64,
    pub commit_sha: String,
    pub base_sha: String,
    pub changes: Vec<BrowseChangedPath>,
    pub total: usize,
    pub limit: usize,
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseCommitDiffRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub commit_sha: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseCompareRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub base: String,
    pub head: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseFileDiff {
    pub path: String,
    pub change_type: String,
    pub binary: bool,
    pub old_sha256: Option<String>,
    pub old_size_bytes: i64,
    pub new_sha256: Option<String>,
    pub new_size_bytes: i64,
    pub diff: String,
    pub binary_summary: String,
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseDiffResponse {
    pub repo_id: i64,
    pub base_sha: String,
    pub commit_sha: String,
    pub files: Vec<BrowseFileDiff>,
    pub total: usize,
    pub limit: usize,
    pub offset: usize,
}

// ---------------------------------------------------------------------------
// Workspace checkout / check-in / lock workflow DTOs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCheckoutRequest {
    pub connection: AuthConnectionRequest,
    pub workspace_root: String,
    pub repo_id: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repo_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(default)]
    pub paths: Vec<String>,
    #[serde(default)]
    pub partial: bool,
    #[serde(default)]
    pub create_branch: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceAppendRequest {
    pub connection: AuthConnectionRequest,
    pub workspace_root: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paths: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub partial: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCheckinRequest {
    pub connection: AuthConnectionRequest,
    pub workspace_root: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idempotency_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceHeartbeatRequest {
    pub connection: AuthConnectionRequest,
    pub workspace_root: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTransferLockRequest {
    pub connection: AuthConnectionRequest,
    pub workspace_root: String,
    pub lock_id: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceReleaseLocksRequest {
    pub connection: AuthConnectionRequest,
    pub workspace_root: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLoadRequest {
    pub workspace_root: String,
    /// Answer at once, without looking at the working files.
    #[serde(default)]
    pub metadata_only: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLockConflictIpc {
    pub path: String,
    pub owner_id: i64,
    pub lock_group_id: String,
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileIpc {
    pub path: String,
    pub sha256: String,
    pub size_bytes: i64,
    pub base_commit_sha: String,
    pub locked: bool,
    pub writable: bool,
    pub lock_id: Option<i64>,
    pub lock_group_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceMetadataIpc {
    pub version: u32,
    pub project_id: i64,
    pub repo_id: i64,
    pub project_slug: Option<String>,
    pub repo_slug: Option<String>,
    pub branch: String,
    pub base_commit_sha: String,
    pub lock_scope: String,
    pub lock_group_id: String,
    pub partial: bool,
    pub lock_expires_at: Option<String>,
    /// The server dropped the lock: nobody gave it back here.
    pub lock_lost: bool,
    pub conflicts: Vec<WorkspaceLockConflictIpc>,
    pub excluded_paths: Vec<String>,
    pub files: Vec<WorkspaceFileIpc>,
    pub has_pending_checkin: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceChangeIpc {
    pub action: String,
    pub path: String,
    pub sha256: Option<String>,
    pub size_bytes: i64,
    pub writable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLockStateIpc {
    pub has_lock_group: bool,
    pub lock_group_id: String,
    pub expires_at: Option<String>,
    pub expired: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceMaterializedFileIpc {
    pub path: String,
    pub sha256: String,
    pub size_bytes: i64,
    pub locked: bool,
    pub writable: bool,
    pub lock_id: Option<i64>,
    pub status: String,
    pub cache_hit: bool,
    pub repaired_corrupt: bool,
    pub bytes_downloaded: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCheckoutResponse {
    pub metadata: WorkspaceMetadataIpc,
    pub files: Vec<WorkspaceMaterializedFileIpc>,
    pub local_conflicts: Vec<String>,
    /// Files changed here that were moved out of the repository folder.
    pub kept_files: Vec<WorkspaceKeptFileIpc>,
    pub workspace_path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceKeptFileIpc {
    pub path: String,
    /// Where the file is now.
    pub location: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRepositoryCheckoutRequest {
    pub connection: AuthConnectionRequest,
    pub workspace_folder: String,
    pub project_slug: String,
    pub repo_slug: String,
    pub repo_id: i64,
    pub branch: String,
    #[serde(default)]
    pub create_branch: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLockHolderIpc {
    pub id: i64,
    pub username: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRepositoryLockIpc {
    pub id: i64,
    pub lock_group_id: String,
    pub scope: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub holder: WorkspaceLockHolderIpc,
    pub created_at: String,
    #[serde(default)]
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLocksRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLocksResponse {
    pub locks: Vec<WorkspaceRepositoryLockIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseBranchesRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseBranch {
    pub name: String,
    pub head_commit_sha: String,
    pub default: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseBranchesResponse {
    pub repo_id: i64,
    pub branches: Vec<BrowseBranch>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCheckinResultIpc {
    pub repo_id: i64,
    pub branch: String,
    pub base_commit_sha: String,
    pub commit_sha: String,
    pub request_hash: String,
    pub idempotency_key: String,
    pub changed_paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCheckinResponse {
    pub metadata: WorkspaceMetadataIpc,
    pub result: WorkspaceCheckinResultIpc,
    pub uploaded_objects: u64,
    pub skipped_present_objects: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceHeartbeatResultIpc {
    pub repo_id: i64,
    pub lock_group_id: String,
    pub extended_paths: Vec<String>,
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceHeartbeatResponse {
    pub metadata: WorkspaceMetadataIpc,
    pub result: WorkspaceHeartbeatResultIpc,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileLockIpc {
    pub id: i64,
    pub repo_id: i64,
    pub owner_id: i64,
    pub lock_group_id: String,
    pub scope: String,
    pub path: String,
    pub expires_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTransferResponse {
    pub metadata: WorkspaceMetadataIpc,
    pub lock: WorkspaceFileLockIpc,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLockReleaseResultIpc {
    pub repo_id: i64,
    pub lock_group_id: String,
    pub released_paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceReleaseResponse {
    pub metadata: WorkspaceMetadataIpc,
    pub result: WorkspaceLockReleaseResultIpc,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLoadResponse {
    pub exists: bool,
    pub metadata: Option<WorkspaceMetadataIpc>,
    /// Missing when the working files were not checked.
    pub changes: Option<Vec<WorkspaceChangeIpc>>,
    pub lock_state: Option<WorkspaceLockStateIpc>,
}

// ---------------------------------------------------------------------------
// Notification inbox and SSE stream DTOs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationIpc {
    pub id: i64,
    pub project_id: i64,
    pub repo_id: Option<i64>,
    pub recipient_user_id: i64,
    pub event_type: String,
    pub actor_id: Option<i64>,
    pub target_type: String,
    pub target_id: String,
    pub summary_payload: serde_json::Value,
    pub is_read: bool,
    pub read_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationsListRequest {
    pub connection: AuthConnectionRequest,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub event_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub read: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationsListResponse {
    pub notifications: Vec<NotificationIpc>,
    pub unread_count: usize,
    pub unread_count_capped: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationsMarkReadRequest {
    pub connection: AuthConnectionRequest,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ids: Option<Vec<i64>>,
    #[serde(default)]
    pub all: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationsMarkReadResponse {
    pub updated: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationsStreamStartRequest {
    pub connection: AuthConnectionRequest,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationsStreamStartResponse {
    pub started: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationsStreamStopResponse {
    pub stopped: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NotificationStreamStateKind {
    Connecting,
    Connected,
    Reconnecting,
    Unauthorized,
    Stopped,
    Offline,
}

// ---------------------------------------------------------------------------
// WorkItem, attachment, and pull-request workflow DTOs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemAttachmentIpc {
    pub id: i64,
    pub work_item_id: i64,
    pub repo_id: i64,
    pub project_id: i64,
    pub path: String,
    pub content_type: String,
    pub size_bytes: i64,
    pub sha256: String,
    pub uploaded_by: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemRelationIpc {
    pub id: i64,
    pub src_item_id: i64,
    pub dst_item_id: i64,
    pub relation_type: String,
    pub src_number: i64,
    pub dst_number: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemReviewIpc {
    pub id: i64,
    pub work_item_id: i64,
    pub reviewer_id: i64,
    pub reviewer_username: String,
    pub status: String,
    pub commit_sha: String,
    pub body: String,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemCommentIpc {
    pub id: i64,
    pub work_item_id: i64,
    pub author_id: i64,
    pub author_username: String,
    pub body: String,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestBlockerIpc {
    pub code: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub details: Option<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestMergeabilityIpc {
    pub mergeable: bool,
    #[serde(default)]
    pub blockers: Vec<PullRequestBlockerIpc>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemIpc {
    pub id: i64,
    pub repo_id: i64,
    pub number: i64,
    pub kind: String,
    pub issue_type_slug: String,
    pub title: String,
    pub body: String,
    pub state: String,
    pub author_id: i64,
    pub source_branch: String,
    pub target_branch: String,
    pub head_sha: String,
    pub labels: Vec<String>,
    pub fields: serde_json::Value,
    pub linked_paths: Vec<String>,
    pub attachments: Vec<WorkItemAttachmentIpc>,
    pub relations: Vec<WorkItemRelationIpc>,
    pub reviews: Vec<WorkItemReviewIpc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mergeability: Option<PullRequestMergeabilityIpc>,
    pub created_at: String,
    pub updated_at: String,
    pub closed_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemsListRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issue_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub has_attachments: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attachment_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attachment_content_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemsListResponse {
    pub work_items: Vec<WorkItemIpc>,
    pub total: usize,
    pub limit: usize,
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemDetailRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemDetailResponse {
    pub work_item: WorkItemIpc,
    pub comments: Vec<WorkItemCommentIpc>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemCreateRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub issue_type: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub labels: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fields: Option<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemPatchRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub labels: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fields: Option<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemCommentAddRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
    pub body: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemRelationAddRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
    pub relation_type: String,
    pub target_number: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemRelationRemoveRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
    pub relation_type: String,
    pub target_number: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemRelationRemoveResponse {
    pub removed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemLinkedPathsSetRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItemLinkedPathsResponse {
    pub work_item_id: i64,
    pub number: i64,
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentsListRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentsListResponse {
    pub work_item_id: i64,
    pub number: i64,
    pub attachments: Vec<WorkItemAttachmentIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentUploadRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
    pub local_file_path: String,
    pub path: String,
    pub content_type: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentUploadResponse {
    pub attachment: WorkItemAttachmentIpc,
    pub uploaded: bool,
    pub skipped_present: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentDownloadRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
    pub attachment_id: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentDownloadResponse {
    pub attachment: WorkItemAttachmentIpc,
    pub cache_hit: bool,
    pub repaired_corrupt: bool,
    pub bytes_downloaded: u64,
    pub text_content: Option<String>,
    pub text_truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentDeleteRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
    pub attachment_id: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestsListRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestsListResponse {
    pub pull_requests: Vec<WorkItemIpc>,
    pub total: usize,
    pub limit: usize,
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestCreateRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub title: String,
    pub source_branch: String,
    pub target_branch: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub labels: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestDiffRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestDetailRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestDetailResponse {
    pub pull_request: WorkItemIpc,
    pub reviews: Vec<WorkItemReviewIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestRequestReviewRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestReviewRequestMarkerIpc {
    pub id: i64,
    pub repo_id: i64,
    pub work_item_id: i64,
    pub pull_request_number: i64,
    pub requested_by: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requested_by_username: Option<String>,
    pub source_head: String,
    #[serde(default)]
    pub dismissed_review_ids: Vec<i64>,
    pub dismissed_count: i64,
    #[serde(default)]
    pub remaining_current_head_review_ids: Vec<i64>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestReviewRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit_sha: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestReleaseRequest {
    pub connection: AuthConnectionRequest,
    pub repo_id: i64,
    pub number: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolution: Option<String>,
}

// ---------------------------------------------------------------------------
// Local CAD application launch DTOs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CadCommandConfigIpc {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CadApplicationConfigIpc {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub extensions: Vec<String>,
    #[serde(default)]
    pub platforms: std::collections::BTreeMap<String, CadCommandConfigIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CadLaunchConfigIpc {
    pub version: u32,
    #[serde(default)]
    pub applications: Vec<CadApplicationConfigIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CadConfigSaveRequest {
    pub config: CadLaunchConfigIpc,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CadOpenWorkspaceFileRequest {
    pub workspace_root: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CadOpenWorkspaceFileResponse {
    pub application_id: String,
    pub application_name: String,
    pub file_path: String,
    pub program: String,
    pub args: Vec<String>,
    pub pid: u32,
}

// ---------------------------------------------------------------------------
// Redacted diagnostics DTOs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsRecordRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub level: Option<String>,
    pub component: String,
    pub code: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsRecordResponse {
    pub recorded: bool,
    pub sequence: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsEntryIpc {
    pub sequence: u64,
    pub timestamp: String,
    pub level: String,
    pub component: String,
    pub code: String,
    pub message: Option<String>,
    pub request_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsEntriesResponse {
    pub entries: Vec<DiagnosticsEntryIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsExportRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub destination: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsExportResponse {
    pub path: String,
    pub entries: usize,
    pub bytes: usize,
}

/// Colour theme chosen on this computer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemePreferenceIpc {
    System,
    Dark,
    Light,
}

/// Non-secret Studio settings DTO (`~/.parametron/studio/settings.toml`). A
/// missing value has not been chosen yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioSettingsIpc {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_url: Option<String>,
    pub allow_insecure_http: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace_folder: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<ThemePreferenceIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsLoadResponse {
    pub settings: StudioSettingsIpc,
    pub path: String,
    /// The settings file is read-only, so Studio cannot save settings.
    pub managed: bool,
    pub damaged: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backup_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}

/// Values to change; a missing value stays as it is.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsSaveRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allow_insecure_http: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace_folder: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<ThemePreferenceIpc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub freecad_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsMigrateLegacyRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_url: Option<String>,
    #[serde(default)]
    pub allow_insecure_http: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace_folder: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsMigrateLegacyResponse {
    pub settings: StudioSettingsIpc,
    pub migrated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreecadDiscoverResponse {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

/// A repository checked out on this computer, for one server and user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingOnEntryIpc {
    pub connection_key: String,
    pub project_slug: String,
    pub repo_slug: String,
    pub repo_id: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repo_name: Option<String>,
    pub branch: String,
    pub workspace_path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lock_group_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lock_expires_at: Option<String>,
    pub checked_out_at: String,
}

/// The newest repository browser selection, for one server and user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSelectionIpc {
    pub connection_key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repo_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    pub mode: String,
    pub tree_path: String,
    pub selected_file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit_sha: Option<String>,
}

/// What Studio remembers by itself.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioStateIpc {
    pub working_on: Vec<WorkingOnEntryIpc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub browser_selection: Option<BrowserSelectionIpc>,
    /// Addresses of the servers whose settings page was opened here.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub settings_seen: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StateLoadResponse {
    /// Missing when there is no readable state file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<StudioStateIpc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StateSaveRequest {
    pub state: StudioStateIpc,
}

/// Typed backend event payloads delivered on [`EVENT_CHANNEL`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum StudioEvent {
    /// Emitted once the Rust backend has finished setup.
    BackendReady { version: String },
    /// Emitted after login/logout/session validation/token changes.
    AuthChanged {
        authenticated: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    /// Notification SSE connection lifecycle changes.
    NotificationStreamState {
        state: NotificationStreamStateKind,
        #[serde(rename = "retryInMs", skip_serializing_if = "Option::is_none")]
        retry_in_ms: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        code: Option<String>,
    },
    /// One live notification received on the SSE stream (recipient-filtered by PDM).
    NotificationReceived { notification: NotificationIpc },
    /// Keepalive/heartbeat observed on the notification SSE stream.
    NotificationHeartbeat {},
    /// Emitted after WorkItem/attachment/PR mutations so views can refresh.
    WorkflowChanged {
        #[serde(rename = "entityType")]
        entity_type: String,
        #[serde(rename = "repoId")]
        repo_id: i64,
        number: i64,
        action: String,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ping_request_round_trips() {
        let request = PingRequest {
            client: "web".to_string(),
        };
        let encoded = serde_json::to_string(&request).expect("encode request");
        assert_eq!(encoded, r#"{"client":"web"}"#);
        let decoded: PingRequest = serde_json::from_str(&encoded).expect("decode request");
        assert_eq!(decoded, request);
    }

    #[test]
    fn ping_response_round_trips_with_camel_case_fields() {
        let response = PingResponse {
            pong: true,
            service: "parametron-studio".to_string(),
            version: "0.1.0".to_string(),
            echo: "web".to_string(),
        };
        let encoded = serde_json::to_string(&response).expect("encode response");
        assert!(encoded.contains(r#""pong":true"#));
        assert!(encoded.contains(r#""service":"parametron-studio""#));
        let decoded: PingResponse = serde_json::from_str(&encoded).expect("decode response");
        assert_eq!(decoded, response);
    }

    #[test]
    fn backend_ready_event_has_tagged_kind() {
        let event = StudioEvent::BackendReady {
            version: "0.1.0".to_string(),
        };
        let encoded = serde_json::to_string(&event).expect("encode event");
        assert_eq!(encoded, r#"{"kind":"backend-ready","version":"0.1.0"}"#);
        let decoded: StudioEvent = serde_json::from_str(&encoded).expect("decode event");
        assert_eq!(decoded, event);
    }

    #[test]
    fn setup_requests_redact_code_and_password_in_debug() {
        let request: SetupCompleteRequest = serde_json::from_value(serde_json::json!({
            "connection": {"baseUrl": "https://pdm.example.test"},
            "code": "K7QF-2M9X",
            "company": {"name": "Acme", "timeZone": "Europe/Istanbul"},
            "administrator": {"username": "elif", "email": "elif@acme.example", "password": "a-very-long-pass"},
            "approvals": 1
        }))
        .expect("request");
        let verify = SetupVerifyRequest {
            connection: request.connection.clone(),
            code: request.code.clone(),
        };
        let debug = format!("{request:?} {verify:?}");
        assert!(!debug.contains("K7QF") && !debug.contains("a-very-long-pass"));
    }

    #[test]
    fn auth_types_serialize_without_secret_material() {
        let login = AuthLoginRequest {
            connection: AuthConnectionRequest {
                base_url: "https://pdm.example.test".to_string(),
                allow_insecure_http: false,
                request_timeout_ms: Some(15000),
            },
            username: "alice".to_string(),
            password: "correct-horse-battery".to_string(),
        };
        assert!(!format!("{login:?}").contains("correct-horse-battery"));
        assert!(serde_json::to_string(&login)
            .expect("serialize")
            .contains("correct-horse-battery"));

        let status = AuthStatusResponse {
            authenticated: false,
            base_url: "https://pdm.example.test".to_string(),
            user: None,
            token_kind: None,
            expires_at: None,
            reason: Some(AuthStatusReason::Unauthorized),
        };
        let encoded = serde_json::to_string(&status).expect("status");
        assert!(encoded.contains(r#""reason":"unauthorized""#));
        assert!(!encoded.contains("token"));
    }

    #[test]
    fn auth_changed_event_has_tagged_kind() {
        let event = StudioEvent::AuthChanged {
            authenticated: false,
            reason: Some("unauthorized".to_string()),
        };
        let encoded = serde_json::to_string(&event).expect("encode event");
        assert_eq!(
            encoded,
            r#"{"kind":"auth-changed","authenticated":false,"reason":"unauthorized"}"#
        );
    }

    #[test]
    fn ipc_error_displays_code_and_message() {
        let error = IpcError::new("invalid_request", "client must not be empty");
        assert_eq!(
            error.to_string(),
            "invalid_request: client must not be empty"
        );
        let encoded = serde_json::to_string(&error).expect("encode error");
        assert_eq!(
            encoded,
            r#"{"code":"invalid_request","message":"client must not be empty"}"#
        );
    }

    #[test]
    fn browse_dtos_serialize_camel_case_and_never_include_download_urls() {
        let content = BrowseFileContentResponse {
            metadata: BrowseFileMetadata {
                repo_id: 7,
                branch: Some("main".to_string()),
                commit_sha: "abc".to_string(),
                path: "docs/a.txt".to_string(),
                sha256: "a".repeat(64),
                size_bytes: 12,
                binary: false,
            },
            cache_hit: true,
            repaired_corrupt: false,
            bytes_downloaded: 0,
            text_content: Some("hello".to_string()),
            text_truncated: false,
        };
        let encoded = serde_json::to_string(&content).expect("content json");
        assert!(encoded.contains("\"commitSha\":\"abc\""));
        assert!(encoded.contains("\"cacheHit\":true"));
        assert!(encoded.contains("\"textContent\":\"hello\""));
        assert!(!encoded.contains("download"));
        assert!(!encoded.contains("signature"));

        let tree = BrowseTreeEntry {
            path: "src/a.txt".to_string(),
            name: "a.txt".to_string(),
            entry_type: "file".to_string(),
            sha256: Some("b".repeat(64)),
            size_bytes: Some(4),
        };
        let encoded = serde_json::to_string(&tree).expect("tree json");
        assert!(encoded.contains("\"entryType\":\"file\""));
        assert!(encoded.contains("\"sizeBytes\":4"));

        let diff = BrowseFileDiff {
            path: "part.FCStd".to_string(),
            change_type: "modified".to_string(),
            binary: true,
            old_sha256: None,
            old_size_bytes: 10,
            new_sha256: None,
            new_size_bytes: 12,
            diff: String::new(),
            binary_summary: "binary changed".to_string(),
            truncated: false,
        };
        let encoded = serde_json::to_string(&diff).expect("diff json");
        assert!(encoded.contains("\"binarySummary\":\"binary changed\""));
        assert!(encoded.contains("\"truncated\":false"));
    }

    #[test]
    fn workspace_dtos_serialize_camel_case_and_never_include_presigned_urls() {
        let metadata = WorkspaceMetadataIpc {
            version: 1,
            project_id: 1,
            repo_id: 7,
            project_slug: Some("alpha".to_string()),
            repo_slug: Some("part".to_string()),
            branch: "main".to_string(),
            base_commit_sha: "base".to_string(),
            lock_scope: "dependencies".to_string(),
            lock_group_id: "group-1".to_string(),
            partial: false,
            lock_expires_at: Some("2099-01-01T00:00:00Z".to_string()),
            lock_lost: false,
            conflicts: Vec::new(),
            excluded_paths: vec!["library/bolt.FCStd".to_string()],
            files: vec![WorkspaceFileIpc {
                path: "parts/a.FCStd".to_string(),
                sha256: "a".repeat(64),
                size_bytes: 8,
                base_commit_sha: "base".to_string(),
                locked: true,
                writable: true,
                lock_id: Some(1),
                lock_group_id: "group-1".to_string(),
            }],
            has_pending_checkin: true,
        };
        let encoded = serde_json::to_string(&metadata).expect("metadata json");
        assert!(encoded.contains("\"baseCommitSha\":\"base\""));
        assert!(encoded.contains("\"lockGroupId\":\"group-1\""));
        assert!(encoded.contains("\"hasPendingCheckin\":true"));
        assert!(!encoded.contains("download"));
        assert!(!encoded.contains("upload"));
        assert!(!encoded.contains("signature"));
        assert!(!encoded.contains("token"));

        let transfer = WorkspaceTransferResponse {
            metadata,
            lock: WorkspaceFileLockIpc {
                id: 1,
                repo_id: 7,
                owner_id: 2,
                lock_group_id: "group-1".to_string(),
                scope: "dependencies".to_string(),
                path: "parts/a.FCStd".to_string(),
                expires_at: None,
                created_at: "now".to_string(),
            },
        };
        let encoded = serde_json::to_string(&transfer).expect("transfer json");
        assert!(encoded.contains("\"ownerId\":2"));
        assert!(encoded.contains("\"lockGroupId\":\"group-1\""));
    }

    #[test]
    fn notification_events_serialize_typed_payloads_without_secrets() {
        let state = StudioEvent::NotificationStreamState {
            state: NotificationStreamStateKind::Reconnecting,
            retry_in_ms: Some(500),
            code: Some("stream_closed".to_string()),
        };
        let encoded = serde_json::to_string(&state).expect("state json");
        assert_eq!(
            encoded,
            r#"{"kind":"notification-stream-state","state":"reconnecting","retryInMs":500,"code":"stream_closed"}"#
        );
        let heartbeat = StudioEvent::NotificationHeartbeat {};
        assert_eq!(
            serde_json::to_string(&heartbeat).expect("heartbeat json"),
            r#"{"kind":"notification-heartbeat"}"#
        );
        let received = StudioEvent::NotificationReceived {
            notification: NotificationIpc {
                id: 2,
                project_id: 1,
                repo_id: Some(7),
                recipient_user_id: 1,
                event_type: "issue.opened".to_string(),
                actor_id: Some(2),
                target_type: "work_item".to_string(),
                target_id: "2".to_string(),
                summary_payload: serde_json::json!({"summary": "Issue 2"}),
                is_read: false,
                read_at: None,
                created_at: "now".to_string(),
            },
        };
        let encoded = serde_json::to_string(&received).expect("received json");
        assert!(encoded.contains(r#""kind":"notification-received""#));
        assert!(encoded.contains(r#""eventType":"issue.opened""#));
        assert!(encoded.contains(r#""summaryPayload":{"summary":"Issue 2"}"#));
        assert!(!encoded.contains("token"));
        assert!(!encoded.contains("password"));
        assert!(!encoded.contains("download"));
    }

    #[test]
    fn workflow_dtos_and_error_details_serialize_without_presigned_urls() {
        let error = IpcError::with_details(
            "merge_conflict",
            "merge conflict",
            serde_json::json!({"conflicts":[{"path":"parts/a.FCStd","kind":"binary","reason":"both_modified"}]}),
        );
        let encoded = serde_json::to_string(&error).expect("error json");
        assert!(encoded.contains(r#""code":"merge_conflict""#));
        assert!(encoded.contains(r#""details":{"conflicts""#));
        let plain = IpcError::new("invalid_request", "bad request");
        assert_eq!(
            serde_json::to_string(&plain).expect("plain json"),
            r#"{"code":"invalid_request","message":"bad request"}"#
        );

        let item = WorkItemIpc {
            id: 101,
            repo_id: 7,
            number: 1,
            kind: "issue".to_string(),
            issue_type_slug: "defect".to_string(),
            title: "Bearing".to_string(),
            body: "".to_string(),
            state: "open".to_string(),
            author_id: 1,
            source_branch: String::new(),
            target_branch: String::new(),
            head_sha: String::new(),
            labels: vec![],
            fields: serde_json::json!({"priority":"high"}),
            linked_paths: vec!["parts/a.FCStd".to_string()],
            attachments: vec![WorkItemAttachmentIpc {
                id: 11,
                work_item_id: 101,
                repo_id: 7,
                project_id: 3,
                path: "a.pdf".to_string(),
                content_type: "application/pdf".to_string(),
                size_bytes: 10,
                sha256: "a".repeat(64),
                uploaded_by: 1,
                created_at: "now".to_string(),
            }],
            relations: vec![],
            reviews: vec![],
            mergeability: None,
            created_at: "now".to_string(),
            updated_at: "now".to_string(),
            closed_at: None,
        };
        let encoded = serde_json::to_string(&item).expect("item json");
        assert!(encoded.contains(r#""issueTypeSlug":"defect""#));
        assert!(encoded.contains(r#""linkedPaths":["parts/a.FCStd"]"#));
        assert!(!encoded.contains("download"));
        assert!(!encoded.contains("signature"));
        assert!(!encoded.contains("token"));

        let event = StudioEvent::WorkflowChanged {
            entity_type: "pull_request".to_string(),
            repo_id: 7,
            number: 5,
            action: "released".to_string(),
        };
        assert_eq!(
            serde_json::to_string(&event).expect("event json"),
            r#"{"kind":"workflow-changed","entityType":"pull_request","repoId":7,"number":5,"action":"released"}"#
        );
    }

    #[test]
    fn cad_dtos_serialize_camel_case_without_environment_material() {
        let response = CadOpenWorkspaceFileResponse {
            application_id: "freecad".to_string(),
            application_name: "FreeCAD".to_string(),
            file_path: "parts/a.FCStd".to_string(),
            program: "/usr/bin/freecad".to_string(),
            args: vec!["/tmp/ws/files/parts/a.FCStd".to_string()],
            pid: 4242,
        };
        let encoded = serde_json::to_string(&response).expect("response json");
        assert!(encoded.contains(r#""applicationId":"freecad""#));
        assert!(encoded.contains(r#""filePath":"parts/a.FCStd""#));
        assert!(encoded.contains(r#""pid":4242"#));
        assert!(!encoded.contains("token"));
        assert!(!encoded.contains("password"));
        assert!(!encoded.contains("env"));

        let config = CadLaunchConfigIpc {
            version: 1,
            applications: vec![CadApplicationConfigIpc {
                id: "freecad".to_string(),
                name: "FreeCAD".to_string(),
                extensions: vec!["fcstd".to_string()],
                platforms: std::collections::BTreeMap::from([(
                    "linux".to_string(),
                    CadCommandConfigIpc {
                        command: "/usr/bin/freecad".to_string(),
                        args: vec!["{file}".to_string()],
                    },
                )]),
            }],
        };
        let encoded = serde_json::to_string(&config).expect("config json");
        assert!(encoded.contains(r#""extensions":["fcstd"]"#));
        assert!(encoded.contains(r#""command":"/usr/bin/freecad""#));
        assert!(!encoded.contains("secret"));
    }

    #[test]
    fn diagnostics_and_request_id_dtos_serialize_without_secret_material() {
        let error =
            IpcError::new("forbidden", "access denied").with_request_id(Some("req-42".to_string()));
        let encoded = serde_json::to_string(&error).expect("error json");
        assert!(encoded.contains(r#""requestId":"req-42""#));
        let plain = IpcError::new("invalid_request", "bad");
        assert!(!serde_json::to_string(&plain)
            .expect("plain")
            .contains("requestId"));

        let response = DiagnosticsRecordResponse {
            recorded: true,
            sequence: 7,
        };
        let encoded = serde_json::to_string(&response).expect("record json");
        assert_eq!(encoded, r#"{"recorded":true,"sequence":7}"#);
        let export = DiagnosticsExportResponse {
            path: "/tmp/diagnostics.log".to_string(),
            entries: 2,
            bytes: 128,
        };
        assert!(serde_json::to_string(&export)
            .expect("export json")
            .contains(r#""entries":2"#));
        let request = DiagnosticsRecordRequest {
            level: Some("error".to_string()),
            component: "browse".to_string(),
            code: "forbidden".to_string(),
            message: None,
            request_id: Some("req-42".to_string()),
        };
        let encoded = serde_json::to_string(&request).expect("request json");
        assert!(encoded.contains(r#""component":"browse""#));
        assert!(encoded.contains(r#""requestId":"req-42""#));
        assert!(!encoded.contains("password"));
        assert!(!encoded.contains("token"));
    }
}
