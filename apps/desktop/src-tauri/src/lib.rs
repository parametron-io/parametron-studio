use std::sync::Arc;
use std::time::Duration;

use studio_core::pdm::model::{
    Notification, NotificationQuery, Project, RepoCommit, RepoCommitChanges, RepoCommitList,
    RepoDiffResult, RepoFileDiff, RepoFileMetadata, RepoTreeEntry, RepoTreeResult, Repository,
};
use studio_core::{
    AuthError, AuthManager, AuthStatus, AuthStatusReason, AuthTokenKind, BrowseError,
    BrowseService, CacheConfig, ContentCache, CredentialStore, MaterializeStatus,
    NotificationError, NotificationService, NotificationStreamEvent, NotificationStreamOptions,
    OsKeychainCredentialStore, PdmClientConfig, Workspace, WorkspaceCheckinOptions, WorkspaceError,
    WorkspaceLabels, WorkspaceMetadata, WorkspaceService,
};
use studio_ipc::{
    AuthApiTokenListResponse, AuthApiTokenSummary, AuthConnectionRequest, AuthIssueApiTokenRequest,
    AuthLoginRequest, AuthRevokeApiTokenRequest, AuthStatusReason as IpcAuthStatusReason,
    AuthStatusResponse, AuthTokenKindResponse, AuthUserSummary, BrowseChangedPath, BrowseCommit,
    BrowseCommitChangesRequest, BrowseCommitChangesResponse, BrowseCommitDiffRequest,
    BrowseCommitListResponse, BrowseCommitRequest, BrowseCommitsRequest, BrowseCompareRequest,
    BrowseDiffResponse, BrowseFileContentResponse, BrowseFileDiff, BrowseFileMetadata,
    BrowseFileRequest, BrowseProject, BrowseProjectsRequest, BrowseProjectsResponse,
    BrowseRepositoriesRequest, BrowseRepositoriesResponse, BrowseRepository, BrowseTreeEntry,
    BrowseTreeRequest, BrowseTreeResponse, IpcError, NotificationIpc, NotificationStreamStateKind,
    NotificationsListRequest, NotificationsListResponse, NotificationsMarkReadRequest,
    NotificationsMarkReadResponse, NotificationsStreamStartRequest,
    NotificationsStreamStartResponse, NotificationsStreamStopResponse, PdmClientConfigSummary,
    PingRequest, PingResponse, StudioEvent, ValidatePdmConfigRequest, WorkspaceAppendRequest,
    WorkspaceChangeIpc, WorkspaceCheckinRequest, WorkspaceCheckinResponse,
    WorkspaceCheckinResultIpc, WorkspaceCheckoutRequest, WorkspaceCheckoutResponse,
    WorkspaceCleanupRequest, WorkspaceCleanupResponse, WorkspaceFileIpc, WorkspaceFileLockIpc,
    WorkspaceHeartbeatRequest, WorkspaceHeartbeatResponse, WorkspaceHeartbeatResultIpc,
    WorkspaceLoadRequest, WorkspaceLoadResponse, WorkspaceLockConflictIpc,
    WorkspaceLockReleaseResultIpc, WorkspaceLockStateIpc, WorkspaceMaterializedFileIpc,
    WorkspaceMetadataIpc, WorkspaceReleaseLocksRequest, WorkspaceReleaseResponse,
    WorkspaceTransferLockRequest, WorkspaceTransferResponse, EVENT_CHANNEL,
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

struct NotificationStreamHandle {
    cancel: tokio::sync::watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

/// Tauri-managed notification SSE stream lifecycle state.
#[derive(Clone, Default)]
pub(crate) struct NotificationState {
    stream: Arc<std::sync::Mutex<Option<NotificationStreamHandle>>>,
}

impl NotificationState {
    fn stop(&self) -> bool {
        let Some(handle) = self.stream.lock().expect("notification stream lock").take() else {
            return false;
        };
        let _ = handle.cancel.send(true);
        handle.task.abort();
        true
    }
}

/// Tauri-managed local content cache state.
#[derive(Clone)]
pub(crate) struct CacheState {
    cache: Option<Arc<ContentCache>>,
}

impl CacheState {
    fn open_default() -> Self {
        let cache = CacheConfig::default_location()
            .and_then(ContentCache::new)
            .ok()
            .map(Arc::new);
        Self { cache }
    }

    #[cfg(test)]
    fn with_cache(cache: ContentCache) -> Self {
        Self {
            cache: Some(Arc::new(cache)),
        }
    }

    fn cache(&self) -> Result<Arc<ContentCache>, IpcError> {
        self.cache
            .clone()
            .ok_or_else(|| IpcError::new("cache_unavailable", "local content cache is unavailable"))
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
    stream_state: tauri::State<'_, NotificationState>,
    request: AuthConnectionRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let status = auth_logout_impl(&state, request).await?;
    if stream_state.stop() {
        emit_notification_stream_state(
            &app,
            StudioEvent::NotificationStreamState {
                state: NotificationStreamStateKind::Stopped,
                retry_in_ms: None,
                code: None,
            },
        );
    }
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

fn map_browse_error(error: BrowseError) -> IpcError {
    IpcError::new(error.code(), error.to_string())
}

fn browse_service(
    auth_state: &AuthState,
    cache_state: &CacheState,
    connection: &AuthConnectionRequest,
) -> Result<BrowseService, IpcError> {
    let manager = manager_for(auth_state, connection)?;
    let client = manager.client().clone();
    let cache = cache_state.cache()?;
    Ok(BrowseService::new(client, (*cache).clone()))
}

fn map_project(project: Project) -> BrowseProject {
    BrowseProject {
        id: project.id,
        slug: project.slug,
        name: project.name,
        description: project.description,
        owner_id: project.owner_id,
        visibility: project.visibility,
        config_repo_id: project.config_repo_id,
        degraded_policy: project.degraded_policy,
        storage_quota_bytes: project.storage_quota_bytes,
        archived_at: project.archived_at,
        deleted_at: project.deleted_at,
        created_at: project.created_at,
    }
}

fn map_repository(repository: Repository) -> BrowseRepository {
    BrowseRepository {
        id: repository.id,
        project_id: repository.project_id,
        slug: repository.slug,
        name: repository.name,
        description: repository.description,
        default_branch: repository.default_branch,
        visibility: repository.visibility,
        is_config_repo: repository.is_config_repo,
        forked_from_repo_id: repository.forked_from_repo_id,
        forked_from_label: repository.forked_from_label,
        forked_from_sha: repository.forked_from_sha,
        archived_at: repository.archived_at,
        created_at: repository.created_at,
    }
}

fn map_tree_entry(entry: RepoTreeEntry) -> BrowseTreeEntry {
    BrowseTreeEntry {
        path: entry.path,
        name: entry.name,
        entry_type: entry.entry_type,
        sha256: entry.sha256,
        size_bytes: entry.size_bytes,
    }
}

fn map_tree_result(result: RepoTreeResult) -> BrowseTreeResponse {
    BrowseTreeResponse {
        repo_id: result.repo_id,
        branch: result.branch,
        commit_sha: result.commit_sha,
        path: result.path,
        recursive: result.recursive,
        entries: result.entries.into_iter().map(map_tree_entry).collect(),
        total: result.total,
        limit: result.limit,
        offset: result.offset,
    }
}

fn map_file_metadata(metadata: RepoFileMetadata) -> BrowseFileMetadata {
    BrowseFileMetadata {
        repo_id: metadata.repo_id,
        branch: metadata.branch,
        commit_sha: metadata.commit_sha,
        path: metadata.path,
        sha256: metadata.sha256,
        size_bytes: metadata.size_bytes,
        binary: metadata.binary,
    }
}

fn map_commit(commit: RepoCommit) -> BrowseCommit {
    BrowseCommit {
        sha: commit.sha,
        tree_sha: commit.tree_sha,
        parents: commit.parents,
        author_name: commit.author_name,
        author_email: commit.author_email,
        authored_at: commit.authored_at,
        committer_name: commit.committer_name,
        committer_email: commit.committer_email,
        committed_at: commit.committed_at,
        subject: commit.subject,
        message: commit.message,
    }
}

fn map_commit_list(list: RepoCommitList) -> BrowseCommitListResponse {
    BrowseCommitListResponse {
        repo_id: list.repo_id,
        branch: list.branch,
        start_commit_sha: list.start_commit_sha,
        commits: list.commits.into_iter().map(map_commit).collect(),
        total: list.total,
        limit: list.limit,
        offset: list.offset,
    }
}

fn map_changed_path(path: studio_core::pdm::model::RepoChangedPath) -> BrowseChangedPath {
    BrowseChangedPath {
        path: path.path,
        change_type: path.change_type,
        binary: path.binary,
        old_sha256: path.old_sha256,
        old_size_bytes: path.old_size_bytes,
        new_sha256: path.new_sha256,
        new_size_bytes: path.new_size_bytes,
    }
}

fn map_commit_changes(changes: RepoCommitChanges) -> BrowseCommitChangesResponse {
    BrowseCommitChangesResponse {
        repo_id: changes.repo_id,
        commit_sha: changes.commit_sha,
        base_sha: changes.base_sha,
        changes: changes.changes.into_iter().map(map_changed_path).collect(),
        total: changes.total,
        limit: changes.limit,
        offset: changes.offset,
    }
}

fn map_file_diff(file: RepoFileDiff) -> BrowseFileDiff {
    BrowseFileDiff {
        path: file.path,
        change_type: file.change_type,
        binary: file.binary,
        old_sha256: file.old_sha256,
        old_size_bytes: file.old_size_bytes,
        new_sha256: file.new_sha256,
        new_size_bytes: file.new_size_bytes,
        diff: file.diff,
        binary_summary: file.binary_summary,
        truncated: file.truncated,
    }
}

fn map_diff_result(result: RepoDiffResult) -> BrowseDiffResponse {
    BrowseDiffResponse {
        repo_id: result.repo_id,
        base_sha: result.base_sha,
        commit_sha: result.commit_sha,
        files: result.files.into_iter().map(map_file_diff).collect(),
        total: result.total,
        limit: result.limit,
        offset: result.offset,
    }
}

async fn browse_projects_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: BrowseProjectsRequest,
) -> Result<BrowseProjectsResponse, IpcError> {
    let service = browse_service(auth_state, cache_state, &request.connection)?;
    let projects = service
        .projects(request.include_archived)
        .await
        .map_err(map_browse_error)?;
    Ok(BrowseProjectsResponse {
        projects: projects.into_iter().map(map_project).collect(),
    })
}

async fn browse_repositories_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: BrowseRepositoriesRequest,
) -> Result<BrowseRepositoriesResponse, IpcError> {
    let service = browse_service(auth_state, cache_state, &request.connection)?;
    let repositories = service
        .repositories(&request.project, request.include_archived)
        .await
        .map_err(map_browse_error)?;
    Ok(BrowseRepositoriesResponse {
        repositories: repositories.into_iter().map(map_repository).collect(),
    })
}

async fn browse_tree_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: BrowseTreeRequest,
) -> Result<BrowseTreeResponse, IpcError> {
    let service = browse_service(auth_state, cache_state, &request.connection)?;
    let query = studio_core::pdm::model::RepoTreeQuery {
        branch: request.branch,
        commit: request.commit,
        path: request.path,
        recursive: Some(request.recursive),
        limit: request.limit,
        offset: request.offset,
    };
    let result = service
        .tree(request.repo_id, &query)
        .await
        .map_err(map_browse_error)?;
    Ok(map_tree_result(result))
}

async fn browse_file_metadata_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: BrowseFileRequest,
) -> Result<BrowseFileMetadata, IpcError> {
    let service = browse_service(auth_state, cache_state, &request.connection)?;
    let query = studio_core::pdm::model::RepoFileQuery {
        branch: request.branch,
        commit: request.commit,
    };
    let metadata = service
        .file_metadata(request.repo_id, &request.path, &query)
        .await
        .map_err(map_browse_error)?;
    Ok(map_file_metadata(metadata))
}

async fn browse_file_content_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: BrowseFileRequest,
) -> Result<BrowseFileContentResponse, IpcError> {
    let service = browse_service(auth_state, cache_state, &request.connection)?;
    let query = studio_core::pdm::model::RepoFileQuery {
        branch: request.branch,
        commit: request.commit,
    };
    let content = service
        .file_content(
            request.repo_id,
            &request.path,
            &query,
            studio_core::DEFAULT_PREVIEW_MAX_BYTES,
        )
        .await
        .map_err(map_browse_error)?;
    Ok(BrowseFileContentResponse {
        metadata: map_file_metadata(content.metadata),
        cache_hit: content.download.hit,
        repaired_corrupt: content.download.repaired_corrupt,
        bytes_downloaded: content.download.bytes_downloaded,
        text_content: content.text_content,
        text_truncated: content.text_truncated,
    })
}

async fn browse_commits_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: BrowseCommitsRequest,
) -> Result<BrowseCommitListResponse, IpcError> {
    let service = browse_service(auth_state, cache_state, &request.connection)?;
    let query = studio_core::pdm::model::CommitListQuery {
        branch: request.branch,
        commit: request.commit,
        limit: request.limit,
        offset: request.offset,
    };
    let list = service
        .commits(request.repo_id, &query)
        .await
        .map_err(map_browse_error)?;
    Ok(map_commit_list(list))
}

async fn browse_commit_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: BrowseCommitRequest,
) -> Result<BrowseCommit, IpcError> {
    let service = browse_service(auth_state, cache_state, &request.connection)?;
    let commit = service
        .commit(request.repo_id, &request.commit_sha)
        .await
        .map_err(map_browse_error)?;
    Ok(map_commit(commit))
}

async fn browse_commit_changes_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: BrowseCommitChangesRequest,
) -> Result<BrowseCommitChangesResponse, IpcError> {
    let service = browse_service(auth_state, cache_state, &request.connection)?;
    let query = studio_core::pdm::model::CommitDiffQuery {
        base: request.base,
        path: request.path,
        limit: request.limit,
        offset: request.offset,
    };
    let changes = service
        .commit_changes(request.repo_id, &request.commit_sha, &query)
        .await
        .map_err(map_browse_error)?;
    Ok(map_commit_changes(changes))
}

async fn browse_commit_diff_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: BrowseCommitDiffRequest,
) -> Result<BrowseDiffResponse, IpcError> {
    let service = browse_service(auth_state, cache_state, &request.connection)?;
    let query = studio_core::pdm::model::CommitDiffQuery {
        base: request.base,
        path: request.path,
        limit: request.limit,
        offset: request.offset,
    };
    let diff = service
        .commit_diff(request.repo_id, &request.commit_sha, &query)
        .await
        .map_err(map_browse_error)?;
    Ok(map_diff_result(diff))
}

async fn browse_compare_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: BrowseCompareRequest,
) -> Result<BrowseDiffResponse, IpcError> {
    let service = browse_service(auth_state, cache_state, &request.connection)?;
    let query = studio_core::pdm::model::DiffQuery {
        base: request.base,
        head: request.head,
        path: request.path,
        limit: request.limit,
        offset: request.offset,
    };
    let diff = service
        .compare(request.repo_id, &query)
        .await
        .map_err(map_browse_error)?;
    Ok(map_diff_result(diff))
}

#[tauri::command]
async fn browse_projects(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: BrowseProjectsRequest,
) -> Result<BrowseProjectsResponse, IpcError> {
    browse_projects_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn browse_repositories(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: BrowseRepositoriesRequest,
) -> Result<BrowseRepositoriesResponse, IpcError> {
    browse_repositories_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn browse_tree(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: BrowseTreeRequest,
) -> Result<BrowseTreeResponse, IpcError> {
    browse_tree_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn browse_file_metadata(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: BrowseFileRequest,
) -> Result<BrowseFileMetadata, IpcError> {
    browse_file_metadata_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn browse_file_content(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: BrowseFileRequest,
) -> Result<BrowseFileContentResponse, IpcError> {
    browse_file_content_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn browse_commits(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: BrowseCommitsRequest,
) -> Result<BrowseCommitListResponse, IpcError> {
    browse_commits_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn browse_commit(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: BrowseCommitRequest,
) -> Result<BrowseCommit, IpcError> {
    browse_commit_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn browse_commit_changes(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: BrowseCommitChangesRequest,
) -> Result<BrowseCommitChangesResponse, IpcError> {
    browse_commit_changes_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn browse_commit_diff(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: BrowseCommitDiffRequest,
) -> Result<BrowseDiffResponse, IpcError> {
    browse_commit_diff_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn browse_compare(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: BrowseCompareRequest,
) -> Result<BrowseDiffResponse, IpcError> {
    browse_compare_impl(&auth_state, &cache_state, request).await
}

fn resolve_workspace_root(raw: &str) -> Result<std::path::PathBuf, IpcError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(IpcError::new(
            "invalid_workspace_path",
            "workspace folder path is invalid",
        ));
    }
    if trimmed == "~" || trimmed.starts_with("~/") {
        let home = std::env::var_os("HOME")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(std::path::PathBuf::from)
            .ok_or_else(|| {
                IpcError::new(
                    "workspace_path_must_be_absolute",
                    "home directory is unavailable to expand workspace folder",
                )
            })?;
        if trimmed == "~" {
            return Ok(home);
        }
        return Ok(home.join(&trimmed[2..]));
    }
    let path = std::path::PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err(IpcError::new(
            "workspace_path_must_be_absolute",
            "workspace folder must be an absolute path",
        ));
    }
    Ok(path)
}

fn map_workspace_error(error: WorkspaceError) -> IpcError {
    IpcError::new(error.code(), error.to_string())
}

fn workspace_service(
    auth_state: &AuthState,
    cache_state: &CacheState,
    connection: &AuthConnectionRequest,
) -> Result<WorkspaceService, IpcError> {
    let manager = manager_for(auth_state, connection)?;
    let client = manager.client().clone();
    let cache = cache_state.cache()?;
    Ok(WorkspaceService::new(client, (*cache).clone()))
}

fn map_workspace_metadata(metadata: &WorkspaceMetadata) -> WorkspaceMetadataIpc {
    WorkspaceMetadataIpc {
        version: metadata.version,
        project_id: metadata.project_id,
        repo_id: metadata.repo_id,
        project_slug: metadata.project_slug.clone(),
        repo_slug: metadata.repo_slug.clone(),
        branch: metadata.branch.clone(),
        base_commit_sha: metadata.base_commit_sha.clone(),
        lock_scope: metadata.lock_scope.clone(),
        lock_group_id: metadata.lock_group_id.clone(),
        partial: metadata.partial,
        lock_expires_at: metadata.lock_expires_at.clone(),
        conflicts: metadata
            .conflicts
            .iter()
            .map(|conflict| WorkspaceLockConflictIpc {
                path: conflict.path.clone(),
                owner_id: conflict.owner_id,
                lock_group_id: conflict.lock_group_id.clone(),
                expires_at: conflict.expires_at.clone(),
            })
            .collect(),
        excluded_paths: metadata.excluded_paths.clone(),
        files: metadata
            .files
            .iter()
            .map(|file| WorkspaceFileIpc {
                path: file.path.clone(),
                sha256: file.sha256.clone(),
                size_bytes: file.size_bytes,
                base_commit_sha: file.base_commit_sha.clone(),
                locked: file.locked,
                writable: file.writable,
                lock_id: file.lock_id,
                lock_group_id: file.lock_group_id.clone(),
            })
            .collect(),
        has_pending_checkin: metadata.pending_checkin.is_some(),
    }
}

fn map_materialize_status(status: MaterializeStatus) -> String {
    match status {
        MaterializeStatus::Materialized => "materialized",
        MaterializeStatus::AlreadyMaterialized => "already_materialized",
        MaterializeStatus::PreservedModified => "preserved_modified",
    }
    .to_string()
}

fn map_workspace_checkout_outcome(
    outcome: studio_core::WorkspaceCheckoutOutcome,
) -> WorkspaceCheckoutResponse {
    WorkspaceCheckoutResponse {
        metadata: map_workspace_metadata(&outcome.metadata),
        files: outcome
            .files
            .into_iter()
            .map(|file| WorkspaceMaterializedFileIpc {
                path: file.path,
                sha256: file.sha256,
                size_bytes: file.size_bytes,
                locked: file.locked,
                writable: file.writable,
                lock_id: file.lock_id,
                status: map_materialize_status(file.status),
                cache_hit: file.cache_hit,
                repaired_corrupt: file.repaired_corrupt,
                bytes_downloaded: file.bytes_downloaded,
            })
            .collect(),
        local_conflicts: outcome.local_conflicts,
    }
}

fn map_changes(changes: &[studio_core::WorkspaceChange]) -> Vec<WorkspaceChangeIpc> {
    changes
        .iter()
        .map(|change| WorkspaceChangeIpc {
            action: change.action.clone(),
            path: change.path.clone(),
            sha256: change.sha256.clone(),
            size_bytes: change.size_bytes,
            writable: change.writable,
        })
        .collect()
}

async fn workspace_checkout_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkspaceCheckoutRequest,
) -> Result<WorkspaceCheckoutResponse, IpcError> {
    let service = workspace_service(auth_state, cache_state, &request.connection)?;
    let root = resolve_workspace_root(&request.workspace_root)?;
    let outcome = service
        .checkout(
            root,
            request.repo_id,
            studio_core::pdm::model::CheckoutRequest {
                scope: request.scope,
                branch: request.branch,
                paths: request.paths,
                partial: Some(request.partial),
            },
            WorkspaceLabels {
                project_slug: request.project_slug,
                repo_slug: request.repo_slug,
            },
        )
        .await
        .map_err(map_workspace_error)?;
    Ok(map_workspace_checkout_outcome(outcome))
}

async fn workspace_append_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkspaceAppendRequest,
) -> Result<WorkspaceCheckoutResponse, IpcError> {
    let service = workspace_service(auth_state, cache_state, &request.connection)?;
    let root = resolve_workspace_root(&request.workspace_root)?;
    let outcome = service
        .append(root, request.paths, request.partial)
        .await
        .map_err(map_workspace_error)?;
    Ok(map_workspace_checkout_outcome(outcome))
}

async fn workspace_checkin_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkspaceCheckinRequest,
) -> Result<WorkspaceCheckinResponse, IpcError> {
    let service = workspace_service(auth_state, cache_state, &request.connection)?;
    let root = resolve_workspace_root(&request.workspace_root)?;
    let outcome = service
        .check_in(
            root,
            WorkspaceCheckinOptions {
                idempotency_key: request.idempotency_key,
            },
        )
        .await
        .map_err(map_workspace_error)?;
    Ok(WorkspaceCheckinResponse {
        metadata: map_workspace_metadata(&outcome.metadata),
        result: WorkspaceCheckinResultIpc {
            repo_id: outcome.result.repo_id,
            branch: outcome.result.branch,
            base_commit_sha: outcome.result.base_commit_sha,
            commit_sha: outcome.result.commit_sha,
            request_hash: outcome.result.request_hash,
            idempotency_key: outcome.result.idempotency_key,
            changed_paths: outcome.result.changed_paths,
        },
        uploaded_objects: outcome.uploaded_objects,
        skipped_present_objects: outcome.skipped_present_objects,
    })
}

async fn workspace_heartbeat_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkspaceHeartbeatRequest,
) -> Result<WorkspaceHeartbeatResponse, IpcError> {
    let service = workspace_service(auth_state, cache_state, &request.connection)?;
    let root = resolve_workspace_root(&request.workspace_root)?;
    let outcome = service.heartbeat(root).await.map_err(map_workspace_error)?;
    Ok(WorkspaceHeartbeatResponse {
        metadata: map_workspace_metadata(&outcome.metadata),
        result: WorkspaceHeartbeatResultIpc {
            repo_id: outcome.result.repo_id,
            lock_group_id: outcome.result.lock_group_id,
            extended_paths: outcome.result.extended_paths,
            expires_at: outcome.result.expires_at,
        },
    })
}

async fn workspace_transfer_lock_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkspaceTransferLockRequest,
) -> Result<WorkspaceTransferResponse, IpcError> {
    let service = workspace_service(auth_state, cache_state, &request.connection)?;
    let root = resolve_workspace_root(&request.workspace_root)?;
    let outcome = service
        .transfer_lock(root, request.lock_id, request.user_id, request.username)
        .await
        .map_err(map_workspace_error)?;
    Ok(WorkspaceTransferResponse {
        metadata: map_workspace_metadata(&outcome.metadata),
        lock: WorkspaceFileLockIpc {
            id: outcome.lock.id,
            repo_id: outcome.lock.repo_id,
            owner_id: outcome.lock.owner_id,
            lock_group_id: outcome.lock.lock_group_id,
            scope: outcome.lock.scope,
            path: outcome.lock.path,
            expires_at: outcome.lock.expires_at,
            created_at: outcome.lock.created_at,
        },
    })
}

async fn workspace_release_locks_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkspaceReleaseLocksRequest,
) -> Result<WorkspaceReleaseResponse, IpcError> {
    let service = workspace_service(auth_state, cache_state, &request.connection)?;
    let root = resolve_workspace_root(&request.workspace_root)?;
    let outcome = service
        .release_locks(root)
        .await
        .map_err(map_workspace_error)?;
    Ok(WorkspaceReleaseResponse {
        metadata: map_workspace_metadata(&outcome.metadata),
        result: WorkspaceLockReleaseResultIpc {
            repo_id: outcome.result.repo_id,
            lock_group_id: outcome.result.lock_group_id,
            released_paths: outcome.result.released_paths,
        },
    })
}

fn workspace_load_impl(request: WorkspaceLoadRequest) -> Result<WorkspaceLoadResponse, IpcError> {
    let root = resolve_workspace_root(&request.workspace_root)?;
    if !Workspace::metadata_exists(&root) {
        return Ok(WorkspaceLoadResponse {
            exists: false,
            metadata: None,
            changes: Vec::new(),
            lock_state: None,
        });
    }
    let workspace = Workspace::load(&root).map_err(map_workspace_error)?;
    let changes = workspace.detect_changes().map_err(map_workspace_error)?;
    let lock_state = workspace.lock_state().map_err(map_workspace_error)?;
    Ok(WorkspaceLoadResponse {
        exists: true,
        metadata: Some(map_workspace_metadata(workspace.metadata())),
        changes: map_changes(&changes),
        lock_state: Some(WorkspaceLockStateIpc {
            has_lock_group: lock_state.has_lock_group,
            lock_group_id: lock_state.lock_group_id,
            expires_at: lock_state.expires_at,
            expired: lock_state.expired,
        }),
    })
}

fn workspace_cleanup_impl(
    request: WorkspaceCleanupRequest,
) -> Result<WorkspaceCleanupResponse, IpcError> {
    let root = resolve_workspace_root(&request.workspace_root)?;
    let removed = Workspace::cleanup_metadata(&root).map_err(map_workspace_error)?;
    Ok(WorkspaceCleanupResponse { removed })
}

#[tauri::command]
async fn workspace_checkout(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkspaceCheckoutRequest,
) -> Result<WorkspaceCheckoutResponse, IpcError> {
    workspace_checkout_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn workspace_append(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkspaceAppendRequest,
) -> Result<WorkspaceCheckoutResponse, IpcError> {
    workspace_append_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn workspace_checkin(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkspaceCheckinRequest,
) -> Result<WorkspaceCheckinResponse, IpcError> {
    workspace_checkin_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn workspace_heartbeat(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkspaceHeartbeatRequest,
) -> Result<WorkspaceHeartbeatResponse, IpcError> {
    workspace_heartbeat_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn workspace_transfer_lock(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkspaceTransferLockRequest,
) -> Result<WorkspaceTransferResponse, IpcError> {
    workspace_transfer_lock_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn workspace_release_locks(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkspaceReleaseLocksRequest,
) -> Result<WorkspaceReleaseResponse, IpcError> {
    workspace_release_locks_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
fn workspace_load(request: WorkspaceLoadRequest) -> Result<WorkspaceLoadResponse, IpcError> {
    workspace_load_impl(request)
}

#[tauri::command]
fn workspace_cleanup_metadata(
    request: WorkspaceCleanupRequest,
) -> Result<WorkspaceCleanupResponse, IpcError> {
    workspace_cleanup_impl(request)
}

fn map_notification(notification: Notification) -> NotificationIpc {
    NotificationIpc {
        id: notification.id,
        project_id: notification.project_id,
        repo_id: notification.repo_id,
        recipient_user_id: notification.recipient_user_id,
        event_type: notification.event_type,
        actor_id: notification.actor_id,
        target_type: notification.target_type,
        target_id: notification.target_id,
        summary_payload: notification.summary_payload,
        is_read: notification.is_read,
        read_at: notification.read_at,
        created_at: notification.created_at,
    }
}

fn notification_service(
    auth_state: &AuthState,
    connection: &AuthConnectionRequest,
) -> Result<NotificationService, IpcError> {
    let manager = manager_for(auth_state, connection)?;
    Ok(NotificationService::new(manager.client().clone()))
}

async fn notifications_list_impl(
    auth_state: &AuthState,
    request: NotificationsListRequest,
) -> Result<NotificationsListResponse, IpcError> {
    let service = notification_service(auth_state, &request.connection)?;
    let list = service
        .list(&NotificationQuery {
            project_id: request.project_id,
            event_type: request.event_type,
            read: request.read,
            limit: request.limit,
            offset: request.offset,
        })
        .await
        .map_err(map_notification_error)?;
    Ok(NotificationsListResponse {
        notifications: list
            .notifications
            .into_iter()
            .map(map_notification)
            .collect(),
        unread_count: list.unread_count,
        unread_count_capped: list.unread_count_capped,
    })
}

async fn notifications_mark_read_impl(
    auth_state: &AuthState,
    request: NotificationsMarkReadRequest,
) -> Result<NotificationsMarkReadResponse, IpcError> {
    let service = notification_service(auth_state, &request.connection)?;
    let result = service
        .mark_read(request.ids, request.all)
        .await
        .map_err(map_notification_error)?;
    Ok(NotificationsMarkReadResponse {
        updated: result.updated,
    })
}

fn map_notification_error(error: NotificationError) -> IpcError {
    IpcError::new(error.code(), error.to_string())
}

fn map_stream_event(event: NotificationStreamEvent) -> Option<StudioEvent> {
    match event {
        NotificationStreamEvent::Connecting => Some(StudioEvent::NotificationStreamState {
            state: NotificationStreamStateKind::Connecting,
            retry_in_ms: None,
            code: None,
        }),
        NotificationStreamEvent::Connected => Some(StudioEvent::NotificationStreamState {
            state: NotificationStreamStateKind::Connected,
            retry_in_ms: None,
            code: None,
        }),
        NotificationStreamEvent::Heartbeat => Some(StudioEvent::NotificationHeartbeat {}),
        NotificationStreamEvent::Notification(notification) => {
            Some(StudioEvent::NotificationReceived {
                notification: map_notification(notification),
            })
        }
        NotificationStreamEvent::Reconnecting {
            retry_in_ms,
            error_code,
        } => Some(StudioEvent::NotificationStreamState {
            state: NotificationStreamStateKind::Reconnecting,
            retry_in_ms: Some(retry_in_ms),
            code: Some(error_code),
        }),
        NotificationStreamEvent::AuthFailed { code } => {
            Some(StudioEvent::NotificationStreamState {
                state: NotificationStreamStateKind::Unauthorized,
                retry_in_ms: None,
                code: Some(code),
            })
        }
        NotificationStreamEvent::Stopped => Some(StudioEvent::NotificationStreamState {
            state: NotificationStreamStateKind::Stopped,
            retry_in_ms: None,
            code: None,
        }),
    }
}

fn emit_notification_stream_state(app: &tauri::AppHandle, event: StudioEvent) {
    let _ = app.emit(EVENT_CHANNEL, event);
}

#[tauri::command]
async fn notifications_list(
    auth_state: tauri::State<'_, AuthState>,
    request: NotificationsListRequest,
) -> Result<NotificationsListResponse, IpcError> {
    notifications_list_impl(&auth_state, request).await
}

#[tauri::command]
async fn notifications_mark_read(
    auth_state: tauri::State<'_, AuthState>,
    request: NotificationsMarkReadRequest,
) -> Result<NotificationsMarkReadResponse, IpcError> {
    notifications_mark_read_impl(&auth_state, request).await
}

#[tauri::command]
async fn notifications_stream_start(
    app: tauri::AppHandle,
    auth_state: tauri::State<'_, AuthState>,
    stream_state: tauri::State<'_, NotificationState>,
    request: NotificationsStreamStartRequest,
) -> Result<NotificationsStreamStartResponse, IpcError> {
    let service = notification_service(&auth_state, &request.connection)?;
    if stream_state.stop() {
        emit_notification_stream_state(
            &app,
            StudioEvent::NotificationStreamState {
                state: NotificationStreamStateKind::Stopped,
                retry_in_ms: None,
                code: None,
            },
        );
    }
    let (cancel_tx, cancel_rx) = tokio::sync::watch::channel(false);
    let emit_app = app.clone();
    let task = tokio::spawn(async move {
        let result = service
            .run_stream(
                cancel_rx,
                NotificationStreamOptions::default(),
                move |event| {
                    if let Some(studio_event) = map_stream_event(event) {
                        emit_notification_stream_state(&emit_app, studio_event);
                    }
                },
            )
            .await;
        if let Err(error) = result {
            emit_notification_stream_state(
                &app,
                StudioEvent::NotificationStreamState {
                    state: NotificationStreamStateKind::Offline,
                    retry_in_ms: None,
                    code: Some(error.code().to_string()),
                },
            );
        }
    });
    *stream_state
        .stream
        .lock()
        .expect("notification stream lock") = Some(NotificationStreamHandle {
        cancel: cancel_tx,
        task,
    });
    Ok(NotificationsStreamStartResponse { started: true })
}

#[tauri::command]
fn notifications_stream_stop(
    app: tauri::AppHandle,
    stream_state: tauri::State<'_, NotificationState>,
) -> Result<NotificationsStreamStopResponse, IpcError> {
    let stopped = stream_state.stop();
    if stopped {
        emit_notification_stream_state(
            &app,
            StudioEvent::NotificationStreamState {
                state: NotificationStreamStateKind::Stopped,
                retry_in_ms: None,
                code: None,
            },
        );
    }
    Ok(NotificationsStreamStopResponse { stopped })
}

/// Tauri desktop application entry point.
pub fn run() {
    tauri::Builder::default()
        .manage(AuthState::os_keychain())
        .manage(CacheState::open_default())
        .manage(NotificationState::default())
        .invoke_handler(tauri::generate_handler![
            ping,
            validate_pdm_config,
            auth_login,
            auth_logout,
            auth_status,
            auth_validate_session,
            auth_issue_api_token,
            auth_list_api_tokens,
            auth_revoke_api_token,
            browse_projects,
            browse_repositories,
            browse_tree,
            browse_file_metadata,
            browse_file_content,
            browse_commits,
            browse_commit,
            browse_commit_changes,
            browse_commit_diff,
            browse_compare,
            workspace_checkout,
            workspace_append,
            workspace_checkin,
            workspace_heartbeat,
            workspace_transfer_lock,
            workspace_release_locks,
            workspace_load,
            workspace_cleanup_metadata,
            notifications_list,
            notifications_mark_read,
            notifications_stream_start,
            notifications_stream_stop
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

    #[tokio::test]
    async fn browse_commands_map_lists_tree_and_rbac_errors() {
        let (base_url, _handle) = start_server(|method, path| {
            match (method, path) {
                ("POST", "/api/v1/auth/login") => (
                    200,
                    r#"{"token":"pdp_sess_browse-secret","token_type":"Bearer","expires_at":"2099-01-01T00:00:00Z","user":{"id":1,"username":"alice","email":"alice@example.test","isInstanceAdmin":false,"createdAt":"now"}}"#.to_string(),
                ),
                ("GET", "/api/v1/projects") => (
                    200,
                    r#"{"projects":[{"id":2,"slug":"zeta","name":"Zeta","description":"","owner_id":1,"visibility":"public","degraded_policy":false,"created_at":"now"},{"id":1,"slug":"alpha","name":"Alpha","description":"","owner_id":1,"visibility":"private","degraded_policy":false,"created_at":"now"}]}"#.to_string(),
                ),
                ("GET", "/api/v1/projects/alpha/repos") => (
                    403,
                    r#"{"error":{"code":"forbidden","message":"repo:read required"}}"#.to_string(),
                ),
                ("GET", "/api/v1/repos/10/tree?branch=main&path=src&recursive=false&limit=100&offset=0") => (
                    200,
                    r#"{"repo_id":10,"branch":"main","commit_sha":"abc","path":"src","recursive":false,"entries":[{"path":"src/b.txt","name":"b.txt","type":"file","sha256":"b","size_bytes":2},{"path":"src/a.txt","name":"a.txt","type":"file","sha256":"a","size_bytes":1}],"total":4,"limit":100,"offset":0}"#.to_string(),
                ),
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
        let test_password: String = [0x74u8, 0x65, 0x73, 0x74]
            .iter()
            .map(|byte| char::from(*byte))
            .collect();
        auth_login_impl(
            &state,
            AuthLoginRequest {
                connection: connection.clone(),
                username: "alice".to_string(),
                password: test_password,
            },
        )
        .await
        .expect("login");
        let cache_path = std::env::temp_dir().join(format!(
            "parametron-studio-desktop-browse-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&cache_path);
        let cache = ContentCache::with_root(&cache_path).expect("cache");
        let cache_state = CacheState::with_cache(cache);

        let projects = browse_projects_impl(
            &state,
            &cache_state,
            BrowseProjectsRequest {
                connection: connection.clone(),
                include_archived: false,
            },
        )
        .await
        .expect("projects");
        assert_eq!(
            projects
                .projects
                .iter()
                .map(|project| project.slug.as_str())
                .collect::<Vec<_>>(),
            vec!["alpha", "zeta"]
        );
        assert_eq!(projects.projects[0].id, 1);

        let forbidden = browse_repositories_impl(
            &state,
            &cache_state,
            BrowseRepositoriesRequest {
                connection: connection.clone(),
                project: "alpha".to_string(),
                include_archived: false,
            },
        )
        .await
        .expect_err("forbidden");
        assert_eq!(forbidden.code, "forbidden");
        assert!(!forbidden.message.contains("browse-secret"));

        let tree = browse_tree_impl(
            &state,
            &cache_state,
            BrowseTreeRequest {
                connection,
                repo_id: 10,
                branch: Some("main".to_string()),
                commit: None,
                path: Some("src".to_string()),
                recursive: false,
                limit: Some(100),
                offset: Some(0),
            },
        )
        .await
        .expect("tree");
        assert_eq!(tree.total, 4);
        assert_eq!(tree.entries[0].path, "src/a.txt");
        assert_eq!(tree.entries[0].entry_type, "file");
        assert_eq!(tree.entries[0].size_bytes, Some(1));
        let _ = std::fs::remove_dir_all(cache_path);
    }

    #[test]
    fn workspace_load_and_cleanup_reject_missing_or_active_metadata_safely() {
        let root = std::env::temp_dir().join(format!(
            "parametron-studio-desktop-workspace-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        let missing = workspace_load_impl(WorkspaceLoadRequest {
            workspace_root: root.to_string_lossy().to_string(),
        })
        .expect("missing load");
        assert!(!missing.exists);

        let relative = workspace_load_impl(WorkspaceLoadRequest {
            workspace_root: "relative/path".to_string(),
        });
        assert_eq!(
            relative.expect_err("relative").code,
            "workspace_path_must_be_absolute"
        );
        let cleanup = workspace_cleanup_impl(WorkspaceCleanupRequest {
            workspace_root: "relative/path".to_string(),
        });
        assert_eq!(
            cleanup.expect_err("relative").code,
            "workspace_path_must_be_absolute"
        );

        let root_cleanup = workspace_cleanup_impl(WorkspaceCleanupRequest {
            workspace_root: root.to_string_lossy().to_string(),
        });
        assert!(!root_cleanup.expect("cleanup missing").removed);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn notification_commands_list_mark_read_and_map_errors() {
        let (base_url, _handle) = start_server(|method, path| {
            match (method, path) {
            ("POST", "/api/v1/auth/login") => (
                200,
                r#"{"token":"pdp_sess_notify-secret","token_type":"Bearer","expires_at":"2099-01-01T00:00:00Z","user":{"id":1,"username":"alice","email":"alice@example.test","isInstanceAdmin":false,"createdAt":"now"}}"#.to_string(),
            ),
            ("GET", "/api/v1/notifications?read=false&limit=50&offset=0") => (
                200,
                r#"{"notifications":[{"id":2,"project_id":1,"repo_id":7,"recipient_user_id":1,"event_type":"issue.opened","actor_id":2,"target_type":"work_item","target_id":"2","summary_payload":{"summary":"Issue 2"},"is_read":false,"created_at":"now"}]}"#.to_string(),
            ),
            ("GET", "/api/v1/notifications?read=false&limit=200&offset=0") => (
                200,
                r#"{"notifications":[{"id":2,"project_id":1,"repo_id":7,"recipient_user_id":1,"event_type":"issue.opened","actor_id":2,"target_type":"work_item","target_id":"2","summary_payload":{"summary":"Issue 2"},"is_read":false,"created_at":"now"}]}"#.to_string(),
            ),
            ("POST", "/api/v1/notifications/read") => (
                200,
                r#"{"updated":1}"#.to_string(),
            ),
            ("GET", "/api/v1/notifications?event_type=issue.opened&read=false&limit=50&offset=0") => (
                403,
                r#"{"error":{"code":"forbidden","message":"notifications:read required"}}"#.to_string(),
            ),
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
        let test_password: String = [0x74u8, 0x65, 0x73, 0x74]
            .iter()
            .map(|byte| char::from(*byte))
            .collect();
        auth_login_impl(
            &state,
            AuthLoginRequest {
                connection: connection.clone(),
                username: "alice".to_string(),
                password: test_password,
            },
        )
        .await
        .expect("login");
        let list = notifications_list_impl(
            &state,
            NotificationsListRequest {
                connection: connection.clone(),
                project_id: None,
                event_type: None,
                read: Some(false),
                limit: Some(50),
                offset: Some(0),
            },
        )
        .await
        .expect("list");
        assert_eq!(list.notifications.len(), 1);
        assert_eq!(list.notifications[0].event_type, "issue.opened");
        assert_eq!(list.unread_count, 1);
        assert!(!list.unread_count_capped);
        assert!(!format!("{list:?}").contains("notify-secret"));
        let marked = notifications_mark_read_impl(
            &state,
            NotificationsMarkReadRequest {
                connection: connection.clone(),
                ids: Some(vec![2]),
                all: false,
            },
        )
        .await
        .expect("mark read");
        assert_eq!(marked.updated, 1);
        let forbidden = notifications_list_impl(
            &state,
            NotificationsListRequest {
                connection,
                project_id: None,
                event_type: Some("issue.opened".to_string()),
                read: Some(false),
                limit: Some(50),
                offset: Some(0),
            },
        )
        .await
        .expect_err("forbidden");
        assert_eq!(forbidden.code, "forbidden");
        assert!(!forbidden.message.contains("notify-secret"));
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
