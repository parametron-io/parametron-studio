//! WorkItem, attachment, and pull-request review/release foundations.
//!
//! PDM owns WorkItem/PR policy, workflows, RBAC, attachment quota, presigned
//! object transfers, and merge semantics. Studio validates local attachment
//! files early, routes every call through `PdmClient`, materializes attachment
//! downloads through `ContentCache`, strips presigned URLs from returned
//! metadata, and preserves stable PDM error codes/details for diagnostics.

use std::collections::BTreeSet;
use std::fmt;
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::cache::{CacheDownloadOutcome, CacheError, ContentCache};
use crate::error::PdmError;
use crate::pdm::model::{
    AddCommentRequest, AddPullRequestReviewRequest, AddRelationRequest, CreateIssueRequest,
    CreatePullRequestRequest, ObjectUploadTarget, PatchWorkItemRequest, PullRequestDiffQuery,
    PullRequestReviewRequestRecord, ReleasePullRequestRequest, RepoDiffResult,
    SetLinkedPathsRequest, WorkItem, WorkItemAttachment, WorkItemAttachmentList,
    WorkItemAttachmentRequest, WorkItemComment, WorkItemQuery, WorkItemRelation, WorkItemReview,
    WorkItemsResponse,
};
use crate::pdm::PdmClient;

/// PDM maximum attachment object size (25 MiB).
pub const MAX_ATTACHMENT_BYTES: i64 = 25 << 20;
const ATTACHMENT_PREVIEW_MAX_BYTES: u64 = 256 * 1024;
const ATTACHMENT_PATH_MAX: usize = 255;

/// Canonical attachment content-type allowlist mirrored from PDM.
pub const ALLOWED_ATTACHMENT_CONTENT_TYPES: &[&str] = &[
    "application/pdf",
    "application/json",
    "application/zip",
    "application/gzip",
    "application/step",
    "application/dxf",
    "application/iges",
    "application/octet-stream",
    "model/stl",
    "text/plain",
    "text/markdown",
    "text/csv",
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
];

const DENIED_ATTACHMENT_EXTENSIONS: &[&str] = &[
    ".exe", ".dll", ".so", ".dylib", ".bin", ".sh", ".bash", ".zsh", ".bat", ".cmd", ".ps1", ".js",
    ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".html", ".htm", ".xhtml", ".svg", ".php", ".py", ".rb",
    ".pl", ".jar", ".msi", ".com", ".scr", ".hta", ".vbs", ".vbe", ".wsf", ".wsh",
];

/// Stable workflow error classification; no tokens or presigned URLs appear in
/// Display output. PDM errors keep their details accessible for safe mapping.
#[derive(Debug, Clone, PartialEq)]
pub enum WorkflowError {
    Pdm(PdmError),
    Cache(CacheError),
    InvalidInput {
        code: &'static str,
        message: &'static str,
    },
    Io {
        operation: &'static str,
        kind: std::io::ErrorKind,
    },
    /// No answer to a merge, and the pull request has this state now.
    MergeUnanswered {
        number: i64,
        state: String,
    },
    /// No answer to a merge, and the server still works on it.
    MergeRunning {
        number: i64,
    },
    /// No answer to a merge, and the pull request could not be read.
    MergeResultUnknown {
        number: i64,
    },
}

impl WorkflowError {
    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::Pdm(error) => error.code(),
            Self::Cache(error) => error.code(),
            Self::InvalidInput { code, .. } => code,
            Self::Io { .. } => "workflow_io_failed",
            Self::MergeUnanswered { .. } => "merge_unanswered",
            Self::MergeRunning { .. } => "merge_in_progress",
            Self::MergeResultUnknown { .. } => "merge_result_unknown",
        }
    }

    /// Safe structured details (diagnostics/conflicts/workflow guards) exposed
    /// to the UI through IPC after redaction.
    #[must_use]
    pub fn safe_details(&self) -> Option<Value> {
        match self {
            Self::Pdm(error) => error.details().map(redact_details),
            _ => None,
        }
    }
}

impl fmt::Display for WorkflowError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Pdm(error) => write!(f, "{error}"),
            Self::Cache(error) => write!(f, "{error}"),
            Self::InvalidInput { message, .. } => f.write_str(message),
            Self::Io { operation, kind } => {
                write!(f, "workflow I/O failed during {operation}: {kind}")
            }
            Self::MergeUnanswered { number, state } => {
                let still = if state == "open" { "still " } else { "" };
                write!(
                    f,
                    "The server did not answer the merge. Pull request #{number} is {still}{state}."
                )
            }
            Self::MergeRunning { number } => write!(
                f,
                "The server did not answer yet. It is still working on the merge of pull request #{number}."
            ),
            Self::MergeResultUnknown { number } => write!(
                f,
                "The server did not answer the merge. Pull request #{number} may be merged. Look at it again before you try again."
            ),
        }
    }
}

impl std::error::Error for WorkflowError {}

impl From<PdmError> for WorkflowError {
    fn from(value: PdmError) -> Self {
        Self::Pdm(value)
    }
}

impl From<CacheError> for WorkflowError {
    fn from(value: CacheError) -> Self {
        Self::Cache(value)
    }
}

fn io_error(operation: &'static str, error: std::io::Error) -> WorkflowError {
    WorkflowError::Io {
        operation,
        kind: error.kind(),
    }
}

/// Redact sensitive URL/secret/token keys recursively and bound text length.
fn redact_details(value: &Value) -> Value {
    redact_value(value, 0)
}

fn redact_value(value: &Value, depth: usize) -> Value {
    if depth > 4 {
        return Value::String("[truncated]".to_string());
    }
    match value {
        Value::Object(map) => {
            let mut output = serde_json::Map::new();
            for (key, item) in map {
                let lower = key.to_ascii_lowercase();
                if [
                    "secret",
                    "token",
                    "password",
                    "authorization",
                    "credential",
                    "url",
                    "signature",
                ]
                .iter()
                .any(|needle| lower.contains(needle))
                {
                    continue;
                }
                output.insert(key.clone(), redact_value(item, depth + 1));
            }
            Value::Object(output)
        }
        Value::Array(items) => Value::Array(
            items
                .iter()
                .map(|item| redact_value(item, depth + 1))
                .collect(),
        ),
        Value::String(text) => {
            if let Some(sanitized) = sanitize_string(text) {
                Value::String(sanitized)
            } else {
                Value::String(text.chars().take(4096).collect())
            }
        }
        other => other.clone(),
    }
}

fn sanitize_string(text: &str) -> Option<String> {
    let trimmed = text.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return Some("[redacted-url]".to_string());
    }
    if trimmed.contains("signature=") || trimmed.contains("Authorization:") {
        return Some("[REDACTED]".to_string());
    }
    None
}

/// WorkItem detail aggregate with comments.
#[derive(Debug, Clone, PartialEq)]
pub struct WorkItemDetail {
    pub work_item: WorkItem,
    pub comments: Vec<WorkItemComment>,
}

/// Attachment upload outcome (no presigned URLs).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachmentUploadOutcome {
    pub attachment: WorkItemAttachment,
    pub uploaded: bool,
    pub skipped_present: bool,
}

/// Attachment download outcome backed by the local content cache.
#[derive(Debug, Clone, PartialEq)]
pub struct AttachmentDownloadView {
    pub attachment: WorkItemAttachment,
    pub download: CacheDownloadOutcome,
    pub text_content: Option<String>,
    pub text_truncated: bool,
}

/// Pull request detail with reviews and hydrated live head.
#[derive(Debug, Clone, PartialEq)]
pub struct PullRequestDetail {
    pub pull_request: WorkItem,
    pub reviews: Vec<WorkItemReview>,
}

/// Service for WorkItems, attachments, and PR review/release foundations.
#[derive(Clone, Debug)]
pub struct WorkflowService {
    client: PdmClient,
    cache: ContentCache,
}

impl WorkflowService {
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

    /// List work items with filters/pagination; attachment URLs are stripped.
    pub async fn list_work_items(
        &self,
        repo_id: i64,
        query: &WorkItemQuery,
    ) -> Result<WorkItemsResponse, WorkflowError> {
        let mut response = self.client.list_work_items(repo_id, query).await?;
        for item in &mut response.work_items {
            strip_work_item_urls(item);
        }
        Ok(response)
    }

    /// Hydrated WorkItem detail plus comments; attachment URLs are stripped.
    pub async fn get_work_item(
        &self,
        repo_id: i64,
        number: i64,
    ) -> Result<WorkItemDetail, WorkflowError> {
        let mut work_item = self.client.get_work_item(repo_id, number).await?;
        strip_work_item_urls(&mut work_item);
        let comments = self
            .client
            .list_work_item_comments(repo_id, number)
            .await?
            .comments;
        Ok(WorkItemDetail {
            work_item,
            comments,
        })
    }

    /// Create an issue; PDM field validation diagnostics remain in error details.
    pub async fn create_issue(
        &self,
        repo_id: i64,
        request: CreateIssueRequest,
    ) -> Result<WorkItem, WorkflowError> {
        let mut work_item = self.client.create_issue(repo_id, &request).await?;
        strip_work_item_urls(&mut work_item);
        Ok(work_item)
    }

    /// Patch WorkItem title/body/state/labels/typed fields.
    pub async fn patch_work_item(
        &self,
        repo_id: i64,
        number: i64,
        request: PatchWorkItemRequest,
    ) -> Result<WorkItem, WorkflowError> {
        let mut work_item = self
            .client
            .patch_work_item(repo_id, number, &request)
            .await?;
        strip_work_item_urls(&mut work_item);
        Ok(work_item)
    }

    pub async fn add_comment(
        &self,
        repo_id: i64,
        number: i64,
        body: &str,
    ) -> Result<WorkItemComment, WorkflowError> {
        if body.trim().is_empty() {
            return Err(WorkflowError::InvalidInput {
                code: "invalid_comment",
                message: "comment body must not be empty",
            });
        }
        Ok(self
            .client
            .add_work_item_comment(
                repo_id,
                number,
                &AddCommentRequest {
                    body: body.trim().to_string(),
                },
            )
            .await?)
    }

    pub async fn add_relation(
        &self,
        repo_id: i64,
        number: i64,
        relation_type: &str,
        target_number: i64,
    ) -> Result<WorkItemRelation, WorkflowError> {
        if relation_type != "sub_issue" && relation_type != "blocks" {
            return Err(WorkflowError::InvalidInput {
                code: "invalid_relation",
                message: "relation type must be sub_issue or blocks",
            });
        }
        if target_number <= 0 {
            return Err(WorkflowError::InvalidInput {
                code: "invalid_relation",
                message: "target work item number must be positive",
            });
        }
        Ok(self
            .client
            .add_work_item_relation(
                repo_id,
                number,
                &AddRelationRequest {
                    relation_type: relation_type.to_string(),
                    target_number,
                },
            )
            .await?)
    }

    pub async fn remove_relation(
        &self,
        repo_id: i64,
        number: i64,
        relation_type: &str,
        target_number: i64,
    ) -> Result<bool, WorkflowError> {
        if relation_type != "sub_issue" && relation_type != "blocks" {
            return Err(WorkflowError::InvalidInput {
                code: "invalid_relation",
                message: "relation type must be sub_issue or blocks",
            });
        }
        self.client
            .remove_work_item_relation(repo_id, number, relation_type, target_number)
            .await?;
        Ok(true)
    }

    pub async fn set_linked_paths(
        &self,
        repo_id: i64,
        number: i64,
        paths: Vec<String>,
    ) -> Result<crate::pdm::model::LinkedPathsResult, WorkflowError> {
        Ok(self
            .client
            .set_work_item_linked_paths(repo_id, number, &SetLinkedPathsRequest { paths })
            .await?)
    }

    /// List attachments with optional exact filters; presigned URLs stripped.
    pub async fn list_attachments(
        &self,
        repo_id: i64,
        number: i64,
        path: Option<&str>,
        content_type: Option<&str>,
        sha256: Option<&str>,
    ) -> Result<WorkItemAttachmentList, WorkflowError> {
        let mut query = Vec::new();
        if let Some(path) = path {
            query.push(("path", path));
        }
        if let Some(content_type) = content_type {
            query.push(("content_type", content_type));
        }
        if let Some(sha256) = sha256 {
            query.push(("sha256", sha256));
        }
        let mut response = self
            .client
            .list_work_item_attachments(repo_id, number, &query)
            .await?;
        for attachment in &mut response.attachments {
            strip_attachment_url(attachment);
        }
        Ok(response)
    }

    /// Validate and upload a local file as an attachment through PDM's
    /// presigned upload target, then create metadata. Presigned URLs are never
    /// returned or persisted.
    pub async fn upload_attachment(
        &self,
        repo_id: i64,
        number: i64,
        local_file_path: &Path,
        attachment_path: &str,
        content_type: &str,
    ) -> Result<AttachmentUploadOutcome, WorkflowError> {
        validate_attachment_path(attachment_path)?;
        let normalized_type = normalize_attachment_content_type(content_type)?;
        let (bytes, sha256, size_bytes) = read_local_attachment(local_file_path)?;
        if size_bytes <= 0 {
            return Err(WorkflowError::InvalidInput {
                code: "invalid_attachment_size",
                message: "attachment size must be positive",
            });
        }
        if size_bytes > MAX_ATTACHMENT_BYTES {
            return Err(WorkflowError::InvalidInput {
                code: "attachment_too_large",
                message: "attachment exceeds the 25 MiB PDM limit",
            });
        }
        let request = WorkItemAttachmentRequest {
            path: attachment_path.to_string(),
            content_type: normalized_type.clone(),
            sha256: sha256.clone(),
            size_bytes,
        };
        let target = self
            .client
            .create_attachment_upload_target(repo_id, number, &request)
            .await?;
        verify_upload_target(&target, &sha256, size_bytes)?;
        let (uploaded, skipped_present) = if target.already_present {
            (false, true)
        } else {
            self.client
                .presigned_put(&target.upload_url, &bytes, Some(&normalized_type))
                .await?;
            (true, false)
        };
        let mut attachment = self
            .client
            .create_attachment(repo_id, number, &request)
            .await?;
        strip_attachment_url(&mut attachment);
        Ok(AttachmentUploadOutcome {
            attachment,
            uploaded,
            skipped_present,
        })
    }

    /// Download an attachment through the local content cache, returning a
    /// bounded UTF-8 preview for small text-like attachments.
    pub async fn download_attachment(
        &self,
        repo_id: i64,
        number: i64,
        attachment_id: i64,
    ) -> Result<AttachmentDownloadView, WorkflowError> {
        let mut attachment = self
            .client
            .get_attachment(repo_id, number, attachment_id)
            .await?;
        strip_attachment_url(&mut attachment);
        let target = self
            .client
            .get_attachment_download_target(repo_id, number, attachment_id)
            .await?;
        let download: CacheDownloadOutcome = self
            .cache
            .ensure_downloaded(
                &self.client,
                &target.sha256,
                Some(target.size_bytes.max(0) as u64),
                &target.download_url,
            )
            .await?;
        let previewable = attachment.content_type.starts_with("text/")
            || attachment.content_type == "application/json";
        let (text_content, text_truncated) = if !previewable {
            (None, false)
        } else if attachment.size_bytes.max(0) as u64 > ATTACHMENT_PREVIEW_MAX_BYTES {
            (None, true)
        } else {
            match self
                .cache
                .read(&attachment.sha256, Some(download.entry.size_bytes))
            {
                Ok(bytes) => match String::from_utf8(bytes) {
                    Ok(text) => (Some(text), false),
                    Err(_) => (None, false),
                },
                Err(error) => return Err(WorkflowError::Cache(error)),
            }
        };
        Ok(AttachmentDownloadView {
            attachment,
            download,
            text_content,
            text_truncated,
        })
    }

    /// Delete attachment metadata only (PDM leaves the content-addressed object
    /// for orphan GC).
    pub async fn delete_attachment(
        &self,
        repo_id: i64,
        number: i64,
        attachment_id: i64,
    ) -> Result<WorkItemAttachment, WorkflowError> {
        let mut attachment = self
            .client
            .delete_attachment(repo_id, number, attachment_id)
            .await?;
        strip_attachment_url(&mut attachment);
        Ok(attachment)
    }

    pub async fn list_pull_requests(
        &self,
        repo_id: i64,
        state: Option<&str>,
    ) -> Result<WorkItemsResponse, WorkflowError> {
        let query: Vec<(&str, &str)> = state
            .map(|state| vec![("state", state)])
            .unwrap_or_default();
        let mut response = self.client.list_pull_requests(repo_id, &query).await?;
        for item in &mut response.work_items {
            strip_work_item_urls(item);
        }
        Ok(response)
    }

    pub async fn create_pull_request(
        &self,
        repo_id: i64,
        request: CreatePullRequestRequest,
    ) -> Result<WorkItem, WorkflowError> {
        let mut work_item = self.client.create_pull_request(repo_id, &request).await?;
        strip_work_item_urls(&mut work_item);
        Ok(work_item)
    }

    /// Changed files and text/binary-aware diff for one pull request at PDM's
    /// merge-base comparison point.
    pub async fn get_pull_request_diff(
        &self,
        repo_id: i64,
        number: i64,
        query: &PullRequestDiffQuery,
    ) -> Result<RepoDiffResult, WorkflowError> {
        Ok(self
            .client
            .get_pull_request_diff(repo_id, number, query)
            .await?)
    }

    pub async fn get_pull_request(
        &self,
        repo_id: i64,
        number: i64,
    ) -> Result<PullRequestDetail, WorkflowError> {
        let mut pull_request = self.client.get_pull_request(repo_id, number).await?;
        strip_work_item_urls(&mut pull_request);
        let reviews = self
            .client
            .list_pull_request_reviews(repo_id, number)
            .await?
            .reviews;
        Ok(PullRequestDetail {
            pull_request,
            reviews,
        })
    }

    pub async fn list_pull_request_reviews(
        &self,
        repo_id: i64,
        number: i64,
    ) -> Result<Vec<WorkItemReview>, WorkflowError> {
        Ok(self
            .client
            .list_pull_request_reviews(repo_id, number)
            .await?
            .reviews)
    }

    /// Ask reviewers to review again after a new source-branch commit. PDM
    /// dismisses only older outstanding changes-requested reviews and returns
    /// `new_commit_required` when a current-head blocker still exists.
    pub async fn request_pull_request_review(
        &self,
        repo_id: i64,
        number: i64,
    ) -> Result<PullRequestReviewRequestRecord, WorkflowError> {
        Ok(self
            .client
            .request_pull_request_review(repo_id, number)
            .await?)
    }

    pub async fn submit_review(
        &self,
        repo_id: i64,
        number: i64,
        status: &str,
        body: Option<String>,
        commit_sha: Option<String>,
    ) -> Result<WorkItemReview, WorkflowError> {
        if !matches!(status, "approved" | "changes_requested" | "commented") {
            return Err(WorkflowError::InvalidInput {
                code: "invalid_review",
                message: "review status must be approved, changes_requested, or commented",
            });
        }
        Ok(self
            .client
            .add_pull_request_review(
                repo_id,
                number,
                &AddPullRequestReviewRequest {
                    status: status.to_string(),
                    body: body.filter(|value| !value.trim().is_empty()),
                    commit_sha: commit_sha.filter(|value| !value.trim().is_empty()),
                },
            )
            .await?)
    }

    /// Release a pull request. Merge conflicts return PDM `merge_conflict` with
    /// structured conflict entries; callers retry with `resolution` source or
    /// target. Config-repo approval/workflow policy errors retain details.
    /// A merge has no idempotency key: when no answer comes, the state of the
    /// pull request decides what is reported.
    pub async fn release_pull_request(
        &self,
        repo_id: i64,
        number: i64,
        resolution: Option<String>,
    ) -> Result<WorkItem, WorkflowError> {
        let resolution = resolution.filter(|value| !value.trim().is_empty());
        if let Some(value) = &resolution {
            if value != "source" && value != "target" {
                return Err(WorkflowError::InvalidInput {
                    code: "invalid_resolution",
                    message: "resolution must be source or target",
                });
            }
        }
        let mut work_item = match self
            .client
            .release_pull_request(repo_id, number, &ReleasePullRequestRequest { resolution })
            .await
        {
            Err(error) if error.is_unanswered() => {
                self.state_after_unanswered_merge(repo_id, number).await?
            }
            answer => answer?,
        };
        strip_work_item_urls(&mut work_item);
        Ok(work_item)
    }

    /// The pull request when it is merged, or an error with its real state.
    async fn state_after_unanswered_merge(
        &self,
        repo_id: i64,
        number: i64,
    ) -> Result<WorkItem, WorkflowError> {
        let pull_request = self
            .client
            .get_pull_request(repo_id, number)
            .await
            .map_err(|_| WorkflowError::MergeResultUnknown { number })?;
        if pull_request.state == "released" {
            return Ok(pull_request);
        }
        let running = pull_request.mergeability.is_some_and(|mergeability| {
            mergeability
                .blockers
                .iter()
                .any(|blocker| blocker.code == "merge_in_progress")
        });
        Err(if running {
            WorkflowError::MergeRunning { number }
        } else {
            WorkflowError::MergeUnanswered {
                number,
                state: pull_request.state,
            }
        })
    }
}

fn strip_attachment_url(attachment: &mut WorkItemAttachment) {
    attachment.download_url = None;
    attachment.download_expires_at = None;
}

fn strip_work_item_urls(work_item: &mut WorkItem) {
    for attachment in &mut work_item.attachments {
        strip_attachment_url(attachment);
    }
}

fn validate_attachment_path(path: &str) -> Result<(), WorkflowError> {
    if path.is_empty()
        || path.len() > ATTACHMENT_PATH_MAX
        || path.trim() != path
        || path.starts_with('/')
        || path.ends_with('/')
        || path.contains('\\')
        || path.chars().any(char::is_control)
    {
        return Err(WorkflowError::InvalidInput {
            code: "invalid_attachment_path",
            message: "attachment path must be a safe repository-relative POSIX path",
        });
    }
    for component in path.split('/') {
        if component.is_empty() || component == "." || component == ".." {
            return Err(WorkflowError::InvalidInput {
                code: "invalid_attachment_path",
                message: "attachment path must be a safe repository-relative POSIX path",
            });
        }
    }
    let lower = path.to_ascii_lowercase();
    if DENIED_ATTACHMENT_EXTENSIONS
        .iter()
        .any(|extension| lower.ends_with(extension))
    {
        return Err(WorkflowError::InvalidInput {
            code: "invalid_attachment_path",
            message: "attachment path extension is not allowed",
        });
    }
    Ok(())
}

fn normalize_attachment_content_type(value: &str) -> Result<String, WorkflowError> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 255 || trimmed.contains(['\r', '\n', '\0']) {
        return Err(WorkflowError::InvalidInput {
            code: "invalid_attachment_type",
            message: "attachment content_type is required and must be a valid media type",
        });
    }
    let canonical = trimmed
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    if !ALLOWED_ATTACHMENT_CONTENT_TYPES.contains(&canonical.as_str()) {
        return Err(WorkflowError::InvalidInput {
            code: "invalid_attachment_type",
            message: "attachment content_type is not allowed by PDM",
        });
    }
    Ok(canonical)
}

fn read_local_attachment(path: &Path) -> Result<(Vec<u8>, String, i64), WorkflowError> {
    let metadata =
        fs::symlink_metadata(path).map_err(|error| io_error("stat local attachment", error))?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(WorkflowError::InvalidInput {
            code: "invalid_attachment_path",
            message: "attachment source must be a regular local file",
        });
    }
    if metadata.len() == 0 {
        return Err(WorkflowError::InvalidInput {
            code: "invalid_attachment_size",
            message: "attachment size must be positive",
        });
    }
    if metadata.len() as i64 > MAX_ATTACHMENT_BYTES {
        return Err(WorkflowError::InvalidInput {
            code: "attachment_too_large",
            message: "attachment exceeds the 25 MiB PDM limit",
        });
    }
    let mut file = File::open(path).map_err(|error| io_error("open local attachment", error))?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.read_to_end(&mut bytes)
        .map_err(|error| io_error("read local attachment", error))?;
    let sha256 = hex::encode(Sha256::digest(&bytes));
    let size_bytes = bytes.len() as i64;
    Ok((bytes, sha256, size_bytes))
}

fn verify_upload_target(
    target: &ObjectUploadTarget,
    sha256: &str,
    size_bytes: i64,
) -> Result<(), WorkflowError> {
    if target.sha256 != sha256 || target.size_bytes != size_bytes {
        return Err(WorkflowError::InvalidInput {
            code: "upload_target_mismatch",
            message: "PDM upload target does not match the local attachment",
        });
    }
    Ok(())
}

// Keep deterministic sets used for tests/validation helpers available.
#[allow(dead_code)]
fn _normalize_linked_paths(paths: Vec<String>) -> Vec<String> {
    let set: BTreeSet<String> = paths.into_iter().collect();
    set.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::static_token_provider;
    use crate::config::PdmClientConfig;
    use crate::pdm::model::CreateIssueRequest;
    use crate::pdm::tests::{FakeResponse, FakeServer};
    use serde_json::json;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::Duration;

    static DIR_COUNTER: AtomicU64 = AtomicU64::new(0);
    struct TestDir {
        path: std::path::PathBuf,
    }
    impl TestDir {
        fn new(tag: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "parametron-studio-workflow-{tag}-{}-{}",
                std::process::id(),
                DIR_COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).expect("dir");
            Self { path }
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    fn service(server: &FakeServer, root: &Path) -> WorkflowService {
        let config = PdmClientConfig::builder(&server.base_url)
            .allow_insecure_http(true)
            .request_timeout(Duration::from_secs(2))
            .retry_policy(0, Duration::from_millis(1))
            .build()
            .expect("config");
        let client =
            PdmClient::new(config, static_token_provider("pdp_sess_workflow")).expect("client");
        WorkflowService::new(
            client,
            ContentCache::with_root(root.join("cache")).expect("cache"),
        )
    }

    fn work_item_payload(number: i64) -> serde_json::Value {
        json!({
            "id": 100 + number,
            "repo_id": 7,
            "number": number,
            "kind": "issue",
            "issue_type_slug": "defect",
            "title": "Bearing overheating",
            "body": "Check tolerance",
            "state": "open",
            "author_id": 1,
            "labels": ["mechanical"],
            "fields": {"priority": "high", "estimated_days": 2, "needs_review": true},
            "linked_paths": ["parts/bearing.FCStd"],
            "attachments": [{
                "id": 9,
                "work_item_id": 101,
                "repo_id": 7,
                "project_id": 3,
                "path": "reports/analysis.pdf",
                "content_type": "application/pdf",
                "size_bytes": 12,
                "sha256": "a".repeat(64),
                "uploaded_by": 1,
                "created_at": "now",
                "download_url": "/api/v1/objects/analysis?signature=secret",
                "download_expires_at": "2099-01-01T00:00:00Z"
            }],
            "relations": [{
                "id": 1,
                "src_item_id": 100 + number,
                "dst_item_id": 102,
                "src_number": number,
                "dst_number": 2,
                "relation_type": "sub_issue",
                "created_at": "now"
            }],
            "reviews": [],
            "created_at": "now",
            "updated_at": "now"
        })
    }

    #[tokio::test]
    async fn work_item_filters_detail_comments_relations_links_and_field_diagnostics() {
        let server = FakeServer::start(|request| {
            match (request.method.as_str(), request.path.as_str()) {
            ("GET", "/api/v1/repos/7/work-items?kind=issue&state=open&issue_type=defect&limit=50&offset=0") => FakeResponse::json(
                200,
                json!({"work_items":[work_item_payload(1)],"total":1,"limit":50,"offset":0}),
            ),
            ("GET", "/api/v1/repos/7/work-items/1") => FakeResponse::json(200, work_item_payload(1)),
            ("GET", "/api/v1/repos/7/work-items/1/comments") => FakeResponse::json(
                200,
                json!({"comments":[{"id":1,"work_item_id":101,"author_id":1,"author_username":"alice","body":"first","created_at":"now"}]}),
            ),
            ("POST", "/api/v1/repos/7/work-items/1/comments") => {
                let parsed: serde_json::Value = serde_json::from_str(&request.body).expect("comment json");
                assert_eq!(parsed["body"], "looks good");
                FakeResponse::json(200, json!({"id":2,"work_item_id":101,"author_id":1,"author_username":"alice","body":"looks good","created_at":"now"}))
            }
            ("POST", "/api/v1/repos/7/work-items/1/relations") => {
                let parsed: serde_json::Value = serde_json::from_str(&request.body).expect("relation json");
                assert_eq!(parsed["relation_type"], "blocks");
                assert_eq!(parsed["target_number"], 5);
                FakeResponse::json(200, json!({"id":2,"src_item_id":101,"dst_item_id":105,"src_number":1,"dst_number":5,"relation_type":"blocks","created_at":"now"}))
            }
            ("DELETE", "/api/v1/repos/7/work-items/1/relations/blocks/5") => FakeResponse::json(200, json!({"deleted":true})),
            ("PUT", "/api/v1/repos/7/work-items/1/linked-paths") => {
                let parsed: serde_json::Value = serde_json::from_str(&request.body).expect("links json");
                assert_eq!(parsed["paths"], json!(["parts/bearing.FCStd", "docs/spec.md"]));
                FakeResponse::json(200, json!({"work_item_id":101,"number":1,"paths":["parts/bearing.FCStd","docs/spec.md"]}))
            }
            ("POST", "/api/v1/repos/7/work-items") => FakeResponse::json(
                400,
                json!({"error":{"code":"invalid_work_item_fields","message":"work item fields are invalid","details":{"diagnostics":[{"field":"estimated_days","code":"invalid_value","message":"must be a number"}]}}}),
            ),
            _ => FakeResponse::json(404, json!({"error":{"code":"not_found","message":"not found"}})),
        }
        });
        let dir = TestDir::new("items");
        let service = service(&server, &dir.path);
        let list = service
            .list_work_items(
                7,
                &WorkItemQuery {
                    kind: Some("issue".to_string()),
                    state: Some("open".to_string()),
                    issue_type: Some("defect".to_string()),
                    limit: Some(50),
                    offset: Some(0),
                    ..WorkItemQuery::default()
                },
            )
            .await
            .expect("list");
        assert_eq!(list.work_items.len(), 1);
        assert!(list.work_items[0].attachments[0].download_url.is_none());
        assert!(!format!("{list:?}").contains("signature"));
        let detail = service.get_work_item(7, 1).await.expect("detail");
        assert_eq!(detail.comments.len(), 1);
        assert_eq!(detail.work_item.fields["priority"], "high");
        assert!(detail.work_item.attachments[0].download_url.is_none());
        assert_eq!(detail.work_item.linked_paths, vec!["parts/bearing.FCStd"]);
        let comment = service
            .add_comment(7, 1, " looks good ")
            .await
            .expect("comment");
        assert_eq!(comment.body, "looks good");
        let invalid_comment = service.add_comment(7, 1, "  ").await.expect_err("empty");
        assert_eq!(invalid_comment.code(), "invalid_comment");
        let relation = service
            .add_relation(7, 1, "blocks", 5)
            .await
            .expect("relation");
        assert_eq!(relation.relation_type, "blocks");
        assert_eq!(
            service
                .add_relation(7, 1, "duplicates", 5)
                .await
                .expect_err("invalid relation")
                .code(),
            "invalid_relation"
        );
        assert!(service
            .remove_relation(7, 1, "blocks", 5)
            .await
            .expect("remove relation"));
        let paths = service
            .set_linked_paths(
                7,
                1,
                vec![
                    "parts/bearing.FCStd".to_string(),
                    "docs/spec.md".to_string(),
                ],
            )
            .await
            .expect("links");
        assert_eq!(paths.work_item_id, 101);
        assert_eq!(paths.paths.len(), 2);
        let field_error = service
            .create_issue(
                7,
                CreateIssueRequest {
                    issue_type: "defect".to_string(),
                    title: "x".to_string(),
                    body: None,
                    labels: None,
                    fields: Some(json!({"estimated_days": "three"})),
                },
            )
            .await
            .expect_err("invalid fields");
        assert_eq!(field_error.code(), "invalid_work_item_fields");
        let details = field_error.safe_details().expect("details");
        assert_eq!(details["diagnostics"][0]["field"], "estimated_days");
        assert_eq!(details["diagnostics"][0]["code"], "invalid_value");
        assert!(!format!("{field_error:?}").contains("pdp_sess_workflow"));
    }

    #[tokio::test]
    async fn attachment_upload_validation_presigned_upload_download_cache_delete_and_quota_errors()
    {
        let content = b"attachment-content";
        let sha = {
            use sha2::{Digest, Sha256};
            hex::encode(Sha256::digest(content))
        };
        let sha_expected = sha.clone();
        let server = FakeServer::start(move |request| {
            match (request.method.as_str(), request.path.as_str()) {
                ("POST", "/api/v1/repos/7/work-items/1/attachments/upload-target") => {
                    let parsed: serde_json::Value =
                        serde_json::from_str(&request.body).expect("target json");
                    if parsed["path"] == "quota.txt" {
                        return FakeResponse::json(
                            409,
                            json!({"error":{"code":"quota_exceeded","message":"project storage quota exceeded"}}),
                        );
                    }
                    FakeResponse::json(
                        200,
                        json!({
                            "sha256": sha,
                            "size_bytes": content.len(),
                            "upload_url": format!("/api/v1/objects/upload/{sha}?signature=secret"),
                            "expires_at": "2099-01-01T00:00:00Z",
                            "already_present": parsed["path"] == "present.txt"
                        }),
                    )
                }
                ("PUT", path) if path.starts_with("/api/v1/objects/upload/") => {
                    assert_eq!(request.body, String::from_utf8_lossy(content));
                    assert!(!request.headers.contains_key("authorization"));
                    FakeResponse::text(200, "ok")
                }
                ("POST", "/api/v1/repos/7/work-items/1/attachments") => {
                    let parsed: serde_json::Value =
                        serde_json::from_str(&request.body).expect("create json");
                    FakeResponse::json(
                        201,
                        json!({
                            "id": 11,
                            "work_item_id": 101,
                            "repo_id": 7,
                            "project_id": 3,
                            "path": parsed["path"],
                            "content_type": parsed["content_type"],
                            "size_bytes": parsed["size_bytes"],
                            "sha256": parsed["sha256"],
                            "uploaded_by": 1,
                            "created_at": "now",
                            "download_url": "/api/v1/objects/attachment?signature=secret",
                            "download_expires_at": "2099-01-01T00:00:00Z"
                        }),
                    )
                }
                ("GET", "/api/v1/repos/7/work-items/1/attachments/11") => FakeResponse::json(
                    200,
                    json!({
                        "id": 11,"work_item_id":101,"repo_id":7,"project_id":3,"path":"note.txt","content_type":"text/plain","size_bytes":content.len(),"sha256":sha,"uploaded_by":1,"created_at":"now","download_url":"/api/v1/objects/a?signature=secret"
                    }),
                ),
                ("GET", "/api/v1/repos/7/work-items/1/attachments/11/download") => {
                    FakeResponse::json(
                        200,
                        json!({
                            "attachment_id":11,"path":"note.txt","content_type":"text/plain","sha256":sha,"size_bytes":content.len(),"download_url":"/api/v1/objects/a?signature=secret","expires_at":"2099-01-01T00:00:00Z"
                        }),
                    )
                }
                ("GET", "/api/v1/objects/a?signature=secret") => {
                    FakeResponse::text(200, "attachment-content")
                }
                ("DELETE", "/api/v1/repos/7/work-items/1/attachments/11") => FakeResponse::json(
                    200,
                    json!({
                        "id":11,"work_item_id":101,"repo_id":7,"project_id":3,"path":"note.txt","content_type":"text/plain","size_bytes":content.len(),"sha256":sha,"uploaded_by":1,"created_at":"now","download_url":"/api/v1/objects/a?signature=secret"
                    }),
                ),
                ("GET", "/api/v1/repos/7/work-items/1/attachments?path=note.txt") => {
                    FakeResponse::json(
                        200,
                        json!({
                            "work_item_id":101,"number":1,"attachments":[{"id":11,"work_item_id":101,"repo_id":7,"project_id":3,"path":"note.txt","content_type":"text/plain","size_bytes":content.len(),"sha256":sha,"uploaded_by":1,"created_at":"now","download_url":"/api/v1/objects/a?signature=secret"}]
                        }),
                    )
                }
                _ => FakeResponse::json(
                    404,
                    json!({"error":{"code":"not_found","message":"not found"}}),
                ),
            }
        });
        let dir = TestDir::new("attachments");
        let service = service(&server, &dir.path);
        let local = dir.path.join("note.txt");
        fs::write(&local, content).expect("write local");

        // Local validation feed: bad path, content type, empty file.
        let bad_path = service
            .upload_attachment(7, 1, &local, "../escape.txt", "text/plain")
            .await
            .expect_err("path");
        assert_eq!(bad_path.code(), "invalid_attachment_path");
        let denied_ext = service
            .upload_attachment(7, 1, &local, "script.sh", "text/plain")
            .await
            .expect_err("extension");
        assert_eq!(denied_ext.code(), "invalid_attachment_path");
        let bad_type = service
            .upload_attachment(7, 1, &local, "note.txt", "text/html")
            .await
            .expect_err("type");
        assert_eq!(bad_type.code(), "invalid_attachment_type");
        let empty = dir.path.join("empty.txt");
        fs::write(&empty, b"").expect("empty");
        let empty_error = service
            .upload_attachment(7, 1, &empty, "empty.txt", "text/plain")
            .await
            .expect_err("empty");
        assert_eq!(empty_error.code(), "invalid_attachment_size");
        let big = dir.path.join("big.bin");
        let big_file = File::create(&big).expect("sparse file");
        big_file
            .set_len((MAX_ATTACHMENT_BYTES + 1) as u64)
            .expect("set len");
        drop(big_file);
        let too_large = service
            .upload_attachment(7, 1, &big, "big.pdf", "application/pdf")
            .await
            .expect_err("too large");
        assert_eq!(too_large.code(), "attachment_too_large");

        let uploaded = service
            .upload_attachment(7, 1, &local, "note.txt", "text/plain; charset=utf-8")
            .await
            .expect("upload");
        assert!(uploaded.uploaded);
        assert!(!uploaded.skipped_present);
        assert_eq!(uploaded.attachment.content_type, "text/plain");
        assert!(uploaded.attachment.download_url.is_none());
        assert_eq!(uploaded.attachment.sha256, sha_expected);
        assert!(!format!("{uploaded:?}").contains("signature"));
        let present = service
            .upload_attachment(7, 1, &local, "present.txt", "text/plain")
            .await
            .expect("present");
        assert!(!present.uploaded);
        assert!(present.skipped_present);
        let quota = service
            .upload_attachment(7, 1, &local, "quota.txt", "text/plain")
            .await
            .expect_err("quota");
        assert_eq!(quota.code(), "quota_exceeded");

        let listed = service
            .list_attachments(7, 1, Some("note.txt"), None, None)
            .await
            .expect("list attachments");
        assert_eq!(listed.attachments.len(), 1);
        assert!(listed.attachments[0].download_url.is_none());
        let download = service
            .download_attachment(7, 1, 11)
            .await
            .expect("download");
        assert!(!download.download.hit);
        assert_eq!(download.text_content.as_deref(), Some("attachment-content"));
        assert!(!download.text_truncated);
        // The file stays in the cache while the download needs it.
        let clean = crate::cache::GcOptions {
            max_bytes: Some(0),
            ..Default::default()
        };
        let report = service.cache().gc(&clean).expect("gc");
        assert_eq!(report.skipped_in_use, 1);
        let second = service.download_attachment(7, 1, 11).await.expect("cached");
        assert!(second.download.hit);
        assert_eq!(second.download.bytes_downloaded, 0);
        let deleted = service
            .delete_attachment(7, 1, 11)
            .await
            .expect("delete metadata");
        assert!(deleted.download_url.is_none());
        let upload_requests: Vec<_> = server
            .requests()
            .into_iter()
            .filter(|request| request.method == "PUT")
            .collect();
        assert_eq!(upload_requests.len(), 1);
        assert!(!upload_requests[0].path.contains("pdp_sess_workflow"));
    }

    #[tokio::test]
    async fn pull_request_review_release_conflict_resolution_and_policy_errors() {
        let server = FakeServer::start(|request| {
            match (request.method.as_str(), request.path.as_str()) {
                ("GET", "/api/v1/repos/7/pull-requests?state=open") => FakeResponse::json(
                    200,
                    json!({"work_items":[{
                    "id":201,"repo_id":7,"number":1,"kind":"pr","title":"Release bearing fix","body":"","state":"open","author_id":1,"source_branch":"feature/fix","target_branch":"main","head_sha":"a".repeat(40),"labels":[],"fields":{},"linked_paths":[],"attachments":[],"relations":[],"reviews":[],"created_at":"now","updated_at":"now"
                }],"total":1,"limit":50,"offset":0}),
                ),
                ("GET", "/api/v1/repos/7/pull-requests/1") => FakeResponse::json(
                    200,
                    json!({
                        "id":201,"repo_id":7,"number":1,"kind":"pr","title":"Release bearing fix","state":"open","source_branch":"feature/fix","target_branch":"main","head_sha":"a".repeat(40),"attachments":[],"relations":[],"reviews":[],"created_at":"now","updated_at":"now"
                    }),
                ),
                ("GET", "/api/v1/repos/7/pull-requests/1/reviews") => FakeResponse::json(
                    200,
                    json!({
                        "reviews":[{"id":1,"work_item_id":201,"reviewer_id":2,"reviewer_username":"bob","status":"approved","commit_sha":"a".repeat(40),"body":"lgtm","created_at":"now"}]
                    }),
                ),
                ("POST", "/api/v1/repos/7/pull-requests/1/reviews") => {
                    let parsed: serde_json::Value =
                        serde_json::from_str(&request.body).expect("review json");
                    if parsed["status"] == "approved" {
                        FakeResponse::json(
                            201,
                            json!({"id":2,"work_item_id":201,"reviewer_id":3,"reviewer_username":"carol","status":"approved","commit_sha":"a".repeat(40),"body":"ok","created_at":"now"}),
                        )
                    } else {
                        FakeResponse::json(
                            409,
                            json!({"error":{"code":"workflow_guard_failed","message":"workflow guard failed","details":{"workflow":"default","event":"pr.review_submitted","rule":"lock-guard","guard":"no_active_lock","failedGuards":["no_active_lock"]}}}),
                        )
                    }
                }
                ("POST", "/api/v1/repos/7/pull-requests/1/release") => {
                    let parsed: serde_json::Value =
                        serde_json::from_str(&request.body).expect("release json");
                    if parsed.get("resolution").and_then(|v| v.as_str()) == Some("source") {
                        FakeResponse::json(
                            200,
                            json!({
                                "id":201,"repo_id":7,"number":1,"kind":"pr","title":"Release bearing fix","state":"released","source_branch":"feature/fix","target_branch":"main","head_sha":"a".repeat(40),"attachments":[],"relations":[],"reviews":[],"created_at":"now","updated_at":"now"
                            }),
                        )
                    } else {
                        FakeResponse::json(
                            409,
                            json!({"error":{"code":"merge_conflict","message":"pull request has merge conflicts; provide resolution source or target","details":{"conflicts":[
                                {"path":"parts/a.FCStd","kind":"binary","reason":"both_modified"},
                                {"path":"docs/spec.md","kind":"text","reason":"both_modified"}
                            ]}}}),
                        )
                    }
                }
                ("POST", "/api/v1/repos/7/pull-requests/2/release") => FakeResponse::json(
                    409,
                    json!({"error":{"code":"approval_required","message":"config repository pull request requires an approved review","details":{"workflow":"config","event":"pr.merged","rule":"config-approval","guard":"approved_review"}}}),
                ),
                ("POST", "/api/v1/repos/7/pull-requests/3/release") => FakeResponse::json(
                    409,
                    json!({"error":{"code":"invalid_work_item_state","message":"only open pull requests can be released","details":{"state":"released"}}}),
                ),
                _ => FakeResponse::json(
                    404,
                    json!({"error":{"code":"not_found","message":"not found"}}),
                ),
            }
        });
        let dir = TestDir::new("prs");
        let service = service(&server, &dir.path);
        let list = service
            .list_pull_requests(7, Some("open"))
            .await
            .expect("pr list");
        assert_eq!(list.work_items[0].kind, "pr");
        let detail = service.get_pull_request(7, 1).await.expect("pr detail");
        assert_eq!(detail.reviews.len(), 1);
        assert_eq!(detail.pull_request.source_branch, "feature/fix");
        let review = service
            .submit_review(7, 1, "approved", Some("ok".to_string()), None)
            .await
            .expect("review");
        assert_eq!(review.status, "approved");
        let invalid_review = service
            .submit_review(7, 1, "lgtm", None, None)
            .await
            .expect_err("invalid status");
        assert_eq!(invalid_review.code(), "invalid_review");
        let guard = service
            .submit_review(7, 1, "commented", Some("note".to_string()), None)
            .await
            .expect_err("guard");
        assert_eq!(guard.code(), "workflow_guard_failed");
        let guard_details = guard.safe_details().expect("guard details");
        assert_eq!(guard_details["workflow"], "default");
        assert_eq!(guard_details["guard"], "no_active_lock");

        let conflict = service
            .release_pull_request(7, 1, None)
            .await
            .expect_err("merge conflict");
        assert_eq!(conflict.code(), "merge_conflict");
        let conflicts = conflict.safe_details().expect("conflict details");
        assert_eq!(conflicts["conflicts"][0]["path"], "parts/a.FCStd");
        assert_eq!(conflicts["conflicts"][0]["kind"], "binary");
        assert_eq!(conflicts["conflicts"][0]["reason"], "both_modified");
        let resolved = service
            .release_pull_request(7, 1, Some("source".to_string()))
            .await
            .expect("resolved release");
        assert_eq!(resolved.state, "released");
        let invalid_resolution = service
            .release_pull_request(7, 1, Some("both".to_string()))
            .await
            .expect_err("invalid resolution");
        assert_eq!(invalid_resolution.code(), "invalid_resolution");
        let approval = service
            .release_pull_request(7, 2, None)
            .await
            .expect_err("approval required");
        assert_eq!(approval.code(), "approval_required");
        let approval_details = approval.safe_details().expect("approval details");
        assert_eq!(approval_details["workflow"], "config");
        let state_error = service
            .release_pull_request(7, 3, None)
            .await
            .expect_err("state");
        assert_eq!(state_error.code(), "invalid_work_item_state");
        assert_eq!(
            state_error.safe_details().expect("state")["state"],
            "released"
        );
    }

    /// Merge pull request 5 when the server gives `answer` to the merge and
    /// `after` to the question for its state.
    async fn merge_with(
        answer: FakeResponse,
        after: FakeResponse,
    ) -> (FakeServer, Result<WorkItem, WorkflowError>) {
        let server = FakeServer::start(move |request| {
            match (request.method.as_str(), request.path.as_str()) {
                ("POST", "/api/v1/repos/7/pull-requests/5/release") => answer.clone(),
                ("GET", "/api/v1/repos/7/pull-requests/5") => after.clone(),
                _ => FakeResponse::text(404, "not found"),
            }
        });
        let dir = TestDir::new("merge-answer");
        let config = PdmClientConfig::builder(&server.base_url)
            .allow_insecure_http(true)
            .request_timeout(Duration::from_secs(2))
            .long_answer_timeout(Duration::from_millis(200))
            .retry_policy(0, Duration::from_millis(1))
            .build()
            .expect("config");
        let client =
            PdmClient::new(config, static_token_provider("pdp_sess_merge")).expect("client");
        let cache = ContentCache::with_root(dir.path.join("cache")).expect("cache");
        let result = WorkflowService::new(client, cache)
            .release_pull_request(7, 5, None)
            .await;
        (server, result)
    }

    fn no_answer() -> FakeResponse {
        FakeResponse::text(200, "").delayed(Duration::from_millis(500))
    }

    fn pull_request_in(state: &str, blockers: serde_json::Value) -> FakeResponse {
        FakeResponse::json(
            200,
            json!({
                "id": 201, "repo_id": 7, "number": 5, "kind": "pr", "title": "Brake fix",
                "source_branch": "feature/brake", "target_branch": "main", "state": state,
                "mergeability": {"mergeable": true, "blockers": blockers}
            }),
        )
    }

    fn requested(server: &FakeServer) -> Vec<String> {
        let requests = server.requests();
        requests
            .iter()
            .map(|request| request.method.clone())
            .collect()
    }

    #[tokio::test]
    async fn a_merge_without_an_answer_that_was_done_is_a_success() {
        // The limit is over, a proxy gave up, or the answer was cut off.
        for answer in [
            no_answer(),
            FakeResponse::text(504, "<html>Gateway Timeout</html>"),
            FakeResponse::text(200, ""),
        ] {
            let (server, result) = merge_with(answer, pull_request_in("released", json!([]))).await;
            assert_eq!(result.expect("merged").state, "released");
            assert_eq!(requested(&server), ["POST", "GET"]);
        }
    }

    #[tokio::test]
    async fn a_merge_without_an_answer_reports_the_real_state() {
        let running = json!([{"code": "merge_in_progress", "message": "merge in progress"}]);
        for (after, code, text) in [
            (
                pull_request_in("open", json!([])),
                "merge_unanswered",
                "still open",
            ),
            (
                pull_request_in("closed", json!([])),
                "merge_unanswered",
                "is closed",
            ),
            (
                pull_request_in("open", running),
                "merge_in_progress",
                "still working",
            ),
            (
                FakeResponse::text(503, "down"),
                "merge_result_unknown",
                "may be merged",
            ),
        ] {
            let (server, result) = merge_with(no_answer(), after).await;
            let error = result.expect_err("not merged");
            assert_eq!(error.code(), code);
            assert!(error.to_string().contains(text), "{error}");
            assert_eq!(requested(&server), ["POST", "GET"]);
        }
    }

    #[tokio::test]
    async fn a_refused_merge_does_not_ask_for_the_state() {
        let refusal = json!({"error": {"code": "approval_required", "message": "needs approval"}});
        let (server, result) = merge_with(
            FakeResponse::json(409, refusal),
            pull_request_in("open", json!([])),
        )
        .await;
        assert_eq!(result.expect_err("refused").code(), "approval_required");
        assert_eq!(requested(&server), ["POST"]);
    }

    #[test]
    fn attachment_validation_mirrors_pdm_contract_limits() {
        assert!(validate_attachment_path("reports/analysis.pdf").is_ok());
        assert_eq!(
            validate_attachment_path("script.exe")
                .expect_err("exe")
                .code(),
            "invalid_attachment_path"
        );
        assert_eq!(
            normalize_attachment_content_type("application/pdf; charset=binary").expect("pdf"),
            "application/pdf"
        );
        assert_eq!(
            normalize_attachment_content_type("text/html")
                .expect_err("html")
                .code(),
            "invalid_attachment_type"
        );
        assert_eq!(MAX_ATTACHMENT_BYTES, 25 * 1024 * 1024);
        assert!(ALLOWED_ATTACHMENT_CONTENT_TYPES.contains(&"application/step"));
    }
    #[tokio::test]
    async fn pull_request_create_diff_and_mergeability_mapping() {
        let server = FakeServer::start(|request| {
            match (request.method.as_str(), request.path.as_str()) {
                ("POST", "/api/v1/repos/7/pull-requests") => {
                    let body: serde_json::Value =
                        serde_json::from_str(&request.body).expect("create body");
                    assert_eq!(body["title"], "Brake fix");
                    assert_eq!(body["source_branch"], "feature/brake");
                    assert_eq!(body["target_branch"], "main");
                    assert_eq!(body["body"], "Description");
                    FakeResponse::json(
                        201,
                        json!({
                            "id": 201, "repo_id": 7, "number": 5, "kind": "pr", "title": "Brake fix",
                            "source_branch": "feature/brake", "target_branch": "main", "state": "open",
                            "head_sha": "a".repeat(40), "attachments": [], "relations": [], "reviews": [],
                            "mergeability": {"mergeable": false, "blockers": [
                                {"code": "merge_conflict", "message": "Pull request has merge conflicts"}
                            ]},
                            "created_at": "now", "updated_at": "now"
                        }),
                    )
                }
                ("GET", "/api/v1/repos/7/pull-requests/5/diff?limit=2&offset=1") => {
                    FakeResponse::json(
                        200,
                        json!({
                            "repo_id": 7,
                            "commit_sha": "b".repeat(40),
                            "base_sha": "c".repeat(40),
                            "files": [
                                {"path": "docs/spec.md", "change_type": "modified", "binary": false,
                                 "old_size_bytes": 1, "new_size_bytes": 2, "diff": "-a\n+b"},
                                {"path": "parts/a.FCStd", "change_type": "added", "binary": true,
                                 "old_size_bytes": 0, "new_size_bytes": 10,
                                 "binary_summary": "binary file added"}
                            ],
                            "total": 2, "limit": 2, "offset": 1
                        }),
                    )
                }
                ("GET", "/api/v1/repos/7/pull-requests/5") => FakeResponse::json(
                    200,
                    json!({
                        "id": 201, "repo_id": 7, "number": 5, "kind": "pr", "title": "Brake fix",
                        "source_branch": "feature/brake", "target_branch": "main", "state": "open",
                        "head_sha": "a".repeat(40), "attachments": [], "relations": [], "reviews": [],
                        "mergeability": {"mergeable": false, "blockers": [
                            {"code": "changes_requested_blocked", "message": "Changes requested"},
                            {"code": "merge_conflict", "message": "Pull request has merge conflicts",
                             "details": {"conflicts": [{"path": "parts/a.FCStd", "kind": "binary"}]}}
                        ]},
                        "created_at": "now", "updated_at": "now"
                    }),
                ),
                ("GET", "/api/v1/repos/7/pull-requests/5/reviews") => {
                    FakeResponse::json(200, json!({"reviews": []}))
                }
                _ => FakeResponse::json(
                    404,
                    json!({"error": {"code": "not_found", "message": "not found"}}),
                ),
            }
        });
        let dir = TestDir::new("pr-create-diff");
        let service = service(&server, &dir.path);
        let created = service
            .create_pull_request(
                7,
                CreatePullRequestRequest {
                    title: "Brake fix".to_string(),
                    source_branch: "feature/brake".to_string(),
                    target_branch: "main".to_string(),
                    body: Some("Description".to_string()),
                    labels: None,
                },
            )
            .await
            .expect("create PR");
        assert_eq!(created.number, 5);
        let mergeability = created.mergeability.expect("create mergeability");
        assert!(!mergeability.mergeable);
        assert_eq!(mergeability.blockers[0].code, "merge_conflict");

        let diff = service
            .get_pull_request_diff(
                7,
                5,
                &PullRequestDiffQuery {
                    path: None,
                    limit: Some(2),
                    offset: Some(1),
                },
            )
            .await
            .expect("PR diff");
        assert_eq!(diff.total, 2);
        assert_eq!(diff.base_sha, "c".repeat(40));
        assert_eq!(diff.commit_sha, "b".repeat(40));
        assert!(!diff.files[0].binary);
        assert_eq!(diff.files[0].diff, "-a\n+b");
        assert!(diff.files[1].binary);
        assert_eq!(diff.files[1].binary_summary, "binary file added");
        assert!(diff.files[1].diff.is_empty());

        let detail = service.get_pull_request(7, 5).await.expect("PR detail");
        let detail_mergeability = detail
            .pull_request
            .mergeability
            .expect("detail mergeability");
        assert!(!detail_mergeability.mergeable);
        let codes: Vec<_> = detail_mergeability
            .blockers
            .iter()
            .map(|blocker| blocker.code.as_str())
            .collect();
        assert_eq!(codes, vec!["changes_requested_blocked", "merge_conflict"]);
        assert!(detail_mergeability.blockers[1].details.is_some());
    }
    #[tokio::test]
    async fn request_pull_request_review_uses_typed_contract() {
        let server = FakeServer::start(|request| {
            match (request.method.as_str(), request.path.as_str()) {
                ("POST", "/api/v1/repos/7/pull-requests/5/request-review") => {
                    assert_eq!(request.body.trim(), "{}");
                    FakeResponse::json(
                        200,
                        json!({
                            "id": 3, "repo_id": 7, "work_item_id": 201, "pull_request_number": 5,
                            "requested_by": 1, "requested_by_username": "alice",
                            "source_head": "c".repeat(40),
                            "dismissed_review_ids": [9, 10], "dismissed_count": 2,
                            "remaining_current_head_review_ids": [11], "created_at": "now"
                        }),
                    )
                }
                _ => FakeResponse::json(
                    404,
                    json!({"error": {"code": "not_found", "message": "not found"}}),
                ),
            }
        });
        let dir = TestDir::new("request-review");
        let service = service(&server, &dir.path);
        let marker = service
            .request_pull_request_review(7, 5)
            .await
            .expect("request review");
        assert_eq!(marker.id, 3);
        assert_eq!(marker.pull_request_number, 5);
        assert_eq!(marker.requested_by_username, "alice");
        assert_eq!(marker.dismissed_review_ids, vec![9, 10]);
        assert_eq!(marker.dismissed_count, 2);
        assert_eq!(marker.remaining_current_head_review_ids, vec![11]);
        assert_eq!(marker.source_head, "c".repeat(40));
    }
}
