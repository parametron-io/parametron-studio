/* eslint-disable react-hooks/set-state-in-effect -- workspace fetch/load effects synchronize remote/local state into view state. */
import { useEffect, useMemo, useRef, useState } from "react";

import {
  browseProjects,
  browseRepositories,
  type BrowseProject,
  type BrowseRepository,
} from "../../lib/browse";
import { cadConfigGet, cadConfigSave, cadOpenWorkspaceFile } from "../../lib/cad";
import { reportFrontendError } from "../../lib/diagnostics";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { reportNetworkError } from "../../lib/requestStatus";
import {
  workspaceAppend,
  workspaceCheckin,
  workspaceCheckout,
  workspaceCleanupMetadata,
  workspaceHeartbeat,
  workspaceLoad,
  workspaceReleaseLocks,
  workspaceTransferLock,
  type WorkspaceChangeIpc,
  type WorkspaceCheckoutResponse,
  type WorkspaceLoadResponse,
  type WorkspaceMetadataIpc,
} from "../../lib/workspace";
import { catalogue } from "../../ui";
import "./workspace.css";

const WORKSPACE_ROOT_STORAGE_KEY = "parametron-studio:workspace-root";
const DEFAULT_WORKSPACE_ROOT = "~/ParametronWorkspace";

interface WorkspaceErrorView {
  code: string;
  message: string;
}

function loadWorkspaceRoot(): string {
  try {
    return window.localStorage.getItem(WORKSPACE_ROOT_STORAGE_KEY) || DEFAULT_WORKSPACE_ROOT;
  } catch {
    return DEFAULT_WORKSPACE_ROOT;
  }
}

function parsePaths(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((path) => path.trim())
    .filter(Boolean);
}

function describeWorkspaceError(error: unknown, fallback: string): WorkspaceErrorView {
  reportFrontendError("workspace", error);
  reportNetworkError(error);
  let code = "unknown";
  let message = error instanceof Error ? error.message : fallback;
  if (typeof error === "object" && error !== null) {
    const candidate = error as { code?: unknown; message?: unknown };
    if (typeof candidate.code === "string") {
      code = candidate.code;
    }
    if (typeof candidate.message === "string") {
      message = candidate.message;
    }
  } else if (typeof error === "string") {
    try {
      const parsed = JSON.parse(error) as { code?: unknown; message?: unknown };
      if (typeof parsed.code === "string") {
        code = parsed.code;
      }
      if (typeof parsed.message === "string") {
        message = parsed.message;
      }
    } catch {
      message = error;
    }
  }
  switch (code) {
    case "stale_base":
      message = "The branch head moved since checkout. Re-load or check out the latest base before checking in.";
      break;
    case "lock_conflict":
      message = "A requested path is locked by another session. Try a partial checkout or resolve the lock conflict.";
      break;
    case "read_only_path":
      message = "A modified path is read-only in this workspace and cannot be checked in.";
      break;
    case "lock_expired":
      message = "The lock lease expired. Run heartbeat or acquire fresh locks before checking in.";
      break;
    case "lock_group_required":
      message = "No active lock group exists in this workspace.";
      break;
    case "no_changes":
      message = "No local changes were detected in this workspace.";
      break;
    case "workspace_exists":
      message = "This folder already contains workspace metadata.";
      break;
    case "workspace_not_found":
      message = "No workspace metadata was found in this folder.";
      break;
    case "cache_workspace_overlap":
      message = "Choose a workspace folder that does not overlap the Studio cache directory.";
      break;
    case "active_lock_group":
      message = "Release the active lock group before cleaning up workspace metadata.";
      break;
    case "workspace_path_must_be_absolute":
      message = "Enter an absolute workspace folder path (or a ~/ path).";
      break;
    case "workspace_file_not_checked_out":
      message = "The selected file is not checked out locally in this workspace.";
      break;
    case "cad_application_not_configured":
      message = "No CAD application is configured for this file extension and OS. Update CAD settings.";
      break;
    case "cad_application_not_found":
      message = "The configured CAD application executable was not found.";
      break;
    case "cad_application_not_executable":
      message = "The configured CAD application is not executable.";
      break;
    case "invalid_cad_command":
      message = "The configured CAD command must be an absolute path or executable name.";
      break;
    case "invalid_cad_argument":
    case "cad_config_invalid":
      message = "The CAD launch configuration is invalid.";
      break;
    case "cad_launch_failed":
      message = "The local CAD application could not be launched.";
      break;
    case "cad_config_io_failed":
    case "cad_config_home_unavailable":
      message = "The Studio CAD configuration could not be read or saved.";
      break;
    case "unauthorized":
    case "authentication_required":
    case "session_expired":
      message = "Your PDM session is not valid. Sign in again to continue.";
      break;
    case "forbidden":
      message = "You do not have permission to perform this repository operation.";
      break;
    case "invalid_request":
    case "invalid_transfer_target":
      message = "The request is not valid for this workspace or lock target.";
      break;
    default:
      break;
  }
  return { code, message };
}

function formatExpiry(value: string | undefined): string {
  return value ?? "indefinite";
}

export interface WorkspacePanelProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  repositoryScope?: {
    projectSlug: string;
    repository: BrowseRepository;
  };
}

export function WorkspacePanel({ connection, authenticated, repositoryScope }: WorkspacePanelProps) {
  const [workspaceRoot, setWorkspaceRoot] = useState<string>(() => loadWorkspaceRoot());
  const [loadedWorkspaceRoot, setLoadedWorkspaceRoot] = useState("");
  const loadRequestIdRef = useRef(0);
  const [projects, setProjects] = useState<BrowseProject[]>([]);
  const [repositories, setRepositories] = useState<BrowseRepository[]>([]);
  const [projectSlug, setProjectSlug] = useState(repositoryScope?.projectSlug ?? "");
  const [repoSlug, setRepoSlug] = useState(repositoryScope?.repository.slug ?? "");
  const [branch, setBranch] = useState(repositoryScope?.repository.defaultBranch ?? "");
  const [scope, setScope] = useState("file");
  const [pathsInput, setPathsInput] = useState("");
  const [partial, setPartial] = useState(false);

  const [snapshot, setSnapshot] = useState<WorkspaceLoadResponse | null>(null);
  const [localConflicts, setLocalConflicts] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<WorkspaceErrorView | null>(null);

  const [appendPaths, setAppendPaths] = useState("");
  const [appendPartial, setAppendPartial] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [transferLockId, setTransferLockId] = useState("");
  const [transferUsername, setTransferUsername] = useState("");
  const [cadBusyPath, setCadBusyPath] = useState<string | null>(null);
  const [cadSettingsOpen, setCadSettingsOpen] = useState(false);
  const [cadConfigText, setCadConfigText] = useState("");
  const [cadConfigBusy, setCadConfigBusy] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(WORKSPACE_ROOT_STORAGE_KEY, workspaceRoot);
    } catch {
      // Workspace folder selection is non-secret and best-effort.
    }
  }, [workspaceRoot]);

  useEffect(() => {
    if (!authenticated || !connection.baseUrl || repositoryScope) {
      setProjects([]);
      return;
    }
    let active = true;
    browseProjects({ connection, includeArchived: false })
      .then((response) => {
        if (!active) {
          return;
        }
        setProjects(response.projects);
        setProjectSlug((previous) =>
          response.projects.some((project) => project.slug === previous)
            ? previous
            : (response.projects[0]?.slug ?? ""),
        );
      })
      .catch(() => {
        if (active) {
          setProjects([]);
        }
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, repositoryScope]);

  useEffect(() => {
    if (repositoryScope) {
      setRepositories([repositoryScope.repository]);
      return;
    }
    if (!authenticated || !connection.baseUrl || !projectSlug) {
      setRepositories([]);
      return;
    }
    let active = true;
    browseRepositories({ connection, project: projectSlug, includeArchived: false })
      .then((response) => {
        if (!active) {
          return;
        }
        setRepositories(response.repositories);
        setRepoSlug((previous) => {
          const chosen = response.repositories.some((repo) => repo.slug === previous)
            ? previous
            : (response.repositories[0]?.slug ?? "");
          const repo = response.repositories.find((item) => item.slug === chosen);
          if (repo) {
            setBranch((current) => current || repo.defaultBranch);
          }
          return chosen;
        });
      })
      .catch(() => {
        if (active) {
          setRepositories([]);
        }
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, projectSlug, repositoryScope]);

  const selectedRepo = useMemo(
    () => repositoryScope?.repository ?? repositories.find((repo) => repo.slug === repoSlug) ?? null,
    [repositoryScope, repositories, repoSlug],
  );
  const metadata: WorkspaceMetadataIpc | null = snapshot?.exists
    ? (snapshot.metadata ?? null)
    : null;
  const changes: WorkspaceChangeIpc[] = snapshot?.exists ? snapshot.changes : [];
  const repositoryMismatch = Boolean(
    repositoryScope && metadata && metadata.repoId !== repositoryScope.repository.id,
  );
  const metadataOwner = metadata
    ? `${metadata.projectSlug ?? `project #${metadata.projectId}`}/${metadata.repoSlug ?? `repo #${metadata.repoId}`}`
    : "";

  const handleWorkspaceRootChange = (value: string) => {
    loadRequestIdRef.current += 1;
    setWorkspaceRoot(value);
    setSnapshot(null);
    setLoadedWorkspaceRoot("");
    setLocalConflicts([]);
    setStatusMessage(null);
    setError(null);
  };

  const refreshWorkspace = async (root = workspaceRoot) => {
    const requestId = ++loadRequestIdRef.current;
    try {
      const loaded = await workspaceLoad({ workspaceRoot: root });
      if (requestId !== loadRequestIdRef.current) {
        return;
      }
      setSnapshot(loaded);
      setLoadedWorkspaceRoot(root);
      if (!loaded.exists) {
        setStatusMessage("No workspace metadata found in this folder.");
      }
    } catch (loadError: unknown) {
      if (requestId !== loadRequestIdRef.current) {
        return;
      }
      setError(describeWorkspaceError(loadError, "Workspace metadata could not be loaded."));
    }
  };

  const runAction = async (action: () => Promise<void>) => {
    if (!authenticated || repositoryMismatch) {
      return;
    }
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      await action();
    } catch (actionError: unknown) {
      setError(describeWorkspaceError(actionError, "Workspace operation failed."));
    } finally {
      setBusy(false);
    }
  };

  const handleCheckout = () =>
    runAction(async () => {
      if (!selectedRepo) {
        setError({ code: "invalid_request", message: "Select a repository before checkout." });
        return;
      }
      const checkoutRoot = workspaceRoot;
      const paths = parsePaths(pathsInput);
      const response: WorkspaceCheckoutResponse = await workspaceCheckout({
        connection,
        workspaceRoot: checkoutRoot,
        repoId: selectedRepo.id,
        projectSlug,
        repoSlug: selectedRepo.slug,
        scope,
        branch: branch || selectedRepo.defaultBranch,
        paths,
        partial,
      });
      setLocalConflicts(response.localConflicts);
      setSnapshot({
        exists: true,
        metadata: response.metadata,
        changes: [],
      });
      setLoadedWorkspaceRoot(checkoutRoot);
      setStatusMessage(
        `Checked out ${response.files.length} file(s) into the workspace.`,
      );
      await refreshWorkspace(checkoutRoot);
    });

  const handleAppend = () =>
    runAction(async () => {
      const paths = parsePaths(appendPaths);
      const response = await workspaceAppend({
        connection,
        workspaceRoot: loadedWorkspaceRoot,
        paths: paths.length > 0 ? paths : undefined,
        partial: appendPartial,
      });
      setLocalConflicts(response.localConflicts);
      setSnapshot({
        exists: true,
        metadata: response.metadata,
        changes: [],
      });
      setStatusMessage("Appended lock group paths and materialized new files.");
      await refreshWorkspace(loadedWorkspaceRoot);
    });

  const handleCheckin = () =>
    runAction(async () => {
      const response = await workspaceCheckin({
        connection,
        workspaceRoot: loadedWorkspaceRoot,
        idempotencyKey: idempotencyKey.trim() || undefined,
      });
      setSnapshot({
        exists: true,
        metadata: response.metadata,
        changes: [],
      });
      setStatusMessage(
        `Checked in commit ${response.result.commitSha} (${response.uploadedObjects} uploaded, ${response.skippedPresentObjects} already present).`,
      );
      setIdempotencyKey("");
      await refreshWorkspace(loadedWorkspaceRoot);
    });

  const handleHeartbeat = () =>
    runAction(async () => {
      const response = await workspaceHeartbeat({ connection, workspaceRoot: loadedWorkspaceRoot });
      setSnapshot((previous) => ({
        exists: true,
        metadata: response.metadata,
        changes: previous?.changes ?? [],
        lockState: {
          hasLockGroup: true,
          lockGroupId: response.result.lockGroupId,
          expiresAt: response.result.expiresAt,
          expired: false,
        },
      }));
      setStatusMessage(
        `Lock lease extended to ${formatExpiry(response.result.expiresAt)} (${response.result.extendedPaths.length} path(s)).`,
      );
    });

  const handleRelease = () =>
    runAction(async () => {
      const response = await workspaceReleaseLocks({ connection, workspaceRoot: loadedWorkspaceRoot });
      setSnapshot({
        exists: true,
        metadata: response.metadata,
        changes: snapshot?.changes ?? [],
      });
      setStatusMessage(
        `Released ${response.result.releasedPaths.length} lock(s).`,
      );
      await refreshWorkspace(loadedWorkspaceRoot);
    });

  const handleTransfer = () =>
    runAction(async () => {
      const lockId = Number.parseInt(transferLockId, 10);
      if (!Number.isFinite(lockId) || lockId <= 0 || !transferUsername.trim()) {
        setError({
          code: "invalid_request",
          message: "Enter a valid lock id and target username for transfer.",
        });
        return;
      }
      const response = await workspaceTransferLock({
        connection,
        workspaceRoot: loadedWorkspaceRoot,
        lockId,
        username: transferUsername.trim(),
      });
      setSnapshot((previous) => ({
        exists: true,
        metadata: response.metadata,
        changes: previous?.changes ?? [],
        lockState: previous?.lockState,
      }));
      setStatusMessage(`Transferred lock ${lockId} on ${response.lock.path}.`);
      setTransferLockId("");
      setTransferUsername("");
    });

  const openInCad = async (filePath: string) => {
    if (repositoryMismatch) {
      return;
    }
    setCadBusyPath(filePath);
    setError(null);
    setStatusMessage(null);
    try {
      const response = await cadOpenWorkspaceFile({ workspaceRoot: loadedWorkspaceRoot, path: filePath });
      setStatusMessage(
        `Opened ${response.filePath} in ${response.applicationName} (pid ${response.pid}).`,
      );
    } catch (openError: unknown) {
      setError(describeWorkspaceError(openError, "CAD application could not be opened."));
    } finally {
      setCadBusyPath(null);
    }
  };

  const toggleCadSettings = async () => {
    if (cadSettingsOpen) {
      setCadSettingsOpen(false);
      return;
    }
    setCadSettingsOpen(true);
    setCadConfigBusy(true);
    setError(null);
    try {
      const config = await cadConfigGet();
      setCadConfigText(JSON.stringify(config, null, 2));
    } catch (configError: unknown) {
      setError(describeWorkspaceError(configError, "CAD configuration could not be loaded."));
      setCadConfigText("");
    } finally {
      setCadConfigBusy(false);
    }
  };

  const saveCadSettings = async () => {
    setCadConfigBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const parsed = JSON.parse(cadConfigText) as import("../../lib/cad").CadLaunchConfigIpc;
      const saved = await cadConfigSave({ config: parsed });
      setCadConfigText(JSON.stringify(saved, null, 2));
      setStatusMessage("CAD launch configuration saved.");
    } catch (saveError: unknown) {
      if (saveError instanceof SyntaxError) {
        setError({ code: "cad_config_invalid", message: "CAD launch configuration must be valid JSON." });
      } else {
        setError(describeWorkspaceError(saveError, "CAD configuration could not be saved."));
      }
    } finally {
      setCadConfigBusy(false);
    }
  };

  const handleCleanup = () =>
    runAction(async () => {
      const response = await workspaceCleanupMetadata({ workspaceRoot: loadedWorkspaceRoot });
      if (response.removed) {
        setSnapshot({ exists: false, changes: [] });
        setLoadedWorkspaceRoot("");
        setLocalConflicts([]);
        setStatusMessage("Workspace metadata removed; working files were preserved.");
      } else {
        setStatusMessage("No workspace metadata was present.");
      }
    });

  if (!authenticated) {
    return (
      <section className="workspace-panel" aria-label="Workspace flows">
        <div className="workspace-empty" role="status">
          <h2>Sign in to manage PDM workspaces</h2>
          <p>Connect to a PDM server and authenticate to check out files and manage locks.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="workspace-panel" aria-label="Workspace flows">
      <div className="workspace-card">
        <h2>Workspace folder and checkout</h2>
        <div className="workspace-grid">
          <label className="workspace-field workspace-field-wide">
            <span>Workspace folder</span>
            <input
              aria-label="Workspace folder"
              value={workspaceRoot}
              onChange={(event) => handleWorkspaceRootChange(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="workspace-button workspace-button-secondary"
            disabled={busy}
            onClick={() => void refreshWorkspace(workspaceRoot)}
          >
            Load workspace
          </button>
          {repositoryMismatch ? (
            <>
              <p className="workspace-warning workspace-repository-mismatch" role="alert">
                {catalogue.workspace.folderBelongsTo} {metadataOwner}
              </p>
              <p className="workspace-muted">{catalogue.workspace.mismatchedFolderHint}</p>
              <button
                type="button"
                className="workspace-button"
                disabled
                title={`${catalogue.workspace.folderBelongsTo} ${metadataOwner}`}
              >
                Checkout
              </button>
            </>
          ) : (
            <>
              {!repositoryScope && (
                <>
                  <label className="workspace-field">
                    <span>Project</span>
                    <select
                      aria-label="Workspace project"
                      value={projectSlug}
                      disabled={projects.length === 0}
                      onChange={(event) => {
                        setProjectSlug(event.target.value);
                        setRepoSlug("");
                        setBranch("");
                      }}
                    >
                      {projects.length === 0 ? (
                        <option value="">No projects</option>
                      ) : (
                        projects.map((project) => (
                          <option key={project.id} value={project.slug}>
                            {project.slug}
                          </option>
                        ))
                      )}
                    </select>
                  </label>
                  <label className="workspace-field">
                    <span>Repository</span>
                    <select
                      aria-label="Workspace repository"
                      value={repoSlug}
                      disabled={repositories.length === 0}
                      onChange={(event) => {
                        setRepoSlug(event.target.value);
                        const repo = repositories.find((item) => item.slug === event.target.value);
                        setBranch(repo?.defaultBranch ?? "");
                      }}
                    >
                      {repositories.length === 0 ? (
                        <option value="">No repositories</option>
                      ) : (
                        repositories.map((repo) => (
                          <option key={repo.id} value={repo.slug}>
                            {repo.slug}
                          </option>
                        ))
                      )}
                    </select>
                  </label>
                </>
              )}
              <label className="workspace-field">
                <span>Branch</span>
                <input
                  aria-label="Branch"
                  value={branch}
                  onChange={(event) => setBranch(event.target.value)}
                />
              </label>
              <label className="workspace-field">
                <span>Lock scope</span>
                <select
                  aria-label="Lock scope"
                  value={scope}
                  onChange={(event) => setScope(event.target.value)}
                >
                  <option value="file">file</option>
                  <option value="dependencies">dependencies</option>
                </select>
              </label>
              <label className="workspace-field workspace-field-wide">
                <span>Paths (comma or newline separated)</span>
                <input
                  aria-label="Checkout paths"
                  value={pathsInput}
                  onChange={(event) => setPathsInput(event.target.value)}
                  placeholder="parts/a.FCStd, assemblies/top.FCStd"
                />
              </label>
              <label className="workspace-checkbox">
                <input
                  type="checkbox"
                  checked={partial}
                  onChange={(event) => setPartial(event.target.checked)}
                />
                Partial read-only checkout (lock available paths only)
              </label>
              <button
                type="button"
                className="workspace-button"
                disabled={busy || !selectedRepo || repositoryMismatch}
                onClick={() => void handleCheckout()}
              >
                Checkout
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="workspace-error" role="alert">
          <strong>{error.code}</strong>
          <span>{error.message}</span>
        </div>
      )}
      {statusMessage && (
        <p className="workspace-status" role="status">
          {statusMessage}
        </p>
      )}
      {localConflicts.length > 0 && (
        <p className="workspace-warning" role="status">
          Preserved existing local modifications (not overwritten): {localConflicts.join(", ")}
        </p>
      )}

      {metadata && !repositoryMismatch && (
        <>
          <div className="workspace-card">
            <div className="workspace-card-header">
              <div>
                <h2>Workspace state</h2>
                <p className="workspace-mono">
                  repo #{metadata.repoId} · {metadata.branch} @ {metadata.baseCommitSha}
                </p>
              </div>
              <span className="workspace-badge">
                {metadata.lockGroupId ? "Locks held" : "No locks"}
              </span>
            </div>
            <dl className="workspace-details">
              <div>
                <dt>Lock scope</dt>
                <dd>{metadata.lockScope}</dd>
              </div>
              <div>
                <dt>Lock group</dt>
                <dd className="workspace-mono">{metadata.lockGroupId || "—"}</dd>
              </div>
              <div>
                <dt>Lease expiry</dt>
                <dd className="workspace-mono">{formatExpiry(metadata.lockExpiresAt)}</dd>
              </div>
              <div>
                <dt>Read-only / partial</dt>
                <dd>{metadata.partial ? "partial checkout" : "full checkout"}</dd>
              </div>
              <div>
                <dt>Excluded paths</dt>
                <dd>{metadata.excludedPaths.join(", ") || "—"}</dd>
              </div>
              <div>
                <dt>Pending check-in</dt>
                <dd>{metadata.hasPendingCheckin ? "yes (retry key retained)" : "no"}</dd>
              </div>
            </dl>
            {metadata.conflicts.length > 0 && (
              <ul className="workspace-conflicts" aria-label="Lock conflicts">
                {metadata.conflicts.map((conflict) => (
                  <li key={conflict.path}>
                    {conflict.path} — owner {conflict.ownerId}, group {conflict.lockGroupId},{" "}
                    expires {formatExpiry(conflict.expiresAt)}
                  </li>
                ))}
              </ul>
            )}
            <div className="workspace-actions">
              <button
                type="button"
                className="workspace-button workspace-button-secondary"
                disabled={busy || !metadata.lockGroupId}
                onClick={() => void handleHeartbeat()}
              >
                Heartbeat locks
              </button>
              <button
                type="button"
                className="workspace-button workspace-button-secondary"
                disabled={busy || !metadata.lockGroupId}
                onClick={() => void handleRelease()}
              >
                Release locks
              </button>
              <button
                type="button"
                className="workspace-button workspace-button-secondary"
                disabled={busy}
                onClick={() => void handleCleanup()}
              >
                Clean up metadata
              </button>
              <button
                type="button"
                className="workspace-button workspace-button-secondary"
                onClick={() => void toggleCadSettings()}
              >
                {cadSettingsOpen ? "Close CAD settings" : "CAD settings"}
              </button>
            </div>
            {cadSettingsOpen && (
              <div className="workspace-cad-settings">
                <p className="workspace-muted">
                  Configure CAD applications per extension and OS (linux/macos/windows/default).
                  Commands receive only the resolved workspace file path/argument vector; no
                  credentials are passed to launched applications.
                </p>
                <label className="workspace-field workspace-field-wide">
                  <span>CAD launch configuration (JSON)</span>
                  <textarea
                    aria-label="CAD launch config JSON"
                    rows={8}
                    value={cadConfigText}
                    disabled={cadConfigBusy}
                    onChange={(event) => setCadConfigText(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="workspace-button"
                  disabled={cadConfigBusy}
                  onClick={() => void saveCadSettings()}
                >
                  Save CAD settings
                </button>
              </div>
            )}
          </div>

          <div className="workspace-columns">
            <div className="workspace-card">
              <h2>Working files</h2>
              {metadata.files.length === 0 ? (
                <p className="workspace-muted">No tracked working files.</p>
              ) : (
                <ul className="workspace-files" aria-label="Workspace files">
                  {metadata.files.map((file) => (
                    <li key={file.path}>
                      <span className="workspace-file-path">{file.path}</span>
                      {file.writable ? (
                        <span className="workspace-badge">writable</span>
                      ) : (
                        <span className="workspace-badge workspace-badge-readonly">read-only</span>
                      )}
                      {file.locked && (
                        <span className="workspace-badge workspace-badge-locked">
                          lock {file.lockId ?? "?"}
                        </span>
                      )}
                      <button
                        type="button"
                        className="workspace-button workspace-button-secondary"
                        disabled={busy || cadBusyPath === file.path}
                        onClick={() => void openInCad(file.path)}
                      >
                        Open in CAD
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="workspace-card">
              <div className="workspace-card-header">
                <div>
                  <h2>Local changes</h2>
                  <p>Changes are detected against the tracked checkout base.</p>
                </div>
                <button
                  type="button"
                  className="workspace-button workspace-button-secondary"
                  disabled={busy}
                  onClick={() => void refreshWorkspace(loadedWorkspaceRoot)}
                >
                  Refresh changes
                </button>
              </div>
              {changes.length === 0 ? (
                <p className="workspace-muted">No local changes detected.</p>
              ) : (
                <ul className="workspace-changes" aria-label="Local changes">
                  {changes.map((change) => (
                    <li key={`${change.action}:${change.path}`}>
                      <span className="workspace-badge">{change.action}</span>
                      <span className="workspace-file-path">{change.path}</span>
                      {!change.writable && (
                        <span className="workspace-badge workspace-badge-readonly">read-only</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <div className="workspace-inline-form">
                <label className="workspace-field">
                  <span>Idempotency key (optional)</span>
                  <input
                    aria-label="Idempotency key"
                    value={idempotencyKey}
                    onChange={(event) => setIdempotencyKey(event.target.value)}
                    placeholder="auto-generated when blank"
                  />
                </label>
                <button
                  type="button"
                  className="workspace-button"
                  disabled={busy}
                  onClick={() => void handleCheckin()}
                >
                  Check in
                </button>
              </div>
            </div>
          </div>

          <div className="workspace-columns">
            <div className="workspace-card">
              <h2>Append locks</h2>
              <div className="workspace-inline-form">
                <label className="workspace-field workspace-field-wide">
                  <span>Additional paths</span>
                  <input
                    aria-label="Append paths"
                    value={appendPaths}
                    onChange={(event) => setAppendPaths(event.target.value)}
                    placeholder="parts/new.FCStd"
                  />
                </label>
                <label className="workspace-checkbox">
                  <input
                    type="checkbox"
                    checked={appendPartial}
                    onChange={(event) => setAppendPartial(event.target.checked)}
                  />
                  Partial append
                </label>
                <button
                  type="button"
                  className="workspace-button"
                  disabled={busy || !metadata.lockGroupId}
                  onClick={() => void handleAppend()}
                >
                  Append locks
                </button>
              </div>
            </div>

            <div className="workspace-card">
              <h2>Transfer lock</h2>
              <div className="workspace-inline-form">
                <label className="workspace-field">
                  <span>Lock id</span>
                  <input
                    aria-label="Transfer lock id"
                    inputMode="numeric"
                    value={transferLockId}
                    onChange={(event) => setTransferLockId(event.target.value)}
                  />
                </label>
                <label className="workspace-field">
                  <span>Target username</span>
                  <input
                    aria-label="Transfer target username"
                    value={transferUsername}
                    onChange={(event) => setTransferUsername(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="workspace-button workspace-button-secondary"
                  disabled={busy || !metadata.lockGroupId}
                  onClick={() => void handleTransfer()}
                >
                  Transfer lock
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

export default WorkspacePanel;
