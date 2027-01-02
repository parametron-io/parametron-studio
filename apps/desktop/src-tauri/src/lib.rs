mod admin_activity;
mod admin_projects;
mod admin_settings;
mod admin_tasks;
mod admin_users;
mod admin_webhooks;

use std::sync::Arc;
use std::time::Duration;

use studio_core::pdm::model::CreateProjectRequest as PdmCreateProjectRequest;
use studio_core::pdm::model::CreateRepositoryRequest as PdmCreateRepositoryRequest;
use studio_core::pdm::model::{
    AdminServer, AdminServerState, AdminServerTest, AdminServerUsage, CompleteSetupRequest,
    CreateIssueRequest, Notification, NotificationQuery, PatchWorkItemRequest, Project, RepoCommit,
    RepoCommitChanges, RepoCommitList, RepoDiffResult, RepoFileDiff, RepoFileMetadata,
    RepoTreeEntry, RepoTreeResult, Repository, RunnerJobPlace, RunnerPhase,
    SetupAdministratorInput, SetupCheck, SetupCompanyInput, WorkItem, WorkItemAttachment,
    WorkItemComment, WorkItemQuery, WorkItemRelation, WorkItemReview,
};
use studio_core::{
    default_diagnostics_export_path, discover_freecad_executable, home_directory,
    settings_path_in_home, state_path_in_home, validate_workspace_folder, AdminServerError,
    AuthError, AuthManager, AuthStatus, AuthStatusReason, AuthTokenKind, BrowseError,
    BrowseService, BrowserSelection, CacheConfig, CacheError, CacheGcReport, CadApplicationConfig,
    CadCommandConfig, CadLaunchConfig, CadLaunchError, CadLaunchService, ContentCache,
    CredentialStore, DiagnosticEntry, DiagnosticsLog, GcOptions, LegacySettings, MaterializeStatus,
    NotificationError, NotificationService, NotificationStreamEvent, NotificationStreamOptions,
    OsKeychainCredentialStore, PdmClientConfig, RunnerConnect, RunnerError, RunnerStart,
    RunnerView, SecretString, SettingsError, SettingsLoad, SettingsUpdate, SetupError, SetupStatus,
    StateError, StudioSettings, StudioState, ThemePreference, WorkflowError, WorkflowService,
    WorkingFileMemory, WorkingOnEntry, Workspace, WorkspaceCheckinOptions, WorkspaceError,
    WorkspaceLabels, WorkspaceMetadata, WorkspaceService,
};
use studio_ipc::{
    AdminServerDatabaseIpc, AdminServerEmailIpc, AdminServerEmailTestRequest, AdminServerResponse,
    AdminServerStateIpc, AdminServerStorageIpc, AdminServerTestResponse, AdminServerUsageIpc,
    ApprovalSettingsGetRequest, ApprovalSettingsPRSummaryIpc, AttachmentDeleteRequest,
    AttachmentDownloadRequest, AttachmentDownloadResponse, AttachmentUploadRequest,
    AttachmentUploadResponse, AttachmentsListRequest, AttachmentsListResponse,
    AuthApiTokenListResponse, AuthApiTokenSummary, AuthChangePasswordRequest,
    AuthConnectionRequest, AuthIssueApiTokenRequest, AuthLoginRequest, AuthRevokeApiTokenRequest,
    AuthStatusReason as IpcAuthStatusReason, AuthStatusResponse, AuthTokenKindResponse,
    AuthUserSummary, BrowseBranch, BrowseBranchesRequest, BrowseBranchesResponse,
    BrowseChangedPath, BrowseCommit, BrowseCommitChangesRequest, BrowseCommitChangesResponse,
    BrowseCommitDiffRequest, BrowseCommitListResponse, BrowseCommitRequest, BrowseCommitsRequest,
    BrowseCompareRequest, BrowseDiffResponse, BrowseFileContentResponse, BrowseFileDiff,
    BrowseFileMetadata, BrowseFileRequest, BrowseProject, BrowseProjectsRequest,
    BrowseProjectsResponse, BrowseRepositoriesRequest, BrowseRepositoriesResponse,
    BrowseRepository, BrowseTreeEntry, BrowseTreeRequest, BrowseTreeResponse, BrowserSelectionIpc,
    CadApplicationConfigIpc, CadCommandConfigIpc, CadConfigSaveRequest, CadLaunchConfigIpc,
    CadOpenWorkspaceFileRequest, CadOpenWorkspaceFileResponse, CreateProjectRequest,
    CreateRepositoryRequest, DiagnosticsEntriesResponse, DiagnosticsEntryIpc,
    DiagnosticsExportRequest, DiagnosticsExportResponse, DiagnosticsRecordRequest,
    DiagnosticsRecordResponse, EffectiveApprovalPolicyIpc, FreecadDiscoverResponse, IpcError,
    NotificationIpc, NotificationStreamStateKind, NotificationsListRequest,
    NotificationsListResponse, NotificationsMarkReadRequest, NotificationsMarkReadResponse,
    NotificationsStreamStartRequest, NotificationsStreamStartResponse,
    NotificationsStreamStopResponse, PdmClientConfigSummary, PdmHealthRequest, PdmHealthResponse,
    PingRequest, PingResponse, ProjectApprovalSettingsUpdateRequest,
    ProjectApprovalSettingsUpdateResponse, ProjectStorageRequest, ProjectStorageResponse,
    ProjectTeamIpc, ProjectTeamMemberIpc, ProjectTeamsRequest, ProjectTeamsResponse,
    ProjectUsersRequest, ProjectUsersResponse, PullRequestBlockerIpc, PullRequestCreateRequest,
    PullRequestDetailRequest, PullRequestDetailResponse, PullRequestDiffRequest,
    PullRequestMergeabilityIpc, PullRequestReleaseRequest, PullRequestRequestReviewRequest,
    PullRequestReviewRequest, PullRequestReviewRequestMarkerIpc, PullRequestsListRequest,
    PullRequestsListResponse, RunnerCheckIpc, RunnerConnectResponse, RunnerCreateRequest,
    RunnerCurrentJobIpc, RunnerIpc, RunnerJobPlaceIpc, RunnerPhaseIpc, RunnerProjectIpc,
    RunnerReconnectRequest, RunnerRequest, RunnerUpdateCommandResponse, RunnersListResponse,
    SettingsLoadResponse, SettingsMigrateLegacyRequest, SettingsMigrateLegacyResponse,
    SettingsSaveRequest, SetupCheckIpc, SetupChecksResponse, SetupCompanyIpc, SetupCompleteRequest,
    SetupStateIpc, SetupStatusResponse, SetupVerifyRequest, StateLoadResponse, StateSaveRequest,
    StudioEvent, StudioSettingsIpc, StudioStateIpc, StudioVersionResponse, TeamMembersListRequest,
    TeamMembersReplaceRequest, TeamMembersResponse, ThemePreferenceIpc, UserIpc, UsersListRequest,
    UsersListResponse, ValidatePdmConfigRequest, WorkItemAttachmentIpc, WorkItemCommentAddRequest,
    WorkItemCommentIpc, WorkItemCreateRequest, WorkItemDetailRequest, WorkItemDetailResponse,
    WorkItemIpc, WorkItemLinkedPathsResponse, WorkItemLinkedPathsSetRequest, WorkItemPatchRequest,
    WorkItemRelationAddRequest, WorkItemRelationIpc, WorkItemRelationRemoveRequest,
    WorkItemRelationRemoveResponse, WorkItemReviewIpc, WorkItemsListRequest, WorkItemsListResponse,
    WorkingOnEntryIpc, WorkspaceAppendRequest, WorkspaceChangeIpc, WorkspaceCheckinRequest,
    WorkspaceCheckinResponse, WorkspaceCheckinResultIpc, WorkspaceCheckoutRequest,
    WorkspaceCheckoutResponse, WorkspaceFileIpc, WorkspaceFileLockIpc, WorkspaceHeartbeatRequest,
    WorkspaceHeartbeatResponse, WorkspaceHeartbeatResultIpc, WorkspaceKeptFileIpc,
    WorkspaceLoadRequest, WorkspaceLoadResponse, WorkspaceLockConflictIpc, WorkspaceLockHolderIpc,
    WorkspaceLockReleaseResultIpc, WorkspaceLockStateIpc, WorkspaceLocksRequest,
    WorkspaceLocksResponse, WorkspaceMaterializedFileIpc, WorkspaceMetadataIpc,
    WorkspaceReleaseLocksRequest, WorkspaceReleaseResponse, WorkspaceRepositoryCheckoutRequest,
    WorkspaceRepositoryLockIpc, WorkspaceTransferLockRequest, WorkspaceTransferResponse,
    EVENT_CHANNEL,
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
        let Some(handle) = self
            .stream
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
        else {
            return false;
        };
        let _ = handle.cancel.send(true);
        handle.task.abort();
        true
    }
}

/// Makes sure that the cache is never cleaned twice at once. A wish that comes
/// while it is being cleaned is not lost: it is cleaned once more afterwards.
#[derive(Default)]
struct CacheCleaning {
    running: bool,
    again: bool,
}

impl CacheCleaning {
    /// Whether the caller is the one that cleans now.
    fn begin(&mut self) -> bool {
        self.again = self.running;
        !std::mem::replace(&mut self.running, true)
    }

    /// Whether the caller has to clean once more.
    fn goes_on(&mut self) -> bool {
        self.running = std::mem::take(&mut self.again);
        self.running
    }
}

/// Tauri-managed local content cache state.
#[derive(Clone)]
pub(crate) struct CacheState {
    cache: Option<Arc<ContentCache>>,
    cleaning: Arc<std::sync::Mutex<CacheCleaning>>,
    diagnostics: DiagnosticsState,
}

impl CacheState {
    fn open_default(diagnostics: DiagnosticsState) -> Self {
        Self::start(CacheConfig::default_location(), diagnostics)
    }

    /// Open the cache when the app starts, and bring it within its limit.
    fn start(config: Result<CacheConfig, CacheError>, diagnostics: DiagnosticsState) -> Self {
        let state = Self {
            cache: config.and_then(ContentCache::new).ok().map(Arc::new),
            cleaning: Arc::default(),
            diagnostics,
        };
        state.clean_in_background();
        state
    }

    fn cleaning(&self) -> std::sync::MutexGuard<'_, CacheCleaning> {
        self.cleaning
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Bring the cache within its limit. Nobody waits for it, and a problem goes
    /// to the diagnostics log only.
    fn clean_in_background(&self) {
        let Some(cache) = self.cache.clone() else {
            return;
        };
        if !self.cleaning().begin() {
            return;
        }
        let state = self.clone();
        let started = std::thread::Builder::new()
            .name("cache-cleaning".to_string())
            .spawn(move || loop {
                record_cache_cleaning(&state.diagnostics, &cache.gc(&GcOptions::default()));
                if !state.cleaning().goes_on() {
                    break;
                }
            });
        if started.is_err() {
            // The next start or checkout tries again.
            *self.cleaning() = CacheCleaning::default();
        }
    }

    #[cfg(test)]
    fn with_cache(cache: ContentCache) -> Self {
        Self {
            cache: Some(Arc::new(cache)),
            cleaning: Arc::default(),
            diagnostics: DiagnosticsState::default(),
        }
    }

    fn cache(&self) -> Result<Arc<ContentCache>, IpcError> {
        self.cache
            .clone()
            .ok_or_else(|| IpcError::new("cache_unavailable", "local content cache is unavailable"))
    }
}

fn record_cache_cleaning(
    diagnostics: &DiagnosticsState,
    result: &Result<CacheGcReport, CacheError>,
) {
    let (code, message) = match result {
        Ok(report) if report.failed_removals == 0 => return,
        Ok(report) => (
            "cache_files_not_removed",
            format!(
                "Files of the local cache that could not be removed: {}",
                report.failed_removals
            ),
        ),
        Err(error) => (error.code(), error.to_string()),
    };
    diagnostics.record("warning", "cache", code, Some(&message), None);
}

fn studio_version_impl() -> StudioVersionResponse {
    StudioVersionResponse {
        version: studio_core::foundation_version().to_string(),
    }
}

async fn pdm_health_impl(request: PdmHealthRequest) -> Result<PdmHealthResponse, IpcError> {
    let client = studio_core::PdmClient::new(
        config_from_connection(&request.connection)?,
        studio_core::no_token_provider(),
    )
    .map_err(|error| map_browse_error(error.into()))?;
    let health = client
        .health()
        .await
        .map_err(|error| map_browse_error(error.into()))?;
    Ok(PdmHealthResponse {
        status: health.status,
        service: health.service,
        version: health.version,
    })
}

#[tauri::command]
fn studio_version() -> StudioVersionResponse {
    studio_version_impl()
}

#[tauri::command]
async fn pdm_health(request: PdmHealthRequest) -> Result<PdmHealthResponse, IpcError> {
    pdm_health_impl(request).await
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
    let request_id = match &error {
        AuthError::Pdm(pdm) => pdm.request_id().map(str::to_string),
        _ => None,
    };
    IpcError::new(error.code(), error.to_string()).with_request_id(request_id)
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
            role: user.role,
            can_create_projects: user.can_create_projects,
            projects_owned: user.projects_owned,
            project_limit: user.project_limit,
            must_change_password: user.must_change_password,
            min_password_length: user.min_password_length,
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

async fn auth_change_password_impl(
    state: &AuthState,
    request: AuthChangePasswordRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let status = manager
        .change_password(&request.current_password, &request.new_password)
        .await
        .map_err(|error| {
            // The shortest length may have changed since the sign-in.
            let min_length = match &error {
                AuthError::Pdm(pdm) if pdm.code() == "invalid_password" => pdm
                    .details()
                    .and_then(|details| details.get("minLength")?.as_u64()),
                _ => None,
            };
            let mut mapped = map_auth_error(error);
            mapped.details = min_length.map(|length| serde_json::json!({ "minLength": length }));
            mapped
        })?;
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

fn map_setup_error(error: SetupError) -> IpcError {
    let mut details = serde_json::Map::new();
    if let Some(field) = error.field() {
        details.insert("field".to_string(), field.into());
    }
    if let Some(seconds) = error.retry_after_seconds() {
        details.insert("retry_after_seconds".to_string(), seconds.into());
    }
    let mut mapped = IpcError::new(error.code(), error.to_string())
        .with_request_id(error.request_id().map(str::to_string));
    if !details.is_empty() {
        mapped.details = Some(details.into());
    }
    mapped
}

fn map_setup_check(check: SetupCheck) -> SetupCheckIpc {
    match check {
        SetupCheck::Ok => SetupCheckIpc::Ok,
        SetupCheck::Error => SetupCheckIpc::Error,
        SetupCheck::NotConfigured => SetupCheckIpc::NotConfigured,
    }
}

async fn setup_status_impl(
    connection: AuthConnectionRequest,
) -> Result<SetupStatusResponse, IpcError> {
    let status = studio_core::setup_status(config_from_connection(&connection)?)
        .await
        .map_err(map_setup_error)?;
    let (state, company) = match status {
        SetupStatus::Required => (SetupStateIpc::Required, None),
        SetupStatus::Done(company) => (SetupStateIpc::Done, company),
        SetupStatus::Unsupported => (SetupStateIpc::Unsupported, None),
    };
    Ok(SetupStatusResponse {
        state,
        company: company.map(|company| SetupCompanyIpc {
            name: company.name,
            logo: company.logo,
        }),
    })
}

async fn setup_verify_impl(request: SetupVerifyRequest) -> Result<SetupChecksResponse, IpcError> {
    let checks = studio_core::verify_setup_code(
        config_from_connection(&request.connection)?,
        SecretString::new(request.code),
    )
    .await
    .map_err(map_setup_error)?;
    Ok(SetupChecksResponse {
        database: map_setup_check(checks.database),
        storage: map_setup_check(checks.storage),
        email: map_setup_check(checks.email),
    })
}

async fn setup_complete_impl(
    state: &AuthState,
    request: SetupCompleteRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let status = manager
        .complete_setup(&CompleteSetupRequest {
            code: SecretString::new(request.code),
            company: SetupCompanyInput {
                name: request.company.name,
                time_zone: request.company.time_zone,
                logo_base64: request.company.logo_base64,
            },
            administrator: SetupAdministratorInput {
                username: request.administrator.username,
                email: request.administrator.email,
                password: SecretString::new(request.administrator.password),
            },
            approvals: request.approvals,
        })
        .await
        .map_err(|error| map_setup_error(error.into()))?;
    Ok(map_auth_status(status))
}

fn map_admin_server_error(error: AdminServerError) -> IpcError {
    IpcError::new(error.code(), error.to_string())
        .with_request_id(error.request_id().map(str::to_string))
}

fn map_admin_server(server: AdminServer) -> AdminServerResponse {
    let state = |state: AdminServerState| match state {
        AdminServerState::Working => AdminServerStateIpc::Working,
        AdminServerState::NotWorking => AdminServerStateIpc::NotWorking,
        AdminServerState::NotChecked => AdminServerStateIpc::NotChecked,
        AdminServerState::NotSetUp => AdminServerStateIpc::NotSetUp,
        AdminServerState::Unknown => AdminServerStateIpc::Unknown,
    };
    let usage = |usage: AdminServerUsage| AdminServerUsageIpc {
        used_bytes: usage.used_bytes,
        total_bytes: usage.total_bytes,
    };
    let AdminServer {
        database,
        storage,
        email,
        ..
    } = server;
    AdminServerResponse {
        version: server.version,
        commit: server.commit,
        built_at: server.built_at,
        started_at: server.started_at,
        disk: server.disk.map(usage),
        memory: server.memory.map(usage),
        database: AdminServerDatabaseIpc {
            status: state(database.status),
            kind: database.kind,
            size_bytes: database.size_bytes,
        },
        storage: AdminServerStorageIpc {
            status: state(storage.status),
            kind: storage.kind,
            address: storage.address,
            bucket: storage.bucket,
            access_key_set: storage.access_key_set,
            used_bytes: storage.used_bytes,
            checked_at: storage.checked_at,
            error_code: storage.error.map(|error| error.code),
        },
        email: AdminServerEmailIpc {
            status: state(email.status),
            host: email.host,
            port: email.port,
            encryption: email.encryption,
            from: email.from,
            password_set: email.password_set,
            last_sent_at: email.last_sent_at,
            error_code: email.error.map(|error| error.code),
        },
    }
}

fn map_admin_server_test(test: AdminServerTest) -> AdminServerTestResponse {
    AdminServerTestResponse {
        ok: test.ok,
        duration_ms: test.duration_ms,
        error_code: test.error.map(|error| error.code),
    }
}

async fn admin_server_get_impl(
    state: &AuthState,
    connection: AuthConnectionRequest,
) -> Result<AdminServerResponse, IpcError> {
    let manager = manager_for(state, &connection)?;
    studio_core::admin_server(manager.client())
        .await
        .map(map_admin_server)
        .map_err(map_admin_server_error)
}

async fn admin_server_storage_test_impl(
    state: &AuthState,
    connection: AuthConnectionRequest,
) -> Result<AdminServerTestResponse, IpcError> {
    let manager = manager_for(state, &connection)?;
    studio_core::test_server_storage(manager.client())
        .await
        .map(map_admin_server_test)
        .map_err(map_admin_server_error)
}

async fn admin_server_email_test_impl(
    state: &AuthState,
    request: AdminServerEmailTestRequest,
) -> Result<AdminServerTestResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    studio_core::test_server_email(manager.client(), &request.to)
        .await
        .map(map_admin_server_test)
        .map_err(map_admin_server_error)
}

#[tauri::command]
async fn admin_server_get(
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<AdminServerResponse, IpcError> {
    admin_server_get_impl(&state, request).await
}

#[tauri::command]
async fn admin_server_storage_test(
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<AdminServerTestResponse, IpcError> {
    admin_server_storage_test_impl(&state, request).await
}

#[tauri::command]
async fn admin_server_email_test(
    state: tauri::State<'_, AuthState>,
    request: AdminServerEmailTestRequest,
) -> Result<AdminServerTestResponse, IpcError> {
    admin_server_email_test_impl(&state, request).await
}

fn map_runner_error(error: RunnerError) -> IpcError {
    IpcError::new(error.code(), error.to_string())
        .with_request_id(error.request_id().map(str::to_string))
}

fn map_runner(runner: RunnerView) -> RunnerIpc {
    let place = |place: RunnerJobPlace| RunnerJobPlaceIpc {
        slug: place.slug,
        name: place.name,
    };
    RunnerIpc {
        id: runner.id,
        name: runner.name,
        phase: match runner.phase {
            RunnerPhase::Waiting => RunnerPhaseIpc::Waiting,
            RunnerPhase::JoinExpired => RunnerPhaseIpc::JoinExpired,
            RunnerPhase::Offline => RunnerPhaseIpc::Offline,
            RunnerPhase::UpdateNeeded => RunnerPhaseIpc::UpdateNeeded,
            RunnerPhase::Checking => RunnerPhaseIpc::Checking,
            RunnerPhase::Problem => RunnerPhaseIpc::Problem,
            RunnerPhase::Working => RunnerPhaseIpc::Working,
            RunnerPhase::Ready => RunnerPhaseIpc::Ready,
            RunnerPhase::Unknown => RunnerPhaseIpc::Unknown,
        },
        os: runner.os,
        version: runner.version,
        cad_version: runner.cad_version,
        allows_commands: runner.allows_commands,
        check: runner.check.map(|check| RunnerCheckIpc {
            status: check.status,
            code: check.code,
            detail: check.detail,
        }),
        project: runner.project.map(|project| RunnerProjectIpc {
            id: project.id,
            slug: project.slug,
            name: project.name,
        }),
        current_job: runner.current_job.map(|job| RunnerCurrentJobIpc {
            id: job.id,
            project: place(job.project),
            repo: place(job.repo),
        }),
        joined_at: runner.joined_at,
        join_expires_at: runner.join_expires_at,
        last_heartbeat_at: runner.last_heartbeat_at,
        revoked_at: runner.revoked_at,
        created_at: runner.created_at,
    }
}

fn map_runner_connect(connect: RunnerConnect) -> RunnerConnectResponse {
    RunnerConnectResponse {
        runner: map_runner(connect.runner),
        command: connect.command.expose_secret().to_string(),
        expires_at: connect.expires_at,
    }
}

async fn runners_list_impl(
    state: &AuthState,
    connection: AuthConnectionRequest,
) -> Result<RunnersListResponse, IpcError> {
    let manager = manager_for(state, &connection)?;
    let list = studio_core::list_runners(manager.client())
        .await
        .map_err(map_runner_error)?;
    Ok(RunnersListResponse {
        runners: list.runners.into_iter().map(map_runner).collect(),
        runner_image: list.runner_image,
        storage_origin: list.storage_origin,
    })
}

async fn runner_get_impl(state: &AuthState, request: RunnerRequest) -> Result<RunnerIpc, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    studio_core::get_runner(manager.client(), request.runner_id)
        .await
        .map(map_runner)
        .map_err(map_runner_error)
}

async fn runner_create_impl(
    state: &AuthState,
    request: RunnerCreateRequest,
) -> Result<RunnerConnectResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let start = RunnerStart {
        server_address: request.server_address,
        allow_commands: request.allow_commands,
    };
    studio_core::create_runner(manager.client(), &request.name, request.project_id, &start)
        .await
        .map(map_runner_connect)
        .map_err(map_runner_error)
}

async fn runner_reconnect_impl(
    state: &AuthState,
    request: RunnerReconnectRequest,
) -> Result<RunnerConnectResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let start = RunnerStart {
        server_address: request.server_address,
        allow_commands: request.allow_commands,
    };
    studio_core::reconnect_runner(manager.client(), request.runner_id, &start)
        .await
        .map(map_runner_connect)
        .map_err(map_runner_error)
}

async fn runner_check_impl(
    state: &AuthState,
    request: RunnerRequest,
) -> Result<RunnerIpc, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    studio_core::request_runner_check(manager.client(), request.runner_id)
        .await
        .map(map_runner)
        .map_err(map_runner_error)
}

async fn runner_remove_impl(state: &AuthState, request: RunnerRequest) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    studio_core::remove_runner(manager.client(), request.runner_id)
        .await
        .map_err(map_runner_error)
}

async fn runner_update_command_impl(
    state: &AuthState,
    request: RunnerRequest,
) -> Result<RunnerUpdateCommandResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let command = studio_core::runner_update_command(manager.client(), request.runner_id)
        .await
        .map_err(map_runner_error)?;
    Ok(RunnerUpdateCommandResponse { command })
}

#[tauri::command]
async fn runners_list(
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<RunnersListResponse, IpcError> {
    runners_list_impl(&state, request).await
}

#[tauri::command]
async fn runner_get(
    state: tauri::State<'_, AuthState>,
    request: RunnerRequest,
) -> Result<RunnerIpc, IpcError> {
    runner_get_impl(&state, request).await
}

#[tauri::command]
async fn runner_create(
    state: tauri::State<'_, AuthState>,
    request: RunnerCreateRequest,
) -> Result<RunnerConnectResponse, IpcError> {
    runner_create_impl(&state, request).await
}

#[tauri::command]
async fn runner_reconnect(
    state: tauri::State<'_, AuthState>,
    request: RunnerReconnectRequest,
) -> Result<RunnerConnectResponse, IpcError> {
    runner_reconnect_impl(&state, request).await
}

#[tauri::command]
async fn runner_check(
    state: tauri::State<'_, AuthState>,
    request: RunnerRequest,
) -> Result<RunnerIpc, IpcError> {
    runner_check_impl(&state, request).await
}

#[tauri::command]
async fn runner_remove(
    state: tauri::State<'_, AuthState>,
    request: RunnerRequest,
) -> Result<(), IpcError> {
    runner_remove_impl(&state, request).await
}

#[tauri::command]
async fn runner_update_command(
    state: tauri::State<'_, AuthState>,
    request: RunnerRequest,
) -> Result<RunnerUpdateCommandResponse, IpcError> {
    runner_update_command_impl(&state, request).await
}

#[tauri::command]
async fn setup_status(request: AuthConnectionRequest) -> Result<SetupStatusResponse, IpcError> {
    setup_status_impl(request).await
}

#[tauri::command]
async fn setup_verify(request: SetupVerifyRequest) -> Result<SetupChecksResponse, IpcError> {
    setup_verify_impl(request).await
}

#[tauri::command]
async fn setup_complete(
    app: tauri::AppHandle,
    state: tauri::State<'_, AuthState>,
    request: SetupCompleteRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let status = setup_complete_impl(&state, request).await?;
    emit_auth_changed(&app, &status);
    Ok(status)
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
async fn auth_change_password(
    app: tauri::AppHandle,
    state: tauri::State<'_, AuthState>,
    request: AuthChangePasswordRequest,
) -> Result<AuthStatusResponse, IpcError> {
    let status = auth_change_password_impl(&state, request).await?;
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
    let request_id = match &error {
        BrowseError::Pdm(pdm) => pdm.request_id().map(str::to_string),
        BrowseError::Cache(_) => None,
    };
    let mut mapped = IpcError::new(error.code(), error.to_string()).with_request_id(request_id);
    if let BrowseError::Pdm(pdm) = &error {
        mapped.details = pdm.limit_details();
    }
    mapped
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

fn map_user(user: studio_core::pdm::model::User) -> UserIpc {
    UserIpc {
        id: user.id,
        username: user.username,
        email: user.email,
        is_instance_admin: user.is_instance_admin,
        disabled: user.disabled,
        created_at: user.created_at,
    }
}

fn map_team_member(member: studio_core::pdm::model::ProjectTeamMember) -> ProjectTeamMemberIpc {
    ProjectTeamMemberIpc {
        id: member.id,
        project_id: member.project_id,
        team_slug: member.team_slug,
        user_id: member.user_id,
        username: member.username,
        email: member.email,
        assigned_by: member.assigned_by,
        created_at: member.created_at,
    }
}

fn map_team_members(result: studio_core::pdm::model::TeamMembersResult) -> TeamMembersResponse {
    TeamMembersResponse {
        project_slug: result.project_slug,
        team_slug: result.team_slug,
        members: result.members.into_iter().map(map_team_member).collect(),
    }
}

async fn users_list_impl(
    auth_state: &AuthState,
    request: UsersListRequest,
) -> Result<UsersListResponse, IpcError> {
    let manager = manager_for(auth_state, &request.connection)?;
    let result = manager
        .client()
        .list_users(request.limit, request.offset)
        .await
        .map_err(|error| map_auth_error(error.into()))?;
    Ok(UsersListResponse {
        users: result.users.into_iter().map(map_user).collect(),
        total: result.total,
        limit: result.limit,
        offset: result.offset,
    })
}

async fn project_users_list_impl(
    auth_state: &AuthState,
    request: ProjectUsersRequest,
) -> Result<ProjectUsersResponse, IpcError> {
    let manager = manager_for(auth_state, &request.connection)?;
    let result = manager
        .client()
        .list_project_users(&request.project)
        .await
        .map_err(|error| map_browse_error(error.into()))?;
    Ok(ProjectUsersResponse {
        project_slug: if result.project_slug.is_empty() {
            request.project
        } else {
            result.project_slug
        },
        users: result.users.into_iter().map(map_user).collect(),
    })
}

async fn team_members_list_impl(
    auth_state: &AuthState,
    request: TeamMembersListRequest,
) -> Result<TeamMembersResponse, IpcError> {
    let manager = manager_for(auth_state, &request.connection)?;
    let result = manager
        .client()
        .list_team_members(&request.project, &request.team)
        .await
        .map_err(|error| map_browse_error(error.into()))?;
    Ok(map_team_members(result))
}

async fn team_members_replace_impl(
    auth_state: &AuthState,
    request: TeamMembersReplaceRequest,
) -> Result<TeamMembersResponse, IpcError> {
    let manager = manager_for(auth_state, &request.connection)?;
    let result = manager
        .client()
        .replace_team_members(
            &request.project,
            &request.team,
            &studio_core::pdm::model::ReplaceTeamMembersRequest {
                user_ids: request.user_ids,
                usernames: Vec::new(),
            },
        )
        .await
        .map_err(|error| map_browse_error(error.into()))?;
    Ok(map_team_members(result))
}

async fn project_teams_list_impl(
    auth_state: &AuthState,
    request: ProjectTeamsRequest,
) -> Result<ProjectTeamsResponse, IpcError> {
    let manager = manager_for(auth_state, &request.connection)?;
    let result = manager
        .client()
        .list_project_teams(&request.project)
        .await
        .map_err(|error| map_browse_error(error.into()))?;
    Ok(ProjectTeamsResponse {
        project_slug: if result.project_slug.is_empty() {
            request.project
        } else {
            result.project_slug
        },
        teams: result
            .teams
            .into_iter()
            .map(|team| ProjectTeamIpc {
                slug: team.slug,
                name: team.name,
            })
            .collect(),
    })
}

async fn project_storage_impl(
    auth_state: &AuthState,
    request: ProjectStorageRequest,
) -> Result<ProjectStorageResponse, IpcError> {
    let manager = manager_for(auth_state, &request.connection)?;
    let usage = manager
        .client()
        .get_project_storage_quota(&request.project)
        .await
        .map_err(|error| map_browse_error(error.into()))?;
    Ok(ProjectStorageResponse {
        used_bytes: usage.used_bytes,
        limit_bytes: usage.storage_quota_bytes,
    })
}

async fn approval_settings_get_impl(
    auth_state: &AuthState,
    request: ApprovalSettingsGetRequest,
) -> Result<EffectiveApprovalPolicyIpc, IpcError> {
    let manager = manager_for(auth_state, &request.connection)?;
    let result = manager
        .client()
        .get_project_approval_settings(&request.project)
        .await
        .map_err(|error| map_browse_error(error.into()))?;
    Ok(EffectiveApprovalPolicyIpc {
        team: result.team,
        needed: result.needed,
        ask_again: result.ask_again,
        defaulted: result.defaulted,
        reason: result.reason,
    })
}

fn map_approval_pr_summary(
    summary: studio_core::pdm::model::ApprovalSettingsPRSummary,
) -> ApprovalSettingsPRSummaryIpc {
    ApprovalSettingsPRSummaryIpc {
        number: summary.number,
        pull_request_number: summary.pull_request_number,
        branch: summary.branch,
        pull_request_branch: summary.pull_request_branch,
        target_branch: summary.target_branch,
        state: summary.state,
        title: summary.title,
        repo_id: summary.repo_id,
        commit_sha: summary.commit_sha,
        created: summary.created,
        updated: summary.updated,
    }
}

async fn approval_settings_update_impl(
    auth_state: &AuthState,
    request: ProjectApprovalSettingsUpdateRequest,
) -> Result<ProjectApprovalSettingsUpdateResponse, IpcError> {
    let manager = manager_for(auth_state, &request.connection)?;
    let result = manager
        .client()
        .update_project_approval_settings(
            &request.project,
            &studio_core::pdm::model::UpdateApprovalSettingsRequest {
                team: request.team,
                needed: request.needed,
                ask_again: request.ask_again,
            },
        )
        .await
        .map_err(|error| map_browse_error(error.into()))?;
    Ok(ProjectApprovalSettingsUpdateResponse {
        summary: map_approval_pr_summary(result.summary),
        pull_request: result.pull_request.map(map_approval_pr_summary),
    })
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

async fn create_project_impl(
    auth_state: &AuthState,
    request: CreateProjectRequest,
) -> Result<BrowseProject, IpcError> {
    let manager = manager_for(auth_state, &request.connection)?;
    let project = manager
        .client()
        .create_project(&PdmCreateProjectRequest {
            slug: request.slug,
            name: request.name,
            visibility: request.visibility,
            storage_quota_bytes: None,
            owner_id: None,
        })
        .await
        .map_err(|error| map_browse_error(error.into()))?;
    Ok(map_project(project))
}

async fn create_repository_impl(
    auth_state: &AuthState,
    request: CreateRepositoryRequest,
) -> Result<BrowseRepository, IpcError> {
    let manager = manager_for(auth_state, &request.connection)?;
    let repository = manager
        .client()
        .create_repository(
            &request.project,
            &PdmCreateRepositoryRequest {
                slug: request.slug,
                visibility: request.visibility,
            },
        )
        .await
        .map_err(|error| map_browse_error(error.into()))?;
    Ok(map_repository(repository))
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
async fn users_list(
    auth_state: tauri::State<'_, AuthState>,
    request: UsersListRequest,
) -> Result<UsersListResponse, IpcError> {
    users_list_impl(&auth_state, request).await
}

#[tauri::command]
async fn project_users(
    auth_state: tauri::State<'_, AuthState>,
    request: ProjectUsersRequest,
) -> Result<ProjectUsersResponse, IpcError> {
    project_users_list_impl(&auth_state, request).await
}

#[tauri::command]
async fn project_team_members_list(
    auth_state: tauri::State<'_, AuthState>,
    request: TeamMembersListRequest,
) -> Result<TeamMembersResponse, IpcError> {
    team_members_list_impl(&auth_state, request).await
}

#[tauri::command]
async fn project_team_members_replace(
    auth_state: tauri::State<'_, AuthState>,
    request: TeamMembersReplaceRequest,
) -> Result<TeamMembersResponse, IpcError> {
    team_members_replace_impl(&auth_state, request).await
}

#[tauri::command]
async fn project_teams(
    auth_state: tauri::State<'_, AuthState>,
    request: ProjectTeamsRequest,
) -> Result<ProjectTeamsResponse, IpcError> {
    project_teams_list_impl(&auth_state, request).await
}

#[tauri::command]
async fn project_storage(
    auth_state: tauri::State<'_, AuthState>,
    request: ProjectStorageRequest,
) -> Result<ProjectStorageResponse, IpcError> {
    project_storage_impl(&auth_state, request).await
}

#[tauri::command]
async fn project_approval_settings_get(
    auth_state: tauri::State<'_, AuthState>,
    request: ApprovalSettingsGetRequest,
) -> Result<EffectiveApprovalPolicyIpc, IpcError> {
    approval_settings_get_impl(&auth_state, request).await
}

#[tauri::command]
async fn project_approval_settings_update(
    auth_state: tauri::State<'_, AuthState>,
    request: ProjectApprovalSettingsUpdateRequest,
) -> Result<ProjectApprovalSettingsUpdateResponse, IpcError> {
    approval_settings_update_impl(&auth_state, request).await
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
async fn create_project(
    auth_state: tauri::State<'_, AuthState>,
    request: CreateProjectRequest,
) -> Result<BrowseProject, IpcError> {
    create_project_impl(&auth_state, request).await
}

#[tauri::command]
async fn create_repository(
    auth_state: tauri::State<'_, AuthState>,
    request: CreateRepositoryRequest,
) -> Result<BrowseRepository, IpcError> {
    create_repository_impl(&auth_state, request).await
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
    let request_id = match &error {
        WorkspaceError::Pdm(pdm) => pdm.request_id().map(str::to_string),
        WorkspaceError::FileTooLarge { error, .. } => error.request_id().map(str::to_string),
        _ => None,
    };
    let mut mapped = IpcError::new(error.code(), error.to_string()).with_request_id(request_id);
    mapped.details = error.limit_details();
    mapped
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
        lock_lost: metadata.lock_lost,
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
    workspace_path: String,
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
        kept_files: outcome
            .kept_files
            .into_iter()
            .map(|file| WorkspaceKeptFileIpc {
                path: file.path,
                location: file.location.to_string_lossy().to_string(),
            })
            .collect(),
        workspace_path,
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
    let workspace_path = root.to_string_lossy().to_string();
    let outcome = service
        .checkout(
            &root,
            request.repo_id,
            studio_core::pdm::model::CheckoutRequest {
                scope: request.scope,
                branch: request.branch,
                paths: request.paths,
                partial: Some(request.partial),
                create_branch: request.create_branch,
                start_point: None,
            },
            WorkspaceLabels {
                project_slug: request.project_slug,
                repo_slug: request.repo_slug,
            },
        )
        .await;
    // Also after a checkout that failed: it may have loaded many files.
    cache_state.clean_in_background();
    let outcome = outcome.map_err(map_workspace_error)?;
    Ok(map_workspace_checkout_outcome(outcome, workspace_path))
}

async fn workspace_checkout_repository_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkspaceRepositoryCheckoutRequest,
) -> Result<WorkspaceCheckoutResponse, IpcError> {
    let service = workspace_service(auth_state, cache_state, &request.connection)?;
    let folder = resolve_workspace_root(&request.workspace_folder)?;
    let workspace_path = folder.join(&request.project_slug).join(&request.repo_slug);
    let outcome = service
        .checkout_repository(
            &folder,
            &request.project_slug,
            &request.repo_slug,
            request.repo_id,
            studio_core::pdm::model::CheckoutRequest {
                scope: Some("repo".to_string()),
                branch: Some(request.branch),
                paths: Vec::new(),
                partial: Some(false),
                create_branch: Some(request.create_branch),
                start_point: None,
            },
            WorkspaceLabels {
                project_slug: Some(request.project_slug.clone()),
                repo_slug: Some(request.repo_slug.clone()),
            },
        )
        .await;
    // Also after a checkout that failed: it may have loaded many files.
    cache_state.clean_in_background();
    let outcome = outcome.map_err(map_workspace_error)?;
    Ok(map_workspace_checkout_outcome(
        outcome,
        workspace_path.to_string_lossy().to_string(),
    ))
}

async fn workspace_append_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkspaceAppendRequest,
) -> Result<WorkspaceCheckoutResponse, IpcError> {
    let service = workspace_service(auth_state, cache_state, &request.connection)?;
    let root = resolve_workspace_root(&request.workspace_root)?;
    let outcome = service.append(&root, request.paths, request.partial).await;
    // Also after a checkout that failed: it may have loaded many files.
    cache_state.clean_in_background();
    let outcome = outcome.map_err(map_workspace_error)?;
    Ok(map_workspace_checkout_outcome(
        outcome,
        root.to_string_lossy().to_string(),
    ))
}

async fn workspace_locks_impl(
    auth_state: &AuthState,
    request: WorkspaceLocksRequest,
) -> Result<WorkspaceLocksResponse, IpcError> {
    let manager = manager_for(auth_state, &request.connection)?;
    let result = manager
        .client()
        .list_repository_locks(request.repo_id)
        .await
        .map_err(|error| map_browse_error(error.into()))?;
    Ok(WorkspaceLocksResponse {
        locks: result
            .locks
            .into_iter()
            .map(|lock| WorkspaceRepositoryLockIpc {
                id: lock.id,
                lock_group_id: lock.lock_group_id,
                scope: lock.scope,
                path: lock.path,
                holder: WorkspaceLockHolderIpc {
                    id: lock.holder.id,
                    username: lock.holder.username,
                },
                created_at: lock.created_at,
                expires_at: lock.expires_at,
            })
            .collect(),
    })
}

async fn browse_branches_impl(
    auth_state: &AuthState,
    request: BrowseBranchesRequest,
) -> Result<BrowseBranchesResponse, IpcError> {
    let manager = manager_for(auth_state, &request.connection)?;
    let result = manager
        .client()
        .list_branches(request.repo_id)
        .await
        .map_err(|error| map_browse_error(error.into()))?;
    Ok(BrowseBranchesResponse {
        repo_id: if result.repo_id == 0 {
            request.repo_id
        } else {
            result.repo_id
        },
        branches: result
            .branches
            .into_iter()
            .map(|branch| BrowseBranch {
                name: branch.name,
                head_commit_sha: branch.head_commit_sha,
                default: branch.default,
            })
            .collect(),
    })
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
                message: request.message,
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

fn workspace_load_impl(
    memory: &WorkingFileMemory,
    request: WorkspaceLoadRequest,
) -> Result<WorkspaceLoadResponse, IpcError> {
    let root = resolve_workspace_root(&request.workspace_root)?;
    if !Workspace::metadata_exists(&root) {
        return Ok(WorkspaceLoadResponse {
            exists: false,
            metadata: None,
            changes: Some(Vec::new()),
            lock_state: None,
        });
    }
    let workspace = Workspace::load(&root).map_err(map_workspace_error)?;
    let changes = if request.metadata_only {
        None
    } else {
        let changes = workspace
            .detect_changes_remembered(memory)
            .map_err(map_workspace_error)?;
        Some(map_changes(&changes))
    };
    let lock_state = workspace.lock_state().map_err(map_workspace_error)?;
    Ok(WorkspaceLoadResponse {
        exists: true,
        metadata: Some(map_workspace_metadata(workspace.metadata())),
        changes,
        lock_state: Some(WorkspaceLockStateIpc {
            has_lock_group: lock_state.has_lock_group,
            lock_group_id: lock_state.lock_group_id,
            expires_at: lock_state.expires_at,
            expired: lock_state.expired,
        }),
    })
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
async fn workspace_checkout_repository(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkspaceRepositoryCheckoutRequest,
) -> Result<WorkspaceCheckoutResponse, IpcError> {
    workspace_checkout_repository_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn workspace_locks(
    auth_state: tauri::State<'_, AuthState>,
    request: WorkspaceLocksRequest,
) -> Result<WorkspaceLocksResponse, IpcError> {
    workspace_locks_impl(&auth_state, request).await
}

#[tauri::command]
async fn browse_branches(
    auth_state: tauri::State<'_, AuthState>,
    request: BrowseBranchesRequest,
) -> Result<BrowseBranchesResponse, IpcError> {
    browse_branches_impl(&auth_state, request).await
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
async fn workspace_load(
    memory: tauri::State<'_, WorkingFileMemory>,
    request: WorkspaceLoadRequest,
) -> Result<WorkspaceLoadResponse, IpcError> {
    let memory = memory.inner().clone();
    // Reads whole working files, so never on the main or an async thread.
    tauri::async_runtime::spawn_blocking(move || workspace_load_impl(&memory, request))
        .await
        .map_err(|_| {
            IpcError::new(
                "workspace_load_failed",
                "the workspace could not be checked",
            )
        })?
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
    let request_id = match &error {
        NotificationError::Pdm(pdm) => pdm.request_id().map(str::to_string),
        NotificationError::InvalidRequest(_) => None,
    };
    IpcError::new(error.code(), error.to_string()).with_request_id(request_id)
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
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(NotificationStreamHandle {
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

fn workflow_service(
    auth_state: &AuthState,
    cache_state: &CacheState,
    connection: &AuthConnectionRequest,
) -> Result<WorkflowService, IpcError> {
    let manager = manager_for(auth_state, connection)?;
    let client = manager.client().clone();
    let cache = cache_state.cache()?;
    Ok(WorkflowService::new(client, (*cache).clone()))
}

fn map_workflow_error(error: WorkflowError) -> IpcError {
    let request_id = match &error {
        WorkflowError::Pdm(pdm) => pdm.request_id().map(str::to_string),
        _ => None,
    };
    let code = error.code().to_string();
    let message = error.to_string();
    let ipc_error = match error.safe_details() {
        Some(details) if details.as_object().is_some_and(|map| !map.is_empty()) => {
            IpcError::with_details(code, message, details)
        }
        _ => IpcError::new(code, message),
    };
    ipc_error.with_request_id(request_id)
}

fn map_work_item_attachment(attachment: WorkItemAttachment) -> WorkItemAttachmentIpc {
    WorkItemAttachmentIpc {
        id: attachment.id,
        work_item_id: attachment.work_item_id,
        repo_id: attachment.repo_id,
        project_id: attachment.project_id,
        path: attachment.path,
        content_type: attachment.content_type,
        size_bytes: attachment.size_bytes,
        sha256: attachment.sha256,
        uploaded_by: attachment.uploaded_by,
        created_at: attachment.created_at,
    }
}

fn map_work_item_relation(relation: WorkItemRelation) -> WorkItemRelationIpc {
    WorkItemRelationIpc {
        id: relation.id,
        src_item_id: relation.src_item_id,
        dst_item_id: relation.dst_item_id,
        relation_type: relation.relation_type,
        src_number: relation.src_number,
        dst_number: relation.dst_number,
        created_at: relation.created_at,
    }
}

fn map_work_item_review(review: WorkItemReview) -> WorkItemReviewIpc {
    WorkItemReviewIpc {
        id: review.id,
        work_item_id: review.work_item_id,
        reviewer_id: review.reviewer_id,
        reviewer_username: review.reviewer_username,
        status: review.status,
        commit_sha: review.commit_sha,
        body: review.body,
        created_at: review.created_at,
    }
}

fn map_work_item_comment(comment: WorkItemComment) -> WorkItemCommentIpc {
    WorkItemCommentIpc {
        id: comment.id,
        work_item_id: comment.work_item_id,
        author_id: comment.author_id,
        author_username: comment.author_username,
        body: comment.body,
        created_at: comment.created_at,
    }
}

fn map_pull_request_mergeability(
    mergeability: studio_core::pdm::model::PullRequestMergeability,
) -> PullRequestMergeabilityIpc {
    PullRequestMergeabilityIpc {
        mergeable: mergeability.mergeable,
        blockers: mergeability
            .blockers
            .into_iter()
            .map(|blocker| PullRequestBlockerIpc {
                code: blocker.code,
                message: blocker.message,
                details: blocker.details,
            })
            .collect(),
    }
}

fn map_work_item(work_item: WorkItem) -> WorkItemIpc {
    WorkItemIpc {
        id: work_item.id,
        repo_id: work_item.repo_id,
        number: work_item.number,
        kind: work_item.kind,
        issue_type_slug: work_item.issue_type_slug,
        title: work_item.title,
        body: work_item.body,
        state: work_item.state,
        author_id: work_item.author_id,
        source_branch: work_item.source_branch,
        target_branch: work_item.target_branch,
        head_sha: work_item.head_sha,
        labels: work_item.labels,
        fields: work_item.fields,
        linked_paths: work_item.linked_paths,
        attachments: work_item
            .attachments
            .into_iter()
            .map(map_work_item_attachment)
            .collect(),
        relations: work_item
            .relations
            .into_iter()
            .map(map_work_item_relation)
            .collect(),
        reviews: work_item
            .reviews
            .into_iter()
            .map(map_work_item_review)
            .collect(),
        mergeability: work_item.mergeability.map(map_pull_request_mergeability),
        created_at: work_item.created_at,
        updated_at: work_item.updated_at,
        closed_at: work_item.closed_at,
    }
}

fn resolve_local_file_path(raw: &str) -> Result<std::path::PathBuf, IpcError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(IpcError::new(
            "invalid_local_path",
            "local file path is invalid",
        ));
    }
    if trimmed == "~" || trimmed.starts_with("~/") {
        let home = std::env::var_os("HOME")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(std::path::PathBuf::from)
            .ok_or_else(|| {
                IpcError::new(
                    "invalid_local_path",
                    "home directory is unavailable to expand local file path",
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
            "invalid_local_path",
            "local file path must be absolute",
        ));
    }
    Ok(path)
}

async fn work_items_list_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkItemsListRequest,
) -> Result<WorkItemsListResponse, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let response = service
        .list_work_items(
            request.repo_id,
            &WorkItemQuery {
                kind: request.kind,
                state: request.state,
                issue_type: request.issue_type,
                has_attachments: request.has_attachments,
                attachment_path: request.attachment_path,
                attachment_content_type: request.attachment_content_type,
                limit: request.limit,
                offset: request.offset,
            },
        )
        .await
        .map_err(map_workflow_error)?;
    Ok(WorkItemsListResponse {
        work_items: response.work_items.into_iter().map(map_work_item).collect(),
        total: response.total,
        limit: response.limit,
        offset: response.offset,
    })
}

async fn work_item_detail_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkItemDetailRequest,
) -> Result<WorkItemDetailResponse, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let detail = service
        .get_work_item(request.repo_id, request.number)
        .await
        .map_err(map_workflow_error)?;
    Ok(WorkItemDetailResponse {
        work_item: map_work_item(detail.work_item),
        comments: detail
            .comments
            .into_iter()
            .map(map_work_item_comment)
            .collect(),
    })
}

async fn work_item_create_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkItemCreateRequest,
) -> Result<WorkItemIpc, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let item = service
        .create_issue(
            request.repo_id,
            CreateIssueRequest {
                issue_type: request.issue_type,
                title: request.title,
                body: request.body,
                labels: request.labels,
                fields: request.fields,
            },
        )
        .await
        .map_err(map_workflow_error)?;
    Ok(map_work_item(item))
}

async fn work_item_patch_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkItemPatchRequest,
) -> Result<WorkItemIpc, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let item = service
        .patch_work_item(
            request.repo_id,
            request.number,
            PatchWorkItemRequest {
                title: request.title,
                body: request.body,
                state: request.state,
                labels: request.labels,
                fields: request.fields,
            },
        )
        .await
        .map_err(map_workflow_error)?;
    Ok(map_work_item(item))
}

async fn work_item_comment_add_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkItemCommentAddRequest,
) -> Result<WorkItemCommentIpc, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let comment = service
        .add_comment(request.repo_id, request.number, &request.body)
        .await
        .map_err(map_workflow_error)?;
    Ok(map_work_item_comment(comment))
}

async fn work_item_relation_add_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkItemRelationAddRequest,
) -> Result<WorkItemRelationIpc, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let relation = service
        .add_relation(
            request.repo_id,
            request.number,
            &request.relation_type,
            request.target_number,
        )
        .await
        .map_err(map_workflow_error)?;
    Ok(map_work_item_relation(relation))
}

async fn work_item_relation_remove_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkItemRelationRemoveRequest,
) -> Result<WorkItemRelationRemoveResponse, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let removed = service
        .remove_relation(
            request.repo_id,
            request.number,
            &request.relation_type,
            request.target_number,
        )
        .await
        .map_err(map_workflow_error)?;
    Ok(WorkItemRelationRemoveResponse { removed })
}

async fn work_item_linked_paths_set_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: WorkItemLinkedPathsSetRequest,
) -> Result<WorkItemLinkedPathsResponse, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let result = service
        .set_linked_paths(request.repo_id, request.number, request.paths)
        .await
        .map_err(map_workflow_error)?;
    Ok(WorkItemLinkedPathsResponse {
        work_item_id: result.work_item_id,
        number: result.number,
        paths: result.paths,
    })
}

async fn attachments_list_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: AttachmentsListRequest,
) -> Result<AttachmentsListResponse, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let list = service
        .list_attachments(
            request.repo_id,
            request.number,
            request.path.as_deref(),
            request.content_type.as_deref(),
            request.sha256.as_deref(),
        )
        .await
        .map_err(map_workflow_error)?;
    Ok(AttachmentsListResponse {
        work_item_id: list.work_item_id,
        number: list.number,
        attachments: list
            .attachments
            .into_iter()
            .map(map_work_item_attachment)
            .collect(),
    })
}

async fn attachment_upload_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: AttachmentUploadRequest,
) -> Result<AttachmentUploadResponse, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let local_path = resolve_local_file_path(&request.local_file_path)?;
    let outcome = service
        .upload_attachment(
            request.repo_id,
            request.number,
            &local_path,
            &request.path,
            &request.content_type,
        )
        .await
        .map_err(map_workflow_error)?;
    Ok(AttachmentUploadResponse {
        attachment: map_work_item_attachment(outcome.attachment),
        uploaded: outcome.uploaded,
        skipped_present: outcome.skipped_present,
    })
}

async fn attachment_download_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: AttachmentDownloadRequest,
) -> Result<AttachmentDownloadResponse, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let view = service
        .download_attachment(request.repo_id, request.number, request.attachment_id)
        .await
        .map_err(map_workflow_error)?;
    Ok(AttachmentDownloadResponse {
        attachment: map_work_item_attachment(view.attachment),
        cache_hit: view.download.hit,
        repaired_corrupt: view.download.repaired_corrupt,
        bytes_downloaded: view.download.bytes_downloaded,
        text_content: view.text_content,
        text_truncated: view.text_truncated,
    })
}

async fn attachment_delete_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: AttachmentDeleteRequest,
) -> Result<WorkItemAttachmentIpc, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let attachment = service
        .delete_attachment(request.repo_id, request.number, request.attachment_id)
        .await
        .map_err(map_workflow_error)?;
    Ok(map_work_item_attachment(attachment))
}

async fn pull_requests_list_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: PullRequestsListRequest,
) -> Result<PullRequestsListResponse, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let response = service
        .list_pull_requests(request.repo_id, request.state.as_deref())
        .await
        .map_err(map_workflow_error)?;
    Ok(PullRequestsListResponse {
        pull_requests: response.work_items.into_iter().map(map_work_item).collect(),
        total: response.total,
        limit: response.limit,
        offset: response.offset,
    })
}

async fn pull_request_create_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: PullRequestCreateRequest,
) -> Result<WorkItemIpc, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let item = service
        .create_pull_request(
            request.repo_id,
            studio_core::pdm::model::CreatePullRequestRequest {
                title: request.title,
                source_branch: request.source_branch,
                target_branch: request.target_branch,
                body: request.body,
                labels: request.labels,
            },
        )
        .await
        .map_err(map_workflow_error)?;
    Ok(map_work_item(item))
}

async fn pull_request_diff_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: PullRequestDiffRequest,
) -> Result<BrowseDiffResponse, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let diff = service
        .get_pull_request_diff(
            request.repo_id,
            request.number,
            &studio_core::pdm::model::PullRequestDiffQuery {
                path: request.path,
                limit: request.limit,
                offset: request.offset,
            },
        )
        .await
        .map_err(map_workflow_error)?;
    Ok(map_diff_result(diff))
}

async fn pull_request_detail_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: PullRequestDetailRequest,
) -> Result<PullRequestDetailResponse, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let detail = service
        .get_pull_request(request.repo_id, request.number)
        .await
        .map_err(map_workflow_error)?;
    Ok(PullRequestDetailResponse {
        pull_request: map_work_item(detail.pull_request),
        reviews: detail
            .reviews
            .into_iter()
            .map(map_work_item_review)
            .collect(),
    })
}

async fn pull_request_request_review_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: PullRequestRequestReviewRequest,
) -> Result<PullRequestReviewRequestMarkerIpc, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let marker = service
        .request_pull_request_review(request.repo_id, request.number)
        .await
        .map_err(map_workflow_error)?;
    Ok(PullRequestReviewRequestMarkerIpc {
        id: marker.id,
        repo_id: marker.repo_id,
        work_item_id: marker.work_item_id,
        pull_request_number: marker.pull_request_number,
        requested_by: marker.requested_by,
        requested_by_username: (!marker.requested_by_username.is_empty())
            .then_some(marker.requested_by_username),
        source_head: marker.source_head,
        dismissed_review_ids: marker.dismissed_review_ids,
        dismissed_count: marker.dismissed_count,
        remaining_current_head_review_ids: marker.remaining_current_head_review_ids,
        created_at: marker.created_at,
    })
}

async fn pull_request_review_add_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: PullRequestReviewRequest,
) -> Result<WorkItemReviewIpc, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let review = service
        .submit_review(
            request.repo_id,
            request.number,
            &request.status,
            request.body,
            request.commit_sha,
        )
        .await
        .map_err(map_workflow_error)?;
    Ok(map_work_item_review(review))
}

async fn pull_request_release_impl(
    auth_state: &AuthState,
    cache_state: &CacheState,
    request: PullRequestReleaseRequest,
) -> Result<WorkItemIpc, IpcError> {
    let service = workflow_service(auth_state, cache_state, &request.connection)?;
    let item = service
        .release_pull_request(request.repo_id, request.number, request.resolution)
        .await
        .map_err(map_workflow_error)?;
    Ok(map_work_item(item))
}

fn emit_workflow_changed(
    app: &tauri::AppHandle,
    entity_type: &str,
    repo_id: i64,
    number: i64,
    action: &str,
) {
    let _ = app.emit(
        EVENT_CHANNEL,
        StudioEvent::WorkflowChanged {
            entity_type: entity_type.to_string(),
            repo_id,
            number,
            action: action.to_string(),
        },
    );
}

#[tauri::command]
async fn work_items_list(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkItemsListRequest,
) -> Result<WorkItemsListResponse, IpcError> {
    work_items_list_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn work_item_detail(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkItemDetailRequest,
) -> Result<WorkItemDetailResponse, IpcError> {
    work_item_detail_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn work_item_create(
    app: tauri::AppHandle,
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkItemCreateRequest,
) -> Result<WorkItemIpc, IpcError> {
    let repo_id = request.repo_id;
    let item = work_item_create_impl(&auth_state, &cache_state, request).await?;
    emit_workflow_changed(&app, "work_item", repo_id, item.number, "created");
    Ok(item)
}

#[tauri::command]
async fn work_item_patch(
    app: tauri::AppHandle,
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkItemPatchRequest,
) -> Result<WorkItemIpc, IpcError> {
    let repo_id = request.repo_id;
    let number = request.number;
    let item = work_item_patch_impl(&auth_state, &cache_state, request).await?;
    emit_workflow_changed(&app, "work_item", repo_id, number, "patched");
    Ok(item)
}

#[tauri::command]
async fn work_item_comment_add(
    app: tauri::AppHandle,
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkItemCommentAddRequest,
) -> Result<WorkItemCommentIpc, IpcError> {
    let repo_id = request.repo_id;
    let number = request.number;
    let comment = work_item_comment_add_impl(&auth_state, &cache_state, request).await?;
    emit_workflow_changed(&app, "work_item", repo_id, number, "commented");
    Ok(comment)
}

#[tauri::command]
async fn work_item_relation_add(
    app: tauri::AppHandle,
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkItemRelationAddRequest,
) -> Result<WorkItemRelationIpc, IpcError> {
    let repo_id = request.repo_id;
    let number = request.number;
    let relation = work_item_relation_add_impl(&auth_state, &cache_state, request).await?;
    emit_workflow_changed(&app, "work_item", repo_id, number, "relation_added");
    Ok(relation)
}

#[tauri::command]
async fn work_item_relation_remove(
    app: tauri::AppHandle,
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkItemRelationRemoveRequest,
) -> Result<WorkItemRelationRemoveResponse, IpcError> {
    let repo_id = request.repo_id;
    let number = request.number;
    let response = work_item_relation_remove_impl(&auth_state, &cache_state, request).await?;
    emit_workflow_changed(&app, "work_item", repo_id, number, "relation_removed");
    Ok(response)
}

#[tauri::command]
async fn work_item_linked_paths_set(
    app: tauri::AppHandle,
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: WorkItemLinkedPathsSetRequest,
) -> Result<WorkItemLinkedPathsResponse, IpcError> {
    let repo_id = request.repo_id;
    let number = request.number;
    let response = work_item_linked_paths_set_impl(&auth_state, &cache_state, request).await?;
    emit_workflow_changed(&app, "work_item", repo_id, number, "linked_paths_updated");
    Ok(response)
}

#[tauri::command]
async fn attachments_list(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: AttachmentsListRequest,
) -> Result<AttachmentsListResponse, IpcError> {
    attachments_list_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn attachment_upload(
    app: tauri::AppHandle,
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: AttachmentUploadRequest,
) -> Result<AttachmentUploadResponse, IpcError> {
    let repo_id = request.repo_id;
    let number = request.number;
    let response = attachment_upload_impl(&auth_state, &cache_state, request).await?;
    emit_workflow_changed(&app, "work_item", repo_id, number, "attachment_uploaded");
    Ok(response)
}

#[tauri::command]
async fn attachment_download(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: AttachmentDownloadRequest,
) -> Result<AttachmentDownloadResponse, IpcError> {
    attachment_download_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn attachment_delete(
    app: tauri::AppHandle,
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: AttachmentDeleteRequest,
) -> Result<WorkItemAttachmentIpc, IpcError> {
    let repo_id = request.repo_id;
    let number = request.number;
    let response = attachment_delete_impl(&auth_state, &cache_state, request).await?;
    emit_workflow_changed(&app, "work_item", repo_id, number, "attachment_deleted");
    Ok(response)
}

#[tauri::command]
async fn pull_requests_list(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: PullRequestsListRequest,
) -> Result<PullRequestsListResponse, IpcError> {
    pull_requests_list_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn pull_request_create(
    app: tauri::AppHandle,
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: PullRequestCreateRequest,
) -> Result<WorkItemIpc, IpcError> {
    let repo_id = request.repo_id;
    let item = pull_request_create_impl(&auth_state, &cache_state, request).await?;
    emit_workflow_changed(&app, "pull_request", repo_id, item.number, "opened");
    Ok(item)
}

#[tauri::command]
async fn pull_request_diff(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: PullRequestDiffRequest,
) -> Result<BrowseDiffResponse, IpcError> {
    pull_request_diff_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn pull_request_detail(
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: PullRequestDetailRequest,
) -> Result<PullRequestDetailResponse, IpcError> {
    pull_request_detail_impl(&auth_state, &cache_state, request).await
}

#[tauri::command]
async fn pull_request_request_review(
    app: tauri::AppHandle,
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: PullRequestRequestReviewRequest,
) -> Result<PullRequestReviewRequestMarkerIpc, IpcError> {
    let repo_id = request.repo_id;
    let number = request.number;
    let marker = pull_request_request_review_impl(&auth_state, &cache_state, request).await?;
    emit_workflow_changed(&app, "pull_request", repo_id, number, "review_requested");
    Ok(marker)
}

#[tauri::command]
async fn pull_request_review_add(
    app: tauri::AppHandle,
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: PullRequestReviewRequest,
) -> Result<WorkItemReviewIpc, IpcError> {
    let repo_id = request.repo_id;
    let number = request.number;
    let review = pull_request_review_add_impl(&auth_state, &cache_state, request).await?;
    emit_workflow_changed(&app, "pull_request", repo_id, number, "review_submitted");
    Ok(review)
}

#[tauri::command]
async fn pull_request_release(
    app: tauri::AppHandle,
    auth_state: tauri::State<'_, AuthState>,
    cache_state: tauri::State<'_, CacheState>,
    request: PullRequestReleaseRequest,
) -> Result<WorkItemIpc, IpcError> {
    let repo_id = request.repo_id;
    let number = request.number;
    let item = pull_request_release_impl(&auth_state, &cache_state, request).await?;
    emit_workflow_changed(&app, "pull_request", repo_id, number, "released");
    Ok(item)
}

/// Tauri-managed non-secret CAD launch configuration path.
#[derive(Clone)]
pub(crate) struct CadConfigState {
    path: Option<std::path::PathBuf>,
}

impl CadConfigState {
    fn open_default() -> Self {
        Self {
            path: studio_core::default_settings_path().ok(),
        }
    }

    #[cfg(test)]
    fn at(path: std::path::PathBuf) -> Self {
        Self { path: Some(path) }
    }

    fn path(&self) -> Result<&std::path::Path, IpcError> {
        self.path.as_deref().ok_or_else(|| {
            IpcError::new(
                "cad_config_home_unavailable",
                "home directory is unavailable for the Studio CAD configuration",
            )
        })
    }
}

/// Tauri-managed non-secret Studio settings state.
#[derive(Clone)]
pub(crate) struct SettingsState {
    path: Option<std::path::PathBuf>,
    home: Option<std::path::PathBuf>,
}

impl SettingsState {
    fn open_default() -> Self {
        let home = home_directory().ok();
        let path = home.as_ref().map(settings_path_in_home);
        Self { path, home }
    }

    #[cfg(test)]
    fn at(path: std::path::PathBuf, home: std::path::PathBuf) -> Self {
        Self {
            path: Some(path),
            home: Some(home),
        }
    }

    fn path(&self) -> Result<&std::path::Path, IpcError> {
        self.path.as_deref().ok_or_else(|| {
            IpcError::new(
                "settings_home_unavailable",
                "home directory is unavailable for Studio settings",
            )
        })
    }

    fn home(&self) -> Result<&std::path::Path, IpcError> {
        self.home.as_deref().ok_or_else(|| {
            IpcError::new(
                "settings_home_unavailable",
                "home directory is unavailable for Studio settings",
            )
        })
    }
}

fn map_settings_error(error: SettingsError) -> IpcError {
    IpcError::new(error.code(), error.to_string())
}

fn map_theme_ipc(theme: ThemePreference) -> ThemePreferenceIpc {
    match theme {
        ThemePreference::System => ThemePreferenceIpc::System,
        ThemePreference::Dark => ThemePreferenceIpc::Dark,
        ThemePreference::Light => ThemePreferenceIpc::Light,
    }
}

fn map_theme_core(theme: ThemePreferenceIpc) -> ThemePreference {
    match theme {
        ThemePreferenceIpc::System => ThemePreference::System,
        ThemePreferenceIpc::Dark => ThemePreference::Dark,
        ThemePreferenceIpc::Light => ThemePreference::Light,
    }
}

fn map_settings_ipc(settings: &StudioSettings) -> StudioSettingsIpc {
    StudioSettingsIpc {
        server_url: settings.server_url.clone(),
        allow_insecure_http: settings.allow_insecure_http,
        workspace_folder: settings.workspace_folder.clone(),
        theme: settings.theme.map(map_theme_ipc),
    }
}

fn map_settings_load(loaded: SettingsLoad) -> SettingsLoadResponse {
    SettingsLoadResponse {
        settings: map_settings_ipc(&loaded.settings),
        path: loaded.path.to_string_lossy().to_string(),
        managed: loaded.managed,
        damaged: loaded.damaged,
        backup_path: loaded.backup_path,
        warning: loaded.warning,
    }
}

fn settings_load_impl(state: &SettingsState) -> Result<SettingsLoadResponse, IpcError> {
    let path = state.path()?;
    let loaded = StudioSettings::load(path).map_err(map_settings_error)?;
    Ok(map_settings_load(loaded))
}

fn settings_save_impl(
    state: &SettingsState,
    request: SettingsSaveRequest,
) -> Result<StudioSettingsIpc, IpcError> {
    let update = SettingsUpdate {
        server_url: request.server_url,
        allow_insecure_http: request.allow_insecure_http,
        workspace_folder: request.workspace_folder,
        theme: request.theme.map(map_theme_core),
        freecad_path: request.freecad_path,
    };
    let saved = StudioSettings::update(state.path()?, state.home()?, &update)
        .map_err(map_settings_error)?;
    Ok(map_settings_ipc(&saved))
}

fn settings_migrate_legacy_impl(
    state: &SettingsState,
    request: SettingsMigrateLegacyRequest,
) -> Result<SettingsMigrateLegacyResponse, IpcError> {
    let path = state.path()?;
    let home = state.home()?;
    let legacy = LegacySettings {
        server_url: request.server_url,
        allow_insecure_http: request.allow_insecure_http,
        workspace_folder: request.workspace_folder,
    };
    let migration =
        StudioSettings::migrate_legacy(path, home, &legacy).map_err(map_settings_error)?;
    Ok(SettingsMigrateLegacyResponse {
        settings: map_settings_ipc(&migration.settings),
        migrated: migration.migrated,
    })
}

/// Create and check a work folder that a read-only settings file cannot keep.
fn settings_prepare_workspace_folder_impl(
    state: &SettingsState,
    folder: &str,
) -> Result<(), IpcError> {
    validate_workspace_folder(state.home()?, folder, true).map_err(map_settings_error)?;
    Ok(())
}

fn settings_discover_freecad_impl() -> FreecadDiscoverResponse {
    FreecadDiscoverResponse {
        path: discover_freecad_executable().map(|path| path.to_string_lossy().to_string()),
    }
}

#[tauri::command]
fn settings_load(state: tauri::State<'_, SettingsState>) -> Result<SettingsLoadResponse, IpcError> {
    settings_load_impl(&state)
}

#[tauri::command]
fn settings_save(
    state: tauri::State<'_, SettingsState>,
    request: SettingsSaveRequest,
) -> Result<StudioSettingsIpc, IpcError> {
    settings_save_impl(&state, request)
}

#[tauri::command]
fn settings_migrate_legacy(
    state: tauri::State<'_, SettingsState>,
    request: SettingsMigrateLegacyRequest,
) -> Result<SettingsMigrateLegacyResponse, IpcError> {
    settings_migrate_legacy_impl(&state, request)
}

#[tauri::command]
fn settings_prepare_workspace_folder(
    state: tauri::State<'_, SettingsState>,
    folder: String,
) -> Result<(), IpcError> {
    settings_prepare_workspace_folder_impl(&state, &folder)
}

#[tauri::command]
fn settings_discover_freecad() -> FreecadDiscoverResponse {
    settings_discover_freecad_impl()
}

/// Tauri-managed location of `state.json`.
#[derive(Clone)]
pub(crate) struct StateFileState {
    path: Option<std::path::PathBuf>,
}

impl StateFileState {
    fn open_default() -> Self {
        Self {
            path: home_directory().ok().map(state_path_in_home),
        }
    }

    fn path(&self) -> Result<&std::path::Path, IpcError> {
        self.path
            .as_deref()
            .ok_or_else(|| map_state_error(StateError::HomeUnavailable))
    }
}

fn map_state_error(error: StateError) -> IpcError {
    IpcError::new(error.code(), error.to_string())
}

fn map_state_ipc(state: StudioState) -> StudioStateIpc {
    StudioStateIpc {
        working_on: state
            .working_on
            .into_iter()
            .map(|entry| WorkingOnEntryIpc {
                connection_key: entry.connection_key,
                project_slug: entry.project_slug,
                repo_slug: entry.repo_slug,
                repo_id: entry.repo_id,
                project_name: entry.project_name,
                repo_name: entry.repo_name,
                branch: entry.branch,
                workspace_path: entry.workspace_path,
                lock_group_id: entry.lock_group_id,
                lock_expires_at: entry.lock_expires_at,
                checked_out_at: entry.checked_out_at,
            })
            .collect(),
        browser_selection: state
            .browser_selection
            .map(|selection| BrowserSelectionIpc {
                connection_key: selection.connection_key,
                project_slug: selection.project_slug,
                repo_slug: selection.repo_slug,
                branch: selection.branch,
                mode: selection.mode,
                tree_path: selection.tree_path,
                selected_file: selection.selected_file,
                commit_sha: selection.commit_sha,
            }),
        settings_seen: state.settings_seen,
    }
}

fn map_state_core(state: StudioStateIpc) -> StudioState {
    StudioState {
        working_on: state
            .working_on
            .into_iter()
            .map(|entry| WorkingOnEntry {
                connection_key: entry.connection_key,
                project_slug: entry.project_slug,
                repo_slug: entry.repo_slug,
                repo_id: entry.repo_id,
                project_name: entry.project_name,
                repo_name: entry.repo_name,
                branch: entry.branch,
                workspace_path: entry.workspace_path,
                lock_group_id: entry.lock_group_id,
                lock_expires_at: entry.lock_expires_at,
                checked_out_at: entry.checked_out_at,
            })
            .collect(),
        browser_selection: state.browser_selection.map(|selection| BrowserSelection {
            connection_key: selection.connection_key,
            project_slug: selection.project_slug,
            repo_slug: selection.repo_slug,
            branch: selection.branch,
            mode: selection.mode,
            tree_path: selection.tree_path,
            selected_file: selection.selected_file,
            commit_sha: selection.commit_sha,
        }),
        settings_seen: state.settings_seen,
    }
}

fn state_load_impl(state: &StateFileState) -> Result<StateLoadResponse, IpcError> {
    let loaded = StudioState::load(state.path()?).map_err(map_state_error)?;
    Ok(StateLoadResponse {
        state: loaded.map(map_state_ipc),
    })
}

fn state_save_impl(state: &StateFileState, request: StateSaveRequest) -> Result<(), IpcError> {
    map_state_core(request.state)
        .save(state.path()?)
        .map_err(map_state_error)
}

#[tauri::command(async)]
fn state_load(state: tauri::State<'_, StateFileState>) -> Result<StateLoadResponse, IpcError> {
    state_load_impl(&state)
}

/// Runs off the main thread: the browser saves on every selection.
#[tauri::command(async)]
fn state_save(
    state: tauri::State<'_, StateFileState>,
    request: StateSaveRequest,
) -> Result<(), IpcError> {
    state_save_impl(&state, request)
}

fn map_cad_error(error: CadLaunchError) -> IpcError {
    IpcError::new(error.code(), error.to_string())
}

fn map_cad_config_ipc(config: &CadLaunchConfig) -> CadLaunchConfigIpc {
    CadLaunchConfigIpc {
        version: config.version,
        applications: config
            .applications
            .iter()
            .map(|application| CadApplicationConfigIpc {
                id: application.id.clone(),
                name: application.name.clone(),
                extensions: application.extensions.clone(),
                platforms: application
                    .platforms
                    .iter()
                    .map(|(platform, command)| {
                        (
                            platform.clone(),
                            CadCommandConfigIpc {
                                command: command.command.clone(),
                                args: command.args.clone(),
                            },
                        )
                    })
                    .collect(),
            })
            .collect(),
    }
}

fn map_cad_config_core(config: CadLaunchConfigIpc) -> CadLaunchConfig {
    CadLaunchConfig {
        version: config.version,
        applications: config
            .applications
            .into_iter()
            .map(|application| CadApplicationConfig {
                id: application.id,
                name: application.name,
                extensions: application.extensions,
                platforms: application
                    .platforms
                    .into_iter()
                    .map(|(platform, command)| {
                        (
                            platform,
                            CadCommandConfig {
                                command: command.command,
                                args: command.args,
                            },
                        )
                    })
                    .collect(),
            })
            .collect(),
    }
}

fn cad_config_get_impl(state: &CadConfigState) -> Result<CadLaunchConfigIpc, IpcError> {
    let path = state.path()?;
    let config = CadLaunchConfig::load(path).map_err(map_cad_error)?;
    Ok(map_cad_config_ipc(&config))
}

fn cad_config_save_impl(
    state: &CadConfigState,
    request: CadConfigSaveRequest,
) -> Result<CadLaunchConfigIpc, IpcError> {
    let path = state.path()?;
    let config = map_cad_config_core(request.config);
    config.validate().map_err(map_cad_error)?;
    config.save(path).map_err(map_cad_error)?;
    let saved = CadLaunchConfig::load(path).map_err(map_cad_error)?;
    Ok(map_cad_config_ipc(&saved))
}

fn cad_open_workspace_file_impl(
    state: &CadConfigState,
    request: CadOpenWorkspaceFileRequest,
) -> Result<CadOpenWorkspaceFileResponse, IpcError> {
    let path = state.path()?;
    let config = CadLaunchConfig::load(path).map_err(map_cad_error)?;
    let workspace_root = resolve_workspace_root(&request.workspace_root)?;
    let service = CadLaunchService::new(config);
    let outcome = match service.launch_workspace_file(&workspace_root, &request.path) {
        Ok(outcome) => outcome,
        Err(CadLaunchError::CadApplicationNotConfigured) => service
            .launch_workspace_file_in_freecad(&workspace_root, &request.path)
            .map_err(map_cad_error)?,
        Err(error) => return Err(map_cad_error(error)),
    };
    Ok(CadOpenWorkspaceFileResponse {
        application_id: outcome.application_id,
        application_name: outcome.application_name,
        file_path: outcome.file_path,
        program: outcome.program,
        args: outcome.args,
        pid: outcome.pid,
    })
}

#[tauri::command]
fn cad_config_get(state: tauri::State<'_, CadConfigState>) -> Result<CadLaunchConfigIpc, IpcError> {
    cad_config_get_impl(&state)
}

#[tauri::command]
fn cad_config_save(
    state: tauri::State<'_, CadConfigState>,
    request: CadConfigSaveRequest,
) -> Result<CadLaunchConfigIpc, IpcError> {
    cad_config_save_impl(&state, request)
}

#[tauri::command]
fn cad_open_workspace_file(
    state: tauri::State<'_, CadConfigState>,
    request: CadOpenWorkspaceFileRequest,
) -> Result<CadOpenWorkspaceFileResponse, IpcError> {
    cad_open_workspace_file_impl(&state, request)
}

/// Tauri-managed bounded redacted diagnostics store.
#[derive(Clone, Default)]
pub(crate) struct DiagnosticsState {
    log: Arc<std::sync::Mutex<DiagnosticsLog>>,
}

impl DiagnosticsState {
    fn record(
        &self,
        level: &str,
        component: &str,
        code: &str,
        message: Option<&str>,
        request_id: Option<&str>,
    ) -> u64 {
        self.log
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .record(level, component, code, message, request_id)
            .sequence
    }

    fn entries(&self) -> Vec<DiagnosticEntry> {
        self.log
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .entries()
    }

    fn export(
        &self,
        destination: &std::path::Path,
    ) -> Result<studio_core::DiagnosticsExport, IpcError> {
        self.log
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .export(destination)
            .map_err(|error| IpcError::new(error.code(), error.to_string()))
    }
}

fn install_diagnostics_panic_hook(state: DiagnosticsState) {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info
            .location()
            .map(|location| {
                format!(
                    "{}:{}:{}",
                    location.file(),
                    location.line(),
                    location.column()
                )
            })
            .unwrap_or_else(|| "unknown".to_string());
        // Never capture raw panic payloads: they may contain user content.
        state
            .log
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .record_panic(&location, "");
        previous(info);
    }));
}

/// Read the certificate authorities of the computer, away from the window, and
/// log how many entries were skipped.
fn read_trusted_authorities(state: DiagnosticsState) {
    std::thread::spawn(move || {
        record_skipped_authorities(
            &state,
            studio_core::TrustedAuthorities::of_this_computer().skipped(),
        );
    });
}

fn record_skipped_authorities(state: &DiagnosticsState, skipped: usize) {
    if skipped > 0 {
        let message = format!("Skipped certificate authorities of this computer: {skipped}");
        state.record(
            "warning",
            "certificates",
            "certificate_authorities_skipped",
            Some(&message),
            None,
        );
    }
}

fn map_diagnostic_entry(entry: DiagnosticEntry) -> DiagnosticsEntryIpc {
    DiagnosticsEntryIpc {
        sequence: entry.sequence,
        timestamp: entry.timestamp,
        level: entry.level,
        component: entry.component,
        code: entry.code,
        message: entry.message,
        request_id: entry.request_id,
    }
}

fn diagnostics_record_impl(
    state: &DiagnosticsState,
    request: DiagnosticsRecordRequest,
) -> Result<DiagnosticsRecordResponse, IpcError> {
    if request.component.trim().is_empty() || request.code.trim().is_empty() {
        return Err(IpcError::new(
            "invalid_request",
            "component and code are required for diagnostics",
        ));
    }
    let sequence = state.record(
        request.level.as_deref().unwrap_or("info"),
        &request.component,
        &request.code,
        request.message.as_deref(),
        request.request_id.as_deref(),
    );
    Ok(DiagnosticsRecordResponse {
        recorded: true,
        sequence,
    })
}

fn diagnostics_entries_impl(state: &DiagnosticsState) -> DiagnosticsEntriesResponse {
    DiagnosticsEntriesResponse {
        entries: state
            .entries()
            .into_iter()
            .map(map_diagnostic_entry)
            .collect(),
    }
}

fn diagnostics_export_impl(
    state: &DiagnosticsState,
    request: DiagnosticsExportRequest,
) -> Result<DiagnosticsExportResponse, IpcError> {
    let destination = match request.destination {
        Some(raw) => resolve_local_file_path(&raw)?,
        None => default_diagnostics_export_path()
            .map_err(|error| IpcError::new(error.code(), error.to_string()))?,
    };
    let export = state.export(&destination)?;
    Ok(DiagnosticsExportResponse {
        path: destination.to_string_lossy().to_string(),
        entries: export.entries,
        bytes: export.bytes,
    })
}

#[tauri::command]
fn diagnostics_record(
    state: tauri::State<'_, DiagnosticsState>,
    request: DiagnosticsRecordRequest,
) -> Result<DiagnosticsRecordResponse, IpcError> {
    diagnostics_record_impl(&state, request)
}

#[tauri::command]
fn diagnostics_entries(
    state: tauri::State<'_, DiagnosticsState>,
) -> Result<DiagnosticsEntriesResponse, IpcError> {
    Ok(diagnostics_entries_impl(&state))
}

#[tauri::command]
fn diagnostics_export(
    state: tauri::State<'_, DiagnosticsState>,
    request: DiagnosticsExportRequest,
) -> Result<DiagnosticsExportResponse, IpcError> {
    diagnostics_export_impl(&state, request)
}

/// The configuration of the app. A test build keeps the browser shortcuts that
/// `tauri.conf.json` turns off.
fn app_context() -> tauri::Context {
    let mut context = tauri::generate_context!();
    if cfg!(feature = "test-build") {
        for window in &mut context.config_mut().app.windows {
            window.browser_accelerator_keys = true;
        }
    }
    context
}

/// Tells the page that this is a test build, see `lib/browserMenu.ts`.
fn mark_test_build(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    if !cfg!(feature = "test-build") {
        return builder;
    }
    builder.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("test-build")
            .js_init_script("window.__PARAMETRON_TEST_BUILD__ = true;")
            .build(),
    )
}

/// Tauri desktop application entry point.
pub fn run() {
    let diagnostics_state = DiagnosticsState::default();
    install_diagnostics_panic_hook(diagnostics_state.clone());
    read_trusted_authorities(diagnostics_state.clone());
    if let Err(error) = mark_test_build(tauri::Builder::default())
        .plugin(tauri_plugin_dialog::init())
        .manage(CacheState::open_default(diagnostics_state.clone()))
        .manage(diagnostics_state)
        .manage(AuthState::os_keychain())
        .manage(WorkingFileMemory::default())
        .manage(NotificationState::default())
        .manage(SettingsState::open_default())
        .manage(StateFileState::open_default())
        .manage(CadConfigState::open_default())
        .invoke_handler(tauri::generate_handler![
            ping,
            studio_version,
            pdm_health,
            validate_pdm_config,
            setup_status,
            setup_verify,
            setup_complete,
            admin_server_get,
            admin_activity::admin_jobs_list,
            admin_activity::admin_job_cancel,
            admin_activity::admin_job_retry,
            admin_activity::admin_activity_list,
            admin_tasks::admin_tasks_list,
            admin_tasks::admin_task_run,
            admin_tasks::admin_task_schedule,
            admin_webhooks::admin_webhooks_list,
            admin_webhooks::admin_webhook_create,
            admin_webhooks::admin_webhook_update,
            admin_webhooks::admin_webhook_delete,
            admin_webhooks::admin_webhook_test,
            admin_projects::admin_projects_list,
            admin_projects::admin_project_get,
            admin_projects::admin_project_create,
            admin_projects::admin_project_update,
            admin_projects::admin_project_approvals,
            admin_projects::admin_project_archive,
            admin_projects::admin_project_delete,
            admin_projects::admin_repository_update,
            admin_projects::admin_repository_release,
            admin_settings::admin_settings_get,
            admin_settings::admin_settings_save,
            admin_settings::admin_settings_logo,
            admin_settings::admin_settings_changed_by,
            admin_users::admin_users_list,
            admin_users::admin_user_get,
            admin_users::admin_user_options,
            admin_users::admin_password_new,
            admin_users::admin_user_create,
            admin_users::admin_user_add_to_team,
            admin_users::admin_user_update,
            admin_users::admin_user_password_set,
            admin_users::admin_user_sign_out,
            admin_users::admin_user_deactivate,
            admin_users::admin_user_reactivate,
            admin_users::admin_user_release,
            admin_server_storage_test,
            admin_server_email_test,
            runners_list,
            runner_get,
            runner_create,
            runner_reconnect,
            runner_check,
            runner_remove,
            runner_update_command,
            auth_login,
            auth_change_password,
            auth_logout,
            auth_status,
            auth_validate_session,
            auth_issue_api_token,
            auth_list_api_tokens,
            auth_revoke_api_token,
            users_list,
            project_users,
            project_team_members_list,
            project_team_members_replace,
            project_teams,
            project_storage,
            project_approval_settings_get,
            project_approval_settings_update,
            browse_projects,
            create_project,
            create_repository,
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
            workspace_checkout_repository,
            workspace_locks,
            browse_branches,
            workspace_append,
            workspace_checkin,
            workspace_heartbeat,
            workspace_transfer_lock,
            workspace_release_locks,
            workspace_load,
            notifications_list,
            notifications_mark_read,
            notifications_stream_start,
            notifications_stream_stop,
            work_items_list,
            work_item_detail,
            work_item_create,
            work_item_patch,
            work_item_comment_add,
            work_item_relation_add,
            work_item_relation_remove,
            work_item_linked_paths_set,
            attachments_list,
            attachment_upload,
            attachment_download,
            attachment_delete,
            pull_requests_list,
            pull_request_create,
            pull_request_detail,
            pull_request_diff,
            pull_request_request_review,
            pull_request_review_add,
            pull_request_release,
            cad_config_get,
            cad_config_save,
            cad_open_workspace_file,
            settings_load,
            settings_save,
            settings_migrate_legacy,
            settings_prepare_workspace_folder,
            settings_discover_freecad,
            state_load,
            state_save,
            diagnostics_record,
            diagnostics_entries,
            diagnostics_export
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
        .run(app_context())
    {
        eprintln!("error while running Parametron Studio: {error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;
    use studio_core::InMemoryCredentialStore;

    #[test]
    fn browser_shortcuts_are_on_only_in_a_test_build() {
        let context = app_context();
        let windows = &context.config().app.windows;
        assert!(!windows.is_empty());
        for window in windows {
            assert_eq!(
                window.browser_accelerator_keys,
                cfg!(feature = "test-build")
            );
        }
    }

    pub(crate) fn start_server(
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

    #[tokio::test]
    async fn create_project_command_maps_created_project_and_pdm_errors() {
        let mut project_calls = 0usize;
        let (base_url, _handle) = start_server(move |method, path| {
            match (method, path) {
                ("POST", "/api/v1/auth/login") => (
                    200,
                    r#"{"token":"pdp_sess_create-secret","token_type":"Bearer","expires_at":"2099-01-01T00:00:00Z","user":{"id":1,"username":"alice","email":"alice@example.test","isInstanceAdmin":false,"createdAt":"now"}}"#.to_string(),
                ),
                ("POST", "/api/v1/projects") => {
                    project_calls += 1;
                    match project_calls {
                        1 => (
                            201,
                            r#"{"id":9,"slug":"packaging-line","name":"Packaging line","description":"","ownerId":1,"visibility":"private","degradedPolicy":false,"createdAt":"now"}"#.to_string(),
                        ),
                        2 => (
                            409,
                            r#"{"error":{"code":"project_exists","message":"project slug already exists"}}"#.to_string(),
                        ),
                        _ => (
                            403,
                            r#"{"error":{"code":"forbidden","message":"operation is not allowed for this actor"}}"#.to_string(),
                        ),
                    }
                }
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
        let request = CreateProjectRequest {
            connection: connection.clone(),
            name: "Packaging line".to_string(),
            slug: "packaging-line".to_string(),
            visibility: Some("private".to_string()),
        };
        let created = create_project_impl(&state, request.clone())
            .await
            .expect("create project");
        assert_eq!(created.id, 9);
        assert_eq!(created.slug, "packaging-line");
        assert_eq!(created.name, "Packaging line");
        assert_eq!(created.visibility, "private");
        assert_eq!(created.owner_id, 1);

        let duplicate = create_project_impl(&state, request.clone())
            .await
            .expect_err("duplicate");
        assert_eq!(duplicate.code, "project_exists");
        assert!(duplicate.message.contains("project slug already exists"));
        let forbidden = create_project_impl(&state, request)
            .await
            .expect_err("forbidden");
        assert_eq!(forbidden.code, "forbidden");
        assert!(forbidden
            .message
            .contains("operation is not allowed for this actor"));
        assert!(!forbidden.message.contains("create-secret"));
    }

    #[tokio::test]
    async fn create_repository_command_maps_created_repository_and_pdm_errors() {
        let mut repository_calls = 0usize;
        let (base_url, _handle) = start_server(move |method, path| {
            match (method, path) {
                ("POST", "/api/v1/auth/login") => (
                    200,
                    r#"{"token":"pdp_sess_repo-secret","token_type":"Bearer","expires_at":"2099-01-01T00:00:00Z","user":{"id":1,"username":"alice","email":"alice@example.test","isInstanceAdmin":false,"createdAt":"now"}}"#.to_string(),
                ),
                ("POST", "/api/v1/projects/alpha/repos") => {
                    repository_calls += 1;
                    match repository_calls {
                        1 => (
                            201,
                            r#"{"id":12,"projectId":9,"slug":"frame-assembly","name":"frame-assembly","description":"","defaultBranch":"main","visibility":"internal","isConfigRepo":false,"createdAt":"now"}"#.to_string(),
                        ),
                        2 => (
                            409,
                            r#"{"error":{"code":"repository_exists","message":"repository slug already exists in project"}}"#.to_string(),
                        ),
                        3 => (
                            400,
                            r#"{"error":{"code":"visibility_exceeds_project","message":"repository visibility cannot be broader than project visibility"}}"#.to_string(),
                        ),
                        _ => (
                            403,
                            r#"{"error":{"code":"forbidden","message":"operation is not allowed for this actor"}}"#.to_string(),
                        ),
                    }
                }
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
        let request = CreateRepositoryRequest {
            connection,
            project: "alpha".to_string(),
            slug: "frame-assembly".to_string(),
            visibility: Some("internal".to_string()),
        };
        let created = create_repository_impl(&state, request.clone())
            .await
            .expect("create repository");
        assert_eq!(created.id, 12);
        assert_eq!(created.project_id, 9);
        assert_eq!(created.slug, "frame-assembly");
        assert_eq!(created.default_branch, "main");
        assert_eq!(created.visibility, "internal");
        assert!(!created.is_config_repo);

        let duplicate = create_repository_impl(&state, request.clone())
            .await
            .expect_err("duplicate");
        assert_eq!(duplicate.code, "repository_exists");
        assert!(duplicate
            .message
            .contains("repository slug already exists in project"));
        let ceiling = create_repository_impl(&state, request.clone())
            .await
            .expect_err("visibility ceiling");
        assert_eq!(ceiling.code, "visibility_exceeds_project");
        assert!(ceiling
            .message
            .contains("cannot be broader than project visibility"));
        let forbidden = create_repository_impl(&state, request)
            .await
            .expect_err("forbidden");
        assert_eq!(forbidden.code, "forbidden");
        assert!(forbidden
            .message
            .contains("operation is not allowed for this actor"));
        assert!(!forbidden.message.contains("repo-secret"));
    }

    /// A cache that is over its limit, and the file that has to go.
    fn full_cache(root: &std::path::Path) -> (ContentCache, std::path::PathBuf) {
        let config = CacheConfig::new(root).with_max_bytes(Some(0));
        let cache = ContentCache::new(config).expect("cache");
        let old = root.join("a".repeat(64));
        std::fs::write(&old, b"old").expect("old file");
        (cache, old)
    }

    fn assert_cleaned(state: &CacheState, old: &std::path::Path) {
        let started = std::time::Instant::now();
        while old.exists() || state.cleaning().running {
            assert!(started.elapsed() < Duration::from_secs(10), "not cleaned");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn the_cache_is_cleaned_when_the_app_starts() {
        let root = std::env::temp_dir().join(format!(
            "parametron-studio-desktop-cache-start-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        let (cache, old) = full_cache(&root);
        let diagnostics = DiagnosticsState::default();
        let state = CacheState::start(Ok(cache.config().clone()), diagnostics.clone());
        assert!(state.cache().is_ok());
        assert_cleaned(&state, &old);
        assert!(diagnostics.entries().is_empty());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn the_cache_is_never_cleaned_twice_at_once() {
        let mut cleaning = CacheCleaning::default();
        assert!(cleaning.begin());
        assert!(!cleaning.begin());
        assert!(!cleaning.begin());
        // Once more for the wishes that came in the meantime, then no more.
        assert!(cleaning.goes_on());
        assert!(!cleaning.goes_on());
        assert!(cleaning.begin());
    }

    #[test]
    fn problems_of_the_cache_cleaning_go_to_the_diagnostics_log() {
        let diagnostics = DiagnosticsState::default();
        record_cache_cleaning(&diagnostics, &Ok(CacheGcReport::default()));
        assert!(diagnostics.entries().is_empty());
        let report = CacheGcReport {
            failed_removals: 2,
            ..CacheGcReport::default()
        };
        record_cache_cleaning(&diagnostics, &Ok(report));
        record_cache_cleaning(&diagnostics, &Err(CacheError::InvalidPinFile));
        let entries = diagnostics.entries();
        assert_eq!(entries[0].code, "cache_files_not_removed");
        assert_eq!(
            entries[0].message.as_deref(),
            Some("Files of the local cache that could not be removed: 2")
        );
        assert_eq!(entries[1].code, "invalid_cache_pin_file");
    }

    #[tokio::test]
    async fn workspace_repo_checkout_and_lock_commands_map_safe_contracts() {
        let root = std::env::temp_dir().join(format!(
            "parametron-studio-desktop-repo-workspace-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).expect("root");
        let (base_url, _handle) = start_server(|method, path| {
            match (method, path) {
                ("POST", "/api/v1/auth/login") => (
                    200,
                    r#"{"token":"pdp_sess_ws-secret","token_type":"Bearer","expires_at":"2099-01-01T00:00:00Z","user":{"id":1,"username":"alice","email":"alice@example.test","isInstanceAdmin":false,"createdAt":"now"}}"#.to_string(),
                ),
                ("GET", "/api/v1/repos/7/branches") => (
                    200,
                    r#"{"repo_id":7,"branches":[{"name":"main","head_commit_sha":"abc","default":true},{"name":"feature-x","head_commit_sha":"def","default":false}]}"#.to_string(),
                ),
                ("GET", "/api/v1/repos/7/locks") => (
                    200,
                    r#"{"locks":[{"id":11,"lock_group_id":"group-r","scope":"repo","holder":{"id":2,"username":"Deniz"},"created_at":"2026-01-01T00:00:00Z","expires_at":"2026-01-02T00:00:00Z"}]}"#.to_string(),
                ),
                ("POST", "/api/v1/repos/7/checkout") => (
                    200,
                    r#"{"repo_id":7,"project_id":3,"branch":"feature-x","base_commit_sha":"","lock_scope":"repo","lock_group_id":"group-r","files":[],"partial":false,"conflicts":[],"excluded_paths":[]}"#.to_string(),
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
        let branches = browse_branches_impl(
            &state,
            BrowseBranchesRequest {
                connection: connection.clone(),
                repo_id: 7,
            },
        )
        .await
        .expect("branches");
        assert_eq!(branches.branches.len(), 2);
        assert_eq!(branches.branches[0].name, "main");
        let locks = workspace_locks_impl(
            &state,
            WorkspaceLocksRequest {
                connection: connection.clone(),
                repo_id: 7,
            },
        )
        .await
        .expect("locks");
        assert_eq!(locks.locks.len(), 1);
        assert_eq!(locks.locks[0].scope, "repo");
        assert_eq!(locks.locks[0].path, None);
        assert_eq!(locks.locks[0].holder.username, "Deniz");
        let (cache, old) = full_cache(&root.join("cache"));
        let cache_state = CacheState::with_cache(cache);
        let workspace_folder = root.join("workspace-folder");
        let response = workspace_checkout_repository_impl(
            &state,
            &cache_state,
            WorkspaceRepositoryCheckoutRequest {
                connection,
                workspace_folder: workspace_folder.to_string_lossy().to_string(),
                project_slug: "alpha".to_string(),
                repo_slug: "part".to_string(),
                repo_id: 7,
                branch: "feature-x".to_string(),
                create_branch: true,
            },
        )
        .await
        .expect("repo checkout");
        assert_eq!(response.metadata.lock_scope, "repo");
        assert_eq!(response.metadata.lock_group_id, "group-r");
        assert_eq!(response.metadata.branch, "feature-x");
        assert!(std::path::Path::new(&response.workspace_path).ends_with("alpha/part"));
        assert!(workspace_folder
            .join("alpha")
            .join("part")
            .join(".parametron-workspace.json")
            .is_file());
        assert_cleaned(&cache_state, &old);
        let _ = std::fs::remove_dir_all(root);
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
    fn workspace_load_rejects_missing_metadata_and_relative_paths() {
        let root = std::env::temp_dir().join(format!(
            "parametron-studio-desktop-workspace-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        let memory = WorkingFileMemory::default();
        let missing = workspace_load_impl(
            &memory,
            WorkspaceLoadRequest {
                workspace_root: root.to_string_lossy().to_string(),
                metadata_only: false,
            },
        )
        .expect("missing load");
        assert!(!missing.exists);

        let relative = workspace_load_impl(
            &memory,
            WorkspaceLoadRequest {
                workspace_root: "relative/path".to_string(),
                metadata_only: false,
            },
        );
        assert_eq!(
            relative.expect_err("relative").code,
            "workspace_path_must_be_absolute"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn workspace_load_answers_without_the_working_files_when_asked() {
        let root = std::env::temp_dir().join(format!(
            "parametron-studio-desktop-workspace-metadata-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("files")).expect("files");
        std::fs::write(root.join("files/new.txt"), b"new").expect("new file");
        std::fs::write(
            root.join(".parametron-workspace.json"),
            serde_json::json!({
                "version": 1, "project_id": 1, "repo_id": 7, "branch": "main",
                "base_commit_sha": "base", "lock_scope": "repo", "lock_group_id": "",
                "partial": false, "files": []
            })
            .to_string(),
        )
        .expect("metadata");
        let memory = WorkingFileMemory::default();
        let load = |metadata_only| {
            workspace_load_impl(
                &memory,
                WorkspaceLoadRequest {
                    workspace_root: root.to_string_lossy().to_string(),
                    metadata_only,
                },
            )
            .expect("load")
        };
        let metadata = load(true);
        assert!(metadata.exists);
        assert!(metadata.metadata.is_some());
        assert_eq!(metadata.changes, None);
        assert_eq!(load(false).changes.expect("checked").len(), 1);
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
    fn studio_version_returns_foundation_version() {
        let response = studio_version_impl();
        assert_eq!(response.version, studio_core::foundation_version());
        assert!(!response.version.is_empty());
        let encoded = serde_json::to_string(&response).expect("version json");
        assert!(encoded.contains("\"version\""));
        assert!(!encoded.contains("token"));
        assert!(!encoded.contains("secret"));
    }

    #[tokio::test]
    async fn setup_commands_map_contract_and_keep_secrets_in_rust() {
        let (base_url, _handle) = start_server(|method, path| {
            match (method, path) {
            ("GET", "/api/v1/setup") => (
                200,
                r#"{"state":"done","company":{"name":"Acme","has_logo":false}}"#.to_string(),
            ),
            ("POST", "/api/v1/setup/verify") => (
                429,
                r#"{"error":{"code":"setup_code_locked","message":"K7QF-2M9X","details":{"retry_after_seconds":42,"other":"K7QF-2M9X"}}}"#.to_string(),
            ),
            _ => (
                201,
                r#"{"token":"pdp_sess_setup-secret","token_type":"Bearer","expires_at":"2099-01-01T00:00:00Z","user":{"id":1,"username":"elif","email":"elif@acme.example","isInstanceAdmin":true,"createdAt":"now"}}"#.to_string(),
            ),
        }
        });
        let connection = AuthConnectionRequest {
            base_url,
            allow_insecure_http: true,
            request_timeout_ms: Some(2000),
        };
        let status = setup_status_impl(connection.clone()).await.expect("status");
        assert_eq!(
            serde_json::to_value(&status).expect("json"),
            serde_json::json!({"state":"done","company":{"name":"Acme"}})
        );

        let error = setup_verify_impl(SetupVerifyRequest {
            connection: connection.clone(),
            code: "K7QF-2M9X".to_string(),
        })
        .await
        .expect_err("locked");
        assert_eq!(error.code, "setup_code_locked");
        assert_eq!(
            error.details,
            Some(serde_json::json!({"retry_after_seconds":42}))
        );
        assert!(!format!("{error:?}").contains("K7QF"));

        let state = AuthState::with_store(InMemoryCredentialStore::new());
        let status = setup_complete_impl(
            &state,
            SetupCompleteRequest {
                connection: connection.clone(),
                code: "K7QF-2M9X".to_string(),
                company: studio_ipc::SetupCompanyInputIpc {
                    name: "Acme".to_string(),
                    time_zone: "Europe/Istanbul".to_string(),
                    logo_base64: None,
                },
                administrator: studio_ipc::SetupAdministratorIpc {
                    username: "elif".to_string(),
                    email: "elif@acme.example".to_string(),
                    password: "a-very-long-pass".to_string(),
                },
                approvals: 0,
            },
        )
        .await
        .expect("complete");
        assert!(status.authenticated);
        assert!(!serde_json::to_string(&status)
            .expect("json")
            .contains("setup-secret"));
        assert!(
            auth_status_impl(&state, connection)
                .expect("stored session")
                .authenticated
        );
    }

    /// A stored session, so a test needs no sign-in.
    #[tokio::test]
    async fn a_new_password_maps_the_contract_and_stays_secret() {
        let mut answers = vec![
            (200, r#"{"changed":true}"#),
            (
                403,
                r#"{"error":{"code":"wrong_password","message":"current password is incorrect"}}"#,
            ),
            (
                400,
                r#"{"error":{"code":"invalid_password","message":"password must be between 12 and 256 characters","details":{"minLength":12,"maxLength":256}}}"#,
            ),
        ];
        let (base_url, _handle) = start_server(move |method, path| {
            assert_eq!((method, path), ("POST", "/api/v1/auth/password"));
            let (status, body) = answers.pop().expect("answer");
            (status, body.to_string())
        });
        let state = AuthState::with_store(session_store(&base_url));
        let request = AuthChangePasswordRequest {
            connection: AuthConnectionRequest {
                base_url,
                allow_insecure_http: true,
                request_timeout_ms: Some(2000),
            },
            current_password: "temporary-one".to_string(),
            new_password: "my-own-secret".to_string(),
        };
        let weak = auth_change_password_impl(&state, request.clone())
            .await
            .expect_err("weak");
        assert_eq!(weak.code, "invalid_password");
        assert_eq!(weak.details, Some(serde_json::json!({"minLength": 12})));
        let wrong = auth_change_password_impl(&state, request.clone())
            .await
            .expect_err("wrong");
        assert_eq!(
            (wrong.code.as_str(), &wrong.details),
            ("wrong_password", &None)
        );
        let status = auth_change_password_impl(&state, request.clone())
            .await
            .expect("changed");
        assert!(status.authenticated);
        assert_eq!(
            status
                .user
                .as_ref()
                .and_then(|user| user.must_change_password),
            Some(false)
        );
        let shown = format!("{request:?} {weak:?} {wrong:?} {status:?}");
        assert!(!shown.contains("temporary-one") && !shown.contains("my-own-secret"));
    }

    pub(crate) fn session_store(base_url: &str) -> InMemoryCredentialStore {
        let store = InMemoryCredentialStore::new();
        let session = serde_json::json!({
            "base_url": base_url, "token_kind": "session", "token": "pdp_sess_x",
            "expires_at": "2099-01-01T00:00:00Z", "token_id": null,
            "user": {"id": 1, "username": "elif", "email": "elif@acme.example",
                     "isInstanceAdmin": true, "createdAt": "now"}
        });
        store
            .save(
                &studio_core::credential_store_key(base_url),
                &SecretString::new(session.to_string()),
            )
            .expect("save session");
        store
    }

    #[tokio::test]
    async fn admin_server_commands_map_the_contract() {
        let (base_url, _handle) = start_server(|method, path| {
            match (method, path) {
            ("GET", "/api/v1/admin/server") => (
                200,
                r#"{"version":"0.2.0","commit":"28dec77","built_at":"b","started_at":"s","disk":{"used_bytes":1,"total_bytes":2},"memory":null,"database":{"status":"working","type":"sqlite","size_bytes":3},"storage":{"status":"working","type":"s3","address":"https://s3.acme.example:9000","bucket":"parametron-pdm","access_key_set":true,"used_bytes":4,"checked_at":"c","error":null},"email":{"status":"not_working","host":"smtp.acme.example","port":587,"encryption":"starttls","from":"p@acme.example","username_set":true,"password_set":true,"last_sent_at":null,"checked_at":"c","error":{"code":"smtp_auth_failed","message":"m"}}}"#.to_string(),
            ),
            ("POST", "/api/v1/admin/server/storage/test") => {
                (200, r#"{"ok":true,"duration_ms":84}"#.to_string())
            }
            _ => (
                409,
                r#"{"error":{"code":"test_running","message":"email test is already running"}}"#
                    .to_string(),
            ),
        }
        });
        let state = AuthState::with_store(session_store(&base_url));
        let connection = AuthConnectionRequest {
            base_url,
            allow_insecure_http: true,
            request_timeout_ms: Some(2000),
        };
        let status = admin_server_get_impl(&state, connection.clone())
            .await
            .expect("status");
        assert_eq!(
            serde_json::to_value(&status).expect("json"),
            serde_json::json!({
                "version": "0.2.0", "commit": "28dec77", "builtAt": "b", "startedAt": "s",
                "disk": {"usedBytes": 1, "totalBytes": 2},
                "database": {"status": "working", "kind": "sqlite", "sizeBytes": 3},
                "storage": {
                    "status": "working", "kind": "s3", "address": "https://s3.acme.example:9000",
                    "bucket": "parametron-pdm", "accessKeySet": true, "usedBytes": 4,
                    "checkedAt": "c"
                },
                "email": {
                    "status": "not_working", "host": "smtp.acme.example", "port": 587,
                    "encryption": "starttls", "from": "p@acme.example", "passwordSet": true,
                    "errorCode": "smtp_auth_failed"
                }
            })
        );
        let storage = admin_server_storage_test_impl(&state, connection.clone())
            .await
            .expect("storage");
        assert_eq!(
            serde_json::to_value(&storage).expect("json"),
            serde_json::json!({"ok": true, "durationMs": 84})
        );
        let running = admin_server_email_test_impl(
            &state,
            AdminServerEmailTestRequest {
                connection,
                to: "elif@acme.example".to_string(),
            },
        )
        .await
        .expect_err("running");
        assert_eq!(running.code, "test_running");
    }

    #[tokio::test]
    async fn runner_commands_map_the_contract_and_keep_the_key_out_of_debug() {
        const RUNNER: &str = r#"{"id":7,"name":"office","phase":"problem","os":"linux","version":"0.2.0","cad_version":"1.1.4","capabilities":["engine","shell"],"check":{"status":"failed","code":"storage_unreachable","detail":"timeout"},"project":{"id":3,"slug":"gearbox","name":"Gearbox"},"current_job":{"id":12,"project":{"slug":"gearbox","name":"Gearbox"},"repo":{"slug":"housing","name":"Housing"}},"joined_at":null,"join_expires_at":null,"last_heartbeat_at":"later","created_at":"now"}"#;
        const KEY: &str = "join-k7qf2-m9xr4-tz3hw-8bncp";
        let (base_url, _handle) = start_server(|method, path| match (method, path) {
            ("GET", "/api/v1/runners?limit=200&offset=0" | "/api/v1/runners?limit=1&offset=0") => (
                200,
                format!(
                    r#"{{"runners":[{RUNNER}],"total":1,"runner_image":"ghcr.io/parametron-io/parametron-runner:0.2.0","storage_origin":"https://files.acme.example:443"}}"#
                ),
            ),
            ("POST", "/api/v1/runners/join-keys" | "/api/v1/runners/7/join-key") => (
                201,
                format!(r#"{{"runner":{RUNNER},"join_key":"{KEY}","expires_at":"soon"}}"#),
            ),
            (_, "/api/v1/runners/7" | "/api/v1/runners/7/check" | "/api/v1/runners/7/revoke") => {
                (200, RUNNER.to_string())
            }
            _ => (
                404,
                r#"{"error":{"code":"not_found","message":"resource not found"}}"#.to_string(),
            ),
        });
        let state = AuthState::with_store(session_store(&base_url));
        let connection = AuthConnectionRequest {
            base_url,
            allow_insecure_http: true,
            request_timeout_ms: Some(2000),
        };
        let one = |runner_id| RunnerRequest {
            connection: connection.clone(),
            runner_id,
        };

        let expected = serde_json::json!({
            "id": 7, "name": "office", "phase": "problem", "os": "linux",
            "version": "0.2.0", "cadVersion": "1.1.4", "allowsCommands": true,
            "check": {"status": "failed", "code": "storage_unreachable", "detail": "timeout"},
            "project": {"id": 3, "slug": "gearbox", "name": "Gearbox"},
            "currentJob": {
                "id": 12, "project": {"slug": "gearbox", "name": "Gearbox"},
                "repo": {"slug": "housing", "name": "Housing"}
            },
            "lastHeartbeatAt": "later", "createdAt": "now"
        });
        let list = runners_list_impl(&state, connection.clone())
            .await
            .expect("list");
        assert_eq!(
            serde_json::to_value(&list).expect("json"),
            serde_json::json!({
                "runners": [expected],
                "runnerImage": "ghcr.io/parametron-io/parametron-runner:0.2.0",
                "storageOrigin": "https://files.acme.example:443"
            })
        );
        let runner = &list.runners[0];
        assert_eq!(&runner_get_impl(&state, one(7)).await.expect("get"), runner);
        assert_eq!(
            &runner_check_impl(&state, one(7)).await.expect("check"),
            runner
        );
        runner_remove_impl(&state, one(7)).await.expect("remove");

        let created = runner_create_impl(
            &state,
            RunnerCreateRequest {
                connection: connection.clone(),
                name: "office".to_string(),
                project_id: None,
                server_address: "https://pdm.acme.example".to_string(),
                allow_commands: false,
            },
        )
        .await
        .expect("create");
        let reconnect = |server_address: &str| RunnerReconnectRequest {
            connection: connection.clone(),
            runner_id: 7,
            server_address: server_address.to_string(),
            allow_commands: true,
        };
        let again = runner_reconnect_impl(&state, reconnect("https://pdm.acme.example"))
            .await
            .expect("reconnect");
        assert!(created.command.starts_with("docker run "));
        assert!(again.command.starts_with("docker rm -f "));
        for made in [&created, &again] {
            assert!(made.command.contains(KEY));
            assert_eq!(made.expires_at, "soon");
            assert!(!format!("{made:?}").contains(KEY));
        }
        let update = runner_update_command_impl(&state, one(7))
            .await
            .expect("update");
        assert!(update.command.contains("PARAMETRON_ALLOW_COMMANDS=true"));

        let missing = runner_get_impl(&state, one(8)).await.expect_err("missing");
        assert_eq!(missing.code, "not_found");
        let local = runner_reconnect_impl(&state, reconnect("http://localhost"))
            .await
            .expect_err("local");
        assert_eq!(local.code, "local_runner_server_address");
    }

    #[tokio::test]
    async fn pdm_health_command_maps_public_health_contract() {
        let (base_url, _handle) = start_server(|method, path| match (method, path) {
            ("GET", "/healthz") => (
                200,
                r#"{"status":"ok","service":"parametron-pdm","version":"0.1.0"}"#.to_string(),
            ),
            _ => (
                404,
                r#"{"error":{"code":"not_found","message":"not found"}}"#.to_string(),
            ),
        });
        let health = pdm_health_impl(PdmHealthRequest {
            connection: AuthConnectionRequest {
                base_url,
                allow_insecure_http: true,
                request_timeout_ms: Some(2000),
            },
        })
        .await
        .expect("pdm health");
        assert_eq!(health.status, "ok");
        assert_eq!(health.service, "parametron-pdm");
        assert_eq!(health.version, "0.1.0");
    }

    #[tokio::test]
    async fn teams_and_user_administration_commands_map_contracts() {
        let (base_url, _handle) = start_server(|method, path| {
            match (method, path) {
                ("POST", "/api/v1/auth/login") => (
                    200,
                    r#"{"token":"pdp_sess_teams-secret","token_type":"Bearer","expires_at":"2099-01-01T00:00:00Z","user":{"id":1,"username":"alice","email":"alice@example.test","isInstanceAdmin":true,"createdAt":"now"}}"#.to_string(),
                ),
                ("GET", "/api/v1/users?limit=200&offset=0") => (
                    200,
                    r#"{"users":[{"id":1,"username":"alice","email":"alice@example.test","isInstanceAdmin":true,"createdAt":"now"},{"id":9,"username":"newbie","email":"newbie@example.test","isInstanceAdmin":false,"createdAt":"now"}],"total":2,"limit":200,"offset":0}"#.to_string(),
                ),
                ("GET", "/api/v1/projects/alpha/users") => (
                    200,
                    r#"{"project_slug":"alpha","users":[{"id":1,"username":"alice","email":"alice@example.test","isInstanceAdmin":true,"createdAt":"now"}]}"#.to_string(),
                ),
                ("GET", "/api/v1/projects/alpha/teams/managers/members") => (
                    200,
                    r#"{"project_slug":"alpha","team_slug":"managers","members":[{"id":5,"projectId":3,"teamSlug":"managers","userId":2,"username":"carol","email":"carol@example.test","createdAt":"now"}]}"#.to_string(),
                ),
                ("PUT", "/api/v1/projects/alpha/teams/managers/members") => (
                    200,
                    r#"{"project_slug":"alpha","team_slug":"managers","members":[{"id":5,"projectId":3,"teamSlug":"managers","userId":2,"username":"carol","email":"carol@example.test","createdAt":"now"},{"id":6,"projectId":3,"teamSlug":"managers","userId":9,"username":"newbie","email":"newbie@example.test","createdAt":"now"}]}"#.to_string(),
                ),
                _ => (404, r#"{"error":{"code":"not_found","message":"not found"}}"#.to_string()),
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
        let users = users_list_impl(
            &state,
            UsersListRequest {
                connection: connection.clone(),
                limit: Some(200),
                offset: Some(0),
            },
        )
        .await
        .expect("list users");
        assert_eq!(users.users.len(), 2);
        assert_eq!(users.total, 2);
        let project_users = project_users_list_impl(
            &state,
            ProjectUsersRequest {
                connection: connection.clone(),
                project: "alpha".to_string(),
            },
        )
        .await
        .expect("project users");
        assert_eq!(project_users.project_slug, "alpha");
        assert_eq!(project_users.users[0].username, "alice");
        let members = team_members_list_impl(
            &state,
            TeamMembersListRequest {
                connection: connection.clone(),
                project: "alpha".to_string(),
                team: "managers".to_string(),
            },
        )
        .await
        .expect("team members");
        assert_eq!(members.team_slug, "managers");
        assert_eq!(members.members[0].username, "carol");
        let replaced = team_members_replace_impl(
            &state,
            TeamMembersReplaceRequest {
                connection,
                project: "alpha".to_string(),
                team: "managers".to_string(),
                user_ids: vec![2, 9],
            },
        )
        .await
        .expect("replace members");
        assert_eq!(replaced.members.len(), 2);
        assert_eq!(replaced.members[1].username, "newbie");
        assert!(
            !format!("{users:?} {project_users:?} {members:?} {replaced:?}")
                .contains("teams-secret")
        );
    }

    #[tokio::test]
    async fn project_workflow_settings_commands_map_contracts() {
        let (base_url, _handle) = start_server(|method, path| {
            match (method, path) {
                ("POST", "/api/v1/auth/login") => (
                    200,
                    r#"{"token":"pdp_sess_settings-secret","token_type":"Bearer","expires_at":"2099-01-01T00:00:00Z","user":{"id":1,"username":"alice","email":"alice@example.test","isInstanceAdmin":false,"createdAt":"now"}}"#.to_string(),
                ),
                ("GET", "/api/v1/projects/alpha/teams") => (
                    200,
                    r#"{"project_slug":"alpha","teams":[{"slug":"managers","name":"Managers"},{"slug":"mechanical","name":"Mechanical Engineering"}]}"#.to_string(),
                ),
                ("GET", "/api/v1/projects/alpha/settings/approval") => (
                    200,
                    r#"{"team":"managers","needed":1,"ask_again":true,"defaulted":false}"#.to_string(),
                ),
                ("PUT", "/api/v1/projects/alpha/settings/approval") => (
                    200,
                    r#"{"number":9,"pull_request_number":9,"branch":"approval-settings","pull_request_branch":"approval-settings","target_branch":"main","state":"open","title":"Update approval policy settings","repo_id":3,"commit_sha":"abc","created":true,"updated":false,"pull_request":{"number":9,"pull_request_number":9,"branch":"approval-settings","pull_request_branch":"approval-settings","target_branch":"main","state":"open","title":"Update approval policy settings","repo_id":3,"commit_sha":"abc","created":true,"updated":false}}"#.to_string(),
                ),
                _ => (404, r#"{"error":{"code":"not_found","message":"not found"}}"#.to_string()),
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
        let teams = project_teams_list_impl(
            &state,
            ProjectTeamsRequest {
                connection: connection.clone(),
                project: "alpha".to_string(),
            },
        )
        .await
        .expect("teams");
        assert_eq!(teams.project_slug, "alpha");
        assert_eq!(teams.teams.len(), 2);
        assert_eq!(teams.teams[0].slug, "managers");
        let settings = approval_settings_get_impl(
            &state,
            ApprovalSettingsGetRequest {
                connection: connection.clone(),
                project: "alpha".to_string(),
            },
        )
        .await
        .expect("settings");
        assert_eq!(settings.team, "managers");
        assert_eq!(settings.needed, 1);
        assert!(settings.ask_again);
        assert!(!settings.defaulted);
        let updated = approval_settings_update_impl(
            &state,
            ProjectApprovalSettingsUpdateRequest {
                connection,
                project: "alpha".to_string(),
                team: "managers".to_string(),
                needed: 2,
                ask_again: false,
            },
        )
        .await
        .expect("update settings");
        assert_eq!(updated.summary.number, 9);
        assert_eq!(updated.summary.branch, "approval-settings");
        assert!(updated.summary.created);
        assert_eq!(updated.pull_request.as_ref().expect("nested").number, 9);
        assert!(!format!("{teams:?} {settings:?} {updated:?}").contains("settings-secret"));
    }

    #[tokio::test]
    async fn pull_request_create_diff_and_mergeability_commands_map_pdm_contract() {
        let (base_url, _handle) = start_server(|method, path| {
            match (method, path) {
                ("POST", "/api/v1/auth/login") => (
                    200,
                    r#"{"token":"pdp_sess_pr-secret","token_type":"Bearer","expires_at":"2099-01-01T00:00:00Z","user":{"id":1,"username":"alice","email":"alice@example.test","isInstanceAdmin":false,"createdAt":"now"}}"#.to_string(),
                ),
                ("POST", "/api/v1/repos/7/pull-requests") => (
                    201,
                    r#"{"id":201,"repo_id":7,"number":5,"kind":"pr","title":"Brake fix","body":"","state":"open","author_id":1,"source_branch":"feature/brake","target_branch":"main","head_sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","labels":[],"fields":{},"linked_paths":[],"attachments":[],"relations":[],"reviews":[],"mergeability":{"mergeable":false,"blockers":[{"code":"merge_conflict","message":"Pull request has merge conflicts"}]},"created_at":"now","updated_at":"now"}"#.to_string(),
                ),
                ("POST", "/api/v1/repos/7/pull-requests/5/request-review") => (
                    200,
                    r#"{"id":3,"repo_id":7,"work_item_id":201,"pull_request_number":5,"requested_by":1,"requested_by_username":"alice","source_head":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","dismissed_review_ids":[9],"dismissed_count":1,"remaining_current_head_review_ids":[],"created_at":"now"}"#.to_string(),
                ),
                ("GET", "/api/v1/repos/7/pull-requests/5/diff?limit=50&offset=0") => (
                    200,
                    r#"{"repo_id":7,"base_sha":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","commit_sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","files":[{"path":"docs/spec.md","change_type":"modified","binary":false,"old_size_bytes":1,"new_size_bytes":2,"diff":"-a\n+b"},{"path":"parts/a.FCStd","change_type":"added","binary":true,"old_size_bytes":0,"new_size_bytes":10,"binary_summary":"binary file added"}],"total":2,"limit":50,"offset":0}"#.to_string(),
                ),
                _ => (
                    404,
                    r#"{"error":{"code":"not_found","message":"not found"}}"#.to_string(),
                ),
            }
        });
        let state = AuthState::with_store(InMemoryCredentialStore::new());
        let connection = AuthConnectionRequest {
            base_url: base_url.clone(),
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
        let cache = ContentCache::with_root(std::env::temp_dir().join(format!(
            "parametron-studio-desktop-pr-cache-{}",
            std::process::id()
        )))
        .expect("cache");
        let cache_state = CacheState::with_cache(cache);
        let created = pull_request_create_impl(
            &state,
            &cache_state,
            PullRequestCreateRequest {
                connection: connection.clone(),
                repo_id: 7,
                title: "Brake fix".to_string(),
                source_branch: "feature/brake".to_string(),
                target_branch: "main".to_string(),
                body: None,
                labels: None,
            },
        )
        .await
        .expect("create PR");
        assert_eq!(created.number, 5);
        let mergeability = created.mergeability.as_ref().expect("mergeability");
        assert!(!mergeability.mergeable);
        assert_eq!(mergeability.blockers.len(), 1);
        assert_eq!(mergeability.blockers[0].code, "merge_conflict");
        assert_eq!(
            mergeability.blockers[0].message,
            "Pull request has merge conflicts"
        );
        let diff = pull_request_diff_impl(
            &state,
            &cache_state,
            PullRequestDiffRequest {
                connection,
                repo_id: 7,
                number: 5,
                path: None,
                limit: Some(50),
                offset: Some(0),
            },
        )
        .await
        .expect("diff");
        assert_eq!(diff.total, 2);
        assert_eq!(diff.files[0].diff, "-a\n+b");
        assert!(diff.files[1].binary);
        assert_eq!(diff.files[1].binary_summary, "binary file added");
        assert!(diff.files[1].diff.is_empty());
        assert!(!format!("{created:?} {diff:?}").contains("pr-secret"));
        let marker = pull_request_request_review_impl(
            &state,
            &cache_state,
            PullRequestRequestReviewRequest {
                connection: AuthConnectionRequest {
                    base_url: base_url.clone(),
                    allow_insecure_http: true,
                    request_timeout_ms: Some(2000),
                },
                repo_id: 7,
                number: 5,
            },
        )
        .await
        .expect("request review");
        assert_eq!(marker.id, 3);
        assert_eq!(marker.pull_request_number, 5);
        assert_eq!(marker.requested_by_username.as_deref(), Some("alice"));
        assert_eq!(marker.dismissed_review_ids, vec![9]);
        assert_eq!(marker.dismissed_count, 1);
        assert!(!format!("{marker:?}").contains("pr-secret"));
    }

    #[tokio::test]
    async fn roles_limits_and_storage_reach_the_page() {
        let json = |status: u16, body: serde_json::Value| (status, body.to_string());
        let user = |more: serde_json::Value| {
            let mut user = serde_json::json!({"id": 2, "username": "mert", "email": "mert@acme.example", "isInstanceAdmin": false, "createdAt": "now"});
            if let (Some(user), Some(more)) = (user.as_object_mut(), more.as_object()) {
                user.extend(more.clone());
            }
            user
        };
        let mut asked = 0;
        let (base_url, _) = start_server(move |method, path| {
            match (method, path) {
                ("POST", "/api/v1/auth/login") => json(
                    200,
                    serde_json::json!({"token": "pdp_session_x", "token_type": "Bearer", "expires_at": "2099-01-01T00:00:00Z", "user": user(serde_json::json!({"role": "manager"}))}),
                ),
                ("GET", "/api/v1/auth/me") => {
                    asked += 1;
                    json(
                        200,
                        match asked {
                            1 => user(
                                serde_json::json!({"role": "manager", "can_create_projects": true, "projects_owned": 5, "project_limit": 5}),
                            ),
                            2 => user(
                                serde_json::json!({"role": "manager", "can_create_projects": true, "projects_owned": 5, "project_limit": null}),
                            ),
                            // An older server.
                            _ => user(serde_json::json!({})),
                        },
                    )
                }
                ("POST", "/api/v1/projects") => json(
                    409,
                    serde_json::json!({"error": {"code": "project_limit_reached", "message": "limit", "details": {"limit": 5, "owned": 5, "token": "x"}}}),
                ),
                ("GET", "/api/v1/projects/alpha/storage-quota") => json(
                    200,
                    serde_json::json!({"project_id": 1, "storage_quota_bytes": null, "used_bytes": 7, "reserved_bytes": 0, "remaining_bytes": null}),
                ),
                _ => (404, "{}".to_string()),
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
        let signed_in = auth_login_impl(
            &state,
            AuthLoginRequest {
                connection: connection.clone(),
                username: "mert".to_string(),
                password: test_password,
            },
        )
        .await
        .expect("login");
        let signed_in = signed_in.user.expect("user");
        assert_eq!(signed_in.role.as_deref(), Some("manager"));
        assert_eq!(signed_in.projects_owned, None);

        let mut seen = Vec::new();
        for _ in 0..3 {
            let user = auth_validate_session_impl(&state, connection.clone())
                .await
                .expect("validate")
                .user
                .expect("user");
            seen.push((user.role, user.projects_owned, user.project_limit));
        }
        let manager = Some("manager".to_string());
        assert_eq!(
            seen,
            [
                (manager.clone(), Some(5), Some(5)),
                (manager, Some(5), None),
                (None, None, None)
            ]
        );

        let error = create_project_impl(
            &state,
            CreateProjectRequest {
                connection: connection.clone(),
                slug: "sixth".to_string(),
                name: "Sixth".to_string(),
                visibility: None,
            },
        )
        .await
        .expect_err("limit");
        assert_eq!(error.code, "project_limit_reached");
        assert_eq!(
            error.details,
            Some(serde_json::json!({"limit": 5, "owned": 5}))
        );
        let storage = project_storage_impl(
            &state,
            ProjectStorageRequest {
                connection,
                project: "alpha".to_string(),
            },
        )
        .await
        .expect("storage");
        assert_eq!(
            serde_json::to_string(&storage).expect("json"),
            r#"{"usedBytes":7}"#
        );
    }

    #[tokio::test]
    async fn workflow_commands_map_items_and_sanitize_error_details() {
        let (base_url, _handle) = start_server(|method, path| {
            match (method, path) {
            ("POST", "/api/v1/auth/login") => (
                200,
                r#"{"token":"pdp_sess_workflow-secret","token_type":"Bearer","expires_at":"2099-01-01T00:00:00Z","user":{"id":1,"username":"alice","email":"alice@example.test","isInstanceAdmin":false,"createdAt":"now"}}"#.to_string(),
            ),
            ("GET", "/api/v1/repos/7/work-items?kind=issue&limit=50") => (
                200,
                r#"{"work_items":[{"id":101,"repo_id":7,"number":1,"kind":"issue","issue_type_slug":"defect","title":"Bearing","body":"","state":"open","author_id":1,"labels":[],"fields":{"priority":"high"},"linked_paths":["parts/a.FCStd"],"attachments":[{"id":11,"work_item_id":101,"repo_id":7,"project_id":3,"path":"a.pdf","content_type":"application/pdf","size_bytes":10,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","uploaded_by":1,"created_at":"now","download_url":"/api/v1/objects/a?signature=secret","download_expires_at":"2099-01-01T00:00:00Z"}],"relations":[],"reviews":[],"created_at":"now","updated_at":"now"}],"total":1,"limit":50,"offset":0}"#.to_string(),
            ),
            ("POST", "/api/v1/repos/7/pull-requests/5/release") => (
                409,
                r#"{"error":{"code":"merge_conflict","message":"pull request has merge conflicts","details":{"conflicts":[{"path":"parts/a.FCStd","kind":"binary","reason":"both_modified"}],"token":"secret-token-value","download_url":"https://example.test/object?signature=secret"}}}"#.to_string(),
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
            "parametron-studio-desktop-workflow-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&cache_path);
        let cache = ContentCache::with_root(&cache_path).expect("cache");
        let cache_state = CacheState::with_cache(cache);
        let list = work_items_list_impl(
            &state,
            &cache_state,
            WorkItemsListRequest {
                connection: connection.clone(),
                repo_id: 7,
                kind: Some("issue".to_string()),
                state: None,
                issue_type: None,
                has_attachments: None,
                attachment_path: None,
                attachment_content_type: None,
                limit: Some(50),
                offset: None,
            },
        )
        .await
        .expect("work items");
        assert_eq!(list.work_items.len(), 1);
        assert_eq!(list.work_items[0].fields["priority"], "high");
        assert_eq!(list.work_items[0].attachments[0].path, "a.pdf");
        let encoded = serde_json::to_string(&list).expect("json");
        assert!(!encoded.contains("signature"));
        assert!(!encoded.contains("download"));
        assert!(!encoded.contains("workflow-secret"));

        let error = pull_request_release_impl(
            &state,
            &cache_state,
            PullRequestReleaseRequest {
                connection,
                repo_id: 7,
                number: 5,
                resolution: None,
            },
        )
        .await
        .expect_err("merge conflict");
        assert_eq!(error.code, "merge_conflict");
        assert_eq!(error.message, "pull request has merge conflicts");
        let details = error.details.as_ref().expect("details");
        assert_eq!(details["conflicts"][0]["path"], "parts/a.FCStd");
        assert_eq!(details["conflicts"][0]["kind"], "binary");
        assert!(details.get("token").is_none());
        assert!(details.get("download_url").is_none());
        let rendered = format!("{} {error:?}", error.message);
        assert!(!rendered.contains("secret-token-value"));
        let _ = std::fs::remove_dir_all(cache_path);
    }

    #[test]
    fn cad_config_commands_round_trip_and_missing_workspace_file_errors() {
        let root = std::env::temp_dir().join(format!(
            "parametron-studio-desktop-cad-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        let config_path = root.join("settings.toml");
        let state = CadConfigState::at(config_path);
        let initial = cad_config_get_impl(&state).expect("default config");
        assert_eq!(initial.version, 1);
        assert!(initial.applications.is_empty());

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
        let saved = cad_config_save_impl(
            &state,
            CadConfigSaveRequest {
                config: config.clone(),
            },
        )
        .expect("save config");
        assert_eq!(saved, config);
        let loaded = cad_config_get_impl(&state).expect("get config");
        assert_eq!(loaded, config);
        assert!(!std::fs::read_to_string(root.join("settings.toml"))
            .expect("config file")
            .contains("token"));

        let mut invalid = config.clone();
        invalid.applications[0]
            .extensions
            .push(".fcstd".to_string());
        let error = cad_config_save_impl(&state, CadConfigSaveRequest { config: invalid })
            .expect_err("duplicate extension");
        assert_eq!(error.code, "cad_config_invalid");

        let workspace_root = root.join("workspace");
        let missing = cad_open_workspace_file_impl(
            &state,
            CadOpenWorkspaceFileRequest {
                workspace_root: workspace_root.to_string_lossy().to_string(),
                path: "parts/a.FCStd".to_string(),
            },
        )
        .expect_err("missing workspace");
        assert_eq!(missing.code, "workspace_file_not_checked_out");
        let relative = cad_open_workspace_file_impl(
            &state,
            CadOpenWorkspaceFileRequest {
                workspace_root: "relative/workspace".to_string(),
                path: "parts/a.FCStd".to_string(),
            },
        )
        .expect_err("relative workspace");
        assert_eq!(relative.code, "workspace_path_must_be_absolute");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_work_folder_is_prepared_without_touching_the_settings_file() {
        let root = std::env::temp_dir().join(format!(
            "parametron-studio-desktop-work-folder-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).expect("home");
        std::fs::write(root.join("file"), b"x").expect("file");
        let settings_path = root.join("settings.toml");
        let state = SettingsState::at(settings_path.clone(), root.clone());
        settings_prepare_workspace_folder_impl(&state, "~/Work").expect("prepared");
        assert!(root.join("Work").is_dir());
        let error = settings_prepare_workspace_folder_impl(&state, "~/file").expect_err("file");
        assert_eq!(error.code, "workspace_folder_not_directory");
        assert!(!settings_path.exists());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn settings_commands_save_migrate_damaged_and_preserve_freecad_apps() {
        let root = std::env::temp_dir().join(format!(
            "parametron-studio-desktop-settings-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        let home = root.join("home");
        std::fs::create_dir_all(&home).expect("home");
        let settings_path = home.join(".parametron/studio/settings.toml");
        let settings_state = SettingsState::at(settings_path.clone(), home.clone());
        let cad_state = CadConfigState::at(settings_path.clone());

        let initial = settings_load_impl(&settings_state).expect("initial load");
        assert!(!initial.damaged);
        assert!(!initial.managed);
        assert_eq!(initial.settings.server_url, None);
        assert_eq!(initial.settings.workspace_folder, None);

        let migrated = settings_migrate_legacy_impl(
            &settings_state,
            SettingsMigrateLegacyRequest {
                server_url: Some("https://pdm.example.test".to_string()),
                allow_insecure_http: false,
                workspace_folder: Some("~/Parametron".to_string()),
            },
        )
        .expect("migrate");
        assert!(migrated.migrated);
        assert_eq!(
            migrated.settings.server_url.as_deref(),
            Some("https://pdm.example.test")
        );

        let existing_cad = CadLaunchConfigIpc {
            version: 1,
            applications: vec![
                CadApplicationConfigIpc {
                    id: "freecad".to_string(),
                    name: "FreeCAD".to_string(),
                    extensions: vec!["fcstd".to_string()],
                    platforms: std::collections::BTreeMap::from([
                        (
                            "linux".to_string(),
                            CadCommandConfigIpc {
                                command: "/usr/bin/freecad".to_string(),
                                args: vec!["{file}".to_string()],
                            },
                        ),
                        (
                            "windows".to_string(),
                            CadCommandConfigIpc {
                                command: "C:/Old/FreeCAD.exe".to_string(),
                                args: vec!["{file}".to_string()],
                            },
                        ),
                    ]),
                },
                CadApplicationConfigIpc {
                    id: "inkscape".to_string(),
                    name: "Inkscape".to_string(),
                    extensions: vec!["svg".to_string()],
                    platforms: std::collections::BTreeMap::from([(
                        "linux".to_string(),
                        CadCommandConfigIpc {
                            command: "/usr/bin/inkscape".to_string(),
                            args: vec!["{file}".to_string()],
                        },
                    )]),
                },
            ],
        };
        cad_config_save_impl(
            &cad_state,
            CadConfigSaveRequest {
                config: existing_cad,
            },
        )
        .expect("seed cad apps");
        let this_platform = std::env::consts::OS;
        let (other_platform, other_command) = if this_platform == "windows" {
            ("linux", "/usr/bin/freecad")
        } else {
            ("windows", "C:/Old/FreeCAD.exe")
        };
        let freecad_stub = root.join("freecad");
        std::fs::write(&freecad_stub, b"stub").expect("freecad stub");
        let freecad_stub_path = freecad_stub.to_string_lossy().to_string();
        let saved = settings_save_impl(
            &settings_state,
            SettingsSaveRequest {
                server_url: Some("https://pdm.example.test".to_string()),
                freecad_path: Some(freecad_stub_path.clone()),
                ..SettingsSaveRequest::default()
            },
        )
        .expect("save settings");
        assert_eq!(
            saved.server_url.as_deref(),
            Some("https://pdm.example.test")
        );
        assert_eq!(saved.workspace_folder.as_deref(), Some("~/Parametron"));
        let cad = cad_config_get_impl(&cad_state).expect("cad config");
        let freecad = cad
            .applications
            .iter()
            .find(|application| application.id == "freecad")
            .expect("freecad");
        assert_eq!(
            freecad.platforms[this_platform].command,
            freecad_stub_path.as_str()
        );
        assert_eq!(freecad.platforms[other_platform].command, other_command);
        assert!(cad
            .applications
            .iter()
            .any(|application| application.id == "inkscape"));
        let raw = std::fs::read_to_string(&settings_path).expect("settings raw");
        assert!(raw.contains("version = 1"));
        assert!(!raw.contains("password"));
        assert!(!raw.contains("token"));

        // An invalid absolute FreeCAD path must not partially update settings.
        let missing_freecad = root.join("missing-freecad");
        let error = settings_save_impl(
            &settings_state,
            SettingsSaveRequest {
                server_url: Some("https://other.example.test".to_string()),
                freecad_path: Some(missing_freecad.to_string_lossy().to_string()),
                ..SettingsSaveRequest::default()
            },
        )
        .expect_err("missing freecad");
        assert_eq!(error.code, "freecad_not_found");
        assert_eq!(
            settings_load_impl(&settings_state)
                .expect("reload")
                .settings
                .server_url
                .as_deref(),
            Some("https://pdm.example.test")
        );

        // Clearing the FreeCAD field removes only this platform's command.
        settings_save_impl(
            &settings_state,
            SettingsSaveRequest {
                server_url: Some("https://pdm.example.test".to_string()),
                freecad_path: Some(String::new()),
                ..SettingsSaveRequest::default()
            },
        )
        .expect("clear freecad");
        let cleared = cad_config_get_impl(&cad_state).expect("cleared cad config");
        let cleared_freecad = cleared
            .applications
            .iter()
            .find(|application| application.id == "freecad")
            .expect("freecad remains for the other platform");
        assert!(!cleared_freecad.platforms.contains_key(this_platform));
        assert_eq!(
            cleared_freecad.platforms[other_platform].command,
            other_command
        );
        assert!(cleared
            .applications
            .iter()
            .any(|application| application.id == "inkscape"));

        std::fs::write(&settings_path, b"{damaged").expect("corrupt");
        let damaged = settings_load_impl(&settings_state).expect("damaged load");
        assert!(damaged.damaged);
        assert!(damaged.backup_path.is_some());
        assert_eq!(damaged.settings.server_url, None);
        assert!(damaged.warning.expect("warning").contains("damaged"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn state_commands_round_trip_and_report_a_failed_write() {
        let root = std::env::temp_dir().join(format!(
            "parametron-studio-desktop-state-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).expect("root");
        let state = StateFileState {
            path: Some(state_path_in_home(&root)),
        };
        assert_eq!(state_load_impl(&state).expect("first load").state, None);

        let json = r#"{"state":{"workingOn":[{"connectionKey":"https://pdm.example.test|alice","projectSlug":"alpha","repoSlug":"part","repoId":7,"projectName":"Alpha","repoName":"Part","branch":"main","workspacePath":"/work/alpha/part","lockGroupId":"group-1","lockExpiresAt":"later","checkedOutAt":"now"}],"browserSelection":{"connectionKey":"https://pdm.example.test|alice","projectSlug":"alpha","repoSlug":"part","branch":"main","mode":"history","treePath":"parts","selectedFile":"parts/a.FCStd","commitSha":"abc"},"settingsSeen":["https://pdm.example.test"]}}"#;
        let request: StateSaveRequest = serde_json::from_str(json).expect("request");
        state_save_impl(&state, request.clone()).expect("save");
        let loaded = state_load_impl(&state).expect("load").state;
        assert_eq!(loaded, Some(request.state.clone()));

        let _ = std::fs::remove_dir_all(&root);
        std::fs::write(&root, "in the way").expect("blocker");
        let error = state_save_impl(&state, request).expect_err("write must fail");
        assert_eq!(error.code, "state_write_failed");
        let _ = std::fs::remove_file(&root);

        let homeless = StateFileState { path: None };
        let error = state_load_impl(&homeless).expect_err("no home");
        assert_eq!(error.code, "state_home_unavailable");
    }

    #[test]
    fn skipped_certificate_authorities_are_logged() {
        let state = DiagnosticsState::default();
        record_skipped_authorities(&state, 0);
        assert!(state.entries().is_empty());
        record_skipped_authorities(&state, 2);
        let entries = state.entries();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].code, "certificate_authorities_skipped");
        assert_eq!(
            entries[0].message.as_deref(),
            Some("Skipped certificate authorities of this computer: 2")
        );
    }

    #[test]
    fn diagnostics_record_redacts_with_request_correlation_and_exports() {
        let root = std::env::temp_dir().join(format!(
            "parametron-studio-desktop-diagnostics-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        let state = DiagnosticsState::default();
        let recorded = diagnostics_record_impl(
            &state,
            DiagnosticsRecordRequest {
                level: Some("error".to_string()),
                component: "browse".to_string(),
                code: "forbidden".to_string(),
                message: Some(
                    "request failed https://pdm.example.test/x?signature=secret Bearer pdp_sess_token"
                        .to_string(),
                ),
                request_id: Some("req-123".to_string()),
            },
        )
        .expect("record");
        assert!(recorded.recorded);
        assert_eq!(recorded.sequence, 1);
        let entries = diagnostics_entries_impl(&state);
        assert_eq!(entries.entries.len(), 1);
        assert_eq!(entries.entries[0].request_id.as_deref(), Some("req-123"));
        let message = entries.entries[0].message.clone().expect("message");
        assert!(!message.contains("pdp_sess_token"));
        assert!(!message.contains("signature=secret"));
        assert!(!message.contains("https://"));
        assert_eq!(
            diagnostics_record_impl(
                &state,
                DiagnosticsRecordRequest {
                    level: None,
                    component: " ".to_string(),
                    code: "forbidden".to_string(),
                    message: None,
                    request_id: None,
                },
            )
            .expect_err("invalid")
            .code,
            "invalid_request"
        );
        let destination = root.join("exports/diagnostics.log");
        let export = diagnostics_export_impl(
            &state,
            DiagnosticsExportRequest {
                destination: Some(destination.to_string_lossy().to_string()),
            },
        )
        .expect("export");
        assert_eq!(export.entries, 1);
        assert!(export.bytes > 0);
        let text = std::fs::read_to_string(&destination).expect("read export");
        assert!(text.contains("req-123"));
        assert!(!text.contains("pdp_sess_token"));
        assert!(!text.contains("signature=secret"));
        let relative = diagnostics_export_impl(
            &state,
            DiagnosticsExportRequest {
                destination: Some("relative/diagnostics.log".to_string()),
            },
        )
        .expect_err("relative");
        assert_eq!(relative.code, "invalid_local_path");
        let _ = std::fs::remove_dir_all(&root);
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
