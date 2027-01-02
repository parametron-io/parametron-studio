//! Core, UI-independent Studio domain foundation.
//!
//! This crate intentionally has no Tauri or webview dependency so it remains
//! fast to test and reusable from the desktop shell. It currently exposes the
//! typed PDM API client, configuration, error classification, and auth token
//! boundary.

pub mod admin_activity;
pub mod admin_projects;
pub mod admin_server;
pub mod admin_settings;
pub mod admin_tasks;
pub mod admin_users;
pub mod admin_webhooks;
pub mod auth;
pub mod browse;
pub mod cache;
pub mod cad_launch;
pub mod certificates;
pub mod config;
pub mod credentials;
pub mod diagnostics;
pub mod error;
pub mod freecad_discovery;
pub mod notifications;
pub mod pdm;
pub mod runner_command;
pub mod runners;
pub mod session;
pub mod settings;
mod settings_file;
pub mod setup;
pub mod state;
pub mod workflow;
pub mod workspace;

pub use admin_server::{admin_server, test_server_email, test_server_storage, AdminServerError};
pub use auth::{
    no_token_provider, static_token_provider, SecretString, SharedTokenProvider,
    StaticTokenProvider, TokenProvider,
};
pub use browse::{BrowseError, BrowseService, FileContentView, DEFAULT_PREVIEW_MAX_BYTES};
pub use cache::{
    cache_root_in_home, default_cache_root, CacheConfig, CacheDownloadOutcome, CacheEntry,
    CacheError, CacheGcReport, CacheLookup, CacheStats, ContentCache, GcOptions,
    DEFAULT_CACHE_MAX_BYTES, DEFAULT_TEMP_MAX_AGE,
};
pub use cad_launch::{
    current_cad_platform, validate_freecad_executable_input, CadApplicationConfig,
    CadCommandConfig, CadLaunchConfig, CadLaunchError, CadLaunchOutcome, CadLaunchService,
    ALLOWED_CHILD_ENVIRONMENT_KEYS,
};
pub use certificates::TrustedAuthorities;
pub use config::{ConfigError, PdmClientConfig, PdmClientConfigBuilder};
pub use credentials::{
    shared_credential_store, CredentialStore, CredentialStoreError, InMemoryCredentialStore,
    OsKeychainCredentialStore, DEFAULT_KEYCHAIN_SERVICE,
};
pub use diagnostics::{
    default_diagnostics_export_path, diagnostics_export_path_in_home, sanitize_diagnostic_text,
    DiagnosticEntry, DiagnosticsError, DiagnosticsExport, DiagnosticsLog,
};
pub use error::{ApiErrorBody, ApiErrorEnvelope, PdmError, TransportErrorKind};
pub use freecad_discovery::{
    discover_freecad_executable, search_freecad_executable, FreecadSearch,
};
pub use notifications::{
    NotificationError, NotificationList, NotificationService, NotificationStreamEvent,
    NotificationStreamOptions, UnreadCount, DEFAULT_NOTIFICATION_RECONNECT_BASE_DELAY,
    DEFAULT_NOTIFICATION_RECONNECT_MAX_DELAY,
};
pub use pdm::PdmClient;
pub use runner_command::{RunnerAddressError, RunnerImage, RunnerServerAddress};
pub use runners::{
    create_runner, get_runner, list_runners, reconnect_runner, remove_runner, request_runner_check,
    runner_update_command, RunnerConnect, RunnerError, RunnerList, RunnerStart, RunnerView,
};
pub use session::{
    credential_store_key, AuthApiToken, AuthError, AuthManager, AuthStatus, AuthStatusReason,
    AuthTokenKind,
};
pub use settings::{
    corrupt_backup_path, default_settings_path, home_directory, resolve_workspace_folder,
    settings_path_in_home, validate_workspace_folder, LegacySettings, SettingsError, SettingsLoad,
    SettingsMigration, SettingsUpdate, StudioSettings, ThemePreference, SETTINGS_VERSION,
};
pub use setup::{
    setup_status, verify_setup_code, SetupCompany, SetupError, SetupStatus, MAX_SETUP_LOGO_BYTES,
};
pub use state::{state_path_in_home, BrowserSelection, StateError, StudioState, WorkingOnEntry};
pub use workflow::{
    AttachmentDownloadView, AttachmentUploadOutcome, PullRequestDetail, WorkItemDetail,
    WorkflowError, WorkflowService, ALLOWED_ATTACHMENT_CONTENT_TYPES, MAX_ATTACHMENT_BYTES,
};
pub use workspace::{
    is_ignored_workspace_path, normalize_checkin_message, KeptFile, MaterializeStatus,
    WorkingFileMemory, Workspace, WorkspaceChange, WorkspaceCheckinOptions,
    WorkspaceCheckinOutcome, WorkspaceCheckoutOutcome, WorkspaceError, WorkspaceFileRecord,
    WorkspaceLabels, WorkspaceLockState, WorkspaceMaterializedFile, WorkspaceMetadata,
    WorkspaceService, CHECKIN_MESSAGE_TAB_SPACES, MAX_CHECKIN_MESSAGE_CHARS,
};

/// Product name shown in diagnostics and backend handshakes.
pub const PRODUCT_NAME: &str = "Parametron Studio";

/// Stable machine-readable product slug used across IPC and diagnostics.
pub const PRODUCT_SLUG: &str = "parametron-studio";

/// Crate/application foundation version.
#[must_use]
pub fn foundation_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exposes_product_identity() {
        assert_eq!(PRODUCT_NAME, "Parametron Studio");
        assert_eq!(PRODUCT_SLUG, "parametron-studio");
        assert!(!foundation_version().is_empty());
    }
}
