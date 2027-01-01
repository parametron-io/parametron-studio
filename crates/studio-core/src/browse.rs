//! Read-only PDM repository browsing service.
//!
//! All operations call PDM read-only browsing endpoints through [`PdmClient`]
//! and never create locks, mutate refs, or emit audit events. File content is
//! materialized through [`ContentCache`] using presigned download targets.

use std::fmt;

use crate::cache::{CacheDownloadOutcome, CacheError, ContentCache};
use crate::error::PdmError;
use crate::pdm::model::{
    CommitDiffQuery, CommitListQuery, DiffQuery, Project, ProjectsResponse, RepoCommit,
    RepoCommitChanges, RepoCommitList, RepoDiffResult, RepoFileMetadata, RepoFileQuery,
    RepoTreeQuery, RepoTreeResult, RepositoriesResponse, Repository,
};
use crate::pdm::PdmClient;

/// Default maximum text preview bytes returned by `file_content`.
pub const DEFAULT_PREVIEW_MAX_BYTES: u64 = 256 * 1024;

/// Browsing service error with stable classification.
#[derive(Debug, Clone, PartialEq)]
pub enum BrowseError {
    Pdm(PdmError),
    Cache(CacheError),
}

impl BrowseError {
    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::Pdm(error) => error.code(),
            Self::Cache(error) => error.code(),
        }
    }
}

impl fmt::Display for BrowseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Pdm(error) => write!(f, "{error}"),
            Self::Cache(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for BrowseError {}

impl From<PdmError> for BrowseError {
    fn from(value: PdmError) -> Self {
        Self::Pdm(value)
    }
}

impl From<CacheError> for BrowseError {
    fn from(value: CacheError) -> Self {
        Self::Cache(value)
    }
}

/// File metadata plus cache/content outcome for read-only previews.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileContentView {
    pub metadata: RepoFileMetadata,
    pub download: CacheDownloadOutcome,
    pub text_content: Option<String>,
    pub text_truncated: bool,
}

/// Read-only browsing facade over the PDM client and local content cache.
#[derive(Clone)]
pub struct BrowseService {
    client: PdmClient,
    cache: ContentCache,
}

impl fmt::Debug for BrowseService {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BrowseService")
            .field("base_url", &self.client.base_url())
            .field("cache_root", &self.cache.root())
            .finish_non_exhaustive()
    }
}

impl BrowseService {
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

    /// List visible projects in deterministic slug order.
    pub async fn projects(&self, include_archived: bool) -> Result<Vec<Project>, BrowseError> {
        let mut response: ProjectsResponse = self.client.list_projects(include_archived).await?;
        response.projects.sort_by(|left, right| {
            left.slug
                .cmp(&right.slug)
                .then_with(|| left.id.cmp(&right.id))
        });
        Ok(response.projects)
    }

    /// List visible repositories in deterministic slug order.
    pub async fn repositories(
        &self,
        project: &str,
        include_archived: bool,
    ) -> Result<Vec<Repository>, BrowseError> {
        let mut response: RepositoriesResponse = self
            .client
            .list_repositories(project, include_archived)
            .await?;
        response.repositories.sort_by(|left, right| {
            left.slug
                .cmp(&right.slug)
                .then_with(|| left.id.cmp(&right.id))
        });
        Ok(response.repositories)
    }

    /// List a paginated read-only repository tree page.
    pub async fn tree(
        &self,
        repo_id: i64,
        query: &RepoTreeQuery,
    ) -> Result<RepoTreeResult, BrowseError> {
        let mut result = self.client.list_repository_tree(repo_id, query).await?;
        result
            .entries
            .sort_by(|left, right| left.path.cmp(&right.path));
        Ok(result)
    }

    /// Read file metadata without downloading content.
    pub async fn file_metadata(
        &self,
        repo_id: i64,
        path: &str,
        query: &RepoFileQuery,
    ) -> Result<RepoFileMetadata, BrowseError> {
        Ok(self
            .client
            .get_repository_file(repo_id, path, query)
            .await?)
    }

    /// Ensure a file is cached via its presigned download target and optionally
    /// return a bounded UTF-8 preview for non-binary files.
    pub async fn file_content(
        &self,
        repo_id: i64,
        path: &str,
        query: &RepoFileQuery,
        max_preview_bytes: u64,
    ) -> Result<FileContentView, BrowseError> {
        let metadata = self
            .client
            .get_repository_file(repo_id, path, query)
            .await?;
        let download_target = self
            .client
            .get_repository_file_download_target(repo_id, path, query)
            .await?;
        let download = self
            .cache
            .ensure_downloaded(
                &self.client,
                &metadata.sha256,
                Some(metadata.size_bytes.max(0) as u64),
                &download_target.download_url,
            )
            .await?;
        let (text_content, text_truncated) = if metadata.binary {
            (None, false)
        } else if metadata.size_bytes.max(0) as u64 > max_preview_bytes {
            (None, true)
        } else {
            match self
                .cache
                .read(&metadata.sha256, Some(download.entry.size_bytes))
            {
                Ok(bytes) => match String::from_utf8(bytes) {
                    Ok(text) => (Some(text), false),
                    Err(_) => (None, false),
                },
                Err(error) => return Err(BrowseError::Cache(error)),
            }
        };
        Ok(FileContentView {
            metadata,
            download,
            text_content,
            text_truncated,
        })
    }

    /// List newest-first commit history page.
    pub async fn commits(
        &self,
        repo_id: i64,
        query: &CommitListQuery,
    ) -> Result<RepoCommitList, BrowseError> {
        Ok(self.client.list_repository_commits(repo_id, query).await?)
    }

    /// Read one commit's metadata.
    pub async fn commit(&self, repo_id: i64, commit_sha: &str) -> Result<RepoCommit, BrowseError> {
        Ok(self
            .client
            .get_repository_commit(repo_id, commit_sha)
            .await?)
    }

    /// List changed paths for one commit page.
    pub async fn commit_changes(
        &self,
        repo_id: i64,
        commit_sha: &str,
        query: &CommitDiffQuery,
    ) -> Result<RepoCommitChanges, BrowseError> {
        Ok(self
            .client
            .list_repository_commit_changes(repo_id, commit_sha, query)
            .await?)
    }

    /// Text/binary-aware diff for one commit against a base/first parent.
    pub async fn commit_diff(
        &self,
        repo_id: i64,
        commit_sha: &str,
        query: &CommitDiffQuery,
    ) -> Result<RepoDiffResult, BrowseError> {
        Ok(self
            .client
            .get_repository_commit_diff(repo_id, commit_sha, query)
            .await?)
    }

    /// Compare two commits with text/binary-aware diff output.
    pub async fn compare(
        &self,
        repo_id: i64,
        query: &DiffQuery,
    ) -> Result<RepoDiffResult, BrowseError> {
        Ok(self
            .client
            .compare_repository_commits(repo_id, query)
            .await?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::static_token_provider;
    use crate::cache::GcOptions;
    use crate::config::PdmClientConfig;
    use crate::pdm::model::RepoFileQuery;
    use crate::pdm::tests::{FakeResponse, FakeServer};
    use serde_json::json;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::Duration;

    static DIR_COUNTER: AtomicU64 = AtomicU64::new(0);
    struct TestDir {
        path: PathBuf,
    }
    impl TestDir {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "parametron-studio-browse-test-{}-{}",
                std::process::id(),
                DIR_COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = std::fs::remove_dir_all(&path);
            Self { path }
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    fn client_for(server: &FakeServer) -> PdmClient {
        let config = PdmClientConfig::builder(&server.base_url)
            .allow_insecure_http(true)
            .request_timeout(Duration::from_secs(2))
            .retry_policy(0, Duration::from_millis(1))
            .build()
            .expect("config");
        PdmClient::new(config, static_token_provider("pdp_api_secret")).expect("client")
    }

    #[tokio::test]
    async fn projects_repositories_sort_deterministically_and_forward_include_archived() {
        let server = FakeServer::start(|request| match request.path.as_str() {
            "/api/v1/projects?include_archived=true" => FakeResponse::json(
                200,
                json!({"projects":[
                    {"id":2,"slug":"zeta","name":"Zeta","ownerId":1,"visibility":"private","degradedPolicy":false,"createdAt":"now"},
                    {"id":1,"slug":"alpha","name":"Alpha","ownerId":1,"visibility":"public","degradedPolicy":false,"createdAt":"now"}
                ]}),
            ),
            "/api/v1/projects/alpha/repos?include_archived=true" => FakeResponse::json(
                200,
                json!({"repositories":[
                    {"id":9,"projectId":1,"slug":"z-repo","defaultBranch":"main","visibility":"private","isConfigRepo":false,"createdAt":"now"},
                    {"id":8,"projectId":1,"slug":"a-repo","defaultBranch":"main","visibility":"public","isConfigRepo":false,"createdAt":"now"}
                ]}),
            ),
            _ => FakeResponse::text(404, "not found"),
        });
        let dir = TestDir::new();
        let cache = ContentCache::with_root(&dir.path).expect("cache");
        let service = BrowseService::new(client_for(&server), cache);
        let projects = service.projects(true).await.expect("projects");
        assert_eq!(
            projects
                .iter()
                .map(|project| project.slug.as_str())
                .collect::<Vec<_>>(),
            vec!["alpha", "zeta"]
        );
        let repos = service.repositories("alpha", true).await.expect("repos");
        assert_eq!(
            repos
                .iter()
                .map(|repo| repo.slug.as_str())
                .collect::<Vec<_>>(),
            vec!["a-repo", "z-repo"]
        );
        assert_eq!(
            server.requests()[0]
                .headers
                .get("authorization")
                .map(String::as_str),
            Some("Bearer pdp_api_secret")
        );
    }

    #[tokio::test]
    async fn tree_commits_changes_and_diffs_forward_pagination_and_markers() {
        let server = FakeServer::start(|request| match request.path.as_str() {
            "/api/v1/repos/7/tree?branch=main&path=src&recursive=false&limit=2&offset=3" => {
                FakeResponse::json(
                    200,
                    json!({"repo_id":7,"branch":"main","commit_sha":"abc","path":"src","recursive":false,"entries":[
                    {"path":"src/b.txt","name":"b.txt","type":"file","sha256":"b","size_bytes":2},
                    {"path":"src/a.txt","name":"a.txt","type":"file","sha256":"a","size_bytes":1}
                ],"total":4,"limit":2,"offset":3}),
                )
            }
            "/api/v1/repos/7/commits?branch=main&limit=1&offset=1" => FakeResponse::json(
                200,
                json!({"repo_id":7,"branch":"main","start_commit_sha":"abc","commits":[
                    {"sha":"1111111111111111111111111111111111111111","subject":"second","author_name":"A","author_email":"a@x","authored_at":"2026-01-01T00:00:00Z","committed_at":"2026-01-01T00:00:00Z"}
                ],"total":2,"limit":1,"offset":1}),
            ),
            "/api/v1/repos/7/commits/abc/changes?limit=1" => FakeResponse::json(
                200,
                json!({"repo_id":7,"commit_sha":"abc","base_sha":"def","changes":[
                    {"path":"part.FCStd","change_type":"modified","binary":true,"old_size_bytes":10,"new_size_bytes":12}
                ],"total":1,"limit":1,"offset":0}),
            ),
            "/api/v1/repos/7/commits/abc/diff?path=part.FCStd&limit=1" => FakeResponse::json(
                200,
                json!({"repo_id":7,"base_sha":"def","commit_sha":"abc","files":[
                    {"path":"part.FCStd","change_type":"modified","binary":true,"old_size_bytes":10,"new_size_bytes":12,"binary_summary":"binary changed","truncated":false},
                    {"path":"docs/a.md","change_type":"modified","binary":false,"old_size_bytes":10,"new_size_bytes":12,"diff":"@@ -1 +1 @@\n-old\n+new\n","truncated":true}
                ],"total":2,"limit":1,"offset":0}),
            ),
            "/api/v1/repos/7/commits/abc" => FakeResponse::json(
                200,
                json!({"sha":"abc","subject":"first","author_name":"A","author_email":"a@x","authored_at":"2026-01-01T00:00:00Z","committed_at":"2026-01-01T00:00:00Z","parents":[]}),
            ),
            _ => FakeResponse::text(404, "not found"),
        });
        let dir = TestDir::new();
        let cache = ContentCache::with_root(&dir.path).expect("cache");
        let service = BrowseService::new(client_for(&server), cache);
        let tree = service
            .tree(
                7,
                &RepoTreeQuery {
                    branch: Some("main".to_string()),
                    path: Some("src".to_string()),
                    recursive: Some(false),
                    limit: Some(2),
                    offset: Some(3),
                    ..RepoTreeQuery::default()
                },
            )
            .await
            .expect("tree");
        assert_eq!(tree.total, 4);
        assert_eq!(tree.limit, 2);
        assert_eq!(tree.offset, 3);
        assert_eq!(
            tree.entries
                .iter()
                .map(|entry| entry.path.as_str())
                .collect::<Vec<_>>(),
            vec!["src/a.txt", "src/b.txt"]
        );
        let commits = service
            .commits(
                7,
                &CommitListQuery {
                    branch: Some("main".to_string()),
                    limit: Some(1),
                    offset: Some(1),
                    ..CommitListQuery::default()
                },
            )
            .await
            .expect("commits");
        assert_eq!(commits.total, 2);
        assert_eq!(
            commits.commits[0].sha,
            "1111111111111111111111111111111111111111"
        );
        let changes = service
            .commit_changes(
                7,
                "abc",
                &CommitDiffQuery {
                    limit: Some(1),
                    ..CommitDiffQuery::default()
                },
            )
            .await
            .expect("changes");
        assert!(changes.changes[0].binary);
        let diff = service
            .commit_diff(
                7,
                "abc",
                &CommitDiffQuery {
                    path: Some("part.FCStd".to_string()),
                    limit: Some(1),
                    ..CommitDiffQuery::default()
                },
            )
            .await
            .expect("diff");
        assert!(diff.files[0].binary);
        assert_eq!(diff.files[0].binary_summary, "binary changed");
        assert!(!diff.files[0].truncated);
        assert!(diff.files[1].truncated);
        assert!(diff.files[1].diff.contains("+new"));
        let commit = service.commit(7, "abc").await.expect("commit");
        assert_eq!(commit.subject, "first");
    }

    #[tokio::test]
    async fn file_content_uses_cache_hits_and_reports_binary_truncation() {
        let content = b"hello from pdm\n";
        let digest = {
            use sha2::{Digest, Sha256};
            hex::encode(Sha256::digest(content))
        };
        let binary_content = b"\x00\x01\x02binary-cad";
        let binary_digest = {
            use sha2::{Digest, Sha256};
            hex::encode(Sha256::digest(binary_content))
        };
        let large_text = vec![b'a'; 64];
        let large_digest = {
            use sha2::{Digest, Sha256};
            hex::encode(Sha256::digest(&large_text))
        };
        let server = FakeServer::start(move |request| {
            let path = request.path.as_str();
            match path {
                "/api/v1/repos/7/files/docs/a.txt?branch=main" => FakeResponse::json(
                    200,
                    json!({"repo_id":7,"branch":"main","commit_sha":"abc","path":"docs/a.txt","sha256":digest,"size_bytes":content.len(),"binary":false}),
                ),
                "/api/v1/repos/7/file-download?branch=main&path=docs%2Fa.txt" => {
                    FakeResponse::json(
                        200,
                        json!({"repo_id":7,"branch":"main","commit_sha":"abc","path":"docs/a.txt","sha256":digest,"size_bytes":content.len(),"binary":false,"download_url":"/api/v1/objects/plain?signature=secret","expires_at":"2099-01-01T00:00:00Z"}),
                    )
                }
                "/api/v1/repos/7/files/part.FCStd" => FakeResponse::json(
                    200,
                    json!({"repo_id":7,"commit_sha":"abc","path":"part.FCStd","sha256":binary_digest,"size_bytes":binary_content.len(),"binary":true}),
                ),
                "/api/v1/repos/7/file-download?path=part.FCStd" => FakeResponse::json(
                    200,
                    json!({"repo_id":7,"commit_sha":"abc","path":"part.FCStd","sha256":binary_digest,"size_bytes":binary_content.len(),"binary":true,"download_url":"/api/v1/objects/binary?signature=secret","expires_at":"2099-01-01T00:00:00Z"}),
                ),
                "/api/v1/objects/plain?signature=secret" => {
                    FakeResponse::text(200, "hello from pdm\n")
                }
                "/api/v1/objects/binary?signature=secret" => {
                    FakeResponse::text(200, "\0\u{1}\u{2}binary-cad")
                }
                _ if path == "/api/v1/repos/7/files/large.txt" => FakeResponse::json(
                    200,
                    json!({"repo_id":7,"commit_sha":"abc","path":"large.txt","sha256":large_digest,"size_bytes":large_text.len(),"binary":false}),
                ),
                _ if path == "/api/v1/repos/7/file-download?path=large.txt" => FakeResponse::json(
                    200,
                    json!({"repo_id":7,"commit_sha":"abc","path":"large.txt","sha256":large_digest,"size_bytes":large_text.len(),"binary":false,"download_url":"/api/v1/objects/large?signature=secret","expires_at":"2099-01-01T00:00:00Z"}),
                ),
                _ if path == "/api/v1/objects/large?signature=secret" => {
                    FakeResponse::text(200, &"a".repeat(64))
                }
                _ => FakeResponse::text(
                    404,
                    r#"{"error":{"code":"file_not_found","message":"missing"}}"#,
                ),
            }
        });
        let dir = TestDir::new();
        let cache = ContentCache::with_root(&dir.path).expect("cache");
        let service = BrowseService::new(client_for(&server), cache.clone());
        let query = RepoFileQuery {
            branch: Some("main".to_string()),
            commit: None,
        };
        let first = service
            .file_content(7, "docs/a.txt", &query, DEFAULT_PREVIEW_MAX_BYTES)
            .await
            .expect("text content");
        assert!(!first.metadata.binary);
        assert!(!first.download.hit);
        assert_eq!(first.text_content.as_deref(), Some("hello from pdm\n"));
        assert!(!first.text_truncated);
        assert!(first.metadata.download_url.is_none());
        assert!(!format!("{first:?}").contains("secret"));
        // The file stays in the cache while the preview needs it.
        let clean = GcOptions {
            max_bytes: Some(0),
            ..GcOptions::default()
        };
        assert_eq!(cache.gc(&clean).expect("gc").skipped_in_use, 1);
        let second = service
            .file_content(7, "docs/a.txt", &query, DEFAULT_PREVIEW_MAX_BYTES)
            .await
            .expect("cached content");
        assert!(second.download.hit);
        assert_eq!(second.download.bytes_downloaded, 0);
        assert_eq!(second.text_content.as_deref(), Some("hello from pdm\n"));

        let binary = service
            .file_content(
                7,
                "part.FCStd",
                &RepoFileQuery::default(),
                DEFAULT_PREVIEW_MAX_BYTES,
            )
            .await
            .expect("binary content");
        assert!(binary.metadata.binary);
        assert!(binary.text_content.is_none());
        assert!(!binary.text_truncated);
        assert!(!binary.download.hit);
        assert_eq!(
            binary.download.bytes_downloaded,
            binary_content.len() as u64
        );

        let truncated = service
            .file_content(7, "large.txt", &RepoFileQuery::default(), 10)
            .await
            .expect("truncated text");
        assert!(truncated.text_truncated);
        assert!(truncated.text_content.is_none());
        assert_eq!(truncated.download.entry.size_bytes, 64);

        // PDM 404 maps to a stable code; presigned URLs never appear in errors.
        let error = service
            .file_content(
                7,
                "missing.txt",
                &RepoFileQuery::default(),
                DEFAULT_PREVIEW_MAX_BYTES,
            )
            .await
            .expect_err("missing");
        assert_eq!(error.code(), "file_not_found");
        assert!(!format!("{error} {error:?}").contains("secret"));
    }

    #[tokio::test]
    async fn invalid_path_and_rbac_errors_preserve_pdm_codes() {
        let server = FakeServer::start(|request| match request.path.as_str() {
            "/api/v1/repos/7/tree?path=..%2Fescape&limit=1" => FakeResponse::json(
                400,
                json!({"error":{"code":"invalid_path","message":"invalid path"}}),
            ),
            "/api/v1/repos/7/commits/abc/diff?path=secret&limit=1" => FakeResponse::json(
                403,
                json!({"error":{"code":"forbidden","message":"repo:read required"}}),
            ),
            "/api/v1/repos/7/commits/def/changes?limit=1" => FakeResponse::json(
                401,
                json!({"error":{"code":"unauthorized","message":"bad token"}}),
            ),
            _ => FakeResponse::json(
                404,
                json!({"error":{"code":"commit_not_found","message":"missing"}}),
            ),
        });
        let dir = TestDir::new();
        let cache = ContentCache::with_root(&dir.path).expect("cache");
        let service = BrowseService::new(client_for(&server), cache);
        let invalid = service
            .tree(
                7,
                &RepoTreeQuery {
                    path: Some("../escape".to_string()),
                    limit: Some(1),
                    ..RepoTreeQuery::default()
                },
            )
            .await
            .expect_err("invalid path");
        assert_eq!(invalid.code(), "invalid_path");
        let forbidden = service
            .commit_diff(
                7,
                "abc",
                &CommitDiffQuery {
                    path: Some("secret".to_string()),
                    limit: Some(1),
                    ..CommitDiffQuery::default()
                },
            )
            .await
            .expect_err("forbidden");
        assert_eq!(forbidden.code(), "forbidden");
        let unauthorized = service
            .commit_changes(
                7,
                "def",
                &CommitDiffQuery {
                    limit: Some(1),
                    ..CommitDiffQuery::default()
                },
            )
            .await
            .expect_err("unauthorized");
        assert_eq!(unauthorized.code(), "unauthorized");
        let missing = service
            .commit_changes(
                7,
                "missing",
                &CommitDiffQuery {
                    limit: Some(1),
                    ..CommitDiffQuery::default()
                },
            )
            .await
            .expect_err("missing");
        assert_eq!(missing.code(), "commit_not_found");
    }
}
