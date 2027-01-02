//! Typed PDM HTTP API request/response models.
//!
//! These models mirror the published PDM OpenAPI field names and deliberately
//! keep values that PDM owns as data (for example workflow metadata or record
//! payloads) in typed containers without reimplementing PDM business rules.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::auth::SecretString;

/// Generic JSON payload used for PDM-owned nested structures.
pub type JsonValue = Value;

// ---------------------------------------------------------------------------
// Common / health / auth / users
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct HealthStatus {
    pub status: String,
    pub service: String,
    pub version: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct ReadinessStatus {
    pub status: String,
    pub service: String,
    pub version: String,
    #[serde(default)]
    pub checks: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: SecretString,
}

impl LoginRequest {
    #[must_use]
    pub fn new(username: impl Into<String>, password: impl Into<SecretString>) -> Self {
        Self {
            username: username.into(),
            password: password.into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: i64,
    pub username: String,
    pub email: String,
    #[serde(default)]
    pub is_instance_admin: bool,
    #[serde(default)]
    pub disabled: bool,
    #[serde(default)]
    pub created_at: String,
    /// `admin`, `manager` or `member`. Missing from a server without roles.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    /// Only `GET /api/v1/auth/me` answers with this and the next two.
    #[serde(
        default,
        rename = "can_create_projects",
        skip_serializing_if = "Option::is_none"
    )]
    pub can_create_projects: Option<bool>,
    #[serde(
        default,
        rename = "projects_owned",
        skip_serializing_if = "Option::is_none"
    )]
    pub projects_owned: Option<i64>,
    /// With `projects_owned`, a missing value means no limit.
    #[serde(
        default,
        rename = "project_limit",
        skip_serializing_if = "Option::is_none"
    )]
    pub project_limit: Option<i64>,
    /// The password is temporary. Until the user chose a new one the server
    /// refuses nearly every request. Missing from an older server.
    #[serde(
        default,
        rename = "must_change_password",
        skip_serializing_if = "Option::is_none"
    )]
    pub must_change_password: Option<bool>,
    #[serde(
        default,
        rename = "min_password_length",
        skip_serializing_if = "Option::is_none"
    )]
    pub min_password_length: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct UserSession {
    pub token: SecretString,
    pub token_type: String,
    pub expires_at: String,
    pub user: User,
    #[serde(default)]
    pub must_change_password: Option<bool>,
    #[serde(default)]
    pub min_password_length: Option<u32>,
}

/// Body of `POST /api/v1/auth/password`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ChangePasswordRequest {
    pub current_password: SecretString,
    pub new_password: SecretString,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ChangePasswordResponse {
    pub changed: bool,
}

/// Answer of `GET /api/v1/setup`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum SetupStateResponse {
    Required,
    Done {
        #[serde(default)]
        company: Option<SetupCompanyInfo>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct SetupCompanyInfo {
    pub name: String,
    #[serde(default)]
    pub has_logo: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VerifySetupRequest {
    pub code: SecretString,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct VerifySetupResponse {
    pub checks: SetupChecks,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct SetupChecks {
    pub database: SetupCheck,
    pub storage: SetupCheck,
    pub email: SetupCheck,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SetupCheck {
    Ok,
    Error,
    NotConfigured,
}

/// Body of `POST /api/v1/setup`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CompleteSetupRequest {
    pub code: SecretString,
    pub company: SetupCompanyInput,
    pub administrator: SetupAdministratorInput,
    pub approvals: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SetupCompanyInput {
    pub name: String,
    pub time_zone: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logo_base64: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SetupAdministratorInput {
    pub username: String,
    pub email: String,
    pub password: SecretString,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct UserList {
    #[serde(default)]
    pub users: Vec<User>,
    #[serde(default)]
    pub total: usize,
    #[serde(default)]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct LogoutResponse {
    pub revoked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CreateAPITokenRequest {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct APIToken {
    pub id: i64,
    pub user_id: i64,
    pub name: String,
    pub prefix: String,
    pub created_at: String,
    #[serde(default)]
    pub expires_at: Option<String>,
    #[serde(default)]
    pub revoked_at: Option<String>,
    #[serde(default)]
    pub last_used_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct IssuedAPIToken {
    pub token: SecretString,
    #[serde(flatten)]
    pub record: APIToken,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct APITokensResponse {
    #[serde(default)]
    pub tokens: Vec<APIToken>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct BootstrapStatus {
    pub disabled: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct BootstrapTokenResult {
    pub bootstrap_token: SecretString,
    pub token_type: String,
    pub rotated_at: String,
    pub rotated_by: i64,
}

// ---------------------------------------------------------------------------
// Projects, repositories, quota, lifecycle
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct ProjectTeam {
    #[serde(default)]
    pub slug: String,
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct ProjectUsersResponse {
    #[serde(default)]
    pub project_slug: String,
    #[serde(default)]
    pub users: Vec<User>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTeamMember {
    pub id: i64,
    #[serde(default)]
    pub project_id: i64,
    #[serde(default)]
    pub team_slug: String,
    pub user_id: i64,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub assigned_by: Option<i64>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct TeamMembersResult {
    #[serde(default)]
    pub project_slug: String,
    #[serde(default)]
    pub team_slug: String,
    #[serde(default)]
    pub members: Vec<ProjectTeamMember>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ReplaceTeamMembersRequest {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub user_ids: Vec<i64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub usernames: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct ProjectTeamsResponse {
    #[serde(default)]
    pub project_slug: String,
    #[serde(default)]
    pub teams: Vec<ProjectTeam>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct EffectiveApprovalPolicy {
    #[serde(default)]
    pub team: String,
    #[serde(default)]
    pub needed: i64,
    #[serde(default)]
    pub ask_again: bool,
    #[serde(default)]
    pub defaulted: bool,
    #[serde(default)]
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct UpdateApprovalSettingsRequest {
    pub team: String,
    pub needed: i64,
    pub ask_again: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct ApprovalSettingsPRSummary {
    #[serde(default)]
    pub number: i64,
    #[serde(default)]
    pub pull_request_number: i64,
    #[serde(default)]
    pub branch: String,
    #[serde(default)]
    pub pull_request_branch: String,
    #[serde(default)]
    pub target_branch: String,
    #[serde(default)]
    pub state: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub repo_id: i64,
    #[serde(default)]
    pub commit_sha: Option<String>,
    #[serde(default)]
    pub created: bool,
    #[serde(default)]
    pub updated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct ApprovalSettingsUpdateResult {
    #[serde(flatten)]
    pub summary: ApprovalSettingsPRSummary,
    #[serde(default)]
    pub pull_request: Option<ApprovalSettingsPRSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: i64,
    pub slug: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub owner_id: i64,
    #[serde(default)]
    pub visibility: String,
    #[serde(default)]
    pub config_repo_id: Option<i64>,
    #[serde(default)]
    pub degraded_policy: bool,
    #[serde(default)]
    pub storage_quota_bytes: Option<i64>,
    #[serde(default)]
    pub archived_at: Option<String>,
    #[serde(default)]
    pub deleted_at: Option<String>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct ProjectsResponse {
    #[serde(default)]
    pub projects: Vec<Project>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Repository {
    pub id: i64,
    pub project_id: i64,
    pub slug: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub default_branch: String,
    #[serde(default)]
    pub visibility: String,
    #[serde(default)]
    pub is_config_repo: bool,
    #[serde(default)]
    pub forked_from_repo_id: Option<i64>,
    #[serde(default)]
    pub forked_from_label: String,
    #[serde(default)]
    pub forked_from_sha: String,
    #[serde(default)]
    pub forked_from_source_deleted_at: Option<String>,
    #[serde(default)]
    pub archived_at: Option<String>,
    #[serde(default)]
    pub deleted_at: Option<String>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepositoriesResponse {
    #[serde(default)]
    pub repositories: Vec<Repository>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CreateProjectRequest {
    pub slug: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visibility: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub storage_quota_bytes: Option<i64>,
    /// Only an administrator can name someone else.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner_id: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CreateRepositoryRequest {
    pub slug: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visibility: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct UpdateProjectRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slug: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visibility: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct UpdateRepositoryRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slug: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visibility: Option<String>,
    /// `Some(true)` cannot be sent together with `visibility`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visibility_follows_project: Option<bool>,
    /// `Some(None)` is sent as `null`: no limit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_file_bytes: Option<Option<i64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delete_merged_branch: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct LifecycleDeleteRequest {
    pub confirm: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub force: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct ProjectDeleteResult {
    pub project_id: i64,
    pub slug: String,
    pub name: String,
    pub deleted_at: String,
    #[serde(default)]
    pub repositories: Vec<Value>,
    #[serde(default)]
    pub fork_references: usize,
    #[serde(default)]
    pub sync_plans: usize,
    #[serde(default)]
    pub forced: bool,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct RepositoryDeleteResult {
    pub repo_id: i64,
    pub project_id: i64,
    pub slug: String,
    pub name: String,
    pub deleted_at: String,
    #[serde(default)]
    pub fork_references: usize,
    #[serde(default)]
    pub sync_plans: usize,
    #[serde(default)]
    pub forced: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct ProjectStorageUsage {
    pub project_id: i64,
    pub storage_quota_bytes: Option<i64>,
    #[serde(default)]
    pub used_bytes: i64,
    #[serde(default)]
    pub reserved_bytes: i64,
    pub remaining_bytes: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct UpdateStorageQuotaRequest {
    pub storage_quota_bytes: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct PolicyDiagnostic {
    pub code: String,
    pub file: String,
    pub path: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct PolicyValidationResult {
    pub valid: bool,
    #[serde(default)]
    pub diagnostics: Vec<PolicyDiagnostic>,
}

// ---------------------------------------------------------------------------
// Read-only browsing: tree, files, commits, diffs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepoTreeEntry {
    pub path: String,
    pub name: String,
    #[serde(rename = "type")]
    pub entry_type: String,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub size_bytes: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepoTreeResult {
    pub repo_id: i64,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub commit_sha: String,
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub recursive: bool,
    #[serde(default)]
    pub entries: Vec<RepoTreeEntry>,
    #[serde(default)]
    pub total: usize,
    #[serde(default)]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepoFileMetadata {
    pub repo_id: i64,
    #[serde(default)]
    pub branch: Option<String>,
    pub commit_sha: String,
    pub path: String,
    pub sha256: String,
    pub size_bytes: i64,
    pub binary: bool,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default)]
    pub download_expires_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepoFileDownloadTarget {
    pub repo_id: i64,
    #[serde(default)]
    pub branch: Option<String>,
    pub commit_sha: String,
    pub path: String,
    pub sha256: String,
    pub size_bytes: i64,
    pub binary: bool,
    pub download_url: String,
    pub expires_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepoCommit {
    pub sha: String,
    #[serde(default)]
    pub tree_sha: String,
    #[serde(default)]
    pub parents: Vec<String>,
    #[serde(default)]
    pub author_name: String,
    #[serde(default)]
    pub author_email: String,
    #[serde(default)]
    pub authored_at: String,
    #[serde(default)]
    pub committer_name: String,
    #[serde(default)]
    pub committer_email: String,
    #[serde(default)]
    pub committed_at: String,
    #[serde(default)]
    pub subject: String,
    #[serde(default)]
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepoCommitList {
    pub repo_id: i64,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub start_commit_sha: String,
    #[serde(default)]
    pub commits: Vec<RepoCommit>,
    #[serde(default)]
    pub total: usize,
    #[serde(default)]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepoChangedPath {
    pub path: String,
    pub change_type: String,
    pub binary: bool,
    #[serde(default)]
    pub old_sha256: Option<String>,
    #[serde(default)]
    pub old_size_bytes: i64,
    #[serde(default)]
    pub new_sha256: Option<String>,
    #[serde(default)]
    pub new_size_bytes: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepoCommitChanges {
    pub repo_id: i64,
    pub commit_sha: String,
    #[serde(default)]
    pub base_sha: String,
    #[serde(default)]
    pub changes: Vec<RepoChangedPath>,
    #[serde(default)]
    pub total: usize,
    #[serde(default)]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepoFileDiff {
    pub path: String,
    pub change_type: String,
    pub binary: bool,
    #[serde(default)]
    pub old_sha256: Option<String>,
    #[serde(default)]
    pub old_size_bytes: i64,
    #[serde(default)]
    pub new_sha256: Option<String>,
    #[serde(default)]
    pub new_size_bytes: i64,
    #[serde(default)]
    pub diff: String,
    #[serde(default)]
    pub binary_summary: String,
    #[serde(default)]
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepoDiffResult {
    pub repo_id: i64,
    #[serde(default)]
    pub base_sha: String,
    pub commit_sha: String,
    #[serde(default)]
    pub files: Vec<RepoFileDiff>,
    #[serde(default)]
    pub total: usize,
    #[serde(default)]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
}

// ---------------------------------------------------------------------------
// Checkout / check-in / locks / object transfer
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CheckoutRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(default)]
    pub paths: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub partial: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub create_branch: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start_point: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct Branch {
    pub name: String,
    #[serde(default)]
    pub head_commit_sha: String,
    #[serde(default)]
    pub default: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct BranchListResult {
    #[serde(default)]
    pub repo_id: i64,
    #[serde(default)]
    pub branches: Vec<Branch>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepositoryLockHolder {
    pub id: i64,
    pub username: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepositoryLock {
    pub id: i64,
    #[serde(default)]
    pub lock_group_id: String,
    pub scope: String,
    #[serde(default)]
    pub path: Option<String>,
    pub holder: RepositoryLockHolder,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct RepositoryLocksResponse {
    #[serde(default)]
    pub locks: Vec<RepositoryLock>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct CheckoutFile {
    pub path: String,
    pub sha256: String,
    pub size_bytes: i64,
    #[serde(default)]
    pub base_commit_sha: String,
    pub locked: bool,
    pub writable: bool,
    #[serde(default)]
    pub lock_id: Option<i64>,
    #[serde(default)]
    pub lock_group_id: String,
    pub download_url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct LockConflict {
    pub path: String,
    #[serde(default)]
    pub owner_id: i64,
    #[serde(default)]
    pub lock_group_id: String,
    #[serde(default)]
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct CheckoutResult {
    pub repo_id: i64,
    pub project_id: i64,
    pub branch: String,
    #[serde(default)]
    pub base_commit_sha: String,
    pub lock_scope: String,
    pub lock_group_id: String,
    #[serde(default)]
    pub files: Vec<CheckoutFile>,
    #[serde(default)]
    pub partial: bool,
    #[serde(default)]
    pub conflicts: Vec<LockConflict>,
    #[serde(default)]
    pub excluded_paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CheckoutAppendRequest {
    pub lock_group_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paths: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub partial: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CheckinChange {
    pub path: String,
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CheckinRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    pub base_commit_sha: String,
    pub idempotency_key: String,
    pub changes: Vec<CheckinChange>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct CheckinResult {
    pub repo_id: i64,
    pub branch: String,
    pub base_commit_sha: String,
    pub commit_sha: String,
    pub request_hash: String,
    pub idempotency_key: String,
    #[serde(default)]
    pub changed_paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LockHeartbeatRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lock_group_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct LockHeartbeatResult {
    pub repo_id: i64,
    #[serde(default)]
    pub lock_group_id: String,
    #[serde(default)]
    pub extended_paths: Vec<String>,
    #[serde(default)]
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LockTransferRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct FileLock {
    pub id: i64,
    pub repo_id: i64,
    pub owner_id: i64,
    pub lock_group_id: String,
    pub scope: String,
    pub path: String,
    #[serde(default)]
    pub expires_at: Option<String>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct LockReleaseResult {
    pub repo_id: i64,
    pub lock_group_id: String,
    #[serde(default)]
    pub released_paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ObjectUploadTargetRequest {
    pub sha256: String,
    pub size_bytes: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct ObjectUploadTarget {
    pub sha256: String,
    pub size_bytes: i64,
    pub upload_url: String,
    pub expires_at: String,
    #[serde(default)]
    pub already_present: bool,
}

// ---------------------------------------------------------------------------
// Notifications and delivery observability
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct Notification {
    pub id: i64,
    pub project_id: i64,
    #[serde(default)]
    pub repo_id: Option<i64>,
    pub recipient_user_id: i64,
    pub event_type: String,
    #[serde(default)]
    pub actor_id: Option<i64>,
    pub target_type: String,
    pub target_id: String,
    #[serde(default)]
    pub summary_payload: Value,
    pub is_read: bool,
    #[serde(default)]
    pub read_at: Option<String>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct NotificationsResponse {
    #[serde(default)]
    pub notifications: Vec<Notification>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct MarkNotificationsReadRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ids: Option<Vec<i64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub all: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct MarkNotificationsReadResult {
    pub updated: i64,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct NotificationOutboxObservation {
    pub id: i64,
    pub project_id: i64,
    pub event_type: String,
    pub status: String,
    #[serde(default)]
    pub retry_count: i64,
    #[serde(default)]
    pub delivery_count: i64,
    #[serde(default)]
    pub debounce_until: String,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub dispatched_at: Option<String>,
    #[serde(default)]
    pub payload: Value,
    #[serde(default)]
    pub last_error: Option<String>,
    #[serde(default)]
    pub failure_code: Option<String>,
    #[serde(default)]
    pub audit_event_id: Option<i64>,
    #[serde(default)]
    pub audit_action: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct NotificationOutboxObservationList {
    #[serde(default)]
    pub outbox: Vec<NotificationOutboxObservation>,
    #[serde(default)]
    pub total: usize,
    #[serde(default)]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct NotificationDeliveryObservation {
    pub id: i64,
    pub project_id: i64,
    pub outbox_id: i64,
    pub endpoint_id: i64,
    #[serde(default)]
    pub endpoint_slug: String,
    #[serde(default)]
    pub endpoint_target_type: String,
    pub event_type: String,
    pub status: String,
    #[serde(default)]
    pub terminal: bool,
    #[serde(default)]
    pub attempt_count: i64,
    #[serde(default)]
    pub max_attempts: i64,
    #[serde(default)]
    pub next_attempt_at: String,
    #[serde(default)]
    pub last_error: Option<String>,
    #[serde(default)]
    pub failure_code: Option<String>,
    #[serde(default)]
    pub delivered_at: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub payload: Value,
    #[serde(default)]
    pub audit_action: Option<String>,
    #[serde(default)]
    pub audit_event_id: Option<i64>,
    #[serde(default)]
    pub rule_name: String,
    #[serde(default)]
    pub recipient_user_id: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct NotificationDeliveryObservationList {
    #[serde(default)]
    pub deliveries: Vec<NotificationDeliveryObservation>,
    #[serde(default)]
    pub total: usize,
    #[serde(default)]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
}

// ---------------------------------------------------------------------------
// WorkItems, attachments, pull requests
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct WorkItemRelation {
    pub id: i64,
    pub src_item_id: i64,
    pub dst_item_id: i64,
    pub relation_type: String,
    #[serde(default)]
    pub src_number: i64,
    #[serde(default)]
    pub dst_number: i64,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct WorkItemReview {
    pub id: i64,
    pub work_item_id: i64,
    pub reviewer_id: i64,
    #[serde(default)]
    pub reviewer_username: String,
    pub status: String,
    #[serde(default)]
    pub commit_sha: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct WorkItemAttachment {
    pub id: i64,
    pub work_item_id: i64,
    pub repo_id: i64,
    pub project_id: i64,
    pub path: String,
    pub content_type: String,
    pub size_bytes: i64,
    pub sha256: String,
    #[serde(default)]
    pub uploaded_by: i64,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default)]
    pub download_expires_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct WorkItemAttachmentRequest {
    pub path: String,
    pub content_type: String,
    pub sha256: String,
    pub size_bytes: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct AttachmentDownloadTarget {
    pub attachment_id: i64,
    pub path: String,
    pub content_type: String,
    pub sha256: String,
    pub size_bytes: i64,
    pub download_url: String,
    pub expires_at: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct WorkItemAttachmentList {
    pub work_item_id: i64,
    #[serde(default)]
    pub number: i64,
    #[serde(default)]
    pub attachments: Vec<WorkItemAttachment>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct PullRequestBlocker {
    pub code: String,
    pub message: String,
    #[serde(default)]
    pub details: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct PullRequestMergeability {
    #[serde(default)]
    pub mergeable: bool,
    #[serde(default)]
    pub blockers: Vec<PullRequestBlocker>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct WorkItem {
    pub id: i64,
    pub repo_id: i64,
    pub number: i64,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub issue_type_slug: String,
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub state: String,
    #[serde(default)]
    pub author_id: i64,
    #[serde(default)]
    pub source_branch: String,
    #[serde(default)]
    pub target_branch: String,
    #[serde(default)]
    pub head_sha: String,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub fields: Value,
    #[serde(default)]
    pub linked_paths: Vec<String>,
    #[serde(default)]
    pub attachments: Vec<WorkItemAttachment>,
    #[serde(default)]
    pub relations: Vec<WorkItemRelation>,
    #[serde(default)]
    pub reviews: Vec<WorkItemReview>,
    #[serde(default)]
    pub mergeability: Option<PullRequestMergeability>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub closed_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct WorkItemsResponse {
    #[serde(default)]
    pub work_items: Vec<WorkItem>,
    #[serde(default)]
    pub total: usize,
    #[serde(default)]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CreateIssueRequest {
    pub issue_type: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub labels: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fields: Option<Value>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct PatchWorkItemRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub labels: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fields: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AddCommentRequest {
    pub body: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct WorkItemComment {
    pub id: i64,
    pub work_item_id: i64,
    pub author_id: i64,
    #[serde(default)]
    pub author_username: String,
    pub body: String,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct CommentsResponse {
    #[serde(default)]
    pub comments: Vec<WorkItemComment>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AddRelationRequest {
    pub relation_type: String,
    pub target_number: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct LinkedPathsResult {
    pub work_item_id: i64,
    pub number: i64,
    #[serde(default)]
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SetLinkedPathsRequest {
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PullRequestDiffQuery {
    pub path: Option<String>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

impl PullRequestDiffQuery {
    #[must_use]
    pub fn pairs(&self) -> Vec<(&'static str, String)> {
        let mut query = Vec::new();
        push_opt(&mut query, "path", &self.path);
        push_opt(&mut query, "limit", &self.limit);
        push_opt(&mut query, "offset", &self.offset);
        query
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CreatePullRequestRequest {
    pub title: String,
    pub source_branch: String,
    pub target_branch: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub labels: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AddPullRequestReviewRequest {
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit_sha: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct PullRequestReviewRequestRecord {
    pub id: i64,
    pub repo_id: i64,
    #[serde(default)]
    pub work_item_id: i64,
    #[serde(default)]
    pub pull_request_number: i64,
    #[serde(default)]
    pub requested_by: i64,
    #[serde(default)]
    pub requested_by_username: String,
    #[serde(default)]
    pub source_head: String,
    #[serde(default)]
    pub dismissed_review_ids: Vec<i64>,
    #[serde(default)]
    pub dismissed_count: i64,
    #[serde(default)]
    pub remaining_current_head_review_ids: Vec<i64>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct ReviewsResponse {
    #[serde(default)]
    pub reviews: Vec<WorkItemReview>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct ReleasePullRequestRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolution: Option<String>,
}

// ---------------------------------------------------------------------------
// Durable records and audit evidence
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct NormalizedRecord {
    pub id: i64,
    pub package_id: i64,
    pub project_id: i64,
    pub repo_id: i64,
    #[serde(default)]
    pub commit_sha: String,
    #[serde(default)]
    pub job_id: i64,
    #[serde(default)]
    pub sequence: i64,
    pub family: String,
    #[serde(default)]
    pub record_key: String,
    #[serde(default)]
    pub identity_id: String,
    #[serde(default)]
    pub identity_algorithm: String,
    pub contract_path: String,
    #[serde(default)]
    pub payload: Value,
    pub payload_sha256: String,
    #[serde(default)]
    pub verification_outcome: Option<String>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct RecordListResponse {
    #[serde(default)]
    pub records: Vec<NormalizedRecord>,
    #[serde(default)]
    pub total: usize,
    #[serde(default)]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct RecordPackage {
    pub id: i64,
    pub project_id: i64,
    pub repo_id: i64,
    #[serde(default)]
    pub commit_sha: String,
    #[serde(default)]
    pub job_id: i64,
    #[serde(default)]
    pub runner_id: Option<i64>,
    pub schema_version: String,
    pub layout_version: String,
    pub package_key: String,
    pub manifest_sha256: String,
    #[serde(default)]
    pub manifest: Value,
    #[serde(default)]
    pub ownership: Value,
    #[serde(default)]
    pub record_count: usize,
    #[serde(default)]
    pub raw_evidence_count: usize,
    #[serde(default)]
    pub artifact_file_count: usize,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub records: Vec<NormalizedRecord>,
    #[serde(default)]
    pub raw_evidence: Vec<RecordPackageRawEvidence>,
    #[serde(default)]
    pub artifact_files: Vec<RecordPackageArtifactFile>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct RecordPackageRawEvidence {
    pub id: i64,
    pub package_id: i64,
    pub project_id: i64,
    pub repo_id: i64,
    #[serde(default)]
    pub commit_sha: String,
    #[serde(default)]
    pub job_id: i64,
    pub contract_path: String,
    pub sha256: String,
    pub size_bytes: i64,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct RecordPackageArtifactFile {
    pub id: i64,
    pub package_id: i64,
    pub contract_path: String,
    pub sha256: String,
    pub size_bytes: i64,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct RecordPackageListResponse {
    #[serde(default)]
    pub packages: Vec<RecordPackage>,
    #[serde(default)]
    pub total: usize,
    #[serde(default)]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct AuditEvent {
    pub id: i64,
    pub action: String,
    #[serde(default)]
    pub actor_id: Option<i64>,
    #[serde(default)]
    pub actor_credential: String,
    pub scope_type: String,
    #[serde(default)]
    pub scope_id: Option<i64>,
    pub origin: String,
    #[serde(default)]
    pub ip_address: String,
    #[serde(default)]
    pub metadata: Value,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct AuditEventsResponse {
    #[serde(default)]
    pub events: Vec<AuditEvent>,
    #[serde(default)]
    pub total: usize,
    #[serde(default)]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
}

// ---------------------------------------------------------------------------
// Typed query builders
// ---------------------------------------------------------------------------

fn push_opt<T: ToString>(
    query: &mut Vec<(&'static str, String)>,
    key: &'static str,
    value: &Option<T>,
) {
    if let Some(value) = value {
        query.push((key, value.to_string()));
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RepoTreeQuery {
    pub branch: Option<String>,
    pub commit: Option<String>,
    pub path: Option<String>,
    pub recursive: Option<bool>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

impl RepoTreeQuery {
    #[must_use]
    pub fn pairs(&self) -> Vec<(&'static str, String)> {
        let mut query = Vec::new();
        push_opt(&mut query, "branch", &self.branch);
        push_opt(&mut query, "commit", &self.commit);
        push_opt(&mut query, "path", &self.path);
        push_opt(&mut query, "recursive", &self.recursive);
        push_opt(&mut query, "limit", &self.limit);
        push_opt(&mut query, "offset", &self.offset);
        query
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RepoFileQuery {
    pub branch: Option<String>,
    pub commit: Option<String>,
}

impl RepoFileQuery {
    #[must_use]
    pub fn pairs(&self) -> Vec<(&'static str, String)> {
        let mut query = Vec::new();
        push_opt(&mut query, "branch", &self.branch);
        push_opt(&mut query, "commit", &self.commit);
        query
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CommitListQuery {
    pub branch: Option<String>,
    pub commit: Option<String>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

impl CommitListQuery {
    #[must_use]
    pub fn pairs(&self) -> Vec<(&'static str, String)> {
        let mut query = Vec::new();
        push_opt(&mut query, "branch", &self.branch);
        push_opt(&mut query, "commit", &self.commit);
        push_opt(&mut query, "limit", &self.limit);
        push_opt(&mut query, "offset", &self.offset);
        query
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CommitDiffQuery {
    pub base: Option<String>,
    pub path: Option<String>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

impl CommitDiffQuery {
    #[must_use]
    pub fn pairs(&self) -> Vec<(&'static str, String)> {
        let mut query = Vec::new();
        push_opt(&mut query, "base", &self.base);
        push_opt(&mut query, "path", &self.path);
        push_opt(&mut query, "limit", &self.limit);
        push_opt(&mut query, "offset", &self.offset);
        query
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiffQuery {
    pub base: String,
    pub head: String,
    pub path: Option<String>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

impl DiffQuery {
    #[must_use]
    pub fn new(base: impl Into<String>, head: impl Into<String>) -> Self {
        Self {
            base: base.into(),
            head: head.into(),
            path: None,
            limit: None,
            offset: None,
        }
    }

    #[must_use]
    pub fn pairs(&self) -> Vec<(&'static str, String)> {
        let mut query = vec![("base", self.base.clone()), ("head", self.head.clone())];
        push_opt(&mut query, "path", &self.path);
        push_opt(&mut query, "limit", &self.limit);
        push_opt(&mut query, "offset", &self.offset);
        query
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NotificationQuery {
    pub project_id: Option<i64>,
    pub event_type: Option<String>,
    pub read: Option<bool>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

impl NotificationQuery {
    #[must_use]
    pub fn pairs(&self) -> Vec<(&'static str, String)> {
        let mut query = Vec::new();
        push_opt(&mut query, "project_id", &self.project_id);
        push_opt(&mut query, "event_type", &self.event_type);
        push_opt(&mut query, "read", &self.read);
        push_opt(&mut query, "limit", &self.limit);
        push_opt(&mut query, "offset", &self.offset);
        query
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WorkItemQuery {
    pub kind: Option<String>,
    pub state: Option<String>,
    pub issue_type: Option<String>,
    pub has_attachments: Option<bool>,
    pub attachment_path: Option<String>,
    pub attachment_content_type: Option<String>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

impl WorkItemQuery {
    #[must_use]
    pub fn pairs(&self) -> Vec<(&'static str, String)> {
        let mut query = Vec::new();
        push_opt(&mut query, "kind", &self.kind);
        push_opt(&mut query, "state", &self.state);
        push_opt(&mut query, "issue_type", &self.issue_type);
        push_opt(&mut query, "has_attachments", &self.has_attachments);
        push_opt(&mut query, "attachment_path", &self.attachment_path);
        push_opt(
            &mut query,
            "attachment_content_type",
            &self.attachment_content_type,
        );
        push_opt(&mut query, "limit", &self.limit);
        push_opt(&mut query, "offset", &self.offset);
        query
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RecordQuery {
    pub job_id: Option<i64>,
    pub package_id: Option<i64>,
    pub family: Option<String>,
    pub outcome_key: Option<String>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

impl RecordQuery {
    #[must_use]
    pub fn pairs(&self) -> Vec<(&'static str, String)> {
        let mut query = Vec::new();
        push_opt(&mut query, "job_id", &self.job_id);
        push_opt(&mut query, "package_id", &self.package_id);
        push_opt(&mut query, "family", &self.family);
        push_opt(&mut query, "outcome_key", &self.outcome_key);
        push_opt(&mut query, "limit", &self.limit);
        push_opt(&mut query, "offset", &self.offset);
        query
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OutboxQuery {
    pub status: Option<String>,
    pub event_type: Option<String>,
    pub endpoint_id: Option<i64>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

impl OutboxQuery {
    #[must_use]
    pub fn pairs(&self) -> Vec<(&'static str, String)> {
        let mut query = Vec::new();
        push_opt(&mut query, "status", &self.status);
        push_opt(&mut query, "event_type", &self.event_type);
        push_opt(&mut query, "endpoint_id", &self.endpoint_id);
        push_opt(&mut query, "limit", &self.limit);
        push_opt(&mut query, "offset", &self.offset);
        query
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DeliveryQuery {
    pub status: Option<String>,
    pub event_type: Option<String>,
    pub endpoint_slug: Option<String>,
    pub endpoint_id: Option<i64>,
    pub outbox_id: Option<i64>,
    pub recipient_user_id: Option<i64>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

impl DeliveryQuery {
    #[must_use]
    pub fn pairs(&self) -> Vec<(&'static str, String)> {
        let mut query = Vec::new();
        push_opt(&mut query, "status", &self.status);
        push_opt(&mut query, "event_type", &self.event_type);
        push_opt(&mut query, "endpoint_slug", &self.endpoint_slug);
        push_opt(&mut query, "endpoint_id", &self.endpoint_id);
        push_opt(&mut query, "outbox_id", &self.outbox_id);
        push_opt(&mut query, "recipient_user_id", &self.recipient_user_id);
        push_opt(&mut query, "limit", &self.limit);
        push_opt(&mut query, "offset", &self.offset);
        query
    }
}

// ---------------------------------------------------------------------------
// Server status for administrators (parametron-pdm#151)
// ---------------------------------------------------------------------------

/// `GET /api/v1/admin/server`. What the server cannot read is `None`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminServer {
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub commit: Option<String>,
    #[serde(default)]
    pub built_at: Option<String>,
    #[serde(default)]
    pub started_at: Option<String>,
    #[serde(default)]
    pub disk: Option<AdminServerUsage>,
    #[serde(default)]
    pub memory: Option<AdminServerUsage>,
    pub database: AdminServerDatabase,
    pub storage: AdminServerStorage,
    pub email: AdminServerEmail,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct AdminServerUsage {
    pub used_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AdminServerState {
    Working,
    NotWorking,
    NotChecked,
    /// Only for email.
    NotSetUp,
    /// A state from a newer server.
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminServerDatabase {
    pub status: AdminServerState,
    #[serde(default, rename = "type")]
    pub kind: Option<String>,
    #[serde(default)]
    pub size_bytes: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminServerStorage {
    pub status: AdminServerState,
    /// `s3` or `local`.
    #[serde(default, rename = "type")]
    pub kind: Option<String>,
    #[serde(default)]
    pub address: Option<String>,
    #[serde(default)]
    pub bucket: Option<String>,
    #[serde(default)]
    pub access_key_set: Option<bool>,
    #[serde(default)]
    pub used_bytes: Option<u64>,
    #[serde(default)]
    pub checked_at: Option<String>,
    #[serde(default)]
    pub error: Option<AdminServerProblem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminServerEmail {
    pub status: AdminServerState,
    #[serde(default)]
    pub host: Option<String>,
    #[serde(default)]
    pub port: Option<u32>,
    /// `starttls`, `tls` or `none`.
    #[serde(default)]
    pub encryption: Option<String>,
    #[serde(default)]
    pub from: Option<String>,
    #[serde(default)]
    pub password_set: Option<bool>,
    #[serde(default)]
    pub last_sent_at: Option<String>,
    #[serde(default)]
    pub error: Option<AdminServerProblem>,
}

/// Why something does not work. The message of the server is not used, because
/// Studio has its own text for each code.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminServerProblem {
    pub code: String,
}

/// Answer of a test. `error` is there when `ok` is false.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminServerTest {
    pub ok: bool,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub error: Option<AdminServerProblem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AdminServerEmailTestRequest {
    pub to: String,
}

// ---------------------------------------------------------------------------
// Runners (parametron-pdm#132)
// ---------------------------------------------------------------------------

/// One page of `GET /api/v1/runners`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct RunnersResponse {
    pub runners: Vec<Runner>,
    pub total: u64,
    /// Missing on servers from before the contract.
    #[serde(default)]
    pub runner_image: Option<String>,
    /// `null` when the server keeps the files itself.
    #[serde(default)]
    pub storage_origin: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Runner {
    pub id: i64,
    pub name: String,
    /// Missing on servers from before the contract.
    #[serde(default)]
    pub phase: Option<RunnerPhase>,
    #[serde(default)]
    pub os: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub cad_version: String,
    /// What the runner reported when it registered, such as `engine` and `shell`.
    #[serde(default)]
    pub capabilities: Vec<String>,
    #[serde(default)]
    pub check: Option<RunnerCheck>,
    #[serde(default)]
    pub project: Option<RunnerProject>,
    #[serde(default)]
    pub current_job: Option<RunnerCurrentJob>,
    #[serde(default)]
    pub joined_at: Option<String>,
    #[serde(default)]
    pub join_expires_at: Option<String>,
    #[serde(default)]
    pub last_heartbeat_at: Option<String>,
    #[serde(default)]
    pub revoked_at: Option<String>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RunnerPhase {
    Waiting,
    JoinExpired,
    Offline,
    UpdateNeeded,
    Checking,
    Problem,
    Working,
    Ready,
    /// A phase from a newer server.
    #[serde(other)]
    Unknown,
}

/// Last check a runner made of itself.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct RunnerCheck {
    /// `pending`, `passed` or `failed`.
    pub status: String,
    /// `freecad_failed`, `storage_unreachable`, or empty.
    #[serde(default)]
    pub code: String,
    #[serde(default)]
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct RunnerProject {
    pub id: i64,
    pub slug: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct RunnerCurrentJob {
    pub id: i64,
    pub project: RunnerJobPlace,
    pub repo: RunnerJobPlace,
}

/// Project or repository of a job.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct RunnerJobPlace {
    pub slug: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CreateRunnerJoinKeyRequest {
    pub name: String,
    /// `null` for all projects.
    pub project_id: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct RunnerJoinKeyResponse {
    pub runner: Runner,
    pub join_key: SecretString,
    pub expires_at: String,
}

// ---------------------------------------------------------------------------
// Users for administrators (parametron-pdm#152)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminUser {
    pub id: i64,
    pub username: String,
    pub email: String,
    pub role: String,
    /// The limit that counts. `None` is no limit, and always so for an admin.
    #[serde(default)]
    pub project_limit: Option<i64>,
    /// `own` or `default`.
    #[serde(default)]
    pub project_limit_source: String,
    #[serde(default)]
    pub projects_owned: i64,
    /// Projects this person owns or has a team in.
    #[serde(default)]
    pub projects_count: i64,
    pub created_at: String,
    #[serde(default)]
    pub last_sign_in_at: Option<String>,
    #[serde(default)]
    pub disabled: bool,
    #[serde(default)]
    pub sessions: i64,
    /// Access tokens that work now. Older servers do not send it.
    #[serde(default)]
    pub access_tokens: Option<i64>,
    #[serde(default)]
    pub server_account: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminUserList {
    pub users: Vec<AdminUser>,
    pub total: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminUserTeam {
    pub slug: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminUserProject {
    pub id: i64,
    pub slug: String,
    pub name: String,
    #[serde(default)]
    pub owner: bool,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub teams: Vec<AdminUserTeam>,
}

/// One repository. `project` and `repository` are slugs.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminUserCheckedOut {
    pub project: String,
    pub repository: String,
    pub since: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminUserDetail {
    #[serde(flatten)]
    pub user: AdminUser,
    #[serde(default)]
    pub projects: Vec<AdminUserProject>,
    #[serde(default)]
    pub checked_out: Vec<AdminUserCheckedOut>,
}

/// `server_address` is sent only together with `send_email`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AdminCreateUserRequest {
    pub username: String,
    pub email: String,
    pub password: SecretString,
    pub role: String,
    pub must_change_password: bool,
    pub send_email: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_address: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AdminSetPasswordRequest {
    pub password: SecretString,
    pub send_email: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_address: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AdminUserEmail {
    Sent,
    NotRequested,
    /// The change was made, but the email did not go out.
    #[serde(other)]
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminCreateUserResult {
    pub id: i64,
    pub email: AdminUserEmail,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminSetPasswordResult {
    pub email: AdminUserEmail,
}

/// Only what is set is changed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct AdminUpdateUserRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    /// `Some(None)` is sent as `null`: no limit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_limit: Option<Option<i64>>,
    /// `Some(true)` goes back to the default of the server.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_limit_default: Option<bool>,
}

/// How many were still valid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct AdminSignOutResult {
    pub sessions: i64,
    pub tokens: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DisableUserRequest {
    pub release_locks: bool,
}

/// Everything of `GET /api/v1/admin/settings`. `settings` is kept as it came,
/// because the server wants every key back, also those that Studio does not know.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminServerSettings {
    /// `None` until the settings are saved for the first time.
    pub revision: Option<String>,
    pub settings: serde_json::Value,
    pub has_logo: bool,
    /// `server.yaml` as it is saved.
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SaveAdminSettingsRequest {
    pub revision: Option<String>,
    pub settings: serde_json::Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SaveAdminLogoRequest {
    pub revision: Option<String>,
    pub logo_base64: String,
}

/// A project or repository that an entry is about. A deleted one keeps its name.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminPlace {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub deleted: bool,
}

/// One page of `GET /api/v1/admin/activity`, newest first.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct AdminActivityPage {
    pub events: Vec<AdminActivityEvent>,
    pub next_before: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct AdminActivityEvent {
    pub id: i64,
    pub at: String,
    pub action: String,
    pub group: String,
    /// `None` is the server itself.
    pub actor: Option<AdminActivityActor>,
    pub project: Option<AdminPlace>,
    pub repository: Option<AdminPlace>,
    /// The keys depend on the action.
    pub details: serde_json::Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminActivityActor {
    pub id: i64,
    pub username: String,
}

/// One page of `GET /api/v1/admin/jobs`, newest first.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminJobsPage {
    pub jobs: Vec<AdminJob>,
    pub next_before: Option<i64>,
    pub counts: AdminJobCounts,
}

/// Of all jobs, not only those of the page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct AdminJobCounts {
    pub queued: i64,
    pub running: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminJob {
    pub id: i64,
    pub status: String,
    pub project: AdminPlace,
    pub repository: AdminPlace,
    pub runner: Option<AdminJobRunner>,
    pub created_at: String,
    /// Since when it waits. An older server does not send it.
    pub queued_at: Option<String>,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub failure: Option<AdminJobFailure>,
    pub can_cancel: bool,
    pub can_retry: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminJobRunner {
    pub id: i64,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminJobFailure {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminTaskList {
    pub tasks: Vec<AdminTask>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminTask {
    pub id: String,
    /// `None` when it cannot be changed.
    pub schedule: Option<AdminTaskSchedule>,
    /// Also while it waits for another task.
    pub running: bool,
    /// The last run that is over.
    pub last_run: Option<AdminTaskRun>,
    pub next_run_at: Option<String>,
    /// Why it cannot run, such as `no_backup_folder`.
    pub unavailable: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminTaskSchedule {
    /// `never`, `day` or `sunday`.
    pub every: String,
    /// `HH:MM` on the clock of the company.
    pub at: String,
    /// Only for the backup.
    pub keep: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminTaskRun {
    pub started_at: String,
    pub finished_at: String,
    /// `ok` or `failed`.
    pub result: String,
    pub error: Option<String>,
    pub summary: Option<AdminTaskSummary>,
}

/// Each task fills in its own part.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminTaskSummary {
    pub size_bytes: Option<i64>,
    pub files: Option<i64>,
    pub damaged: Option<i64>,
    pub deleted: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SaveTaskScheduleRequest {
    pub every: String,
    pub at: String,
    /// Needed for the backup, and refused for the others.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub keep: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminWebhookList {
    pub webhooks: Vec<AdminWebhook>,
}

/// A webhook for every project. An address often has a key in it, so Debug
/// output redacts it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminWebhook {
    pub id: i64,
    pub name: String,
    pub url: SecretString,
    pub events: Vec<String>,
    pub enabled: bool,
    pub has_secret: bool,
    pub last_delivery: Option<AdminWebhookDelivery>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminWebhookDelivery {
    pub at: String,
    /// `delivered`, `failed` or `waiting`.
    pub status: String,
    /// Also while it waits for another try.
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CreateAdminWebhookRequest {
    pub name: String,
    pub url: SecretString,
    pub events: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub secret: Option<SecretString>,
}

/// Only what changes is sent.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct UpdateAdminWebhookRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<SecretString>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub events: Option<Vec<String>>,
    /// `Some(None)` is sent as `null`: removes the secret.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub secret: Option<Option<SecretString>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminWebhookTestResult {
    pub ok: bool,
    pub error: Option<AdminWebhookTestError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminWebhookTestError {
    pub code: String,
    pub message: String,
}

/// The part of `GET /api/v1/admin/settings` that Studio needs for users.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminSettings {
    pub settings: AdminSettingsValues,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminSettingsValues {
    pub defaults: AdminDefaults,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminDefaults {
    pub user: AdminUserDefaults,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminUserDefaults {
    pub role: String,
    /// `None` is no limit.
    pub max_projects: Option<i64>,
    pub min_password_length: u32,
    pub change_temporary_password: bool,
}

// ---------------------------------------------------------------------------
// Projects for administrators (parametron-pdm#153)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminProjectOwner {
    pub id: i64,
    pub username: String,
}

/// `.parametron` is not counted in `repositories`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminProject {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub owner: AdminProjectOwner,
    pub visibility: String,
    pub archived: bool,
    pub repositories: i64,
    /// `None` is no limit.
    pub max_repositories: Option<i64>,
    pub storage_used_bytes: i64,
    /// `None` is no limit.
    pub storage_limit_bytes: Option<i64>,
    pub last_change_at: Option<String>,
    /// Repositories that a deactivated user has checked out.
    #[serde(default)]
    pub blocked_repositories: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminProjectList {
    pub projects: Vec<AdminProject>,
    pub total: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminProjectCheckedOut {
    pub user_id: i64,
    pub user: String,
    pub since: String,
    /// The user is deactivated.
    #[serde(default)]
    pub disabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminProjectRepository {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub size_bytes: i64,
    pub visibility: String,
    pub visibility_follows_project: bool,
    /// `None` is no limit.
    pub max_file_bytes: Option<i64>,
    pub delete_merged_branch: bool,
    pub archived: bool,
    pub last_change_at: Option<String>,
    pub checked_out: Vec<AdminProjectCheckedOut>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct AdminProjectDetail {
    #[serde(flatten)]
    pub project: AdminProject,
    pub approvals: i64,
    pub ask_again: bool,
    pub repository_list: Vec<AdminProjectRepository>,
}

/// Only what is set is changed, and everything or nothing.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct AdminUpdateProjectRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visibility: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner_id: Option<i64>,
    /// `Some(None)` is sent as `null`: no limit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub storage_limit_bytes: Option<Option<i64>>,
    /// `Some(None)` is sent as `null`: no limit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_repositories: Option<Option<i64>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AdminReleaseRequest {
    pub user_id: i64,
}
