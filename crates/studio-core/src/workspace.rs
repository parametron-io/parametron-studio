//! Safe desktop workspace flows for PDM checkout, checkout --append, local
//! working files, lock lifecycle, and check-in.
//!
//! Working files live under `<workspace_root>/files`; metadata lives in
//! `<workspace_root>/.parametron-workspace.json`. Cache and workspace trees
//! remain separate, presigned URLs/tokens are never persisted, and local
//! modified files are never silently overwritten.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fmt;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;

use crate::cache::{CacheDownloadOutcome, CacheError, ContentCache, DEFAULT_TEMP_MAX_AGE};
use crate::error::PdmError;
use crate::pdm::model::{
    CheckinChange, CheckinRequest, CheckoutAppendRequest, CheckoutFile, CheckoutRequest,
    CheckoutResult, FileLock, LockConflict, LockHeartbeatRequest, LockHeartbeatResult,
    LockReleaseResult, LockTransferRequest, ObjectUploadTargetRequest, RepoFileQuery,
};
use crate::pdm::{FileUploadError, PdmClient};

mod repository_checkout;

pub use repository_checkout::KeptFile;
use repository_checkout::{forget_progress, PROGRESS_FILE};

const METADATA_FILE: &str = ".parametron-workspace.json";
const FILES_DIR: &str = "files";
const METADATA_VERSION: u32 = 1;
const LAYOUT_FILES_DIR: &str = "files";
const LAYOUT_ROOT: &str = "root";
const COPY_BUFFER_BYTES: usize = 64 * 1024;
/// Two changes of a file can have the same change time when they are closer
/// together than this. FAT has the coarsest clock: 2 seconds.
const CHANGE_TIME_PRECISION: Duration = Duration::from_secs(2);
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Stable workspace error classification. Presigned URLs and raw credentials
/// are never included in Display/Debug output.
#[derive(Debug, Clone, PartialEq)]
pub enum WorkspaceError {
    Pdm(PdmError),
    Cache(CacheError),
    WorkspaceExists,
    WorkspaceNotFound,
    InvalidMetadata,
    WorkspacePathMustBeAbsolute,
    InvalidWorkspacePath,
    UnsafeWorkspacePath {
        path: String,
    },
    CacheWorkspaceOverlap,
    NoActiveLockGroup,
    ActiveLockGroup,
    LockExpired {
        expires_at: String,
    },
    /// The server does not have the lock of this folder any more.
    LockLost,
    ReadOnlyPath {
        path: String,
    },
    NoChanges,
    LockNotFound {
        lock_id: i64,
    },
    InvalidTransferRequest,
    InvalidIdempotencyKey,
    InvalidMessage,
    UploadTargetMismatch,
    /// A new download URL is for other content than the checkout.
    DownloadTargetMismatch {
        path: String,
    },
    LocalFileChanged {
        path: String,
    },
    /// The server refused the upload because of the size of this file.
    FileTooLarge {
        path: String,
        size_bytes: i64,
        error: Box<PdmError>,
    },
    /// The checkout stopped after it had moved files of the person.
    CheckoutStopped {
        error: Box<WorkspaceError>,
        kept_files: Vec<KeptFile>,
    },
    Io {
        operation: &'static str,
        kind: std::io::ErrorKind,
    },
}

impl WorkspaceError {
    /// See [`PdmError::limit_details`].
    #[must_use]
    pub fn limit_details(&self) -> Option<serde_json::Value> {
        match self {
            Self::Pdm(error) => error.limit_details(),
            Self::FileTooLarge {
                path,
                size_bytes,
                error,
            } => {
                let mut details = error
                    .limit_details()
                    .unwrap_or_else(|| serde_json::json!({}));
                details["path"] = path.as_str().into();
                details["size_bytes"] = (*size_bytes).into();
                Some(details)
            }
            _ => None,
        }
    }

    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::Pdm(error) => error.code(),
            Self::Cache(error) => error.code(),
            Self::WorkspaceExists => "workspace_exists",
            Self::WorkspaceNotFound => "workspace_not_found",
            Self::InvalidMetadata => "invalid_workspace_metadata",
            Self::WorkspacePathMustBeAbsolute => "workspace_path_must_be_absolute",
            Self::InvalidWorkspacePath => "invalid_workspace_path",
            Self::UnsafeWorkspacePath { .. } => "unsafe_workspace_path",
            Self::CacheWorkspaceOverlap => "cache_workspace_overlap",
            Self::NoActiveLockGroup => "lock_group_required",
            Self::ActiveLockGroup => "active_lock_group",
            Self::LockExpired { .. } => "lock_expired",
            Self::LockLost => "lock_lost",
            Self::ReadOnlyPath { .. } => "read_only_path",
            Self::NoChanges => "no_changes",
            Self::LockNotFound { .. } => "lock_not_found",
            Self::InvalidTransferRequest => "invalid_request",
            Self::InvalidIdempotencyKey => "invalid_idempotency_key",
            Self::FileTooLarge { .. } => "file_too_large",
            Self::InvalidMessage => "invalid_message",
            Self::UploadTargetMismatch => "upload_target_mismatch",
            Self::DownloadTargetMismatch { .. } => "download_target_mismatch",
            Self::LocalFileChanged { .. } => "local_file_changed",
            Self::CheckoutStopped { error, .. } => error.code(),
            Self::Io { .. } => "workspace_io_failed",
        }
    }
}

impl fmt::Display for WorkspaceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Pdm(error) => write!(f, "{error}"),
            Self::Cache(error) => write!(f, "{error}"),
            Self::WorkspaceExists => {
                f.write_str("workspace metadata already exists at this folder")
            }
            Self::WorkspaceNotFound => f.write_str("workspace metadata was not found"),
            Self::InvalidMetadata => f.write_str("what Studio saved in this folder is damaged"),
            Self::WorkspacePathMustBeAbsolute => {
                f.write_str("workspace folder must be an absolute path")
            }
            Self::InvalidWorkspacePath => f.write_str("workspace folder path is invalid"),
            Self::UnsafeWorkspacePath { path } => write!(f, "unsafe workspace path: {path}"),
            Self::CacheWorkspaceOverlap => {
                f.write_str("workspace folder and cache folder must not overlap")
            }
            Self::NoActiveLockGroup => f.write_str("workspace has no active lock group"),
            Self::ActiveLockGroup => f.write_str("this repository is still checked out here"),
            Self::LockExpired { expires_at } => {
                write!(f, "workspace lock lease expired at {expires_at}")
            }
            Self::LockLost => f.write_str(
                "Your lock is gone: it ran out or was removed. Your changes are still here. \
                 Check out to go on.",
            ),
            Self::ReadOnlyPath { path } => {
                write!(
                    f,
                    "workspace path is read-only and cannot be checked in: {path}"
                )
            }
            Self::NoChanges => f.write_str("workspace has no local changes to check in"),
            Self::LockNotFound { lock_id } => write!(f, "workspace lock was not found: {lock_id}"),
            Self::InvalidTransferRequest => {
                f.write_str("exactly one of user_id or username is required for lock transfer")
            }
            Self::InvalidIdempotencyKey => f.write_str("idempotency key is invalid"),
            Self::FileTooLarge { path, .. } => {
                write!(f, "{path} is too large for this repository")
            }
            Self::InvalidMessage => {
                f.write_str("check-in message is invalid or exceeds 4096 characters")
            }
            Self::UploadTargetMismatch => {
                f.write_str("upload target does not match the local object")
            }
            Self::DownloadTargetMismatch { path } => {
                write!(f, "the new download target of {path} is for other content")
            }
            Self::LocalFileChanged { path } => {
                write!(
                    f,
                    "{path} changed during the check-in. Nothing was checked in. Try again."
                )
            }
            Self::CheckoutStopped { error, kept_files } => {
                let error = error.to_string();
                write!(
                    f,
                    "{}. The checkout is not finished. Files you changed were kept:",
                    error.trim_end_matches('.')
                )?;
                for (index, file) in kept_files.iter().enumerate() {
                    let separator = if index == 0 { "" } else { "," };
                    write!(f, "{separator} {}", file.location.display())?;
                }
                Ok(())
            }
            Self::Io { kind, .. } => {
                write!(
                    f,
                    "a file in the work folder could not be read or written: {kind}"
                )
            }
        }
    }
}

impl std::error::Error for WorkspaceError {}

impl From<PdmError> for WorkspaceError {
    fn from(value: PdmError) -> Self {
        Self::Pdm(value)
    }
}

impl From<CacheError> for WorkspaceError {
    fn from(value: CacheError) -> Self {
        Self::Cache(value)
    }
}

/// The server sees only the content of an upload, so name the file here.
fn too_large_or(error: PdmError, change: &WorkspaceChange) -> WorkspaceError {
    if error.code() == "file_too_large" {
        WorkspaceError::FileTooLarge {
            path: change.path.clone(),
            size_bytes: change.size_bytes,
            error: Box::new(error),
        }
    } else {
        error.into()
    }
}

fn io_error(operation: &'static str, error: std::io::Error) -> WorkspaceError {
    WorkspaceError::Io {
        operation,
        kind: error.kind(),
    }
}

/// Non-secret display labels persisted alongside repository identity.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceLabels {
    pub project_slug: Option<String>,
    pub repo_slug: Option<String>,
}

/// One working-tree file tracked from the latest checkout/append base.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceFileRecord {
    pub path: String,
    pub sha256: String,
    pub size_bytes: i64,
    #[serde(default)]
    pub base_commit_sha: String,
    #[serde(default)]
    pub locked: bool,
    #[serde(default)]
    pub writable: bool,
    #[serde(default)]
    pub lock_id: Option<i64>,
    #[serde(default)]
    pub lock_group_id: String,
}

/// Pending check-in identity kept locally so retries reuse the same
/// idempotency key for an unchanged base/changes fingerprint.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PendingCheckin {
    pub idempotency_key: String,
    pub base_commit_sha: String,
    pub branch: String,
    pub fingerprint: String,
}

/// Local workspace metadata persisted atomically without presigned URLs,
/// tokens, or other secrets.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceMetadata {
    pub version: u32,
    pub project_id: i64,
    pub repo_id: i64,
    #[serde(default)]
    pub project_slug: Option<String>,
    #[serde(default)]
    pub repo_slug: Option<String>,
    pub branch: String,
    pub base_commit_sha: String,
    pub lock_scope: String,
    #[serde(default)]
    pub lock_group_id: String,
    #[serde(default)]
    pub partial: bool,
    #[serde(default)]
    pub files_layout: String,
    #[serde(default)]
    pub lock_expires_at: Option<String>,
    /// The server dropped the lock: nobody gave it back here.
    #[serde(default)]
    pub lock_lost: bool,
    #[serde(default)]
    pub conflicts: Vec<LockConflict>,
    #[serde(default)]
    pub excluded_paths: Vec<String>,
    #[serde(default)]
    pub files: Vec<WorkspaceFileRecord>,
    #[serde(default)]
    pub pending_checkin: Option<PendingCheckin>,
}

/// Local change detected against workspace metadata.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceChange {
    /// `add`, `modify`, or `delete`.
    pub action: String,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    #[serde(default)]
    pub size_bytes: i64,
    #[serde(default)]
    pub writable: bool,
}

/// Local lease view derived from metadata + current time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceLockState {
    pub has_lock_group: bool,
    pub lock_group_id: String,
    pub expires_at: Option<String>,
    pub expired: bool,
}

/// Checkout/append materialization outcome per file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MaterializeStatus {
    Materialized,
    AlreadyMaterialized,
    PreservedModified,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceMaterializedFile {
    pub path: String,
    pub sha256: String,
    pub size_bytes: i64,
    pub locked: bool,
    pub writable: bool,
    pub lock_id: Option<i64>,
    pub status: MaterializeStatus,
    pub cache_hit: bool,
    pub repaired_corrupt: bool,
    pub bytes_downloaded: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspaceCheckoutOutcome {
    pub metadata: WorkspaceMetadata,
    pub files: Vec<WorkspaceMaterializedFile>,
    /// Existing local files that differed from PDM content and were preserved.
    pub local_conflicts: Vec<String>,
    /// Files changed here that were moved out of the repository folder.
    pub kept_files: Vec<KeptFile>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WorkspaceCheckinOptions {
    pub idempotency_key: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspaceCheckinOutcome {
    pub metadata: WorkspaceMetadata,
    pub result: crate::pdm::model::CheckinResult,
    pub uploaded_objects: u64,
    pub skipped_present_objects: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspaceHeartbeatOutcome {
    pub metadata: WorkspaceMetadata,
    pub result: LockHeartbeatResult,
}

#[derive(Debug, Clone, PartialEq)]
pub struct WorkspaceTransferOutcome {
    pub metadata: WorkspaceMetadata,
    pub lock: FileLock,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspaceReleaseOutcome {
    pub metadata: WorkspaceMetadata,
    pub result: LockReleaseResult,
}

/// Local working folder handle. Working files are under `files/`.
#[derive(Debug, Clone)]
pub struct Workspace {
    root: PathBuf,
    metadata: WorkspaceMetadata,
}

impl Workspace {
    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    #[must_use]
    pub fn files_root(&self) -> PathBuf {
        if self.metadata.files_layout == LAYOUT_ROOT {
            self.root.clone()
        } else {
            self.root.join(FILES_DIR)
        }
    }

    #[must_use]
    pub fn metadata(&self) -> &WorkspaceMetadata {
        &self.metadata
    }

    #[must_use]
    pub fn metadata_path(root: &Path) -> PathBuf {
        root.join(METADATA_FILE)
    }

    #[must_use]
    pub fn metadata_exists(root: &Path) -> bool {
        Self::metadata_path(root).is_file()
    }

    /// Validate and load an existing workspace.
    pub fn load(root: impl AsRef<Path>) -> Result<Self, WorkspaceError> {
        let root = validate_root(root.as_ref())?;
        let metadata_path = Self::metadata_path(&root);
        let data = match fs::read(&metadata_path) {
            Ok(data) => data,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Err(WorkspaceError::WorkspaceNotFound)
            }
            Err(error) => return Err(io_error("read metadata", error)),
        };
        let metadata: WorkspaceMetadata =
            serde_json::from_slice(&data).map_err(|_| WorkspaceError::InvalidMetadata)?;
        validate_metadata(&metadata)?;
        Ok(Self { root, metadata })
    }

    /// Initialize a fresh workspace, refusing to overwrite existing metadata.
    pub fn initialize(
        root: impl AsRef<Path>,
        metadata: WorkspaceMetadata,
    ) -> Result<Self, WorkspaceError> {
        let root = validate_root(root.as_ref())?;
        let metadata_path = Self::metadata_path(&root);
        if metadata_path.exists() {
            return Err(WorkspaceError::WorkspaceExists);
        }
        if metadata.files_layout == LAYOUT_ROOT {
            fs::create_dir_all(&root).map_err(|error| io_error("create workspace", error))?;
        } else {
            fs::create_dir_all(root.join(FILES_DIR))
                .map_err(|error| io_error("create workspace", error))?;
        }
        save_metadata(&root, &metadata)?;
        Ok(Self { root, metadata })
    }

    /// Replace metadata atomically after validation/normalization.
    pub fn update_metadata(&mut self, metadata: WorkspaceMetadata) -> Result<(), WorkspaceError> {
        save_metadata(&self.root, &metadata)?;
        self.metadata = normalize_metadata(metadata);
        Ok(())
    }

    /// Safe local path for a repository path under `<root>/files`.
    pub fn path_for(&self, repo_path: &str) -> Result<PathBuf, WorkspaceError> {
        validate_repo_path(repo_path)?;
        let mut path = self.files_root();
        for component in repo_path.split('/') {
            path.push(component);
        }
        Ok(path)
    }

    /// Detect local added/modified/deleted changes deterministically.
    pub fn detect_changes(&self) -> Result<Vec<WorkspaceChange>, WorkspaceError> {
        self.changes_against(&scan_working_files(&self.files_root())?)
    }

    /// Same as [`Self::detect_changes`], but only files that changed since they
    /// were remembered are read. For showing changes only: a check-in never
    /// uses remembered values.
    pub fn detect_changes_remembered(
        &self,
        memory: &WorkingFileMemory,
    ) -> Result<Vec<WorkspaceChange>, WorkspaceError> {
        let files_root = self.files_root();
        let folder = memory.folder(&files_root);
        // Held during the whole check: a second one for the same folder waits
        // and then finds everything remembered.
        let mut folder = folder.lock().unwrap_or_else(PoisonError::into_inner);
        self.changes_against(&folder.scan(&files_root, &SystemTime::now, &hash_file)?)
    }

    fn changes_against(
        &self,
        local: &BTreeMap<String, ScannedFile>,
    ) -> Result<Vec<WorkspaceChange>, WorkspaceError> {
        let mut changes = Vec::new();
        let mut remaining: BTreeMap<&String, &ScannedFile> = local.iter().collect();
        let mut records = self.metadata.files.clone();
        records.sort_by(|left, right| left.path.cmp(&right.path));
        for record in &records {
            validate_repo_path(&record.path)?;
            match remaining.remove(&record.path) {
                Some(file)
                    if file.sha256 == record.sha256 && file.size_bytes == record.size_bytes => {}
                Some(file) => changes.push(WorkspaceChange {
                    action: "modify".to_string(),
                    path: record.path.clone(),
                    sha256: Some(file.sha256.clone()),
                    size_bytes: file.size_bytes,
                    writable: record.writable,
                }),
                None => changes.push(WorkspaceChange {
                    action: "delete".to_string(),
                    path: record.path.clone(),
                    sha256: None,
                    size_bytes: 0,
                    writable: record.writable,
                }),
            }
        }
        for (path, file) in remaining {
            changes.push(WorkspaceChange {
                action: "add".to_string(),
                path: path.clone(),
                sha256: Some(file.sha256.clone()),
                size_bytes: file.size_bytes,
                writable: true,
            });
        }
        changes.sort_by(|left, right| left.path.cmp(&right.path));
        Ok(changes)
    }

    /// Take over a lock expiry that a heartbeat stored since this workspace was
    /// loaded. Heartbeats go on during a long upload.
    fn refresh_lock_expiry(&mut self) -> Result<(), WorkspaceError> {
        self.metadata.lock_expires_at = Self::load(&self.root)?.metadata.lock_expires_at;
        Ok(())
    }

    /// The folder has no lock any more. The files become read-only; the record
    /// keeps their versions.
    fn drop_lock(&mut self, lost: bool) -> Result<(), WorkspaceError> {
        let mut metadata = self.metadata.clone();
        metadata.lock_group_id.clear();
        metadata.lock_expires_at = None;
        metadata.lock_lost = lost;
        for file in &mut metadata.files {
            file.locked = false;
            file.writable = false;
            file.lock_id = None;
            file.lock_group_id.clear();
        }
        self.update_metadata(metadata)?;
        forget_progress(&self.root);
        set_tree_read_only(self)
    }

    /// Local lock lease status (expiry parsed as RFC3339).
    pub fn lock_state(&self) -> Result<WorkspaceLockState, WorkspaceError> {
        self.lock_state_at(OffsetDateTime::now_utc())
    }

    pub fn lock_state_at(&self, now: OffsetDateTime) -> Result<WorkspaceLockState, WorkspaceError> {
        let has_lock_group = !self.metadata.lock_group_id.trim().is_empty();
        let expired = match &self.metadata.lock_expires_at {
            Some(value) => parse_rfc3339(value)? <= now,
            None => false,
        };
        Ok(WorkspaceLockState {
            has_lock_group,
            lock_group_id: self.metadata.lock_group_id.clone(),
            expires_at: self.metadata.lock_expires_at.clone(),
            expired,
        })
    }

    /// Remove safe local metadata once no active lock group remains; working
    /// files are preserved.
    pub fn cleanup_metadata(root: impl AsRef<Path>) -> Result<bool, WorkspaceError> {
        let root = validate_root(root.as_ref())?;
        let metadata_path = Self::metadata_path(&root);
        if !metadata_path.exists() {
            return Ok(false);
        }
        let workspace = Self::load(&root)?;
        if !workspace.metadata.lock_group_id.trim().is_empty() {
            return Err(WorkspaceError::ActiveLockGroup);
        }
        fs::remove_file(&metadata_path).map_err(|error| io_error("remove metadata", error))?;
        remove_stale_metadata_temps(&root);
        Ok(true)
    }
}

/// Service coordinating PDM read/write contracts, cache, and local workspaces.
#[derive(Clone, Debug)]
pub struct WorkspaceService {
    client: PdmClient,
    cache: ContentCache,
}

impl WorkspaceService {
    #[must_use]
    pub fn new(client: PdmClient, cache: ContentCache) -> Self {
        Self { client, cache }
    }

    #[must_use]
    pub fn client(&self) -> &PdmClient {
        &self.client
    }

    #[must_use]
    pub fn cache(&self) -> &ContentCache {
        &self.cache
    }

    /// Checkout files/dependencies, persist metadata, and materialize files
    /// from the local cache. Existing modified local files are preserved.
    pub async fn checkout(
        &self,
        root: impl AsRef<Path>,
        repo_id: i64,
        request: CheckoutRequest,
        labels: WorkspaceLabels,
    ) -> Result<WorkspaceCheckoutOutcome, WorkspaceError> {
        let root = validate_root(root.as_ref())?;
        ensure_cache_separation(&root, self.cache.root())?;
        if Workspace::metadata_exists(&root) {
            return Err(WorkspaceError::WorkspaceExists);
        }
        let result = self.client.checkout(repo_id, &request).await?;
        let metadata = normalize_metadata(metadata_from_checkout_result(
            &result,
            labels,
            None,
            LAYOUT_FILES_DIR,
        ));
        Workspace::initialize(&root, metadata.clone())?;
        let workspace = Workspace::load(&root)?;
        let mut local_conflicts = Vec::new();
        let mut files = Vec::new();
        for checkout_file in sorted_checkout_files(&result.files) {
            files.push(
                self.materialize_checkout_file(&workspace, checkout_file, &mut local_conflicts)
                    .await?,
            );
        }
        Ok(WorkspaceCheckoutOutcome {
            metadata,
            files,
            local_conflicts,
            kept_files: Vec::new(),
        })
    }

    /// Extend the active lock group using PDM's server-side dependency
    /// resolution and materialize any newly included files.
    pub async fn append(
        &self,
        root: impl AsRef<Path>,
        paths: Option<Vec<String>>,
        partial: Option<bool>,
    ) -> Result<WorkspaceCheckoutOutcome, WorkspaceError> {
        let mut workspace = Workspace::load(root.as_ref())?;
        ensure_cache_separation(workspace.root(), self.cache.root())?;
        let group_id = workspace.metadata.lock_group_id.trim().to_string();
        if group_id.is_empty() {
            return Err(WorkspaceError::NoActiveLockGroup);
        }
        let request = CheckoutAppendRequest {
            lock_group_id: group_id,
            branch: Some(workspace.metadata.branch.clone()),
            paths,
            partial,
        };
        let result = self
            .client
            .checkout_append(workspace.metadata.repo_id, &request)
            .await?;
        let labels = WorkspaceLabels {
            project_slug: workspace.metadata.project_slug.clone(),
            repo_slug: workspace.metadata.repo_slug.clone(),
        };
        let layout = if workspace.metadata.files_layout == LAYOUT_ROOT {
            LAYOUT_ROOT
        } else {
            LAYOUT_FILES_DIR
        };
        let mut metadata = metadata_from_checkout_result(&result, labels, None, layout);
        metadata.pending_checkin = None;
        metadata.lock_expires_at = None;
        let metadata = normalize_metadata(metadata);
        workspace.update_metadata(metadata.clone())?;
        let mut local_conflicts = Vec::new();
        let mut files = Vec::new();
        for checkout_file in sorted_checkout_files(&result.files) {
            files.push(
                self.materialize_checkout_file(&workspace, checkout_file, &mut local_conflicts)
                    .await?,
            );
        }
        Ok(WorkspaceCheckoutOutcome {
            metadata,
            files,
            local_conflicts,
            kept_files: Vec::new(),
        })
    }

    /// Detect local edits, upload changed/new objects through presigned upload
    /// targets, check in with base commit + idempotency key, and update metadata.
    pub async fn check_in(
        &self,
        root: impl AsRef<Path>,
        options: WorkspaceCheckinOptions,
    ) -> Result<WorkspaceCheckinOutcome, WorkspaceError> {
        let mut workspace = Workspace::load(root.as_ref())?;
        ensure_cache_separation(workspace.root(), self.cache.root())?;
        let lock_state = workspace.lock_state()?;
        if lock_state.expired {
            if self.lock_is_gone(&workspace).await {
                return Err(self.note_lost_lock(&mut workspace)?);
            }
            return Err(WorkspaceError::LockExpired {
                expires_at: workspace
                    .metadata
                    .lock_expires_at
                    .clone()
                    .unwrap_or_default(),
            });
        }
        let files_root = workspace.files_root();
        let local = run_blocking(move || scan_working_files(&files_root)).await?;
        let changes = workspace.changes_against(&local)?;
        if let Some(read_only) = changes.iter().find(|change| !change.writable) {
            return Err(WorkspaceError::ReadOnlyPath {
                path: read_only.path.clone(),
            });
        }
        if changes.is_empty() {
            return Err(WorkspaceError::NoChanges);
        }
        let branch = workspace.metadata.branch.clone();
        let base_commit_sha = workspace.metadata.base_commit_sha.clone();
        let message = options
            .message
            .as_deref()
            .map(normalize_checkin_message)
            .transpose()?
            .flatten();
        let fingerprint = checkin_fingerprint(&base_commit_sha, &changes, message.as_deref());
        let mut pending_key_used = false;
        let mut idempotency_key = match options.idempotency_key {
            Some(key) => {
                validate_idempotency_key(&key)?;
                key
            }
            None => match &workspace.metadata.pending_checkin {
                Some(pending) if pending.fingerprint == fingerprint => {
                    pending_key_used = true;
                    pending.idempotency_key.clone()
                }
                _ => generate_idempotency_key(),
            },
        };
        let mut pending_metadata = workspace.metadata.clone();
        pending_metadata.pending_checkin = Some(PendingCheckin {
            idempotency_key: idempotency_key.clone(),
            base_commit_sha: base_commit_sha.clone(),
            branch: branch.clone(),
            fingerprint: fingerprint.clone(),
        });
        workspace.update_metadata(pending_metadata.clone())?;

        let mut uploaded_objects = 0u64;
        let mut skipped_present_objects = 0u64;
        let mut checkin_changes = Vec::with_capacity(changes.len());
        for change in &changes {
            let sha256 = match change.action.as_str() {
                "delete" => None,
                _ => {
                    let path = workspace.path_for(&change.path)?;
                    let Some(sha256) = change.sha256.clone() else {
                        return Err(WorkspaceError::InvalidMetadata);
                    };
                    ensure_unchanged(&workspace, &local, change)?;
                    let target = self
                        .client
                        .create_object_upload_target(
                            workspace.metadata.repo_id,
                            &ObjectUploadTargetRequest {
                                sha256: sha256.clone(),
                                size_bytes: change.size_bytes,
                            },
                        )
                        .await
                        .map_err(|error| too_large_or(error, change))?;
                    if target.sha256 != sha256 || target.size_bytes != change.size_bytes {
                        return Err(WorkspaceError::UploadTargetMismatch);
                    }
                    if target.already_present {
                        skipped_present_objects += 1;
                    } else {
                        self.client
                            .presigned_put_file(
                                &target.upload_url,
                                &path,
                                &sha256,
                                change.size_bytes.max(0) as u64,
                                Some("application/octet-stream"),
                            )
                            .await
                            .map_err(|error| match error {
                                FileUploadError::Transfer(error) => WorkspaceError::Pdm(error),
                                FileUploadError::Changed => WorkspaceError::LocalFileChanged {
                                    path: change.path.clone(),
                                },
                                FileUploadError::Read(kind) => WorkspaceError::Io {
                                    operation: "read local file",
                                    kind,
                                },
                            })?;
                        uploaded_objects += 1;
                    }
                    Some(sha256)
                }
            };
            checkin_changes.push(CheckinChange {
                path: change.path.clone(),
                action: change.action.clone(),
                sha256,
            });
        }
        // A file may also change after its own upload, while others still move.
        for change in changes.iter().filter(|change| change.sha256.is_some()) {
            ensure_unchanged(&workspace, &local, change)?;
        }
        let build_request = |key: &str| CheckinRequest {
            branch: Some(branch.clone()),
            base_commit_sha: base_commit_sha.clone(),
            idempotency_key: key.to_string(),
            changes: checkin_changes.clone(),
            request_hash: None,
            message: message.clone(),
        };
        let first_answer = self
            .client
            .checkin(workspace.metadata.repo_id, &build_request(&idempotency_key))
            .await;
        let answer = match first_answer {
            Err(error) if pending_key_used && error.code() == "idempotency_conflict" => {
                // PDM marks an interrupted attempt as failed and rejects reusing
                // that key. Rotate automatically and persist the replacement key
                // so a further drop still recovers without asking the user.
                idempotency_key = generate_idempotency_key();
                if let Some(pending) = pending_metadata.pending_checkin.as_mut() {
                    pending.idempotency_key = idempotency_key.clone();
                }
                workspace.refresh_lock_expiry()?;
                pending_metadata.lock_expires_at = workspace.metadata.lock_expires_at.clone();
                workspace.update_metadata(pending_metadata)?;
                self.client
                    .checkin(workspace.metadata.repo_id, &build_request(&idempotency_key))
                    .await
            }
            answer => answer,
        };
        let result = match answer {
            Ok(result) => result,
            // A lock of single files can be there and not cover a new file.
            Err(error)
                if error.code() == "lock_not_held"
                    && (workspace.metadata.lock_scope == "repo"
                        || self.lock_is_gone(&workspace).await) =>
            {
                return Err(self.note_lost_lock(&mut workspace)?);
            }
            Err(error) => return Err(error.into()),
        };
        workspace.refresh_lock_expiry()?;
        let mut metadata = workspace.metadata.clone();
        metadata.base_commit_sha = result.commit_sha.clone();
        metadata.pending_checkin = None;
        for change in &changes {
            match change.action.as_str() {
                "delete" => metadata.files.retain(|file| file.path != change.path),
                _ => {
                    let sha256 = change
                        .sha256
                        .clone()
                        .ok_or(WorkspaceError::InvalidMetadata)?;
                    if let Some(existing) = metadata
                        .files
                        .iter_mut()
                        .find(|file| file.path == change.path)
                    {
                        existing.sha256 = sha256;
                        existing.size_bytes = change.size_bytes;
                        existing.base_commit_sha = result.commit_sha.clone();
                    } else {
                        let has_lock_group = !metadata.lock_group_id.trim().is_empty();
                        metadata.files.push(WorkspaceFileRecord {
                            path: change.path.clone(),
                            sha256,
                            size_bytes: change.size_bytes,
                            base_commit_sha: result.commit_sha.clone(),
                            locked: has_lock_group,
                            writable: has_lock_group,
                            lock_id: None,
                            lock_group_id: metadata.lock_group_id.clone(),
                        });
                    }
                }
            }
        }
        let repo_scope = metadata.lock_scope == "repo";
        if repo_scope {
            metadata.lock_group_id.clear();
            metadata.lock_expires_at = None;
            for file in &mut metadata.files {
                file.locked = false;
                file.writable = false;
                file.lock_id = None;
                file.lock_group_id.clear();
            }
        }
        let metadata = normalize_metadata(metadata);
        workspace.update_metadata(metadata.clone())?;
        if repo_scope {
            forget_progress(workspace.root());
            set_tree_read_only(&workspace)?;
        }
        Ok(WorkspaceCheckinOutcome {
            metadata,
            result,
            uploaded_objects,
            skipped_present_objects,
        })
    }

    /// Extend active lock leases and persist the new expiry.
    pub async fn heartbeat(
        &self,
        root: impl AsRef<Path>,
    ) -> Result<WorkspaceHeartbeatOutcome, WorkspaceError> {
        let mut workspace = Workspace::load(root.as_ref())?;
        ensure_cache_separation(workspace.root(), self.cache.root())?;
        let group_id = workspace.metadata.lock_group_id.trim().to_string();
        if group_id.is_empty() {
            return Err(WorkspaceError::NoActiveLockGroup);
        }
        let answer = self
            .client
            .heartbeat_locks(
                workspace.metadata.repo_id,
                &LockHeartbeatRequest {
                    lock_group_id: Some(group_id),
                },
            )
            .await;
        // PDM answers without an error when the lock has run out but is not
        // cleaned up yet. Then it has extended nothing.
        let may_be_gone = match &answer {
            Ok(result) => result.extended_paths.is_empty(),
            Err(error) => error.code() == "not_found",
        };
        if may_be_gone && self.lock_is_gone(&workspace).await {
            return Err(self.note_lost_lock(&mut workspace)?);
        }
        let result = answer?;
        let mut metadata = workspace.metadata.clone();
        metadata.lock_expires_at = result.expires_at.clone();
        let metadata = normalize_metadata(metadata);
        workspace.update_metadata(metadata.clone())?;
        Ok(WorkspaceHeartbeatOutcome { metadata, result })
    }

    /// Transfer one locked file to another user and mark it non-writable locally.
    pub async fn transfer_lock(
        &self,
        root: impl AsRef<Path>,
        lock_id: i64,
        user_id: Option<i64>,
        username: Option<String>,
    ) -> Result<WorkspaceTransferOutcome, WorkspaceError> {
        let mut workspace = Workspace::load(root.as_ref())?;
        ensure_cache_separation(workspace.root(), self.cache.root())?;
        if user_id.is_some() == username.is_some() {
            return Err(WorkspaceError::InvalidTransferRequest);
        }
        let has_lock = workspace
            .metadata
            .files
            .iter()
            .any(|file| file.lock_id == Some(lock_id));
        if !has_lock {
            return Err(WorkspaceError::LockNotFound { lock_id });
        }
        let lock = self
            .client
            .transfer_lock(
                workspace.metadata.repo_id,
                lock_id,
                &LockTransferRequest { user_id, username },
            )
            .await?;
        let mut metadata = workspace.metadata.clone();
        if let Some(file) = metadata
            .files
            .iter_mut()
            .find(|file| file.lock_id == Some(lock_id))
        {
            file.locked = false;
            file.writable = false;
            file.lock_id = None;
            file.lock_group_id.clear();
        }
        workspace.update_metadata(metadata.clone())?;
        Ok(WorkspaceTransferOutcome { metadata, lock })
    }

    /// Whether the server still has the repository but not this lock. The code
    /// `not_found` alone can also mean the repository, so the list of locks
    /// decides. Without an answer the lock counts as held.
    async fn lock_is_gone(&self, workspace: &Workspace) -> bool {
        let group_id = workspace.metadata.lock_group_id.trim();
        match self
            .client
            .list_repository_locks(workspace.metadata.repo_id)
            .await
        {
            Ok(answer) => {
                !group_id.is_empty()
                    && !answer
                        .locks
                        .iter()
                        .any(|lock| lock.lock_group_id == group_id)
            }
            Err(_) => false,
        }
    }

    /// Take the lost lock out of the record, and give the error that says so.
    fn note_lost_lock(&self, workspace: &mut Workspace) -> Result<WorkspaceError, WorkspaceError> {
        // A check-in or a release may have finished in the meantime. Its record
        // is newer and stays.
        let mut current = Workspace::load(workspace.root())?;
        if current.metadata.lock_group_id == workspace.metadata.lock_group_id {
            current.drop_lock(true)?;
        }
        *workspace = current;
        Ok(WorkspaceError::LockLost)
    }

    /// Release the workspace lock group and mark local files read-only. A lock
    /// that the server does not have any more counts as released.
    pub async fn release_locks(
        &self,
        root: impl AsRef<Path>,
    ) -> Result<WorkspaceReleaseOutcome, WorkspaceError> {
        let mut workspace = Workspace::load(root.as_ref())?;
        ensure_cache_separation(workspace.root(), self.cache.root())?;
        let group_id = workspace.metadata.lock_group_id.trim().to_string();
        if group_id.is_empty() {
            return Err(WorkspaceError::NoActiveLockGroup);
        }
        let result = match self
            .client
            .release_lock_group(workspace.metadata.repo_id, &group_id)
            .await
        {
            Ok(result) => {
                workspace.drop_lock(false)?;
                result
            }
            Err(error) if error.code() == "not_found" && self.lock_is_gone(&workspace).await => {
                self.note_lost_lock(&mut workspace)?;
                LockReleaseResult {
                    repo_id: workspace.metadata.repo_id,
                    lock_group_id: group_id,
                    released_paths: Vec::new(),
                }
            }
            Err(error) => return Err(error.into()),
        };
        Ok(WorkspaceReleaseOutcome {
            metadata: workspace.metadata,
            result,
        })
    }

    async fn materialize_checkout_file(
        &self,
        workspace: &Workspace,
        file: &CheckoutFile,
        local_conflicts: &mut Vec<String>,
    ) -> Result<WorkspaceMaterializedFile, WorkspaceError> {
        validate_repo_path(&file.path)?;
        let target = workspace.path_for(&file.path)?;
        let expected_sha = file.sha256.clone();
        let expected_size = file.size_bytes.max(0) as u64;
        let base = WorkspaceMaterializedFile {
            path: file.path.clone(),
            sha256: expected_sha.clone(),
            size_bytes: file.size_bytes,
            locked: file.locked,
            writable: file.writable,
            lock_id: file.lock_id,
            status: MaterializeStatus::Materialized,
            cache_hit: false,
            repaired_corrupt: false,
            bytes_downloaded: 0,
        };
        if let Some(metadata) = symlink_metadata_optional(&target)? {
            if !metadata.file_type().is_file() || metadata.file_type().is_symlink() {
                return Err(WorkspaceError::UnsafeWorkspacePath {
                    path: file.path.clone(),
                });
            }
            let local_file = target.clone();
            let (local_sha, local_size) = run_blocking(move || hash_file(&local_file)).await?;
            if local_sha == expected_sha && local_size as u64 == expected_size {
                set_file_writable(&target, file.writable)?;
                return Ok(WorkspaceMaterializedFile {
                    status: MaterializeStatus::AlreadyMaterialized,
                    ..base
                });
            }
            local_conflicts.push(file.path.clone());
            set_file_writable(&target, file.writable)?;
            return Ok(WorkspaceMaterializedFile {
                status: MaterializeStatus::PreservedModified,
                ..base
            });
        }
        let download = self
            .download_checkout_file(&workspace.metadata, file)
            .await?;
        let files_root = workspace.files_root();
        let copy_target = target.clone();
        let repo_path = file.path.clone();
        let cache_file = download.entry.path.clone();
        run_blocking(move || {
            copy_cache_to_workspace(
                &files_root,
                &copy_target,
                &repo_path,
                &cache_file,
                &expected_sha,
                expected_size,
            )
        })
        .await?;
        set_file_writable(&target, file.writable)?;
        Ok(WorkspaceMaterializedFile {
            status: MaterializeStatus::Materialized,
            cache_hit: download.hit,
            repaired_corrupt: download.repaired_corrupt,
            bytes_downloaded: download.bytes_downloaded,
            ..base
        })
    }

    /// Load a file into the cache. A checkout gets all its URLs at the start, so
    /// the last ones may be too old when their turn comes: when storage refuses
    /// one, ask once for a new URL of the same path and commit.
    async fn download_checkout_file(
        &self,
        metadata: &WorkspaceMetadata,
        file: &CheckoutFile,
    ) -> Result<CacheDownloadOutcome, WorkspaceError> {
        let size = file.size_bytes.max(0) as u64;
        let refused = match self
            .cache
            .ensure_downloaded(&self.client, &file.sha256, Some(size), &file.download_url)
            .await
        {
            Err(CacheError::Download(error)) if error.status() == Some(403) => error,
            result => return Ok(result?),
        };
        let commit = [&file.base_commit_sha, &metadata.base_commit_sha]
            .into_iter()
            .find(|commit| !commit.is_empty())
            .ok_or(CacheError::Download(refused))?;
        let query = RepoFileQuery {
            branch: None,
            commit: Some(commit.clone()),
        };
        let target = self
            .client
            .get_repository_file_download_target(metadata.repo_id, &file.path, &query)
            .await?;
        if target.sha256 != file.sha256 || target.size_bytes != file.size_bytes {
            return Err(WorkspaceError::DownloadTargetMismatch {
                path: file.path.clone(),
            });
        }
        Ok(self
            .cache
            .ensure_downloaded(&self.client, &file.sha256, Some(size), &target.download_url)
            .await?)
    }
}

fn validate_root(root: &Path) -> Result<PathBuf, WorkspaceError> {
    if root.as_os_str().is_empty() {
        return Err(WorkspaceError::InvalidWorkspacePath);
    }
    let raw = root.to_string_lossy();
    if raw.contains('\0') {
        return Err(WorkspaceError::InvalidWorkspacePath);
    }
    if !root.is_absolute() {
        return Err(WorkspaceError::WorkspacePathMustBeAbsolute);
    }
    for component in root.components() {
        if matches!(component, Component::CurDir | Component::ParentDir) {
            return Err(WorkspaceError::InvalidWorkspacePath);
        }
    }
    if let Some(metadata) = symlink_metadata_optional(root)? {
        if !metadata.is_dir() || metadata.file_type().is_symlink() {
            return Err(WorkspaceError::UnsafeWorkspacePath {
                path: root.to_string_lossy().to_string(),
            });
        }
    }
    Ok(root.to_path_buf())
}

fn validate_repo_path(path: &str) -> Result<(), WorkspaceError> {
    let trimmed = path.trim();
    if trimmed.is_empty()
        || trimmed != path
        || trimmed.starts_with('/')
        || trimmed.ends_with('/')
        || trimmed.contains('\\')
        || trimmed.len() > 4096
        || trimmed.chars().any(char::is_control)
    {
        return Err(WorkspaceError::UnsafeWorkspacePath {
            path: path.to_string(),
        });
    }
    for component in trimmed.split('/') {
        if component.is_empty() || component == "." || component == ".." {
            return Err(WorkspaceError::UnsafeWorkspacePath {
                path: path.to_string(),
            });
        }
    }
    Ok(())
}

/// Central workspace ignore helper used for change detection and read-only
/// cleanup. Ignores Studio metadata/temp files and CAD backup files such as
/// `.FCBak`, FreeCAD `.FCStd1`/`.FCBak1` numbered backups, `*~`, `~$*`, and
/// generic `.bak`/`.tmp`/`.swp` backups.
#[must_use]
pub fn is_ignored_workspace_path(path: &str) -> bool {
    let trimmed = path.trim_end_matches('/');
    let name = trimmed.rsplit('/').next().unwrap_or(trimmed);
    if name.is_empty() {
        return false;
    }
    if name == METADATA_FILE
        || name == PROGRESS_FILE
        || name.starts_with(".tmp-workspace-")
        || name.starts_with(".tmp-materialize-")
    {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    if lower.ends_with('~')
        || lower.starts_with("~$")
        || lower.ends_with(".fcbak")
        || lower.contains(".fcstd.")
        || lower.contains(".fcbak.")
        || lower.ends_with(".bak")
        || lower.ends_with(".tmp")
        || lower.ends_with(".swp")
    {
        return true;
    }
    let stem = lower.trim_end_matches(|character: char| character.is_ascii_digit());
    stem.len() < lower.len() && (stem.ends_with(".fcstd") || stem.ends_with(".fcbak"))
}

fn validate_slug_component(raw: &str) -> Result<(), WorkspaceError> {
    if raw.is_empty()
        || raw.len() > 64
        || raw.starts_with('-')
        || raw.ends_with('-')
        || raw.contains("--")
        || !raw
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
    {
        return Err(WorkspaceError::InvalidWorkspacePath);
    }
    Ok(())
}

fn set_file_writable(path: &Path, writable: bool) -> Result<(), WorkspaceError> {
    let metadata =
        fs::symlink_metadata(path).map_err(|error| io_error("read file metadata", error))?;
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err(WorkspaceError::UnsafeWorkspacePath {
            path: path.to_string_lossy().to_string(),
        });
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut permissions = metadata.permissions();
        let mode = permissions.mode();
        let updated = if writable {
            mode | 0o200
        } else {
            mode & !0o222
        };
        if updated != mode {
            permissions.set_mode(updated);
            fs::set_permissions(path, permissions)
                .map_err(|error| io_error("set workspace file permissions", error))?;
        }
    }
    #[cfg(not(unix))]
    {
        let mut permissions = metadata.permissions();
        if permissions.readonly() == writable {
            permissions.set_readonly(!writable);
            fs::set_permissions(path, permissions)
                .map_err(|error| io_error("set workspace file permissions", error))?;
        }
    }
    Ok(())
}

fn set_tree_read_only(workspace: &Workspace) -> Result<(), WorkspaceError> {
    let root = workspace.files_root();
    if symlink_metadata_optional(&root)?.is_none() {
        return Ok(());
    }
    set_tree_read_only_recursive(&root, &root)
}

fn set_tree_read_only_recursive(root: &Path, directory: &Path) -> Result<(), WorkspaceError> {
    let mut entries: Vec<_> = fs::read_dir(directory)
        .map_err(|error| io_error("read workspace folder", error))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| io_error("read workspace folder", error))?;
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        let path = entry.path();
        let file_type = entry
            .file_type()
            .map_err(|error| io_error("read file type", error))?;
        if file_type.is_symlink() {
            continue;
        }
        let relative = path
            .strip_prefix(root)
            .map_err(|_| WorkspaceError::UnsafeWorkspacePath {
                path: path.to_string_lossy().to_string(),
            })?
            .to_string_lossy()
            .replace('\\', "/");
        if file_type.is_dir() {
            set_tree_read_only_recursive(root, &path)?;
        } else if file_type.is_file() {
            if is_ignored_workspace_path(&relative) {
                continue;
            }
            set_file_writable(&path, false)?;
        }
    }
    Ok(())
}

fn validate_idempotency_key(key: &str) -> Result<(), WorkspaceError> {
    let mut chars = key.chars();
    let Some(first) = chars.next() else {
        return Err(WorkspaceError::InvalidIdempotencyKey);
    };
    if !first.is_ascii_alphanumeric() || key.len() > 128 {
        return Err(WorkspaceError::InvalidIdempotencyKey);
    }
    if !chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-')) {
        return Err(WorkspaceError::InvalidIdempotencyKey);
    }
    Ok(())
}

fn validate_metadata(metadata: &WorkspaceMetadata) -> Result<(), WorkspaceError> {
    if metadata.version != METADATA_VERSION
        || metadata.repo_id <= 0
        || metadata.project_id <= 0
        || metadata.branch.trim().is_empty()
        || !matches!(
            metadata.files_layout.as_str(),
            "" | LAYOUT_FILES_DIR | LAYOUT_ROOT
        )
    {
        return Err(WorkspaceError::InvalidMetadata);
    }
    let mut paths = BTreeSet::new();
    for file in &metadata.files {
        validate_repo_path(&file.path)?;
        if !paths.insert(file.path.clone()) {
            return Err(WorkspaceError::InvalidMetadata);
        }
    }
    if let Some(expiry) = &metadata.lock_expires_at {
        parse_rfc3339(expiry).map_err(|_| WorkspaceError::InvalidMetadata)?;
    }
    if let Some(pending) = &metadata.pending_checkin {
        validate_idempotency_key(&pending.idempotency_key)?;
    }
    Ok(())
}

fn normalize_metadata(mut metadata: WorkspaceMetadata) -> WorkspaceMetadata {
    metadata
        .files
        .sort_by(|left, right| left.path.cmp(&right.path));
    metadata
        .conflicts
        .sort_by(|left, right| left.path.cmp(&right.path));
    metadata.excluded_paths.sort();
    metadata.excluded_paths.dedup();
    metadata
}

fn save_metadata(root: &Path, metadata: &WorkspaceMetadata) -> Result<(), WorkspaceError> {
    let metadata = normalize_metadata(metadata.clone());
    validate_metadata(&metadata)?;
    if metadata.files_layout == LAYOUT_ROOT {
        fs::create_dir_all(root).map_err(|error| io_error("create workspace", error))?;
    } else {
        fs::create_dir_all(root.join(FILES_DIR))
            .map_err(|error| io_error("create workspace", error))?;
    }
    let encoded =
        serde_json::to_vec_pretty(&metadata).map_err(|_| WorkspaceError::InvalidMetadata)?;
    write_atomically(root, &Workspace::metadata_path(root), &encoded)
}

/// Replace a small file of Studio in the workspace folder at once.
fn write_atomically(root: &Path, target: &Path, encoded: &[u8]) -> Result<(), WorkspaceError> {
    let (mut file, temp_path, mut guard) = create_metadata_temp_file(root)?;
    file.write_all(encoded)
        .map_err(|error| io_error("write metadata", error))?;
    file.write_all(b"\n")
        .map_err(|error| io_error("write metadata", error))?;
    file.sync_all()
        .map_err(|error| io_error("sync metadata", error))?;
    drop(file);
    match fs::rename(&temp_path, target) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            fs::remove_file(target)
                .map_err(|remove_error| io_error("replace metadata", remove_error))?;
            fs::rename(&temp_path, target)
                .map_err(|rename_error| io_error("rename metadata", rename_error))?;
        }
        Err(error) => return Err(io_error("rename metadata", error)),
    }
    guard.armed = false;
    sync_parent_dir(target);
    Ok(())
}

fn create_metadata_temp_file(root: &Path) -> Result<(File, PathBuf, TempGuard), WorkspaceError> {
    for _ in 0..64 {
        let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = root.join(format!(".tmp-workspace-{}-{counter}", std::process::id()));
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => return Ok((file, path.clone(), TempGuard { path, armed: true })),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(io_error("create metadata temp", error)),
        }
    }
    Err(WorkspaceError::Io {
        operation: "create metadata temp",
        kind: std::io::ErrorKind::AlreadyExists,
    })
}

fn remove_stale_metadata_temps(root: &Path) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.starts_with(".tmp-workspace-") {
            continue;
        }
        let stale = entry
            .metadata()
            .ok()
            .and_then(|metadata| metadata.modified().ok())
            .and_then(|modified| modified.elapsed().ok())
            .is_some_and(|age| age >= DEFAULT_TEMP_MAX_AGE);
        if stale {
            let _ = fs::remove_file(entry.path());
        }
    }
}

fn ensure_cache_separation(root: &Path, cache_root: &Path) -> Result<(), WorkspaceError> {
    fs::create_dir_all(cache_root).map_err(|error| io_error("create cache root", error))?;
    let cache_root =
        fs::canonicalize(cache_root).map_err(|error| io_error("canonicalize cache", error))?;
    let candidate_root = canonicalize_with_missing_tail(root)?;
    if candidate_root == cache_root
        || candidate_root.starts_with(&cache_root)
        || cache_root.starts_with(&candidate_root)
    {
        return Err(WorkspaceError::CacheWorkspaceOverlap);
    }
    fs::create_dir_all(root).map_err(|error| io_error("create workspace", error))?;
    let root = fs::canonicalize(root).map_err(|error| io_error("canonicalize workspace", error))?;
    if root == cache_root || root.starts_with(&cache_root) || cache_root.starts_with(&root) {
        return Err(WorkspaceError::CacheWorkspaceOverlap);
    }
    Ok(())
}

fn canonicalize_with_missing_tail(path: &Path) -> Result<PathBuf, WorkspaceError> {
    let mut missing = Vec::new();
    let mut current = path.to_path_buf();
    loop {
        match fs::canonicalize(&current) {
            Ok(mut canonical) => {
                for component in missing.iter().rev() {
                    canonical.push(component);
                }
                return Ok(canonical);
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let Some(name) = current.file_name().map(|name| name.to_os_string()) else {
                    return Ok(path.to_path_buf());
                };
                missing.push(name);
                if !current.pop() {
                    return Ok(path.to_path_buf());
                }
            }
            Err(error) => return Err(io_error("canonicalize workspace", error)),
        }
    }
}

fn metadata_from_checkout_result(
    result: &CheckoutResult,
    labels: WorkspaceLabels,
    pending_checkin: Option<PendingCheckin>,
    files_layout: &str,
) -> WorkspaceMetadata {
    let files = result
        .files
        .iter()
        .map(|file| WorkspaceFileRecord {
            path: file.path.clone(),
            sha256: file.sha256.clone(),
            size_bytes: file.size_bytes,
            base_commit_sha: if file.base_commit_sha.is_empty() {
                result.base_commit_sha.clone()
            } else {
                file.base_commit_sha.clone()
            },
            locked: file.locked,
            writable: file.writable,
            lock_id: file.lock_id,
            lock_group_id: file.lock_group_id.clone(),
        })
        .collect();
    WorkspaceMetadata {
        version: METADATA_VERSION,
        project_id: result.project_id,
        repo_id: result.repo_id,
        project_slug: labels.project_slug,
        repo_slug: labels.repo_slug,
        branch: result.branch.clone(),
        base_commit_sha: result.base_commit_sha.clone(),
        lock_scope: result.lock_scope.clone(),
        lock_group_id: result.lock_group_id.clone(),
        partial: result.partial,
        files_layout: files_layout.to_string(),
        lock_expires_at: None,
        lock_lost: false,
        conflicts: result.conflicts.clone(),
        excluded_paths: result.excluded_paths.clone(),
        files,
        pending_checkin,
    }
}

fn sorted_checkout_files(files: &[CheckoutFile]) -> Vec<&CheckoutFile> {
    let mut sorted: Vec<&CheckoutFile> = files.iter().collect();
    sorted.sort_by(|left, right| left.path.cmp(&right.path));
    sorted
}

/// What tells that a file was written or replaced, without reading it again.
#[derive(Debug, Clone, PartialEq, Eq)]
struct FileStamp {
    size: u64,
    modified: Option<SystemTime>,
    #[cfg(unix)]
    inode: u64,
}

impl FileStamp {
    fn read(path: &Path) -> Result<Self, WorkspaceError> {
        let metadata =
            fs::symlink_metadata(path).map_err(|error| io_error("stat local file", error))?;
        Ok(Self {
            size: metadata.len(),
            modified: metadata.modified().ok(),
            #[cfg(unix)]
            inode: std::os::unix::fs::MetadataExt::ino(&metadata),
        })
    }
}

/// Content identity of one working file, computed as a stream.
#[derive(Debug, Clone)]
struct ScannedFile {
    sha256: String,
    size_bytes: i64,
    stamp: FileStamp,
}

fn ensure_unchanged(
    workspace: &Workspace,
    local: &BTreeMap<String, ScannedFile>,
    change: &WorkspaceChange,
) -> Result<(), WorkspaceError> {
    let now = FileStamp::read(&workspace.path_for(&change.path)?).ok();
    if now.is_some() && now.as_ref() == local.get(&change.path).map(|file| &file.stamp) {
        Ok(())
    } else {
        Err(WorkspaceError::LocalFileChanged {
            path: change.path.clone(),
        })
    }
}

/// Run work that reads whole files away from the async threads.
async fn run_blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, WorkspaceError> + Send + 'static,
) -> Result<T, WorkspaceError> {
    match tokio::task::spawn_blocking(work).await {
        Ok(result) => result,
        Err(_) => Err(WorkspaceError::Io {
            operation: "read workspace files",
            kind: std::io::ErrorKind::Other,
        }),
    }
}

/// SHA-256 values of the working files Studio has already read, per folder.
/// Kept in memory only.
#[derive(Clone, Default)]
pub struct WorkingFileMemory {
    folders: Arc<Mutex<HashMap<PathBuf, Arc<Mutex<FolderMemory>>>>>,
}

impl WorkingFileMemory {
    fn folder(&self, files_root: &Path) -> Arc<Mutex<FolderMemory>> {
        self.folders
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .entry(files_root.to_path_buf())
            .or_default()
            .clone()
    }
}

/// Reads one file and gives its SHA-256 and size.
type HashFile<'a> = dyn Fn(&Path) -> Result<(String, i64), WorkspaceError> + 'a;

#[derive(Default)]
struct FolderMemory {
    files: BTreeMap<String, RememberedFile>,
}

struct RememberedFile {
    file: ScannedFile,
    /// When this stamp was seen for the first time.
    first_seen: SystemTime,
    /// The moment before the file was read.
    read_at: SystemTime,
}

impl RememberedFile {
    /// Whether a later change must have another stamp. The first time the stamp
    /// was seen counts too, for a change time that lies in the future.
    fn is_settled(&self) -> bool {
        let long_before_read = |moment: SystemTime| {
            self.read_at
                .duration_since(moment)
                .is_ok_and(|age| age >= CHANGE_TIME_PRECISION)
        };
        self.file
            .stamp
            .modified
            .is_some_and(|modified| long_before_read(modified) || long_before_read(self.first_seen))
    }
}

impl FolderMemory {
    fn scan(
        &mut self,
        files_root: &Path,
        now: &dyn Fn() -> SystemTime,
        hash: &HashFile<'_>,
    ) -> Result<BTreeMap<String, ScannedFile>, WorkspaceError> {
        let scanned = walk_working_files(files_root, &mut |relative, path| {
            let read_at = now();
            let stamp = FileStamp::read(path)?;
            let known = self
                .files
                .get(relative)
                .filter(|known| known.file.stamp == stamp);
            if let Some(known) = known.filter(|known| known.is_settled()) {
                return Ok(known.file.clone());
            }
            let first_seen = known.map_or(read_at, |known| known.first_seen);
            let (sha256, size_bytes) = hash(path)?;
            let file = ScannedFile {
                sha256,
                size_bytes,
                stamp,
            };
            // Remembered at once, so that a later error does not lose it.
            self.files.insert(
                relative.to_string(),
                RememberedFile {
                    file: file.clone(),
                    first_seen,
                    read_at,
                },
            );
            Ok(file)
        })?;
        self.files.retain(|path, _| scanned.contains_key(path));
        Ok(scanned)
    }
}

/// Read every working file, without remembered values.
fn scan_working_files(files_root: &Path) -> Result<BTreeMap<String, ScannedFile>, WorkspaceError> {
    walk_working_files(files_root, &mut |_, path| {
        // Taken before the file is read, so that a later change is seen.
        let stamp = FileStamp::read(path)?;
        let (sha256, size_bytes) = hash_file(path)?;
        Ok(ScannedFile {
            sha256,
            size_bytes,
            stamp,
        })
    })
}

/// Gives the content identity of one working file (repository path, local path).
type ScanFile<'a> = dyn FnMut(&str, &Path) -> Result<ScannedFile, WorkspaceError> + 'a;

fn walk_working_files(
    files_root: &Path,
    scan_file: &mut ScanFile<'_>,
) -> Result<BTreeMap<String, ScannedFile>, WorkspaceError> {
    let mut files = BTreeMap::new();
    match symlink_metadata_optional(files_root)? {
        None => return Ok(files),
        Some(metadata) if !metadata.is_dir() || metadata.file_type().is_symlink() => {
            return Err(WorkspaceError::UnsafeWorkspacePath {
                path: files_root.to_string_lossy().to_string(),
            })
        }
        Some(_) => {}
    }
    scan_dir_recursive(files_root, files_root, scan_file, &mut files)?;
    Ok(files)
}

fn scan_dir_recursive(
    files_root: &Path,
    directory: &Path,
    scan_file: &mut ScanFile<'_>,
    files: &mut BTreeMap<String, ScannedFile>,
) -> Result<(), WorkspaceError> {
    let mut entries: Vec<_> = fs::read_dir(directory)
        .map_err(|error| io_error("read workspace folder", error))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| io_error("read workspace folder", error))?;
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        let path = entry.path();
        let file_type = entry
            .file_type()
            .map_err(|error| io_error("read file type", error))?;
        if file_type.is_symlink() {
            return Err(WorkspaceError::UnsafeWorkspacePath {
                path: path.to_string_lossy().to_string(),
            });
        }
        let relative =
            path.strip_prefix(files_root)
                .map_err(|_| WorkspaceError::UnsafeWorkspacePath {
                    path: path.to_string_lossy().to_string(),
                })?;
        let relative = relative
            .components()
            .map(|component| component.as_os_str().to_string_lossy().to_string())
            .collect::<Vec<_>>()
            .join("/");
        if is_ignored_workspace_path(&relative) {
            continue;
        }
        validate_repo_path(&relative)?;
        if file_type.is_dir() {
            scan_dir_recursive(files_root, &path, scan_file, files)?;
        } else if file_type.is_file() {
            let file = scan_file(&relative, &path)?;
            files.insert(relative, file);
        } else {
            return Err(WorkspaceError::UnsafeWorkspacePath { path: relative });
        }
    }
    Ok(())
}

fn copy_cache_to_workspace(
    files_root: &Path,
    target: &Path,
    repo_path: &str,
    cache_file: &Path,
    expected_sha: &str,
    expected_size: u64,
) -> Result<(), WorkspaceError> {
    ensure_safe_parent(files_root, repo_path)?;
    if let Some(metadata) = symlink_metadata_optional(target)? {
        if !metadata.file_type().is_file() || metadata.file_type().is_symlink() {
            return Err(WorkspaceError::UnsafeWorkspacePath {
                path: repo_path.to_string(),
            });
        }
    }
    let parent = target
        .parent()
        .ok_or(WorkspaceError::InvalidWorkspacePath)?;
    let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let temp = parent.join(format!(".tmp-materialize-{}-{counter}", std::process::id()));
    let mut guard = TempGuard {
        path: temp.clone(),
        armed: true,
    };
    let mut source = File::open(cache_file).map_err(|error| io_error("open cached file", error))?;
    let mut destination = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(|error| io_error("create workspace temp", error))?;
    let mut hasher = Sha256::new();
    let mut total = 0u64;
    let mut buffer = vec![0u8; COPY_BUFFER_BYTES];
    loop {
        let read = source
            .read(&mut buffer)
            .map_err(|error| io_error("read cached file", error))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        destination
            .write_all(&buffer[..read])
            .map_err(|error| io_error("write workspace file", error))?;
        total += read as u64;
    }
    destination
        .sync_all()
        .map_err(|error| io_error("sync workspace file", error))?;
    drop(destination);
    let actual = hex::encode(hasher.finalize());
    if actual != expected_sha || total != expected_size {
        return Err(WorkspaceError::Cache(CacheError::DigestMismatch {
            expected: expected_sha.to_string(),
            actual,
        }));
    }
    fs::rename(&temp, target).map_err(|error| io_error("promote workspace file", error))?;
    guard.armed = false;
    sync_parent_dir(target);
    Ok(())
}

fn ensure_safe_parent(files_root: &Path, repo_path: &str) -> Result<(), WorkspaceError> {
    let components: Vec<&str> = repo_path.split('/').collect();
    let mut current = files_root.to_path_buf();
    for component in &components[..components.len().saturating_sub(1)] {
        current.push(component);
        match symlink_metadata_optional(&current)? {
            Some(metadata) if metadata.is_dir() && !metadata.file_type().is_symlink() => {}
            Some(_) => {
                return Err(WorkspaceError::UnsafeWorkspacePath {
                    path: repo_path.to_string(),
                })
            }
            None => fs::create_dir(&current)
                .map_err(|error| io_error("create workspace folder", error))?,
        }
    }
    Ok(())
}

fn hash_file(path: &Path) -> Result<(String, i64), WorkspaceError> {
    let mut file = File::open(path).map_err(|error| io_error("open workspace file", error))?;
    let mut hasher = Sha256::new();
    let mut total = 0i64;
    let mut buffer = vec![0u8; COPY_BUFFER_BYTES];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| io_error("read workspace file", error))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        total += read as i64;
    }
    Ok((hex::encode(hasher.finalize()), total))
}

fn checkin_fingerprint(
    base_commit_sha: &str,
    changes: &[WorkspaceChange],
    message: Option<&str>,
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(base_commit_sha.as_bytes());
    hasher.update([0]);
    for change in changes {
        hasher.update(change.action.as_bytes());
        hasher.update([0]);
        hasher.update(change.path.as_bytes());
        hasher.update([0]);
        hasher.update(change.sha256.as_deref().unwrap_or("").as_bytes());
        hasher.update([0]);
    }
    hasher.update([1]);
    hasher.update(message.unwrap_or("").as_bytes());
    hex::encode(hasher.finalize())
}

/// Maximum optional check-in message length in Unicode scalar values (PDM #103).
pub const MAX_CHECKIN_MESSAGE_CHARS: usize = 4096;
/// One UI tab expands to four spaces before the message is sent to PDM.
pub const CHECKIN_MESSAGE_TAB_SPACES: &str = "    ";

/// Normalize an optional check-in message: CRLF to LF, tabs to four spaces,
/// blank to absent, and enforce PDM's 4096-character code point limit.
pub fn normalize_checkin_message(raw: &str) -> Result<Option<String>, WorkspaceError> {
    let normalized = raw
        .replace("\r\n", "\n")
        .replace('\t', CHECKIN_MESSAGE_TAB_SPACES);
    if normalized.trim().is_empty() {
        return Ok(None);
    }
    if normalized.chars().count() > MAX_CHECKIN_MESSAGE_CHARS {
        return Err(WorkspaceError::InvalidMessage);
    }
    Ok(Some(normalized))
}

fn generate_idempotency_key() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("studio-{:x}-{:x}-{counter}", nanos, std::process::id())
}

fn parse_rfc3339(value: &str) -> Result<OffsetDateTime, WorkspaceError> {
    OffsetDateTime::parse(value, &Rfc3339).map_err(|_| WorkspaceError::InvalidMetadata)
}

fn symlink_metadata_optional(path: &Path) -> Result<Option<fs::Metadata>, WorkspaceError> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => Ok(Some(metadata)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(io_error("stat workspace path", error)),
    }
}

fn sync_parent_dir(path: &Path) {
    #[cfg(unix)]
    if let Some(parent) = path.parent() {
        if let Ok(directory) = File::open(parent) {
            let _ = directory.sync_all();
        }
    }
    #[cfg(not(unix))]
    let _ = path;
}

struct TempGuard {
    path: PathBuf,
    armed: bool,
}

impl Drop for TempGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::static_token_provider;
    use crate::config::PdmClientConfig;
    use crate::pdm::tests::{FakeResponse, FakeServer};
    use serde_json::json;
    use std::sync::Arc;
    use std::sync::Mutex;

    pub(super) struct TestDir {
        pub(super) path: PathBuf,
    }
    impl TestDir {
        pub(super) fn new(tag: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "parametron-studio-workspace-{tag}-{}-{}",
                std::process::id(),
                TEMP_COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).expect("create test dir");
            Self { path }
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    pub(super) fn sha(content: &[u8]) -> String {
        hex::encode(Sha256::digest(content))
    }

    fn client(server: &FakeServer) -> PdmClient {
        client_with(server, Duration::from_secs(2))
    }

    fn client_with(server: &FakeServer, answer_limit: Duration) -> PdmClient {
        let config = PdmClientConfig::builder(&server.base_url)
            .allow_insecure_http(true)
            .request_timeout(Duration::from_secs(2))
            .long_answer_timeout(answer_limit)
            .retry_policy(0, Duration::from_millis(1))
            .build()
            .expect("config");
        PdmClient::new(config, static_token_provider("pdp_api_workspace")).expect("client")
    }

    use std::time::Duration;

    pub(super) fn service(server: &FakeServer, root: &Path) -> WorkspaceService {
        let cache = ContentCache::with_root(root.join("cache")).expect("cache");
        WorkspaceService::new(client(server), cache)
    }

    fn checkout_request(paths: &[&str], scope: &str, partial: bool) -> CheckoutRequest {
        CheckoutRequest {
            scope: Some(scope.to_string()),
            branch: Some("main".to_string()),
            paths: paths.iter().map(|path| path.to_string()).collect(),
            partial: Some(partial),
            create_branch: None,
            start_point: None,
        }
    }

    fn checkout_payload(
        files: Vec<serde_json::Value>,
        group: &str,
        partial: bool,
    ) -> serde_json::Value {
        json!({
            "repo_id": 7,
            "project_id": 3,
            "branch": "main",
            "base_commit_sha": "base-commit-1",
            "lock_scope": "dependencies",
            "lock_group_id": group,
            "partial": partial,
            "files": files,
            "conflicts": [],
            "excluded_paths": ["library/bolt.FCStd"]
        })
    }

    fn standard_checkout_payload() -> serde_json::Value {
        checkout_payload(
            vec![
                json!({
                    "path": "docs/readme.md",
                    "sha256": sha(b"readme v1"),
                    "size_bytes": 9,
                    "base_commit_sha": "base-commit-1",
                    "locked": true,
                    "writable": true,
                    "lock_id": 2,
                    "lock_group_id": "group-1",
                    "download_url": "/api/v1/objects/readme?signature=secret"
                }),
                json!({
                    "path": "parts/a.FCStd",
                    "sha256": sha(b"binary-a"),
                    "size_bytes": 8,
                    "base_commit_sha": "base-commit-1",
                    "locked": true,
                    "writable": true,
                    "lock_id": 1,
                    "lock_group_id": "group-1",
                    "download_url": "/api/v1/objects/a?signature=secret"
                }),
                json!({
                    "path": "library/bolt.FCStd",
                    "sha256": sha(b"bolt"),
                    "size_bytes": 4,
                    "base_commit_sha": "base-commit-1",
                    "locked": false,
                    "writable": false,
                    "download_url": "/api/v1/objects/bolt?signature=secret"
                }),
            ],
            "group-1",
            false,
        )
    }

    fn start_checkout_server(requests: Arc<Mutex<Vec<(String, String)>>>) -> FakeServer {
        FakeServer::start(move |request| {
            requests
                .lock()
                .expect("requests")
                .push((request.method.clone(), request.path.clone()));
            match (request.method.as_str(), request.path.as_str()) {
                ("POST", "/api/v1/repos/7/checkout") => {
                    FakeResponse::json(200, standard_checkout_payload())
                }
                ("GET", "/api/v1/objects/a?signature=secret") => {
                    FakeResponse::text(200, "binary-a")
                }
                ("GET", "/api/v1/objects/bolt?signature=secret") => FakeResponse::text(200, "bolt"),
                ("GET", "/api/v1/objects/readme?signature=secret") => {
                    FakeResponse::text(200, "readme v1")
                }
                _ => FakeResponse::json(
                    404,
                    json!({"error":{"code":"not_found","message":"not found"}}),
                ),
            }
        })
    }

    #[tokio::test]
    async fn checkout_materializes_from_cache_persists_safe_metadata_and_preserves_read_only() {
        let dir = TestDir::new("checkout");
        let requests = Arc::new(Mutex::new(Vec::new()));
        let server = start_checkout_server(requests.clone());
        let workspace_root = dir.path.join("workspace");
        let service = service(&server, &dir.path);
        let outcome = service
            .checkout(
                &workspace_root,
                7,
                checkout_request(&["parts/a.FCStd"], "dependencies", false),
                WorkspaceLabels {
                    project_slug: Some("alpha".to_string()),
                    repo_slug: Some("part".to_string()),
                },
            )
            .await
            .expect("checkout");
        assert_eq!(outcome.metadata.lock_group_id, "group-1");
        assert_eq!(outcome.metadata.repo_id, 7);
        assert_eq!(outcome.metadata.project_id, 3);
        assert_eq!(outcome.metadata.repo_slug.as_deref(), Some("part"));
        assert_eq!(outcome.metadata.excluded_paths, vec!["library/bolt.FCStd"]);
        assert_eq!(outcome.files.len(), 3);
        assert_eq!(outcome.local_conflicts, Vec::<String>::new());
        let parts = &outcome.files[0];
        assert_eq!(parts.path, "docs/readme.md");
        assert_eq!(parts.status, MaterializeStatus::Materialized);
        assert!(!parts.cache_hit);
        assert_eq!(
            fs::read_to_string(workspace_root.join("files/docs/readme.md")).expect("readme"),
            "readme v1"
        );
        assert_eq!(
            fs::read(workspace_root.join("files/parts/a.FCStd")).expect("a"),
            b"binary-a"
        );
        let read_only = workspace_root.join("files/library/bolt.FCStd");
        assert_eq!(fs::read(&read_only).expect("bolt"), b"bolt");
        let metadata_text =
            fs::read_to_string(Workspace::metadata_path(&workspace_root)).expect("metadata");
        assert!(!metadata_text.contains("signature"));
        assert!(!metadata_text.contains("download_url"));
        let workspace = Workspace::load(&workspace_root).expect("load");
        assert!(workspace.detect_changes().expect("changes").is_empty());
        let excluded = workspace
            .metadata
            .files
            .iter()
            .find(|file| file.path == "library/bolt.FCStd")
            .expect("bolt record");
        assert!(!excluded.writable);
        assert!(excluded.lock_id.is_none());
        let first_requests = requests.lock().expect("requests").clone();
        assert_eq!(first_requests[0].0, "POST");
        assert_eq!(first_requests[0].1, "/api/v1/repos/7/checkout");
        let checkout_body = server
            .requests()
            .into_iter()
            .find(|request| request.path.ends_with("/checkout"))
            .expect("checkout request")
            .body;
        let checkout_json: serde_json::Value = serde_json::from_str(&checkout_body).expect("json");
        assert_eq!(checkout_json["scope"], "dependencies");
        assert_eq!(checkout_json["branch"], "main");
        assert_eq!(checkout_json["paths"][0], "parts/a.FCStd");
        assert_eq!(checkout_json["partial"], false);

        // A second checkout at the same root must not overwrite metadata/locks.
        let duplicate = service
            .checkout(
                &workspace_root,
                7,
                checkout_request(&["parts/a.FCStd"], "file", false),
                WorkspaceLabels::default(),
            )
            .await
            .expect_err("workspace exists");
        assert_eq!(duplicate.code(), "workspace_exists");
        // No presigned URLs appear in debug/error surfaces.
        assert!(!format!("{outcome:?}").contains("signature"));
    }

    #[tokio::test]
    async fn checkout_preserves_existing_modified_local_file_without_overwrite() {
        let dir = TestDir::new("preserve");
        let requests = Arc::new(Mutex::new(Vec::new()));
        let server = start_checkout_server(requests);
        let workspace_root = dir.path.join("workspace");
        fs::create_dir_all(workspace_root.join("files/parts")).expect("dirs");
        fs::write(workspace_root.join("files/parts/a.FCStd"), b"local edit").expect("local");
        let service = service(&server, &dir.path);
        let outcome = service
            .checkout(
                &workspace_root,
                7,
                checkout_request(&["parts/a.FCStd"], "dependencies", false),
                WorkspaceLabels::default(),
            )
            .await
            .expect("checkout");
        assert_eq!(outcome.local_conflicts, vec!["parts/a.FCStd".to_string()]);
        let preserved = outcome
            .files
            .iter()
            .find(|file| file.path == "parts/a.FCStd")
            .expect("file");
        assert_eq!(preserved.status, MaterializeStatus::PreservedModified);
        assert_eq!(
            fs::read(workspace_root.join("files/parts/a.FCStd")).expect("read"),
            b"local edit"
        );
        let workspace = Workspace::load(&workspace_root).expect("load");
        let changes = workspace.detect_changes().expect("changes");
        assert_eq!(changes.len(), 1);
        assert_eq!(changes[0].action, "modify");
        assert_eq!(changes[0].path, "parts/a.FCStd");
        assert!(changes[0].writable);
    }

    #[tokio::test]
    async fn append_updates_metadata_and_checkin_uploads_changes_with_retry_idempotency() {
        let dir = TestDir::new("checkin");
        let content_v2 = b"readme v2";
        let new_content = b"new notes";
        let sha_v2 = sha(content_v2);
        let sha_new = sha(new_content);
        let checkin_attempts = Arc::new(Mutex::new(0usize));
        let attempts = Arc::clone(&checkin_attempts);
        let checkin_bodies = Arc::new(Mutex::new(Vec::<String>::new()));
        let bodies = Arc::clone(&checkin_bodies);
        let upload_bodies = Arc::new(Mutex::new(Vec::<String>::new()));
        let uploads = Arc::clone(&upload_bodies);
        let uploaded_digests = Arc::new(Mutex::new(BTreeSet::<String>::new()));
        let uploaded_state = Arc::clone(&uploaded_digests);
        let server = FakeServer::start(move |request| {
            let method = request.method.as_str();
            let path = request.path.as_str();
            match (method, path) {
                ("POST", "/api/v1/repos/7/checkout") => FakeResponse::json(
                    200,
                    checkout_payload(
                        vec![
                            json!({
                                "path": "docs/readme.md",
                                "sha256": sha(b"readme v1"),
                                "size_bytes": 9,
                                "base_commit_sha": "base-commit-1",
                                "locked": true,
                                "writable": true,
                                "lock_id": 2,
                                "lock_group_id": "group-1",
                                "download_url": "/api/v1/objects/readme?signature=secret"
                            }),
                            json!({
                                "path": "old.txt",
                                "sha256": sha(b"old"),
                                "size_bytes": 3,
                                "base_commit_sha": "base-commit-1",
                                "locked": true,
                                "writable": true,
                                "lock_id": 3,
                                "lock_group_id": "group-1",
                                "download_url": "/api/v1/objects/old?signature=secret"
                            }),
                        ],
                        "group-1",
                        false,
                    ),
                ),
                ("POST", "/api/v1/repos/7/checkout/append") => {
                    let parsed: serde_json::Value =
                        serde_json::from_str(&request.body).expect("append json");
                    assert_eq!(parsed["lock_group_id"], "group-1");
                    assert_eq!(parsed["branch"], "main");
                    assert_eq!(parsed["paths"][0], "notes/new.txt");
                    assert_eq!(parsed["partial"], true);
                    FakeResponse::json(
                        200,
                        checkout_payload(
                            vec![
                                json!({
                                    "path": "docs/readme.md",
                                    "sha256": sha(b"readme v1"),
                                    "size_bytes": 9,
                                    "base_commit_sha": "base-commit-1",
                                    "locked": true,
                                    "writable": true,
                                    "lock_id": 2,
                                    "lock_group_id": "group-1",
                                    "download_url": "/api/v1/objects/readme?signature=secret"
                                }),
                                json!({
                                    "path": "old.txt",
                                    "sha256": sha(b"old"),
                                    "size_bytes": 3,
                                    "base_commit_sha": "base-commit-1",
                                    "locked": true,
                                    "writable": true,
                                    "lock_id": 3,
                                    "lock_group_id": "group-1",
                                    "download_url": "/api/v1/objects/old?signature=secret"
                                }),
                                json!({
                                    "path": "parts/new.FCStd",
                                    "sha256": sha(b"new-binary"),
                                    "size_bytes": 10,
                                    "base_commit_sha": "base-commit-1",
                                    "locked": true,
                                    "writable": true,
                                    "lock_id": 5,
                                    "lock_group_id": "group-1",
                                    "download_url": "/api/v1/objects/new?signature=secret"
                                }),
                                json!({
                                    "path": "library/excluded.FCStd",
                                    "sha256": sha(b"excl"),
                                    "size_bytes": 4,
                                    "base_commit_sha": "base-commit-1",
                                    "locked": false,
                                    "writable": false,
                                    "download_url": "/api/v1/objects/excl?signature=secret"
                                }),
                            ],
                            "group-1",
                            true,
                        ),
                    )
                }
                ("GET", "/api/v1/objects/readme?signature=secret") => {
                    FakeResponse::text(200, "readme v1")
                }
                ("GET", "/api/v1/objects/old?signature=secret") => FakeResponse::text(200, "old"),
                ("GET", "/api/v1/objects/new?signature=secret") => {
                    FakeResponse::text(200, "new-binary")
                }
                ("GET", "/api/v1/objects/excl?signature=secret") => FakeResponse::text(200, "excl"),
                ("POST", "/api/v1/repos/7/objects") => {
                    let body: serde_json::Value =
                        serde_json::from_str(&request.body).expect("object request json");
                    let digest = body["sha256"].as_str().expect("sha").to_string();
                    let already_present =
                        uploaded_state.lock().expect("uploaded").contains(&digest);
                    FakeResponse::json(
                        200,
                        json!({
                            "sha256": digest,
                            "size_bytes": body["size_bytes"],
                            "upload_url": format!("/api/v1/objects/upload/{digest}?signature=secret"),
                            "expires_at": "2099-01-01T00:00:00Z",
                            "already_present": already_present
                        }),
                    )
                }
                ("PUT", path) if path.starts_with("/api/v1/objects/upload/") => {
                    uploads.lock().expect("uploads").push(request.body.clone());
                    let digest = path
                        .trim_start_matches("/api/v1/objects/upload/")
                        .split('?')
                        .next()
                        .unwrap_or_default()
                        .to_string();
                    uploaded_state.lock().expect("uploaded").insert(digest);
                    FakeResponse::text(200, "ok")
                }
                ("POST", "/api/v1/repos/7/checkin") => {
                    let mut count = attempts.lock().expect("attempts");
                    *count += 1;
                    let attempt = *count;
                    drop(count);
                    bodies.lock().expect("bodies").push(request.body.clone());
                    if attempt == 1 {
                        FakeResponse::json(
                            503,
                            json!({"error":{"code":"storage_failed","message":"temporary"}}),
                        )
                    } else {
                        FakeResponse::json(
                            200,
                            json!({
                                "repo_id": 7,
                                "branch": "main",
                                "base_commit_sha": "base-commit-1",
                                "commit_sha": "commit-2",
                                "request_hash": "req-hash",
                                "idempotency_key": "key",
                                "changed_paths": ["docs/readme.md", "old.txt", "notes/new.txt"]
                            }),
                        )
                    }
                }
                _ => FakeResponse::json(
                    404,
                    json!({"error":{"code":"not_found","message":"not found"}}),
                ),
            }
        });
        let workspace_root = dir.path.join("workspace");
        let service = service(&server, &dir.path);
        let checkout = service
            .checkout(
                &workspace_root,
                7,
                checkout_request(&["docs/readme.md", "old.txt"], "file", false),
                WorkspaceLabels::default(),
            )
            .await
            .expect("checkout");
        assert_eq!(checkout.files.len(), 2);

        let append = service
            .append(
                &workspace_root,
                Some(vec!["notes/new.txt".to_string()]),
                Some(true),
            )
            .await
            .expect("append");
        assert!(append.metadata.partial);
        assert_eq!(append.local_conflicts, Vec::<String>::new());
        assert_eq!(
            fs::read(workspace_root.join("files/parts/new.FCStd")).expect("new"),
            b"new-binary"
        );
        assert!(
            !append
                .metadata
                .files
                .iter()
                .find(|f| f.path == "library/excluded.FCStd")
                .expect("excl")
                .writable
        );

        // Edit tracked file, add untracked file, delete tracked file.
        fs::write(workspace_root.join("files/docs/readme.md"), content_v2).expect("edit");
        fs::create_dir_all(workspace_root.join("files/notes")).expect("notes dir");
        fs::write(workspace_root.join("files/notes/new.txt"), new_content).expect("new file");
        fs::remove_file(workspace_root.join("files/old.txt")).expect("delete");

        let first = service
            .check_in(&workspace_root, WorkspaceCheckinOptions::default())
            .await
            .expect_err("first attempt fails");
        assert_eq!(first.code(), "storage_failed");
        let pending_after_failure = Workspace::load(&workspace_root)
            .expect("load")
            .metadata
            .pending_checkin
            .clone();
        assert!(pending_after_failure.is_some());

        let checked_in = service
            .check_in(&workspace_root, WorkspaceCheckinOptions::default())
            .await
            .expect("retry succeeds");
        assert_eq!(checked_in.result.commit_sha, "commit-2");
        assert_eq!(checked_in.uploaded_objects, 0);
        assert_eq!(checked_in.skipped_present_objects, 2);
        assert_eq!(checked_in.metadata.base_commit_sha, "commit-2");
        assert!(checked_in.metadata.pending_checkin.is_none());
        assert!(!checked_in
            .metadata
            .files
            .iter()
            .any(|file| file.path == "old.txt"));
        let updated = checked_in
            .metadata
            .files
            .iter()
            .find(|file| file.path == "docs/readme.md")
            .expect("readme record");
        assert_eq!(updated.sha256, sha_v2);
        assert_eq!(updated.size_bytes, content_v2.len() as i64);
        let added = checked_in
            .metadata
            .files
            .iter()
            .find(|file| file.path == "notes/new.txt")
            .expect("new record");
        assert_eq!(added.sha256, sha_new);
        assert!(Workspace::load(&workspace_root)
            .expect("reload")
            .detect_changes()
            .expect("changes")
            .is_empty());

        let bodies = checkin_bodies.lock().expect("bodies").clone();
        assert_eq!(bodies.len(), 2);
        assert_eq!(bodies[0], bodies[1]);
        let body: serde_json::Value = serde_json::from_str(&bodies[0]).expect("checkin json");
        assert_eq!(body["base_commit_sha"], "base-commit-1");
        assert_eq!(body["branch"], "main");
        assert!(body["idempotency_key"]
            .as_str()
            .expect("key")
            .starts_with("studio-"));
        let changes = body["changes"].as_array().expect("changes");
        assert_eq!(changes.len(), 3);
        assert_eq!(changes[0]["action"], "modify");
        assert_eq!(changes[0]["path"], "docs/readme.md");
        assert_eq!(changes[0]["sha256"], sha_v2);
        assert_eq!(changes[1]["action"], "add");
        assert_eq!(changes[1]["path"], "notes/new.txt");
        assert_eq!(changes[1]["sha256"], sha_new);
        assert_eq!(changes[2]["action"], "delete");
        assert_eq!(changes[2]["path"], "old.txt");
        assert!(changes[2].get("sha256").is_none());

        let uploads = upload_bodies.lock().expect("uploads").clone();
        assert_eq!(uploads.len(), 2);
        assert!(uploads.iter().any(|body| body == "readme v2"));
        assert!(uploads.iter().any(|body| body == "new notes"));
        // Upload requests never carry bearer authorization.
        for request in server.requests() {
            if request.method == "PUT" && request.path.starts_with("/api/v1/objects/upload/") {
                assert!(!request.headers.contains_key("authorization"));
                assert!(!request.path.contains("pdp_api_workspace"));
            }
        }
        // Presigned upload URLs are never persisted in metadata/pending state.
        let metadata_text =
            fs::read_to_string(Workspace::metadata_path(&workspace_root)).expect("metadata");
        assert!(!metadata_text.contains("signature"));
        assert!(!metadata_text.contains("upload_url"));
    }

    const FRESH_TARGET: &str =
        "/api/v1/repos/7/file-download?commit=base-commit-1&path=parts%2Fa.FCStd";

    /// Check out the standard files while the first URL of `parts/a.FCStd` is
    /// too old. A new URL is given for `new_content`, and storage answers it
    /// with `fresh`.
    async fn check_out_with_expired_url(
        tag: &str,
        new_content: &'static [u8],
        fresh: FakeResponse,
    ) -> (
        TestDir,
        FakeServer,
        Result<WorkspaceCheckoutOutcome, WorkspaceError>,
    ) {
        let dir = TestDir::new(tag);
        let server = FakeServer::start(move |request| {
            match (request.method.as_str(), request.path.as_str()) {
                ("POST", "/api/v1/repos/7/checkout") => {
                    FakeResponse::json(200, standard_checkout_payload())
                }
                ("GET", FRESH_TARGET) => FakeResponse::json(
                    200,
                    json!({
                        "repo_id": 7,
                        "commit_sha": "base-commit-1",
                        "path": "parts/a.FCStd",
                        "sha256": sha(new_content),
                        "size_bytes": new_content.len(),
                        "binary": true,
                        "download_url": "/api/v1/objects/a?signature=fresh-secret",
                        "expires_at": "2099-01-01T00:00:00Z"
                    }),
                ),
                ("GET", "/api/v1/objects/a?signature=secret") => {
                    FakeResponse::text(403, "Request has expired")
                }
                ("GET", "/api/v1/objects/a?signature=fresh-secret") => fresh.clone(),
                ("GET", "/api/v1/objects/bolt?signature=secret") => FakeResponse::text(200, "bolt"),
                ("GET", "/api/v1/objects/readme?signature=secret") => {
                    FakeResponse::text(200, "readme v1")
                }
                _ => FakeResponse::text(404, "not found"),
            }
        });
        let result = service(&server, &dir.path)
            .checkout(
                dir.path.join("workspace"),
                7,
                checkout_request(&["parts/a.FCStd"], "dependencies", false),
                WorkspaceLabels::default(),
            )
            .await;
        (dir, server, result)
    }

    fn times_requested(server: &FakeServer, path: &str) -> usize {
        let requests = server.requests();
        requests
            .iter()
            .filter(|request| request.path == path)
            .count()
    }

    fn assert_no_signed_url_kept(dir: &TestDir, error: Option<&WorkspaceError>) {
        let metadata = fs::read_to_string(Workspace::metadata_path(&dir.path.join("workspace")))
            .expect("metadata");
        for text in [metadata, format!("{error:?}"), {
            error.map(ToString::to_string).unwrap_or_default()
        }] {
            assert!(!text.contains("signature"), "{text}");
            assert!(!text.contains("secret"), "{text}");
        }
    }

    #[tokio::test]
    async fn an_expired_download_url_is_replaced_once() {
        let (dir, server, result) = check_out_with_expired_url(
            "expired-url",
            b"binary-a",
            FakeResponse::text(200, "binary-a"),
        )
        .await;
        let outcome = result.expect("checkout");
        assert_eq!(outcome.files.len(), 3);
        let file = dir.path.join("workspace/files/parts/a.FCStd");
        assert_eq!(fs::read(file).expect("file"), b"binary-a");
        assert_eq!(times_requested(&server, FRESH_TARGET), 1);
        // The other files are not asked for or loaded again.
        assert_eq!(server.requests().len(), 6);
        assert_no_signed_url_kept(&dir, None);
    }

    #[tokio::test]
    async fn a_second_refusal_stops_the_checkout() {
        let (dir, server, result) = check_out_with_expired_url(
            "refused-url",
            b"binary-a",
            FakeResponse::text(403, "Access denied"),
        )
        .await;
        let error = result.expect_err("refused twice");
        assert_eq!(error.code(), "presigned_transfer_failed");
        assert_eq!(times_requested(&server, FRESH_TARGET), 1);
        let fresh = "/api/v1/objects/a?signature=fresh-secret";
        assert_eq!(times_requested(&server, fresh), 1);
        assert!(!dir.path.join("workspace/files/parts/a.FCStd").exists());
        assert_no_signed_url_kept(&dir, Some(&error));
    }

    #[tokio::test]
    async fn a_new_url_for_other_content_stops_the_checkout() {
        let (dir, server, result) = check_out_with_expired_url(
            "other-content",
            b"binary-b",
            FakeResponse::text(200, "binary-b"),
        )
        .await;
        let error = result.expect_err("other content");
        assert_eq!(error.code(), "download_target_mismatch");
        assert_eq!(times_requested(&server, FRESH_TARGET), 1);
        let fresh = "/api/v1/objects/a?signature=fresh-secret";
        assert_eq!(times_requested(&server, fresh), 0);
        assert!(!dir.path.join("workspace/files/parts/a.FCStd").exists());
        assert_no_signed_url_kept(&dir, Some(&error));
    }

    #[tokio::test]
    async fn a_checkin_without_an_answer_keeps_its_idempotency_key() {
        let mut answers = 0;
        let (dir, server, result) = check_in_two_files_with(
            "unanswered",
            Duration::from_millis(300),
            move |method, path, _| {
                if (method, path) != ("POST", "/api/v1/repos/7/checkin") {
                    return;
                }
                answers += 1;
                if answers == 1 {
                    std::thread::sleep(Duration::from_millis(600));
                }
            },
        )
        .await;
        assert_eq!(result.expect_err("no answer").code(), "request_timeout");
        let root = dir.path.join("workspace");
        let pending = Workspace::load(&root)
            .expect("load")
            .metadata
            .pending_checkin
            .expect("pending");
        let outcome = service(&server, &dir.path)
            .check_in(&root, WorkspaceCheckinOptions::default())
            .await
            .expect("next try");
        assert_eq!(outcome.result.commit_sha, "commit-2");
        assert!(outcome.metadata.pending_checkin.is_none());
        let keys: Vec<serde_json::Value> = server
            .requests()
            .iter()
            .filter(|request| request.path.ends_with("/checkin"))
            .map(|request| serde_json::from_str::<serde_json::Value>(&request.body).expect("json"))
            .map(|body| body["idempotency_key"].clone())
            .collect();
        assert_eq!(
            keys,
            [pending.idempotency_key.clone(), pending.idempotency_key]
        );
    }

    /// Check in two edited files. `during` runs in the server on every request
    /// and may change the workspace while the check-in is under way.
    async fn check_in_two_files(
        tag: &str,
        during: impl FnMut(&str, &str, &Path) + Send + 'static,
    ) -> (
        TestDir,
        FakeServer,
        Result<WorkspaceCheckinOutcome, WorkspaceError>,
    ) {
        check_in_two_files_with(tag, Duration::from_secs(2), during).await
    }

    /// Same, with a limit for the answer to the check-in.
    async fn check_in_two_files_with(
        tag: &str,
        answer_limit: Duration,
        mut during: impl FnMut(&str, &str, &Path) + Send + 'static,
    ) -> (
        TestDir,
        FakeServer,
        Result<WorkspaceCheckinOutcome, WorkspaceError>,
    ) {
        let dir = TestDir::new(tag);
        let workspace_root = dir.path.join("workspace");
        let watched_root = workspace_root.clone();
        let server = FakeServer::start(move |request| {
            let (method, path) = (request.method.as_str(), request.path.as_str());
            during(method, path, &watched_root);
            match (method, path) {
                ("POST", "/api/v1/repos/7/checkout") => {
                    let mut payload = checkout_payload(vec![], "group-1", false);
                    payload["excluded_paths"] = json!([]);
                    FakeResponse::json(200, payload)
                }
                ("POST", "/api/v1/repos/7/objects") => {
                    let body: serde_json::Value =
                        serde_json::from_str(&request.body).expect("object request json");
                    let digest = body["sha256"].as_str().expect("sha").to_string();
                    FakeResponse::json(
                        200,
                        json!({
                            "sha256": digest,
                            "size_bytes": body["size_bytes"],
                            "upload_url": format!("/upload/{digest}?signature=secret"),
                            "expires_at": "2099-01-01T00:00:00Z",
                            "already_present": false
                        }),
                    )
                }
                ("PUT", _) => FakeResponse::text(200, "ok"),
                ("POST", "/api/v1/repos/7/checkin") => FakeResponse::json(
                    200,
                    json!({
                        "repo_id": 7,
                        "branch": "main",
                        "base_commit_sha": "base-commit-1",
                        "commit_sha": "commit-2",
                        "request_hash": "req-hash",
                        "idempotency_key": "key",
                        "changed_paths": ["a.FCStd", "b.FCStd"]
                    }),
                ),
                _ => FakeResponse::text(404, "not found"),
            }
        });
        let service = WorkspaceService::new(
            client_with(&server, answer_limit),
            ContentCache::with_root(dir.path.join("cache")).expect("cache"),
        );
        service
            .checkout(
                &workspace_root,
                7,
                checkout_request(&["a.FCStd"], "file", false),
                WorkspaceLabels::default(),
            )
            .await
            .expect("checkout");
        fs::write(workspace_root.join("files/a.FCStd"), b"first part").expect("a");
        fs::write(workspace_root.join("files/b.FCStd"), b"second part").expect("b");
        let result = service
            .check_in(&workspace_root, WorkspaceCheckinOptions::default())
            .await;
        (dir, server, result)
    }

    fn assert_nothing_checked_in(
        server: &FakeServer,
        result: Result<WorkspaceCheckinOutcome, WorkspaceError>,
        path: &str,
    ) {
        let error = result.expect_err("changed file");
        assert_eq!(
            error,
            WorkspaceError::LocalFileChanged {
                path: path.to_string()
            }
        );
        assert_eq!(error.code(), "local_file_changed");
        assert!(error.to_string().contains("Nothing was checked in"));
        assert!(server
            .requests()
            .iter()
            .all(|request| !request.path.ends_with("/checkin")));
    }

    /// A folder that is scanned with remembered values. It counts which files
    /// are read and has its own clock.
    struct RememberedFolder {
        dir: TestDir,
        memory: FolderMemory,
        now: SystemTime,
    }

    impl RememberedFolder {
        fn new(tag: &str) -> Self {
            Self {
                dir: TestDir::new(tag),
                memory: FolderMemory::default(),
                now: UNIX_EPOCH + Duration::from_secs(1_000_000),
            }
        }

        /// Write a file that was last changed `age` before now.
        fn write(&self, name: &str, content: &[u8], age: Duration) {
            let path = self.dir.path.join(name);
            fs::write(&path, content).expect("write");
            self.set_changed(name, self.now - age);
        }

        fn set_changed(&self, name: &str, moment: SystemTime) {
            File::options()
                .write(true)
                .open(self.dir.path.join(name))
                .expect("open")
                .set_modified(moment)
                .expect("change time");
        }

        /// The files that were read, and the SHA-256 of all files.
        fn scan(&mut self) -> (Vec<String>, BTreeMap<String, String>) {
            let read = std::cell::RefCell::new(Vec::new());
            let now = self.now;
            let files = self
                .memory
                .scan(&self.dir.path, &|| now, &|path| {
                    let name = path.file_name().expect("name").to_string_lossy();
                    read.borrow_mut().push(name.to_string());
                    hash_file(path)
                })
                .expect("scan");
            let files = files
                .into_iter()
                .map(|(path, file)| (path, file.sha256))
                .collect();
            (read.into_inner(), files)
        }
    }

    const OLD: Duration = Duration::from_secs(60);

    #[test]
    fn unchanged_file_is_not_read_again() {
        let mut folder = RememberedFolder::new("remember-unchanged");
        folder.write("a.FCStd", b"one", OLD);
        assert_eq!(folder.scan().0, ["a.FCStd"]);
        let (read, files) = folder.scan();
        assert!(read.is_empty());
        assert_eq!(files["a.FCStd"], sha(b"one"));
    }

    #[test]
    fn changed_size_or_change_time_is_read_again() {
        let mut folder = RememberedFolder::new("remember-changed");
        folder.write("size.FCStd", b"one", OLD);
        folder.write("time.FCStd", b"one", OLD);
        folder.write("same.FCStd", b"one", OLD);
        assert_eq!(folder.scan().0.len(), 3);

        folder.write("size.FCStd", b"longer", OLD);
        folder.write("time.FCStd", b"two", OLD / 2);
        let (read, files) = folder.scan();
        assert_eq!(read, ["size.FCStd", "time.FCStd"]);
        assert_eq!(files["size.FCStd"], sha(b"longer"));
        assert_eq!(files["time.FCStd"], sha(b"two"));
        assert!(folder.scan().0.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn replaced_file_is_read_again() {
        let mut folder = RememberedFolder::new("remember-replaced");
        folder.write("a.FCStd", b"one", OLD);
        folder.scan();
        // Same size and same change time, but another file.
        folder.write("a.tmp", b"two", OLD);
        fs::rename(
            folder.dir.path.join("a.tmp"),
            folder.dir.path.join("a.FCStd"),
        )
        .expect("replace");
        let (read, files) = folder.scan();
        assert_eq!(read, ["a.FCStd"]);
        assert_eq!(files["a.FCStd"], sha(b"two"));
    }

    #[test]
    fn second_change_with_the_same_change_time_is_found() {
        let mut folder = RememberedFolder::new("remember-quick");
        let changed = folder.now;
        folder.write("a.FCStd", b"one", Duration::ZERO);
        folder.now += Duration::from_millis(1_999);
        folder.scan();
        fs::write(folder.dir.path.join("a.FCStd"), b"two").expect("second change");
        folder.set_changed("a.FCStd", changed);
        folder.now += Duration::from_secs(1);
        let (read, files) = folder.scan();
        assert_eq!(read, ["a.FCStd"]);
        assert_eq!(files["a.FCStd"], sha(b"two"));
        // This time it was read long enough after the change.
        assert!(folder.scan().0.is_empty());
    }

    #[test]
    fn change_time_in_the_future_is_not_read_forever() {
        let mut folder = RememberedFolder::new("remember-future");
        folder.write("a.FCStd", b"one", Duration::ZERO);
        folder.set_changed("a.FCStd", folder.now + OLD * 60);
        let mut reads = 0;
        for _ in 0..10 {
            reads += folder.scan().0.len();
            folder.now += Duration::from_secs(1);
        }
        // At 0, 1 and 2 seconds.
        assert_eq!(reads, 3);
    }

    #[test]
    fn removed_and_new_files_are_noticed() {
        let mut folder = RememberedFolder::new("remember-removed");
        folder.write("a.FCStd", b"one", OLD);
        folder.write("b.FCStd", b"two", OLD);
        folder.scan();
        fs::remove_file(folder.dir.path.join("a.FCStd")).expect("remove");
        folder.write("c.FCStd", b"three", OLD);
        let (read, files) = folder.scan();
        assert_eq!(read, ["c.FCStd"]);
        assert_eq!(
            files.into_keys().collect::<Vec<_>>(),
            ["b.FCStd", "c.FCStd"]
        );
        assert_eq!(folder.memory.files.len(), 2);
    }

    #[tokio::test]
    async fn checkin_does_not_trust_remembered_values() {
        let (dir, server, result) = check_in_two_files("remember-checkin", |_, _, _| {}).await;
        result.expect("first check-in");
        let root = dir.path.join("workspace");
        let path = root.join("files/a.FCStd");
        let set_modified = |moment| {
            let file = File::options().write(true).open(&path).expect("open");
            file.set_modified(moment).expect("change time");
        };
        let changed = SystemTime::now() - OLD;
        set_modified(changed);
        let memory = WorkingFileMemory::default();
        let workspace = Workspace::load(&root).expect("load");
        let remembered = || {
            workspace
                .detect_changes_remembered(&memory)
                .expect("changes")
        };
        assert!(remembered().is_empty());

        // Nothing but the content tells that this file changed.
        fs::write(&path, b"FIRST part").expect("change");
        set_modified(changed);
        assert!(remembered().is_empty());

        service(&server, &dir.path.join("again"))
            .check_in(&root, WorkspaceCheckinOptions::default())
            .await
            .expect("second check-in");
        let checkins: Vec<_> = server
            .requests()
            .into_iter()
            .filter(|request| request.path.ends_with("/checkin"))
            .collect();
        assert_eq!(checkins.len(), 2);
        assert!(checkins[1].body.contains(&sha(b"FIRST part")));
    }

    #[tokio::test]
    async fn file_changed_before_its_upload_stops_the_checkin() {
        let mut targets = 0;
        let (_dir, server, result) = check_in_two_files("changed-before", move |_, path, root| {
            if path.ends_with("/objects") {
                targets += 1;
                if targets == 2 {
                    fs::write(root.join("files/b.FCStd"), b"second PART").expect("change b");
                }
            }
        })
        .await;
        assert_nothing_checked_in(&server, result, "b.FCStd");
    }

    #[tokio::test]
    async fn a_file_that_is_too_large_stops_only_until_it_is_taken_out() {
        // The server may refuse the upload, or only the check-in itself.
        for refuse_upload in [true, false] {
            let dir = TestDir::new(&format!("too-large-{refuse_upload}"));
            let root = dir.path.join("workspace");
            let server = FakeServer::start(move |request| {
                let body = || -> serde_json::Value {
                    serde_json::from_str(&request.body).expect("json body")
                };
                let refusal = |details| {
                    FakeResponse::json(
                        413,
                        json!({"error": {"code": "file_too_large", "message": "file is too large", "details": details}}),
                    )
                };
                match (request.method.as_str(), request.path.as_str()) {
                    ("POST", "/api/v1/repos/7/checkout") => {
                        let mut payload = checkout_payload(vec![], "group-1", false);
                        payload["excluded_paths"] = json!([]);
                        FakeResponse::json(200, payload)
                    }
                    ("POST", "/api/v1/repos/7/objects") => {
                        let body = body();
                        if refuse_upload && body["size_bytes"] == 11 {
                            return refusal(json!({"size_bytes": 11, "limit_bytes": 10}));
                        }
                        let digest = body["sha256"].as_str().expect("sha").to_string();
                        FakeResponse::json(
                            200,
                            json!({
                                "sha256": digest,
                                "size_bytes": body["size_bytes"],
                                "upload_url": format!("/upload/{digest}?signature=secret"),
                                "expires_at": "2099-01-01T00:00:00Z",
                                "already_present": false
                            }),
                        )
                    }
                    ("PUT", _) => FakeResponse::text(200, "ok"),
                    ("POST", "/api/v1/repos/7/checkin") => {
                        let body = body();
                        let paths: Vec<_> = body["changes"]
                            .as_array()
                            .expect("changes")
                            .iter()
                            .map(|change| change["path"].clone())
                            .collect();
                        if paths.iter().any(|path| path == "b.FCStd") {
                            return refusal(
                                json!({"path": "b.FCStd", "size_bytes": 11, "limit_bytes": 10}),
                            );
                        }
                        FakeResponse::json(
                            200,
                            json!({
                                "repo_id": 7,
                                "branch": "main",
                                "base_commit_sha": "base-commit-1",
                                "commit_sha": "commit-2",
                                "request_hash": "req-hash",
                                "idempotency_key": "key",
                                "changed_paths": paths
                            }),
                        )
                    }
                    _ => FakeResponse::text(404, "not found"),
                }
            });
            let service = service(&server, &dir.path);
            service
                .checkout(
                    &root,
                    7,
                    checkout_request(&["a.FCStd"], "file", false),
                    WorkspaceLabels::default(),
                )
                .await
                .expect("checkout");
            fs::write(root.join("files/a.FCStd"), b"small").expect("a");
            fs::write(root.join("files/b.FCStd"), b"second part").expect("b");
            let options = || WorkspaceCheckinOptions {
                message: Some("New parts".to_string()),
                ..WorkspaceCheckinOptions::default()
            };

            let error = service
                .check_in(&root, options())
                .await
                .expect_err("too large");
            assert_eq!(error.code(), "file_too_large");
            assert_eq!(
                error.limit_details(),
                Some(json!({"path": "b.FCStd", "size_bytes": 11, "limit_bytes": 10}))
            );
            let workspace = Workspace::load(&root).expect("workspace");
            assert_eq!(workspace.metadata().lock_group_id, "group-1");
            assert_eq!(workspace.metadata().base_commit_sha, "base-commit-1");
            assert_eq!(
                fs::read(root.join("files/b.FCStd")).expect("b stays"),
                b"second part"
            );
            assert_eq!(workspace.detect_changes().expect("changes").len(), 2);

            fs::remove_file(root.join("files/b.FCStd")).expect("take b out");
            let outcome = service.check_in(&root, options()).await.expect("check-in");
            assert_eq!(outcome.result.changed_paths, ["a.FCStd"]);
            assert!(outcome.metadata.pending_checkin.is_none());
        }
    }

    #[tokio::test]
    async fn file_changed_after_its_upload_stops_the_checkin() {
        let mut uploads = 0;
        let (_dir, server, result) = check_in_two_files("changed-after", move |method, _, root| {
            if method == "PUT" {
                uploads += 1;
                if uploads == 2 {
                    // Saved the way many applications do: write and rename.
                    fs::write(root.join("new"), b"FIRST part").expect("new a");
                    fs::rename(root.join("new"), root.join("files/a.FCStd")).expect("rename");
                }
            }
        })
        .await;
        assert_nothing_checked_in(&server, result, "a.FCStd");
    }

    #[tokio::test]
    async fn lock_expiry_of_a_heartbeat_during_an_upload_is_kept() {
        let (_dir, _server, result) = check_in_two_files("lease", |method, _, root| {
            if method == "PUT" {
                let mut metadata = Workspace::load(root).expect("load").metadata;
                metadata.lock_expires_at = Some("2099-05-05T00:00:00Z".to_string());
                save_metadata(root, &metadata).expect("heartbeat");
            }
        })
        .await;
        let outcome = result.expect("check-in");
        assert_eq!(outcome.uploaded_objects, 2);
        assert_eq!(
            outcome.metadata.lock_expires_at.as_deref(),
            Some("2099-05-05T00:00:00Z")
        );
    }

    #[tokio::test]
    async fn stalled_download_leaves_no_file_in_the_workspace() {
        let dir = TestDir::new("stalled-checkout");
        let server = FakeServer::start(|request| match request.method.as_str() {
            "POST" => FakeResponse::json(200, standard_checkout_payload()),
            _ => FakeResponse::text(200, "readme v1").delayed(Duration::from_secs(2)),
        });
        let config = PdmClientConfig::builder(&server.base_url)
            .allow_insecure_http(true)
            .transfer_stall_timeout(Duration::from_millis(200))
            .build()
            .expect("config");
        let client =
            PdmClient::new(config, static_token_provider("pdp_api_workspace")).expect("client");
        let cache = ContentCache::with_root(dir.path.join("cache")).expect("cache");
        let workspace_root = dir.path.join("workspace");
        let error = WorkspaceService::new(client, cache)
            .checkout(
                &workspace_root,
                7,
                checkout_request(&["parts/a.FCStd"], "dependencies", false),
                WorkspaceLabels::default(),
            )
            .await
            .expect_err("stalled");
        assert_eq!(error.code(), "transfer_stalled");
        for folder in [workspace_root.join("files"), dir.path.join("cache")] {
            assert_eq!(fs::read_dir(folder).expect("folder").count(), 0);
        }
    }

    #[tokio::test]
    async fn checkin_rejects_read_only_modified_paths_and_empty_changes() {
        let dir = TestDir::new("readonly");
        let requests = Arc::new(Mutex::new(Vec::new()));
        let server = start_checkout_server(requests);
        let workspace_root = dir.path.join("workspace");
        let service = service(&server, &dir.path);
        service
            .checkout(
                &workspace_root,
                7,
                checkout_request(&["parts/a.FCStd"], "dependencies", false),
                WorkspaceLabels::default(),
            )
            .await
            .expect("checkout");
        let no_changes = service
            .check_in(&workspace_root, WorkspaceCheckinOptions::default())
            .await
            .expect_err("no changes");
        assert_eq!(no_changes.code(), "no_changes");

        let read_only_path = workspace_root.join("files/library/bolt.FCStd");
        assert!(fs::metadata(&read_only_path)
            .expect("metadata")
            .permissions()
            .readonly());
        set_file_writable(&read_only_path, true).expect("simulate local override");
        fs::write(&read_only_path, b"local edit read-only").expect("edit");
        let read_only = service
            .check_in(&workspace_root, WorkspaceCheckinOptions::default())
            .await
            .expect_err("read-only");
        assert_eq!(read_only.code(), "read_only_path");
        assert!(format!("{read_only}").contains("library/bolt.FCStd"));
    }

    #[tokio::test]
    async fn heartbeat_transfer_release_expiry_and_cleanup_flow() {
        let dir = TestDir::new("locks");
        let server = FakeServer::start(|request| {
            match (request.method.as_str(), request.path.as_str()) {
                ("POST", "/api/v1/repos/7/checkout") => {
                    FakeResponse::json(200, standard_checkout_payload())
                }
                ("GET", "/api/v1/objects/a?signature=secret") => {
                    FakeResponse::text(200, "binary-a")
                }
                ("GET", "/api/v1/objects/bolt?signature=secret") => FakeResponse::text(200, "bolt"),
                ("GET", "/api/v1/objects/readme?signature=secret") => {
                    FakeResponse::text(200, "readme v1")
                }
                ("POST", "/api/v1/repos/7/locks/heartbeat") => {
                    let parsed: serde_json::Value =
                        serde_json::from_str(&request.body).expect("heartbeat json");
                    assert_eq!(parsed["lock_group_id"], "group-1");
                    FakeResponse::json(
                        200,
                        json!({
                            "repo_id": 7,
                            "lock_group_id": "group-1",
                            "extended_paths": ["parts/a.FCStd", "docs/readme.md"],
                            "expires_at": "2099-01-01T00:00:00Z"
                        }),
                    )
                }
                ("POST", "/api/v1/repos/7/locks/1/transfer") => {
                    let parsed: serde_json::Value =
                        serde_json::from_str(&request.body).expect("transfer json");
                    assert_eq!(parsed["username"], "bob");
                    assert!(parsed.get("user_id").is_none());
                    FakeResponse::json(
                        200,
                        json!({
                            "id": 1,
                            "repo_id": 7,
                            "owner_id": 2,
                            "lock_group_id": "group-1",
                            "scope": "dependencies",
                            "path": "parts/a.FCStd",
                            "expires_at": "2099-01-01T00:00:00Z",
                            "created_at": "2026-01-01T00:00:00Z"
                        }),
                    )
                }
                ("DELETE", "/api/v1/repos/7/locks/group-1") => FakeResponse::json(
                    200,
                    json!({"repo_id":7,"lock_group_id":"group-1","released_paths":["parts/a.FCStd","docs/readme.md"]}),
                ),
                _ => FakeResponse::json(
                    404,
                    json!({"error":{"code":"not_found","message":"not found"}}),
                ),
            }
        });
        let workspace_root = dir.path.join("workspace");
        let service = service(&server, &dir.path);
        service
            .checkout(
                &workspace_root,
                7,
                checkout_request(&["parts/a.FCStd"], "dependencies", false),
                WorkspaceLabels::default(),
            )
            .await
            .expect("checkout");

        // Transfer validation and success.
        let invalid = service
            .transfer_lock(&workspace_root, 1, None, None)
            .await
            .expect_err("invalid transfer");
        assert_eq!(invalid.code(), "invalid_request");
        let both = service
            .transfer_lock(&workspace_root, 1, Some(2), Some("bob".to_string()))
            .await
            .expect_err("both target");
        assert_eq!(both.code(), "invalid_request");
        let missing = service
            .transfer_lock(&workspace_root, 999, None, Some("bob".to_string()))
            .await
            .expect_err("missing lock");
        assert_eq!(missing.code(), "lock_not_found");
        let transferred = service
            .transfer_lock(&workspace_root, 1, None, Some("bob".to_string()))
            .await
            .expect("transfer");
        assert_eq!(transferred.lock.owner_id, 2);
        let a_record = transferred
            .metadata
            .files
            .iter()
            .find(|file| file.path == "parts/a.FCStd")
            .expect("a");
        assert!(!a_record.locked);
        assert!(!a_record.writable);
        assert!(a_record.lock_id.is_none());

        let heartbeat = service.heartbeat(&workspace_root).await.expect("heartbeat");
        assert_eq!(
            heartbeat.metadata.lock_expires_at.as_deref(),
            Some("2099-01-01T00:00:00Z")
        );
        assert!(
            !Workspace::load(&workspace_root)
                .expect("load")
                .lock_state()
                .expect("state")
                .expired
        );

        // Expired lease handling: deterministic error before check-in.
        let mut expired = heartbeat.metadata.clone();
        expired.lock_expires_at = Some("2000-01-01T00:00:00Z".to_string());
        let mut ws = Workspace::load(&workspace_root).expect("load");
        ws.update_metadata(expired).expect("save expired");
        fs::write(workspace_root.join("files/docs/readme.md"), b"edited").expect("edit");
        let expired_error = service
            .check_in(&workspace_root, WorkspaceCheckinOptions::default())
            .await
            .expect_err("expired");
        assert_eq!(expired_error.code(), "lock_expired");
        assert!(
            Workspace::load(&workspace_root)
                .expect("load")
                .lock_state()
                .expect("state")
                .expired
        );

        // Cleanup is refused while locks remain active.
        let cleanup_error = Workspace::cleanup_metadata(&workspace_root).expect_err("active locks");
        assert_eq!(cleanup_error.code(), "active_lock_group");

        let released = service
            .release_locks(&workspace_root)
            .await
            .expect("release");
        assert!(released.metadata.lock_group_id.is_empty());
        assert!(released.metadata.lock_expires_at.is_none());
        assert!(released
            .metadata
            .files
            .iter()
            .all(|file| !file.locked && !file.writable && file.lock_id.is_none()));
        let no_group = service
            .release_locks(&workspace_root)
            .await
            .expect_err("no group");
        assert_eq!(no_group.code(), "lock_group_required");

        let removed = Workspace::cleanup_metadata(&workspace_root).expect("cleanup");
        assert!(removed);
        assert!(!Workspace::metadata_path(&workspace_root).exists());
        assert!(workspace_root.join("files/docs/readme.md").is_file());
        assert!(!Workspace::cleanup_metadata(&workspace_root).expect("idempotent cleanup"));
    }

    #[tokio::test]
    async fn checkout_rejects_cache_overlap_relative_paths_and_preserves_cache_integrity() {
        let dir = TestDir::new("safety");
        let requests = Arc::new(Mutex::new(Vec::new()));
        let server = start_checkout_server(requests);
        let cache_root = dir.path.join("cache");
        let cache = ContentCache::with_root(&cache_root).expect("cache");
        let service = WorkspaceService::new(client(&server), cache.clone());
        let relative = service
            .checkout(
                "relative/workspace",
                7,
                checkout_request(&["parts/a.FCStd"], "file", false),
                WorkspaceLabels::default(),
            )
            .await
            .expect_err("relative");
        assert_eq!(relative.code(), "workspace_path_must_be_absolute");
        let overlap = service
            .checkout(
                cache_root.join("workspace"),
                7,
                checkout_request(&["parts/a.FCStd"], "file", false),
                WorkspaceLabels::default(),
            )
            .await
            .expect_err("overlap");
        assert_eq!(overlap.code(), "cache_workspace_overlap");

        let workspace_root = dir.path.join("workspace");
        let outcome = service
            .checkout(
                &workspace_root,
                7,
                checkout_request(&["parts/a.FCStd"], "file", false),
                WorkspaceLabels::default(),
            )
            .await
            .expect("checkout");
        assert!(outcome
            .files
            .iter()
            .all(|file| file.status == MaterializeStatus::Materialized));
        let cached = cache
            .read(&sha(b"binary-a"), Some(8))
            .expect("cache content");
        assert_eq!(cached, b"binary-a");
        assert_eq!(
            fs::read(workspace_root.join("files/parts/a.FCStd")).expect("workspace content"),
            b"binary-a"
        );
        // Editing workspace content never mutates cache content.
        fs::write(workspace_root.join("files/parts/a.FCStd"), b"changed-local").expect("edit");
        assert_eq!(
            cache.read(&sha(b"binary-a"), Some(8)).expect("cache"),
            b"binary-a"
        );
    }

    #[tokio::test]
    async fn stale_base_and_lock_conflict_errors_are_preserved_from_pdm() {
        let dir = TestDir::new("conflicts");
        let server = FakeServer::start(|request| {
            match (request.method.as_str(), request.path.as_str()) {
                ("POST", "/api/v1/repos/7/checkout") => FakeResponse::json(
                    409,
                    json!({"error":{"code":"lock_conflict","message":"path is locked","details":{"path":"parts/a.FCStd"}}}),
                ),
                ("POST", "/api/v1/repos/7/objects") => {
                    let body: serde_json::Value =
                        serde_json::from_str(&request.body).expect("object json");
                    FakeResponse::json(
                        200,
                        json!({
                            "sha256": body["sha256"],
                            "size_bytes": body["size_bytes"],
                            "upload_url": format!("/api/v1/objects/upload/{}?signature=secret", body["sha256"].as_str().expect("sha")),
                            "expires_at": "2099-01-01T00:00:00Z",
                            "already_present": false
                        }),
                    )
                }
                ("PUT", path) if path.starts_with("/api/v1/objects/upload/") => {
                    FakeResponse::text(200, "ok")
                }
                ("POST", "/api/v1/repos/7/checkin") => FakeResponse::json(
                    409,
                    json!({"error":{"code":"stale_base","message":"base commit is stale","details":{"currentHead":"abc"}}}),
                ),
                _ => FakeResponse::json(
                    404,
                    json!({"error":{"code":"not_found","message":"not found"}}),
                ),
            }
        });
        let workspace_root = dir.path.join("workspace");
        let service = service(&server, &dir.path);
        let conflict = service
            .checkout(
                &workspace_root,
                7,
                checkout_request(&["parts/a.FCStd"], "file", false),
                WorkspaceLabels::default(),
            )
            .await
            .expect_err("lock conflict");
        assert_eq!(conflict.code(), "lock_conflict");

        let metadata = WorkspaceMetadata {
            version: METADATA_VERSION,
            project_id: 3,
            repo_id: 7,
            project_slug: None,
            repo_slug: None,
            branch: "main".to_string(),
            base_commit_sha: "base-commit-1".to_string(),
            lock_scope: "file".to_string(),
            lock_group_id: String::new(),
            partial: false,
            files_layout: String::new(),
            lock_expires_at: None,
            lock_lost: false,
            conflicts: Vec::new(),
            excluded_paths: Vec::new(),
            files: vec![WorkspaceFileRecord {
                path: "docs/readme.md".to_string(),
                sha256: sha(b"readme v1"),
                size_bytes: 9,
                base_commit_sha: "base-commit-1".to_string(),
                locked: true,
                writable: true,
                lock_id: None,
                lock_group_id: String::new(),
            }],
            pending_checkin: None,
        };
        let workspace = Workspace::initialize(&workspace_root, metadata).expect("init");
        let file = workspace.path_for("docs/readme.md").expect("path");
        fs::create_dir_all(file.parent().expect("parent")).expect("dirs");
        fs::write(&file, b"readme v2").expect("write");
        let stale = service
            .check_in(&workspace_root, WorkspaceCheckinOptions::default())
            .await
            .expect_err("stale base");
        assert_eq!(stale.code(), "stale_base");
    }

    #[tokio::test]
    async fn checkin_rejects_mismatched_upload_target_and_keeps_retry_state() {
        let dir = TestDir::new("upload-mismatch");
        let checkin_called = Arc::new(Mutex::new(false));
        let called = Arc::clone(&checkin_called);
        let server = FakeServer::start(move |request| {
            match (request.method.as_str(), request.path.as_str()) {
                ("POST", "/api/v1/repos/7/objects") => FakeResponse::json(
                    200,
                    json!({
                        "sha256": "f".repeat(64),
                        "size_bytes": 9,
                        "upload_url": "/api/v1/objects/upload/wrong?signature=secret",
                        "expires_at": "2099-01-01T00:00:00Z",
                        "already_present": false
                    }),
                ),
                ("POST", "/api/v1/repos/7/checkin") => {
                    *called.lock().expect("called") = true;
                    FakeResponse::json(200, json!({}))
                }
                _ => FakeResponse::json(
                    404,
                    json!({"error":{"code":"not_found","message":"not found"}}),
                ),
            }
        });
        let workspace_root = dir.path.join("workspace");
        let metadata = WorkspaceMetadata {
            version: METADATA_VERSION,
            project_id: 3,
            repo_id: 7,
            project_slug: None,
            repo_slug: None,
            branch: "main".to_string(),
            base_commit_sha: "base-commit-1".to_string(),
            lock_scope: "file".to_string(),
            lock_group_id: String::new(),
            partial: false,
            files_layout: String::new(),
            lock_expires_at: None,
            lock_lost: false,
            conflicts: Vec::new(),
            excluded_paths: Vec::new(),
            files: vec![WorkspaceFileRecord {
                path: "docs/readme.md".to_string(),
                sha256: sha(b"readme v1"),
                size_bytes: 9,
                base_commit_sha: "base-commit-1".to_string(),
                locked: true,
                writable: true,
                lock_id: None,
                lock_group_id: String::new(),
            }],
            pending_checkin: None,
        };
        let workspace = Workspace::initialize(&workspace_root, metadata).expect("init");
        let file = workspace.path_for("docs/readme.md").expect("path");
        fs::create_dir_all(file.parent().expect("parent")).expect("dirs");
        fs::write(&file, b"readme v2").expect("write");
        let service = service(&server, &dir.path);
        let error = service
            .check_in(&workspace_root, WorkspaceCheckinOptions::default())
            .await
            .expect_err("mismatch");
        assert_eq!(error.code(), "upload_target_mismatch");
        assert!(!*checkin_called.lock().expect("called"));
        assert!(Workspace::load(&workspace_root)
            .expect("load")
            .metadata
            .pending_checkin
            .is_some());
    }

    #[tokio::test]
    #[ignore = "opt-in real PDM integration; requires PARAMETRON_STUDIO_REAL_PDM_URL, PARAMETRON_STUDIO_REAL_PDM_TOKEN, PARAMETRON_STUDIO_REAL_PDM_REPO_ID, PARAMETRON_STUDIO_REAL_PDM_PATH"]
    async fn real_pdm_checkout_release_smoke() {
        let base_url = std::env::var("PARAMETRON_STUDIO_REAL_PDM_URL").expect("real PDM URL");
        let token = std::env::var("PARAMETRON_STUDIO_REAL_PDM_TOKEN").expect("real PDM token");
        let repo_id: i64 = std::env::var("PARAMETRON_STUDIO_REAL_PDM_REPO_ID")
            .expect("real PDM repo id")
            .parse()
            .expect("repo id");
        let path = std::env::var("PARAMETRON_STUDIO_REAL_PDM_PATH").expect("real PDM path");
        let insecure = std::env::var("PARAMETRON_STUDIO_REAL_PDM_ALLOW_INSECURE_HTTP")
            .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
            .unwrap_or(false);
        let config = PdmClientConfig::builder(base_url)
            .allow_insecure_http(insecure)
            .build()
            .expect("real PDM config");
        let client = PdmClient::new(config, static_token_provider(token)).expect("real client");
        let root = TestDir::new("real");
        let cache = ContentCache::with_root(root.path.join("cache")).expect("cache");
        let service = WorkspaceService::new(client, cache);
        let workspace_root = root.path.join("workspace");
        let outcome = service
            .checkout(
                &workspace_root,
                repo_id,
                CheckoutRequest {
                    scope: Some("file".to_string()),
                    branch: None,
                    paths: vec![path],
                    partial: None,
                    create_branch: None,
                    start_point: None,
                },
                WorkspaceLabels::default(),
            )
            .await
            .expect("real checkout");
        assert!(!outcome.files.is_empty());
        if !outcome.metadata.lock_group_id.is_empty() {
            service
                .release_locks(&workspace_root)
                .await
                .expect("release");
        }
    }
    #[tokio::test]
    async fn repository_checkout_uses_workspace_folder_project_repo_layout_permissions_and_clears_after_checkin_and_release(
    ) {
        let dir = TestDir::new("repo-layout");
        let server = FakeServer::start(|request| {
            match (request.method.as_str(), request.path.as_str()) {
                ("POST", "/api/v1/repos/7/checkout") => {
                    let body: serde_json::Value =
                        serde_json::from_str(&request.body).expect("checkout json");
                    assert_eq!(body["scope"], "repo");
                    assert_eq!(body["branch"], "feature-x");
                    assert_eq!(body["create_branch"], true);
                    FakeResponse::json(
                        200,
                        json!({
                            "repo_id": 7,
                            "project_id": 3,
                            "branch": "feature-x",
                            "base_commit_sha": "base-repo",
                            "lock_scope": "repo",
                            "lock_group_id": "group-r",
                            "files": [
                                {
                                    "path": "parts/a.FCStd",
                                    "sha256": sha(b"binary-a"),
                                    "size_bytes": 8,
                                    "base_commit_sha": "base-repo",
                                    "locked": true,
                                    "writable": true,
                                    "lock_id": 10,
                                    "lock_group_id": "group-r",
                                    "download_url": "/api/v1/objects/a?signature=secret"
                                },
                                {
                                    "path": "library/bolt.FCStd",
                                    "sha256": sha(b"bolt"),
                                    "size_bytes": 4,
                                    "base_commit_sha": "base-repo",
                                    "locked": false,
                                    "writable": false,
                                    "download_url": "/api/v1/objects/bolt?signature=secret"
                                }
                            ],
                            "partial": false,
                            "conflicts": [],
                            "excluded_paths": []
                        }),
                    )
                }
                ("GET", "/api/v1/objects/a?signature=secret") => {
                    FakeResponse::text(200, "binary-a")
                }
                ("GET", "/api/v1/objects/bolt?signature=secret") => FakeResponse::text(200, "bolt"),
                ("POST", "/api/v1/repos/7/objects") => {
                    let body: serde_json::Value =
                        serde_json::from_str(&request.body).expect("object json");
                    let digest = body["sha256"].as_str().expect("sha").to_string();
                    FakeResponse::json(
                        200,
                        json!({
                            "sha256": digest,
                            "size_bytes": body["size_bytes"],
                            "upload_url": format!("/api/v1/objects/upload/{digest}?signature=secret"),
                            "expires_at": "2099-01-01T00:00:00Z",
                            "already_present": false
                        }),
                    )
                }
                ("PUT", path) if path.starts_with("/api/v1/objects/upload/") => {
                    FakeResponse::text(200, "ok")
                }
                ("POST", "/api/v1/repos/7/checkin") => FakeResponse::json(
                    200,
                    json!({
                        "repo_id": 7,
                        "branch": "feature-x",
                        "base_commit_sha": "base-repo",
                        "commit_sha": "commit-repo-2",
                        "request_hash": "hash",
                        "idempotency_key": "repo-key",
                        "changed_paths": ["parts/a.FCStd", "notes/new.txt"]
                    }),
                ),
                ("DELETE", "/api/v1/repos/7/locks/group-r") => FakeResponse::json(
                    200,
                    json!({
                        "repo_id": 7,
                        "lock_group_id": "group-r",
                        "released_paths": ["*"]
                    }),
                ),
                _ => FakeResponse::json(
                    404,
                    json!({"error": {"code": "not_found", "message": "not found"}}),
                ),
            }
        });
        let service = service(&server, &dir.path);
        let folder = dir.path.join("workspace-folder");
        let outcome = service
            .checkout_repository(
                &folder,
                "alpha",
                "part",
                7,
                CheckoutRequest {
                    scope: Some("repo".to_string()),
                    branch: Some("feature-x".to_string()),
                    paths: Vec::new(),
                    partial: Some(false),
                    create_branch: Some(true),
                    start_point: None,
                },
                WorkspaceLabels {
                    project_slug: Some("alpha".to_string()),
                    repo_slug: Some("part".to_string()),
                },
            )
            .await
            .expect("repo checkout");
        let repo_root = folder.join("alpha").join("part");
        let writable_file = repo_root.join("parts/a.FCStd");
        let read_only_file = repo_root.join("library/bolt.FCStd");
        assert_eq!(
            fs::read(&writable_file).expect("writable content"),
            b"binary-a"
        );
        assert_eq!(
            fs::read(&read_only_file).expect("readonly content"),
            b"bolt"
        );
        assert!(!repo_root.join("files").exists());
        assert!(Workspace::metadata_path(&repo_root).is_file());
        assert!(!fs::metadata(&writable_file)
            .expect("meta")
            .permissions()
            .readonly());
        assert!(fs::metadata(&read_only_file)
            .expect("meta")
            .permissions()
            .readonly());
        assert_eq!(outcome.metadata.files_layout, LAYOUT_ROOT);
        assert_eq!(outcome.metadata.lock_scope, "repo");
        assert_eq!(outcome.metadata.lock_group_id, "group-r");
        assert_eq!(outcome.metadata.project_slug.as_deref(), Some("alpha"));
        assert_eq!(outcome.metadata.repo_slug.as_deref(), Some("part"));
        let loaded = Workspace::load(&repo_root).expect("load repo workspace");
        assert!(loaded.detect_changes().expect("changes").is_empty());

        fs::write(&writable_file, b"updated-a").expect("edit writable file");
        fs::create_dir_all(repo_root.join("notes")).expect("notes dir");
        fs::write(repo_root.join("notes/new.txt"), b"new-note").expect("add new file");
        fs::write(repo_root.join("parts/a.FCStd1"), b"numbered-backup").expect("numbered backup");
        fs::write(repo_root.join("parts/a.FCStd.fcbak"), b"fcbak-backup").expect("fcbak backup");
        fs::write(repo_root.join("parts/a.FCStd~"), b"tilde-backup").expect("tilde backup");
        let changes = Workspace::load(&repo_root)
            .expect("reload")
            .detect_changes()
            .expect("changes");
        assert_eq!(changes.len(), 2);
        assert_eq!(
            changes
                .iter()
                .find(|change| change.path == "parts/a.FCStd")
                .expect("modified")
                .action,
            "modify"
        );
        assert_eq!(
            changes
                .iter()
                .find(|change| change.path == "notes/new.txt")
                .expect("new")
                .action,
            "add"
        );
        let checked_in = service
            .check_in(
                &repo_root,
                WorkspaceCheckinOptions {
                    idempotency_key: None,
                    message: Some("Update frame\tgeometry\r\nsecond line".to_string()),
                },
            )
            .await
            .expect("checkin repo lock");
        let checkin_bodies: Vec<String> = server
            .requests()
            .into_iter()
            .filter(|request| request.method == "POST" && request.path == "/api/v1/repos/7/checkin")
            .map(|request| request.body)
            .collect();
        assert_eq!(checkin_bodies.len(), 1);
        let body: serde_json::Value =
            serde_json::from_str(&checkin_bodies[0]).expect("checkin json");
        assert_eq!(body["message"], "Update frame    geometry\nsecond line");
        assert_eq!(checked_in.metadata.base_commit_sha, "commit-repo-2");
        assert_eq!(
            checked_in
                .metadata
                .files
                .iter()
                .find(|file| file.path == "parts/a.FCStd")
                .expect("file")
                .base_commit_sha,
            "commit-repo-2"
        );
        assert_eq!(
            checked_in
                .metadata
                .files
                .iter()
                .find(|file| file.path == "notes/new.txt")
                .expect("new file")
                .base_commit_sha,
            "commit-repo-2"
        );
        assert_eq!(checked_in.metadata.lock_group_id, "");
        assert!(checked_in.metadata.lock_expires_at.is_none());
        assert!(checked_in
            .metadata
            .files
            .iter()
            .all(|file| !file.locked && !file.writable && file.lock_id.is_none()));
        assert!(fs::metadata(&writable_file)
            .expect("meta")
            .permissions()
            .readonly());
        assert!(fs::metadata(repo_root.join("notes/new.txt"))
            .expect("meta")
            .permissions()
            .readonly());
        assert!(fs::metadata(&read_only_file)
            .expect("meta")
            .permissions()
            .readonly());

        // Explicit release also returns checked-out files to read-only.
        let folder2 = dir.path.join("workspace-folder-2");
        service
            .checkout_repository(
                &folder2,
                "alpha",
                "part2",
                7,
                CheckoutRequest {
                    scope: Some("repo".to_string()),
                    branch: Some("feature-x".to_string()),
                    paths: Vec::new(),
                    partial: Some(false),
                    create_branch: Some(true),
                    start_point: None,
                },
                WorkspaceLabels::default(),
            )
            .await
            .expect("second repo checkout");
        let repo_root2 = folder2.join("alpha").join("part2");
        let file2 = repo_root2.join("parts/a.FCStd");
        assert!(!fs::metadata(&file2).expect("meta").permissions().readonly());
        service
            .release_locks(&repo_root2)
            .await
            .expect("release repo lock");
        assert!(fs::metadata(&file2).expect("meta").permissions().readonly());
    }
    #[test]
    fn central_ignore_helper_excludes_cad_backups_and_normalizes_checkin_messages() {
        for ignored in [
            "parts/a.FCStd1",
            "parts/a.FCStd2",
            "parts/a.FCStd.FCStd",
            "parts/a.fcbak",
            "parts/a.FCStd~",
            "~$assembly.FCStd",
            "parts/a.bak",
            "parts/a.tmp",
            "parts/a.swp",
            ".parametron-workspace.json",
            ".tmp-workspace-1",
        ] {
            assert!(
                is_ignored_workspace_path(ignored),
                "expected ignored: {ignored}"
            );
        }
        for kept in [
            "parts/a.FCStd",
            "parts/a.FCStdTemplate",
            "notes/readme.md",
            "parts/a.svg",
        ] {
            assert!(!is_ignored_workspace_path(kept), "expected kept: {kept}");
        }
        assert_eq!(
            normalize_checkin_message("a\tb\r\nc").expect("normalize"),
            Some("a    b\nc".to_string())
        );
        assert_eq!(normalize_checkin_message("  \n\t ").expect("blank"), None);
        assert!(normalize_checkin_message(&"a".repeat(MAX_CHECKIN_MESSAGE_CHARS)).is_ok());
        assert_eq!(
            normalize_checkin_message(&"a".repeat(MAX_CHECKIN_MESSAGE_CHARS + 1))
                .expect_err("too long")
                .code(),
            "invalid_message"
        );
    }

    #[tokio::test]
    async fn failed_previous_checkin_intent_rotates_idempotency_key_and_recovers_without_manual_key(
    ) {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let dir = TestDir::new("checkin-recovery");
        let checkin_keys = Arc::new(Mutex::new(Vec::<String>::new()));
        let checkin_keys_for_server = Arc::clone(&checkin_keys);
        let checkin_calls = Arc::new(AtomicUsize::new(0));
        let checkin_calls_for_server = Arc::clone(&checkin_calls);
        let server = FakeServer::start(move |request| {
            match (request.method.as_str(), request.path.as_str()) {
                ("POST", "/api/v1/repos/7/checkout") => FakeResponse::json(
                    200,
                    json!({
                        "repo_id": 7,
                        "project_id": 3,
                        "branch": "main",
                        "base_commit_sha": "base-1",
                        "lock_scope": "repo",
                        "lock_group_id": "group-r",
                        "files": [{
                            "path": "parts/a.FCStd",
                            "sha256": sha(b"old"),
                            "size_bytes": 3,
                            "base_commit_sha": "base-1",
                            "locked": true,
                            "writable": true,
                            "lock_id": 10,
                            "lock_group_id": "group-r",
                            "download_url": "/api/v1/objects/a?signature=secret"
                        }],
                        "partial": false,
                        "conflicts": [],
                        "excluded_paths": []
                    }),
                ),
                ("GET", "/api/v1/objects/a?signature=secret") => FakeResponse::text(200, "old"),
                ("POST", "/api/v1/repos/7/objects") => {
                    let body: serde_json::Value =
                        serde_json::from_str(&request.body).expect("object json");
                    let digest = body["sha256"].as_str().expect("sha").to_string();
                    FakeResponse::json(
                        200,
                        json!({
                            "sha256": digest,
                            "size_bytes": body["size_bytes"],
                            "upload_url": format!("/api/v1/objects/upload/{digest}?signature=secret"),
                            "expires_at": "2099-01-01T00:00:00Z",
                            "already_present": false
                        }),
                    )
                }
                ("PUT", path) if path.starts_with("/api/v1/objects/upload/") => {
                    FakeResponse::text(200, "ok")
                }
                ("POST", "/api/v1/repos/7/checkin") => {
                    let body: serde_json::Value =
                        serde_json::from_str(&request.body).expect("checkin json");
                    checkin_keys_for_server
                        .lock()
                        .expect("keys")
                        .push(body["idempotency_key"].as_str().expect("key").to_string());
                    let call = checkin_calls_for_server.fetch_add(1, Ordering::SeqCst) + 1;
                    match call {
                        1 => FakeResponse::json(
                            503,
                            json!({"error": {"code": "storage_failed", "message": "temporary outage"}}),
                        ),
                        2 => FakeResponse::json(
                            409,
                            json!({"error": {"code": "idempotency_conflict", "message": "check-in intent previously failed; use a new idempotency key"}}),
                        ),
                        _ => FakeResponse::json(
                            200,
                            json!({
                                "repo_id": 7,
                                "branch": "main",
                                "base_commit_sha": "base-1",
                                "commit_sha": "commit-2",
                                "request_hash": "hash",
                                "idempotency_key": "new-key",
                                "changed_paths": ["parts/a.FCStd"]
                            }),
                        ),
                    }
                }
                _ => FakeResponse::json(
                    404,
                    json!({"error": {"code": "not_found", "message": "not found"}}),
                ),
            }
        });
        let service = service(&server, &dir.path);
        let folder = dir.path.join("workspace-folder");
        service
            .checkout_repository(
                &folder,
                "alpha",
                "part",
                7,
                CheckoutRequest {
                    scope: Some("repo".to_string()),
                    branch: Some("main".to_string()),
                    paths: Vec::new(),
                    partial: Some(false),
                    create_branch: None,
                    start_point: None,
                },
                WorkspaceLabels::default(),
            )
            .await
            .expect("checkout");
        let repo_root = folder.join("alpha").join("part");
        let file = repo_root.join("parts/a.FCStd");
        fs::write(&file, b"edited-local").expect("edit");
        let first = service
            .check_in(&repo_root, WorkspaceCheckinOptions::default())
            .await
            .expect_err("first attempt fails");
        assert_eq!(first.code(), "storage_failed");
        assert_eq!(fs::read(&file).expect("local file"), b"edited-local");
        let pending = Workspace::load(&repo_root)
            .expect("load")
            .metadata
            .pending_checkin
            .expect("pending");
        let recovered = service
            .check_in(&repo_root, WorkspaceCheckinOptions::default())
            .await
            .expect("automatic recovery");
        assert_eq!(recovered.result.commit_sha, "commit-2");
        assert_eq!(recovered.metadata.base_commit_sha, "commit-2");
        assert!(recovered.metadata.pending_checkin.is_none());
        assert!(fs::metadata(&file).expect("meta").permissions().readonly());
        assert!(!fs::read(&file).expect("content").is_empty());
        let keys = checkin_keys.lock().expect("keys").clone();
        assert_eq!(keys.len(), 3);
        assert_eq!(keys[0], pending.idempotency_key);
        assert_eq!(keys[1], pending.idempotency_key);
        assert_ne!(keys[2], pending.idempotency_key);
        assert!(Workspace::load(&repo_root)
            .expect("reload")
            .detect_changes()
            .expect("changes")
            .is_empty());
    }
}
