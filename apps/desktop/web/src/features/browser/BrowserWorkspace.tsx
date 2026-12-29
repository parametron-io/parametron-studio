/* eslint-disable react-hooks/set-state-in-effect -- read-only PDM fetch effects synchronize remote data into view state. */
import { useEffect, useMemo, useState } from "react";

import { VirtualList } from "../../components/VirtualList";
import {
  browseCommit,
  browseCommitChanges,
  browseCommitDiff,
  browseCommits,
  browseFileContent,
  browseFileMetadata,
  browseProjects,
  browseRepositories,
  browseTree,
  type BrowseCommit,
  type BrowseCommitChangesResponse,
  type BrowseCommitListResponse,
  type BrowseDiffResponse,
  type BrowseFileContentResponse,
  type BrowseFileMetadata,
  type BrowseProject,
  type BrowseRepository,
  type BrowseTreeEntry,
  type BrowseTreeResponse,
} from "../../lib/browse";
import { reportFrontendError } from "../../lib/diagnostics";
import { reportNetworkError, reportSessionError } from "../../lib/requestStatus";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { EmptyState, catalogue } from "../../ui";
import "./browser.css";

const SELECTION_STORAGE_KEY = "parametron-studio:browser-selection";
const TREE_PAGE_SIZE = 100;
const COMMIT_PAGE_SIZE = 50;

type BrowserMode = "files" | "history";

interface BrowserSelection {
  projectSlug?: string;
  repoSlug?: string;
  branch?: string;
  mode: BrowserMode;
  treePath: string;
  selectedFile: string;
  commitSha?: string;
}

interface BrowserErrorView {
  code: string;
  message: string;
}

const DEFAULT_SELECTION: BrowserSelection = {
  mode: "files",
  treePath: "",
  selectedFile: "",
};

function loadSelection(): BrowserSelection {
  if (typeof window === "undefined" || !window.localStorage) {
    return DEFAULT_SELECTION;
  }
  try {
    const raw = window.localStorage.getItem(SELECTION_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_SELECTION;
    }
    const parsed = JSON.parse(raw) as Partial<BrowserSelection>;
    return {
      projectSlug: typeof parsed.projectSlug === "string" ? parsed.projectSlug : undefined,
      repoSlug: typeof parsed.repoSlug === "string" ? parsed.repoSlug : undefined,
      branch: typeof parsed.branch === "string" ? parsed.branch : undefined,
      mode: parsed.mode === "history" ? "history" : "files",
      treePath: typeof parsed.treePath === "string" ? parsed.treePath : "",
      selectedFile: typeof parsed.selectedFile === "string" ? parsed.selectedFile : "",
      commitSha: typeof parsed.commitSha === "string" ? parsed.commitSha : undefined,
    };
  } catch {
    return DEFAULT_SELECTION;
  }
}

function saveSelection(selection: BrowserSelection) {
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(SELECTION_STORAGE_KEY, JSON.stringify(selection));
  } catch {
    // Selection persistence is best-effort and non-secret.
  }
}

function describeError(error: unknown, fallback: string): BrowserErrorView {
  reportFrontendError("browse", error);
  reportNetworkError(error);
  reportSessionError(error);
  let rawCode = "unknown";
  let rawMessage = error instanceof Error ? error.message : fallback;
  if (typeof error === "object" && error !== null) {
    const candidate = error as { code?: unknown; message?: unknown };
    if (typeof candidate.code === "string") {
      rawCode = candidate.code;
    }
    if (typeof candidate.message === "string") {
      rawMessage = candidate.message;
    }
  } else if (typeof error === "string") {
    try {
      const parsed = JSON.parse(error) as { code?: unknown; message?: unknown };
      if (typeof parsed.code === "string") {
        rawCode = parsed.code;
      }
      if (typeof parsed.message === "string") {
        rawMessage = parsed.message;
      }
    } catch {
      rawMessage = error;
    }
  }
  let message = rawMessage || fallback;
  switch (rawCode) {
    case "unauthorized":
    case "authentication_required":
    case "session_expired":
      message = "Your PDM session is not valid. Sign in again to continue.";
      break;
    case "forbidden":
      message = "You do not have permission to view this repository resource.";
      break;
    case "not_found":
    case "repository_not_found":
    case "project_not_found":
    case "file_not_found":
    case "commit_not_found":
    case "branch_not_found":
      message = "The requested repository resource was not found.";
      break;
    case "invalid_path":
      message = "The repository path is invalid.";
      break;
    case "cache_unavailable":
      message = "The local content cache is unavailable.";
      break;
    default:
      break;
  }
  return { code: rawCode, message };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function shortSha(sha: string): string {
  return sha.slice(0, 10);
}

function parentPath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  parts.pop();
  return parts.join("/");
}

function ErrorAlert({ error }: { error: BrowserErrorView }) {
  return (
    <div className="browser-error" role="alert">
      <strong>{error.code}</strong>
      <span>{error.message}</span>
    </div>
  );
}

export interface BrowserWorkspaceProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  scope?: {
    project: BrowseProject;
    repository: BrowseRepository;
  };
}

export function BrowserWorkspace({ connection, authenticated, scope }: BrowserWorkspaceProps) {
  const [selection, setSelection] = useState<BrowserSelection>(() => {
    const loaded = loadSelection();
    if (!scope) {
      return loaded;
    }
    return {
      ...loaded,
      projectSlug: scope.project.slug,
      repoSlug: scope.repository.slug,
      branch:
        loaded.projectSlug === scope.project.slug && loaded.repoSlug === scope.repository.slug
          ? loaded.branch
          : scope.repository.defaultBranch,
    };
  });
  const [includeArchived, setIncludeArchived] = useState(false);

  const [projects, setProjects] = useState<BrowseProject[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState<BrowserErrorView | null>(null);

  const [repositories, setRepositories] = useState<BrowseRepository[]>([]);
  const [repositoriesLoading, setRepositoriesLoading] = useState(false);
  const [repositoriesError, setRepositoriesError] = useState<BrowserErrorView | null>(null);

  const [tree, setTree] = useState<BrowseTreeResponse | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<BrowserErrorView | null>(null);
  const [treeOffset, setTreeOffset] = useState(0);

  const [fileMetadata, setFileMetadata] = useState<BrowseFileMetadata | null>(null);
  const [fileMetadataLoading, setFileMetadataLoading] = useState(false);
  const [fileMetadataError, setFileMetadataError] = useState<BrowserErrorView | null>(null);
  const [fileContent, setFileContent] = useState<BrowseFileContentResponse | null>(null);
  const [fileContentLoading, setFileContentLoading] = useState(false);
  const [fileContentError, setFileContentError] = useState<BrowserErrorView | null>(null);

  const [commitList, setCommitList] = useState<BrowseCommitListResponse | null>(null);
  const [commitsLoading, setCommitsLoading] = useState(false);
  const [commitsError, setCommitsError] = useState<BrowserErrorView | null>(null);
  const [commitOffset, setCommitOffset] = useState(0);
  const [commitDetail, setCommitDetail] = useState<BrowseCommit | null>(null);
  const [commitChanges, setCommitChanges] = useState<BrowseCommitChangesResponse | null>(null);
  const [commitDiff, setCommitDiff] = useState<BrowseDiffResponse | null>(null);
  const [commitDetailLoading, setCommitDetailLoading] = useState(false);
  const [commitDetailError, setCommitDetailError] = useState<BrowserErrorView | null>(null);

  useEffect(() => {
    saveSelection(selection);
  }, [selection]);

  const selectedProject = useMemo(
    () =>
      scope?.project ??
      projects.find((project) => project.slug === selection.projectSlug) ??
      null,
    [scope, projects, selection.projectSlug],
  );
  const selectedRepository = useMemo(
    () =>
      scope?.repository ??
      repositories.find((repo) => repo.slug === selection.repoSlug) ??
      null,
    [scope, repositories, selection.repoSlug],
  );
  const effectiveBranch = selection.branch || selectedRepository?.defaultBranch || undefined;

  useEffect(() => {
    if (!authenticated || !connection.baseUrl) {
      setProjects([]);
      setProjectsError(null);
      setProjectsLoading(false);
      return;
    }
    if (scope) {
      setProjects([scope.project]);
      setProjectsError(null);
      setProjectsLoading(false);
      return;
    }
    let active = true;
    setProjectsLoading(true);
    setProjectsError(null);
    browseProjects({ connection, includeArchived })
      .then((response) => {
        if (!active) {
          return;
        }
        setProjects(response.projects);
        setProjectsLoading(false);
        setSelection((previous) => {
          const chosen =
            response.projects.find((project) => project.slug === previous.projectSlug) ??
            response.projects[0];
          if (!chosen) {
            return {
              ...DEFAULT_SELECTION,
              mode: previous.mode,
            };
          }
          if (previous.projectSlug === chosen.slug) {
            return previous;
          }
          return {
            ...DEFAULT_SELECTION,
            projectSlug: chosen.slug,
            mode: previous.mode,
          };
        });
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setProjects([]);
        setProjectsLoading(false);
        setProjectsError(describeError(error, "Projects could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, includeArchived, scope]);

  useEffect(() => {
    if (!authenticated || !selection.projectSlug) {
      setRepositories([]);
      setRepositoriesError(null);
      setRepositoriesLoading(false);
      return;
    }
    if (scope) {
      setRepositories([scope.repository]);
      setRepositoriesError(null);
      setRepositoriesLoading(false);
      return;
    }
    let active = true;
    setRepositoriesLoading(true);
    setRepositoriesError(null);
    browseRepositories({
      connection,
      project: selection.projectSlug,
      includeArchived,
    })
      .then((response) => {
        if (!active) {
          return;
        }
        setRepositories(response.repositories);
        setRepositoriesLoading(false);
        setSelection((previous) => {
          if (previous.projectSlug !== selection.projectSlug) {
            return previous;
          }
          const chosen =
            response.repositories.find((repo) => repo.slug === previous.repoSlug) ??
            response.repositories[0];
          if (!chosen) {
            return {
              ...previous,
              repoSlug: undefined,
              branch: undefined,
              treePath: "",
              selectedFile: "",
              commitSha: undefined,
            };
          }
          if (previous.repoSlug === chosen.slug && previous.branch) {
            return previous;
          }
          return {
            ...previous,
            repoSlug: chosen.slug,
            branch: chosen.defaultBranch,
            treePath: "",
            selectedFile: "",
            commitSha: undefined,
          };
        });
        setTreeOffset(0);
        setCommitOffset(0);
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setRepositories([]);
        setRepositoriesLoading(false);
        setRepositoriesError(describeError(error, "Repositories could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, selection.projectSlug, includeArchived, scope]);

  useEffect(() => {
    if (!authenticated || !selectedRepository || selection.mode !== "files") {
      setTree(null);
      setTreeError(null);
      setTreeLoading(false);
      return;
    }
    let active = true;
    setTreeLoading(true);
    setTreeError(null);
    browseTree({
      connection,
      repoId: selectedRepository.id,
      branch: effectiveBranch,
      path: selection.treePath || undefined,
      recursive: false,
      limit: TREE_PAGE_SIZE,
      offset: treeOffset,
    })
      .then((response) => {
        if (!active) {
          return;
        }
        setTree(response);
        setTreeLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setTree(null);
        setTreeLoading(false);
        setTreeError(describeError(error, "Repository tree could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, selectedRepository, effectiveBranch, selection.mode, selection.treePath, treeOffset]);

  useEffect(() => {
    if (!authenticated || !selectedRepository || !selection.selectedFile) {
      setFileMetadata(null);
      setFileMetadataError(null);
      setFileMetadataLoading(false);
      setFileContent(null);
      setFileContentError(null);
      return;
    }
    let active = true;
    setFileMetadataLoading(true);
    setFileMetadataError(null);
    setFileContent(null);
    setFileContentError(null);
    browseFileMetadata({
      connection,
      repoId: selectedRepository.id,
      path: selection.selectedFile,
      branch: effectiveBranch,
    })
      .then((response) => {
        if (!active) {
          return;
        }
        setFileMetadata(response);
        setFileMetadataLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setFileMetadata(null);
        setFileMetadataLoading(false);
        setFileMetadataError(describeError(error, "File metadata could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, selectedRepository, effectiveBranch, selection.selectedFile]);

  useEffect(() => {
    if (!authenticated || !selectedRepository || selection.mode !== "history") {
      setCommitList(null);
      setCommitsError(null);
      setCommitsLoading(false);
      return;
    }
    let active = true;
    setCommitsLoading(true);
    setCommitsError(null);
    browseCommits({
      connection,
      repoId: selectedRepository.id,
      branch: effectiveBranch,
      limit: COMMIT_PAGE_SIZE,
      offset: commitOffset,
    })
      .then((response) => {
        if (!active) {
          return;
        }
        setCommitList(response);
        setCommitsLoading(false);
        setSelection((previous) => {
          if (previous.mode !== "history") {
            return previous;
          }
          const chosen =
            response.commits.find((commit) => commit.sha === previous.commitSha) ??
            response.commits[0];
          if (!chosen) {
            return { ...previous, commitSha: undefined };
          }
          if (previous.commitSha === chosen.sha) {
            return previous;
          }
          return { ...previous, commitSha: chosen.sha };
        });
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setCommitList(null);
        setCommitsLoading(false);
        setCommitsError(describeError(error, "Commit history could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, selectedRepository, effectiveBranch, selection.mode, commitOffset]);

  useEffect(() => {
    if (
      !authenticated ||
      !selectedRepository ||
      selection.mode !== "history" ||
      !selection.commitSha
    ) {
      setCommitDetail(null);
      setCommitChanges(null);
      setCommitDiff(null);
      setCommitDetailError(null);
      setCommitDetailLoading(false);
      return;
    }
    let active = true;
    setCommitDetailLoading(true);
    setCommitDetailError(null);
    Promise.all([
      browseCommit({
        connection,
        repoId: selectedRepository.id,
        commitSha: selection.commitSha,
      }),
      browseCommitChanges({
        connection,
        repoId: selectedRepository.id,
        commitSha: selection.commitSha,
        limit: COMMIT_PAGE_SIZE,
        offset: 0,
      }),
      browseCommitDiff({
        connection,
        repoId: selectedRepository.id,
        commitSha: selection.commitSha,
        limit: COMMIT_PAGE_SIZE,
        offset: 0,
      }),
    ])
      .then(([detail, changes, diff]) => {
        if (!active) {
          return;
        }
        setCommitDetail(detail);
        setCommitChanges(changes);
        setCommitDiff(diff);
        setCommitDetailLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setCommitDetail(null);
        setCommitChanges(null);
        setCommitDiff(null);
        setCommitDetailLoading(false);
        setCommitDetailError(describeError(error, "Commit details could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, selectedRepository, selection.mode, selection.commitSha]);

  const selectProject = (slug: string) => {
    setSelection((previous) => ({
      ...DEFAULT_SELECTION,
      projectSlug: slug,
      mode: previous.mode,
    }));
    setTreeOffset(0);
    setCommitOffset(0);
  };

  const selectRepository = (slug: string) => {
    const repository = repositories.find((repo) => repo.slug === slug);
    setSelection((previous) => ({
      ...DEFAULT_SELECTION,
      projectSlug: previous.projectSlug,
      repoSlug: slug,
      branch: repository?.defaultBranch,
      mode: previous.mode,
    }));
    setTreeOffset(0);
    setCommitOffset(0);
  };

  const setMode = (mode: BrowserMode) => {
    setSelection((previous) => ({ ...previous, mode }));
  };

  const handleTreeEntry = (entry: BrowseTreeEntry) => {
    if (entry.entryType === "directory") {
      setSelection((previous) => ({
        ...previous,
        treePath: entry.path,
        selectedFile: "",
      }));
      setTreeOffset(0);
      return;
    }
    setSelection((previous) => ({ ...previous, selectedFile: entry.path }));
  };

  const loadFileContent = async () => {
    if (!selectedRepository || !selection.selectedFile) {
      return;
    }
    setFileContentLoading(true);
    setFileContentError(null);
    try {
      const content = await browseFileContent({
        connection,
        repoId: selectedRepository.id,
        path: selection.selectedFile,
        branch: effectiveBranch,
      });
      setFileContent(content);
    } catch (error: unknown) {
      setFileContent(null);
      setFileContentError(describeError(error, "File content could not be loaded."));
    } finally {
      setFileContentLoading(false);
    }
  };

  const treeSelectedIndex = tree
    ? tree.entries.findIndex((entry) => entry.path === selection.selectedFile)
    : -1;
  const commitSelectedIndex = commitList
    ? commitList.commits.findIndex((commit) => commit.sha === selection.commitSha)
    : -1;
  const treeHasNext = tree ? tree.offset + tree.limit < tree.total : false;
  const isEmptyRepository = Boolean(
    tree &&
      selection.treePath === "" &&
      tree.commitSha.trim() === "" &&
      tree.total === 0 &&
      tree.entries.length === 0,
  );
  const commitHasNext = commitList ? commitList.offset + commitList.limit < commitList.total : false;

  return (
    <section className="browser-workspace" aria-label="Repository browser">
      <div className="browser-toolbar">
        {!scope && (
          <>
            <label className="browser-field">
              <span>Project</span>
              <select
                aria-label="Project"
                value={selection.projectSlug ?? ""}
                disabled={projectsLoading || projects.length === 0}
                onChange={(event) => selectProject(event.target.value)}
              >
                {projects.length === 0 ? (
                  <option value="">No projects</option>
                ) : (
                  projects.map((project) => (
                    <option key={project.id} value={project.slug}>
                      {project.slug} · {project.name}
                    </option>
                  ))
                )}
              </select>
            </label>
            <label className="browser-field">
              <span>Repository</span>
              <select
                aria-label="Repository"
                value={selection.repoSlug ?? ""}
                disabled={repositoriesLoading || repositories.length === 0}
                onChange={(event) => selectRepository(event.target.value)}
              >
                {repositories.length === 0 ? (
                  <option value="">No repositories</option>
                ) : (
                  repositories.map((repo) => (
                    <option key={repo.id} value={repo.slug}>
                      {repo.slug}
                      {repo.archivedAt ? " (archived)" : ""}
                    </option>
                  ))
                )}
              </select>
            </label>
            <label className="browser-checkbox">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(event) => setIncludeArchived(event.target.checked)}
              />
              Include archived
            </label>
          </>
        )}
        <div className="browser-tabs" role="tablist" aria-label="Repository view">
          <button
            type="button"
            role="tab"
            aria-selected={selection.mode === "files"}
            onClick={() => setMode("files")}
          >
            Files
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={selection.mode === "history"}
            onClick={() => setMode("history")}
          >
            History
          </button>
        </div>
      </div>

      {!authenticated ? (
        <div className="browser-empty" role="status">
          <h2>Sign in to browse PDM repositories</h2>
          <p>Connect to a PDM server and authenticate to view projects, files, and history.</p>
        </div>
      ) : (
        <>
          {projectsError && <ErrorAlert error={projectsError} />}
          {repositoriesError && <ErrorAlert error={repositoriesError} />}
          {projectsLoading && (
            <p className="browser-status" role="status">
              Loading projects...
            </p>
          )}
          {!projectsLoading && !projectsError && projects.length === 0 && (
            <div className="browser-empty" role="status">
              <h2>No projects available</h2>
              <p>Your account does not have visible PDM projects.</p>
            </div>
          )}

          {selection.mode === "files" && selectedProject && selectedRepository && (
            <div className="browser-split">
              <div className="browser-panel">
                <div className="browser-panel-header">
                  <div>
                    <h2>Files</h2>
                    <p className="browser-path">
                      {selectedRepository.slug}
                      {selection.treePath ? ` / ${selection.treePath}` : ""}
                      {effectiveBranch ? ` @ ${effectiveBranch}` : ""}
                    </p>
                  </div>
                  {tree && <span className="browser-count">{tree.total} entries</span>}
                </div>
                {selection.treePath && (
                  <button
                    type="button"
                    className="browser-link-button"
                    onClick={() => {
                      setSelection((previous) => ({
                        ...previous,
                        treePath: parentPath(previous.treePath),
                        selectedFile: "",
                      }));
                      setTreeOffset(0);
                    }}
                  >
                    Up one level
                  </button>
                )}
                {treeLoading && (
                  <p className="browser-status" role="status">
                    Loading repository tree...
                  </p>
                )}
                {treeError && <ErrorAlert error={treeError} />}
                {!treeLoading && !treeError && tree && isEmptyRepository && (
                  <EmptyState
                    title={catalogue.project.noCommitsTitle}
                    description={catalogue.project.noCommitsDescription}
                  />
                )}
                {!treeLoading && !treeError && tree && !isEmptyRepository && (
                  <>
                    <VirtualList
                      ariaLabel="Repository tree"
                      items={tree.entries}
                      emptyMessage="This directory is empty."
                      selectedIndex={treeSelectedIndex >= 0 ? treeSelectedIndex : null}
                      onSelect={(_index, entry) => handleTreeEntry(entry)}
                      getKey={(entry) => entry.path}
                      renderItem={(entry) => (
                        <span className="browser-row">
                          <span className="browser-row-kind">
                            {entry.entryType === "directory" ? "DIR" : "FILE"}
                          </span>
                          <span className="browser-row-label">{entry.path}</span>
                          {entry.sizeBytes !== undefined && (
                            <span className="browser-row-meta">{formatBytes(entry.sizeBytes)}</span>
                          )}
                        </span>
                      )}
                    />
                    {tree.total > tree.limit && (
                      <div className="browser-pagination" aria-label="Tree pagination">
                        <button
                          type="button"
                          disabled={treeOffset === 0}
                          onClick={() => setTreeOffset(Math.max(0, treeOffset - TREE_PAGE_SIZE))}
                        >
                          Previous tree page
                        </button>
                        <span>
                          {tree.offset + 1}–{Math.min(tree.offset + tree.limit, tree.total)} of{" "}
                          {tree.total}
                        </span>
                        <button
                          type="button"
                          disabled={!treeHasNext}
                          onClick={() => setTreeOffset(treeOffset + TREE_PAGE_SIZE)}
                        >
                          Next tree page
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="browser-panel">
                <h2>File</h2>
                {!selection.selectedFile && (
                  <p className="browser-muted">Select a file to inspect its metadata.</p>
                )}
                {fileMetadataLoading && (
                  <p className="browser-status" role="status">
                    Loading file metadata...
                  </p>
                )}
                {fileMetadataError && <ErrorAlert error={fileMetadataError} />}
                {fileMetadata && (
                  <>
                    <dl className="browser-details">
                      <div>
                        <dt>Path</dt>
                        <dd>{fileMetadata.path}</dd>
                      </div>
                      <div>
                        <dt>Size</dt>
                        <dd>{formatBytes(fileMetadata.sizeBytes)}</dd>
                      </div>
                      <div>
                        <dt>Type</dt>
                        <dd>{fileMetadata.binary ? "Binary" : "Text"}</dd>
                      </div>
                      <div>
                        <dt>SHA-256</dt>
                        <dd className="browser-monospace">{fileMetadata.sha256}</dd>
                      </div>
                    </dl>
                    <button
                      type="button"
                      className="browser-primary-button"
                      disabled={fileContentLoading}
                      onClick={() => void loadFileContent()}
                    >
                      {fileMetadata.binary ? "Cache binary file" : "Load text preview"}
                    </button>
                    {fileContentLoading && (
                      <p className="browser-status" role="status">
                        Downloading and verifying file...
                      </p>
                    )}
                    {fileContentError && <ErrorAlert error={fileContentError} />}
                    {fileContent && (
                      <div className="browser-file-content">
                        <p className="browser-cache-status" role="status">
                          {fileContent.cacheHit ? "Loaded from cache" : "Downloaded and cached"}
                          {fileContent.repairedCorrupt ? " (repaired corrupt cache entry)" : ""}
                          {fileContent.bytesDownloaded > 0
                            ? ` · ${formatBytes(fileContent.bytesDownloaded)}`
                            : ""}
                        </p>
                        {fileContent.binary ? (
                          <p className="browser-muted">
                            Binary file cached locally. Inline binary preview is not shown.
                          </p>
                        ) : fileContent.textTruncated ? (
                          <p className="browser-muted">
                            Text preview truncated because the file exceeds the preview limit.
                          </p>
                        ) : fileContent.textContent !== null &&
                          fileContent.textContent !== undefined ? (
                          <pre className="browser-code" aria-label="File content">
                            {fileContent.textContent}
                          </pre>
                        ) : (
                          <p className="browser-muted">No text preview available for this file.</p>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {selection.mode === "history" && selectedProject && selectedRepository && (
            <div className="browser-split">
              <div className="browser-panel">
                <div className="browser-panel-header">
                  <div>
                    <h2>History</h2>
                    <p className="browser-path">
                      {selectedRepository.slug}
                      {effectiveBranch ? ` @ ${effectiveBranch}` : ""}
                    </p>
                  </div>
                  {commitList && <span className="browser-count">{commitList.total} commits</span>}
                </div>
                {commitsLoading && (
                  <p className="browser-status" role="status">
                    Loading commit history...
                  </p>
                )}
                {commitsError && <ErrorAlert error={commitsError} />}
                {!commitsLoading && !commitsError && commitList && (
                  <>
                    <VirtualList
                      ariaLabel="Commit history"
                      items={commitList.commits}
                      emptyMessage="No commits in this repository branch."
                      selectedIndex={commitSelectedIndex >= 0 ? commitSelectedIndex : null}
                      onSelect={(_index, commit) =>
                        setSelection((previous) => ({
                          ...previous,
                          commitSha: commit.sha,
                        }))
                      }
                      getKey={(commit) => commit.sha}
                      renderItem={(commit) => (
                        <span className="browser-row">
                          <span className="browser-row-kind browser-monospace">
                            {shortSha(commit.sha)}
                          </span>
                          <span className="browser-row-label">{commit.subject}</span>
                          <span className="browser-row-meta">{commit.authorName}</span>
                        </span>
                      )}
                    />
                    {commitList.total > commitList.limit && (
                      <div className="browser-pagination" aria-label="Commit pagination">
                        <button
                          type="button"
                          disabled={commitOffset === 0}
                          onClick={() =>
                            setCommitOffset(Math.max(0, commitOffset - COMMIT_PAGE_SIZE))
                          }
                        >
                          Previous commit page
                        </button>
                        <span>
                          {commitList.offset + 1}–
                          {Math.min(commitList.offset + commitList.limit, commitList.total)} of{" "}
                          {commitList.total}
                        </span>
                        <button
                          type="button"
                          disabled={!commitHasNext}
                          onClick={() => setCommitOffset(commitOffset + COMMIT_PAGE_SIZE)}
                        >
                          Next commit page
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="browser-panel">
                <h2>Commit</h2>
                {!selection.commitSha && (
                  <p className="browser-muted">Select a commit to view changes and diff.</p>
                )}
                {commitDetailLoading && (
                  <p className="browser-status" role="status">
                    Loading commit details...
                  </p>
                )}
                {commitDetailError && <ErrorAlert error={commitDetailError} />}
                {commitDetail && (
                  <>
                    <dl className="browser-details">
                      <div>
                        <dt>Commit</dt>
                        <dd className="browser-monospace">{commitDetail.sha}</dd>
                      </div>
                      <div>
                        <dt>Author</dt>
                        <dd>
                          {commitDetail.authorName} · {commitDetail.authoredAt}
                        </dd>
                      </div>
                      <div>
                        <dt>Subject</dt>
                        <dd>{commitDetail.subject}</dd>
                      </div>
                    </dl>
                    {commitChanges && (
                      <div className="browser-commit-changes">
                        <h3>Changed paths</h3>
                        {commitChanges.changes.length === 0 ? (
                          <p className="browser-muted">No changed paths reported.</p>
                        ) : (
                          <ul aria-label="Commit changes">
                            {commitChanges.changes.map((change) => (
                              <li key={change.path}>
                                <span className="browser-change-path">{change.path}</span>
                                <span className="browser-badge">{change.changeType}</span>
                                {change.binary && (
                                  <span className="browser-badge browser-badge-binary">Binary</span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                    {commitDiff && (
                      <div className="browser-commit-diff">
                        <h3>Diff</h3>
                        {commitDiff.files.length === 0 ? (
                          <p className="browser-muted">No diff content reported.</p>
                        ) : (
                          commitDiff.files.map((file) => (
                            <article key={`${file.path}:${file.changeType}`} className="browser-diff-file">
                              <header>
                                <span className="browser-change-path">{file.path}</span>
                                <span className="browser-badge">{file.changeType}</span>
                                {file.binary && (
                                  <span className="browser-badge browser-badge-binary">Binary</span>
                                )}
                                {file.truncated && (
                                  <span className="browser-badge browser-badge-warning">Truncated</span>
                                )}
                              </header>
                              {file.binary ? (
                                <p className="browser-muted">
                                  {file.binarySummary || "Binary file changed."}
                                </p>
                              ) : (
                                <pre className="browser-code" aria-label={`Diff ${file.path}`}>
                                  {file.diff}
                                </pre>
                              )}
                              {file.truncated && !file.binary && (
                                <p className="browser-muted">
                                  Diff truncated at the PDM output limit.
                                </p>
                              )}
                            </article>
                          ))
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default BrowserWorkspace;
