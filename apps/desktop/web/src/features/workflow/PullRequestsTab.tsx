/* eslint-disable react-hooks/set-state-in-effect -- PR fetch effects synchronize PDM responses into view state. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { cadOpenWorkspaceFile } from "../../lib/cad";
import { reportFrontendError } from "../../lib/diagnostics";
import { reportNetworkError, reportSessionError } from "../../lib/requestStatus";
import type { BrowseRepository } from "../../lib/browse";
import type { AuthConnectionRequest } from "../../lib/ipc";
import {
  pullRequestCreate,
  pullRequestDetail,
  pullRequestDiff,
  pullRequestsList,
  type PullRequestDiffResponse,
  type PullRequestDetailResponse,
  type WorkItemIpc,
} from "../../lib/workflow";
import { Button, Dialog, ErrorMessage, Input } from "../../ui";

interface PRErrorView {
  code: string;
  message: string;
}

type PRDialogField = "source" | "target" | "title";

function joinWorkspacePath(folder: string | undefined, projectSlug: string | undefined, repoSlug: string): string {
  const base = (folder || "~/Parametron").trim().replace(/\/+$/, "");
  if (!base) return "";
  const joined = projectSlug ? `${base}/${projectSlug}/${repoSlug}` : `${base}/${repoSlug}`;
  return joined;
}

function describePRError(error: unknown, fallback: string): PRErrorView {
  reportFrontendError("workflow", error);
  reportNetworkError(error);
  reportSessionError(error);
  const candidate =
    typeof error === "object" && error !== null
      ? (error as { code?: unknown; message?: unknown })
      : null;
  const code = typeof candidate?.code === "string" ? candidate.code : "unknown";
  let message = typeof candidate?.message === "string" && candidate.message ? candidate.message : fallback;
  if (typeof error === "string" && error) {
    message = error;
  }
  switch (code) {
    case "unauthorized":
    case "authentication_required":
    case "session_expired":
      message = "Your PDM session is not valid. Sign in again to continue.";
      break;
    case "forbidden":
      message = "You do not have permission to perform this pull request operation.";
      break;
    case "branch_not_found":
      message = "The source or target branch does not exist. Choose branches that exist in PDM.";
      break;
    case "invalid_pull_request":
      message = message || "Source and target branches must differ and be valid.";
      break;
    case "invalid_request":
      message = message || "Pull request fields are invalid. Check the title and branches.";
      break;
    case "work_item_not_found":
      message = "The pull request was not found.";
      break;
    case "cad_application_not_configured":
      message = "FreeCAD is not configured. Set the FreeCAD executable in Settings.";
      break;
    case "freecad_not_found":
      message = "FreeCAD was not found at the configured path. Choose the FreeCAD executable again in Settings.";
      break;
    case "cad_application_not_found":
      message = "The configured FreeCAD executable was not found. Check the FreeCAD location in Settings.";
      break;
    case "cad_application_not_executable":
      message = "The configured FreeCAD executable cannot be run. Check the FreeCAD location in Settings.";
      break;
    case "workspace_file_not_checked_out":
      message = "This CAD file is not checked out in the local workspace. Check out the repository on this branch first.";
      break;
    case "cad_launch_failed":
      message = "FreeCAD could not be opened.";
      break;
    case "invalid_cad_argument":
    case "invalid_cad_command":
    case "cad_config_invalid":
      message = "The CAD launch configuration is invalid.";
      break;
    default:
      break;
  }
  return { code, message };
}

function isCadFile(path: string, binary: boolean): boolean {
  return binary || /\.(fcstd|fcbak|step|stp|iges|igs|stl|brep|dxf)$/i.test(path);
}

function mergeabilityLabel(code: string): string {
  return code
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export interface PullRequestsTabProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  online?: boolean;
  repository: BrowseRepository | null;
  projectSlug?: string;
  defaultWorkspaceFolder?: string;
  currentUsername?: string;
}

export function PullRequestsTab({
  connection,
  authenticated,
  online = true,
  repository,
  projectSlug,
  defaultWorkspaceFolder,
  currentUsername,
}: PullRequestsTabProps) {
  const identity = `${connection.baseUrl}|${currentUsername ?? ""}`;
  const workspacePath = useMemo(
    () => (repository ? joinWorkspacePath(defaultWorkspaceFolder, projectSlug, repository.slug) : ""),
    [defaultWorkspaceFolder, projectSlug, repository],
  );
  const [stateFilter, setStateFilter] = useState("all");
  const [listRefresh, setListRefresh] = useState(0);
  const [pullRequests, setPullRequests] = useState<WorkItemIpc[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<PRErrorView | null>(null);
  const [selectedNumber, setSelectedNumber] = useState<number | null>(null);
  const [detail, setDetail] = useState<PullRequestDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<PRErrorView | null>(null);
  const [diff, setDiff] = useState<PullRequestDiffResponse | null>(null);
  const [diffOffset, setDiffOffset] = useState(0);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<PRErrorView | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [sourceBranch, setSourceBranch] = useState("");
  const [targetBranch, setTargetBranch] = useState(repository?.defaultBranch ?? "main");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<PRErrorView | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<PRDialogField, string>>>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [cadBusyPath, setCadBusyPath] = useState<string | null>(null);
  const [cadError, setCadError] = useState<PRErrorView | null>(null);

  const mountedRef = useRef(true);
  const authRef = useRef(authenticated);
  const onlineRef = useRef(online);
  const identityRef = useRef(identity);
  const connectionRef = useRef(connection);
  const createSubmittingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    authRef.current = authenticated;
  }, [authenticated]);
  useLayoutEffect(() => {
    onlineRef.current = online;
  }, [online]);
  useLayoutEffect(() => {
    identityRef.current = identity;
  }, [identity]);
  useLayoutEffect(() => {
    connectionRef.current = connection;
  }, [connection]);

  const isCurrent = (capturedIdentity: string, capturedBaseUrl: string): boolean =>
    mountedRef.current &&
    authRef.current &&
    identityRef.current === capturedIdentity &&
    connectionRef.current.baseUrl === capturedBaseUrl;

  useEffect(() => {
    setSelectedNumber(null);
    setDetail(null);
    setDiff(null);
    setDiffOffset(0);
    setListError(null);
    setDetailError(null);
    setDiffError(null);
    setStatusMessage(null);
    setCadError(null);
    setTargetBranch(repository?.defaultBranch ?? "main");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repository?.id, identity, connection.baseUrl]);

  useEffect(() => {
    if (!authenticated || !repository) {
      setPullRequests([]);
      setListLoading(false);
      return;
    }
    if (!online) {
      setListLoading(false);
      return;
    }
    let active = true;
    setListLoading(true);
    setListError(null);
    pullRequestsList({
      connection,
      repoId: repository.id,
      state: stateFilter === "all" ? undefined : stateFilter,
    })
      .then((response) => {
        if (!active) return;
        setPullRequests(response.pullRequests);
        setListLoading(false);
        setSelectedNumber((previous) =>
          previous !== null && response.pullRequests.some((pr) => pr.number === previous)
            ? previous
            : (response.pullRequests[0]?.number ?? null),
        );
      })
      .catch((error: unknown) => {
        if (!active) return;
        setPullRequests([]);
        setListLoading(false);
        setListError(describePRError(error, "Pull requests could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [authenticated, online, connection, repository, stateFilter, listRefresh]);

  useEffect(() => {
    if (!authenticated || !repository || selectedNumber === null) {
      setDetail(null);
      setDetailLoading(false);
      setDetailError(null);
      return;
    }
    if (!online) {
      setDetailLoading(false);
      return;
    }
    let active = true;
    setDetailLoading(true);
    setDetailError(null);
    pullRequestDetail({ connection, repoId: repository.id, number: selectedNumber })
      .then((response) => {
        if (!active) return;
        setDetail(response);
        setDetailLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setDetail(null);
        setDetailLoading(false);
        setDetailError(describePRError(error, "Pull request detail could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [authenticated, online, connection, repository, selectedNumber]);

  useEffect(() => {
    if (!authenticated || !repository || selectedNumber === null) {
      setDiff(null);
      setDiffLoading(false);
      setDiffError(null);
      return;
    }
    if (!online) {
      setDiffLoading(false);
      return;
    }
    let active = true;
    setDiffLoading(true);
    setDiffError(null);
    pullRequestDiff({
      connection,
      repoId: repository.id,
      number: selectedNumber,
      limit: 50,
      offset: diffOffset,
    })
      .then((response) => {
        if (!active) return;
        setDiff(response);
        setDiffLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setDiff(null);
        setDiffLoading(false);
        setDiffError(describePRError(error, "Changed files could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [authenticated, online, connection, repository, selectedNumber, diffOffset]);

  const openCreate = () => {
    if (!online || !repository) return;
    setSourceBranch("");
    setTargetBranch(repository.defaultBranch);
    setTitle("");
    setBody("");
    setCreateError(null);
    setFieldErrors({});
    setCreateOpen(true);
  };

  const submitCreate = async () => {
    if (createSubmittingRef.current || createBusy || !online) return;
    if (!authenticated || !repository) return;
    const capturedConnection = connection;
    const capturedIdentity = identityRef.current;
    const errors: Partial<Record<PRDialogField, string>> = {};
    if (!sourceBranch.trim()) errors.source = "Source branch is required.";
    if (!targetBranch.trim()) errors.target = "Target branch is required.";
    if (!title.trim()) errors.title = "Title is required.";
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});
    createSubmittingRef.current = true;
    setCreateBusy(true);
    setCreateError(null);
    setStatusMessage(null);
    try {
      const created = await pullRequestCreate({
        connection: capturedConnection,
        repoId: repository.id,
        title: title.trim(),
        sourceBranch: sourceBranch.trim(),
        targetBranch: targetBranch.trim(),
        body: body.trim() ? body : undefined,
      });
      if (!isCurrent(capturedIdentity, capturedConnection.baseUrl)) return;
      setCreateOpen(false);
      setSourceBranch("");
      setTitle("");
      setBody("");
      setCreateError(null);
      setStatusMessage(`Opened pull request #${created.number}.`);
      setSelectedNumber(created.number);
      setListRefresh((value) => value + 1);
    } catch (error: unknown) {
      if (!isCurrent(capturedIdentity, capturedConnection.baseUrl)) return;
      setCreateError(describePRError(error, "Pull request could not be created."));
    } finally {
      createSubmittingRef.current = false;
      if (isCurrent(capturedIdentity, capturedConnection.baseUrl)) setCreateBusy(false);
    }
  };

  const selectPullRequest = (number: number) => {
    if (!online) return;
    setSelectedNumber(number);
    setDiff(null);
    setDiffOffset(0);
    setDiffError(null);
    setCadError(null);
  };

  const openInFreecad = async (path: string) => {
    if (!online) return;
    const capturedIdentity = identityRef.current;
    const capturedBase = connectionRef.current.baseUrl;
    setCadBusyPath(path);
    setCadError(null);
    setStatusMessage(null);
    try {
      const response = await cadOpenWorkspaceFile({ workspaceRoot: workspacePath, path });
      if (!isCurrent(capturedIdentity, capturedBase)) return;
      setStatusMessage(`Opened ${response.filePath} in ${response.applicationName}.`);
    } catch (error: unknown) {
      if (!isCurrent(capturedIdentity, capturedBase)) return;
      setCadError(describePRError(error, "FreeCAD could not open this file."));
    } finally {
      if (isCurrent(capturedIdentity, capturedBase)) setCadBusyPath(null);
    }
  };

  if (!repository) {
    return (
      <div className="workflow-empty" role="status">
        <h2>Select a repository</h2>
        <p>Choose a repository to list pull requests.</p>
      </div>
    );
  }

  const selected = detail?.pullRequest ?? null;
  const mergeability = selected?.mergeability ?? null;
  const files = diff?.files ?? [];
  const hasNextDiffPage = diff !== null && diff.offset + diff.limit < diff.total;
  const hasPreviousDiffPage = diff !== null && diff.offset > 0;

  return (
    <div className="pr-workspace">
      {!online && (
        <p className="workflow-notice" role="status">
          You are offline. Pull requests and diffs are not refreshed; existing data is preserved.
        </p>
      )}
      <div className="workflow-toolbar workflow-filters">
        <label className="workflow-field">
          <span>State</span>
          <select
            aria-label="Pull request state filter"
            value={stateFilter}
            disabled={!online}
            onChange={(event) => setStateFilter(event.target.value)}
          >
            <option value="all">All</option>
            <option value="open">Open</option>
            <option value="closed">Closed</option>
            <option value="released">Released</option>
          </select>
        </label>
        <Button disabled={!online || createBusy} onClick={openCreate}>
          New pull request
        </Button>
      </div>
      {listError && <ErrorMessage title={listError.code} message={listError.message} />}
      {statusMessage && (
        <p className="workflow-status" role="status">
          {statusMessage}
        </p>
      )}
      {listLoading && (
        <p className="workflow-status" role="status">
          Loading pull requests...
        </p>
      )}
      {!listLoading && !listError && pullRequests.length === 0 && (
        <div className="workflow-empty" role="status">
          <h2>No pull requests found</h2>
          <p>{online ? "Create a pull request from a branch to get started." : "Pull requests appear when online."}</p>
        </div>
      )}
      {pullRequests.length > 0 && (
        <div className="workflow-split pr-split">
          <div className="workflow-card">
            <div className="workflow-card-header">
              <h2>Pull requests</h2>
              <span className="workflow-count">{pullRequests.length}</span>
            </div>
            <ul className="pr-list" aria-label="Pull request list">
              {pullRequests.map((pr) => (
                <li key={pr.number}>
                  <button
                    type="button"
                    className={`pr-list-row${selectedNumber === pr.number ? " pr-list-row-selected" : ""}`}
                    disabled={!online}
                    aria-pressed={selectedNumber === pr.number}
                    onClick={() => selectPullRequest(pr.number)}
                  >
                    <span className="workflow-row-kind">#{pr.number}</span>
                    <span className="workflow-row-label">{pr.title}</span>
                    <span className="workflow-badge">{pr.state}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="workflow-card pr-detail-card">
            <h2>Pull request</h2>
            {detailLoading && (
              <p className="workflow-status" role="status">
                Loading pull request...
              </p>
            )}
            {detailError && <ErrorMessage title={detailError.code} message={detailError.message} />}
            {selected && (
              <>
                <div className="pr-summary">
                  <h3>{selected.title}</h3>
                  <p className="workflow-muted">
                    #{selected.number} · <span className="workflow-mono">{selected.sourceBranch}</span> into{" "}
                    <span className="workflow-mono">{selected.targetBranch}</span> · {selected.state}
                  </p>
                  {selected.body && <p className="workflow-body">{selected.body}</p>}
                </div>
                <section className="pr-mergeability" aria-label="Before it can be merged">
                  <h3>Before it can be merged</h3>
                  {mergeability === null ? (
                    <p className="workflow-muted">PDM did not report mergeability for this pull request.</p>
                  ) : (
                    <>
                      {mergeability.mergeable && mergeability.blockers.length === 0 && (
                        <p className="pr-ready">Ready to merge</p>
                      )}
                      {mergeability.blockers.length > 0 ? (
                        <ul className="pr-blockers" aria-label="Mergeability checklist">
                          {mergeability.blockers.map((blocker, index) => (
                            <li key={`${blocker.code}:${index}`} data-blocker-code={blocker.code}>
                              <span className="workflow-badge">{blocker.code}</span>
                              <span>{blocker.message || mergeabilityLabel(blocker.code)}</span>
                            </li>
                          ))}
                        </ul>
                      ) : mergeability.mergeable ? null : (
                        <p className="workflow-muted">PDM reports this pull request is not mergeable yet.</p>
                      )}
                    </>
                  )}
                </section>
                <section className="pr-files" aria-label="Changed files">
                  <h3>Changed files</h3>
                  {diffLoading && (
                    <p className="workflow-status" role="status">
                      Loading changed files...
                    </p>
                  )}
                  {diffError && <ErrorMessage title={diffError.code} message={diffError.message} />}
                  {cadError && <ErrorMessage title={cadError.code} message={cadError.message} />}
                  {diff && files.length === 0 && (
                    <p className="workflow-muted">No changed files reported by PDM.</p>
                  )}
                  {diff && files.length > 0 && (
                    <ul className="pr-file-list" aria-label="Pull request changed files">
                      {files.map((file) => {
                        const cad = isCadFile(file.path, file.binary);
                        return (
                          <li key={file.path} className="pr-file" data-file-kind={cad ? "cad" : "text"}>
                            <div className="pr-file-header">
                              <span className={`pr-change-type pr-change-${file.changeType}`}>
                                {file.changeType}
                              </span>
                              <span className="workflow-mono pr-file-path">{file.path}</span>
                              {file.truncated && <span className="workflow-badge">truncated</span>}
                            </div>
                            {cad ? (
                              <div className="pr-cad-summary">
                                <span>{file.binarySummary || "Binary CAD file"}</span>
                                <Button
                                  variant="secondary"
                                  disabled={!online || cadBusyPath === file.path}
                                  onClick={() => void openInFreecad(file.path)}
                                >
                                  Open in FreeCAD
                                </Button>
                              </div>
                            ) : (
                              <pre className="workflow-code pr-diff" aria-label={`Diff for ${file.path}`}>
                                {file.diff || "(no text diff)"}
                              </pre>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {diff && diff.total > diff.limit && (
                    <div className="workflow-pagination" aria-label="Changed files pagination">
                      <button
                        type="button"
                        className="workflow-button workflow-button-secondary"
                        disabled={diffLoading || !hasPreviousDiffPage}
                        onClick={() => setDiffOffset(Math.max(0, diff.offset - diff.limit))}
                      >
                        Previous files
                      </button>
                      <span>
                        {diff.offset + 1}–{Math.min(diff.offset + diff.limit, diff.total)} of {diff.total}
                      </span>
                      <button
                        type="button"
                        className="workflow-button workflow-button-secondary"
                        disabled={diffLoading || !hasNextDiffPage}
                        onClick={() => setDiffOffset(diff.offset + diff.limit)}
                      >
                        Next files
                      </button>
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        </div>
      )}

      {createOpen && (
        <Dialog
          open
          title="New pull request"
          onClose={() => {
            if (!createBusy) setCreateOpen(false);
          }}
          footer={
            <>
              <Button variant="secondary" disabled={createBusy} onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createBusy || !online} onClick={() => void submitCreate()}>
                {createBusy ? "Creating..." : "Create pull request"}
              </Button>
            </>
          }
        >
          <form
            className="studio-new-project-form pr-create-form"
            onSubmit={(event) => {
              event.preventDefault();
              void submitCreate();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
                event.preventDefault();
                void submitCreate();
              }
            }}
          >
            <Input
              label="Source branch"
              value={sourceBranch}
              error={fieldErrors.source}
              placeholder="feature/my-change"
              disabled={createBusy}
              onChange={(event) => setSourceBranch(event.target.value)}
            />
            <Input
              label="Target branch"
              value={targetBranch}
              error={fieldErrors.target}
              disabled={createBusy}
              onChange={(event) => setTargetBranch(event.target.value)}
            />
            <Input
              label="Title"
              value={title}
              error={fieldErrors.title}
              disabled={createBusy}
              onChange={(event) => setTitle(event.target.value)}
            />
            <label className="workflow-field workflow-field-wide">
              <span>Body (optional)</span>
              <textarea
                aria-label="Body (optional)"
                rows={4}
                value={body}
                disabled={createBusy}
                onChange={(event) => setBody(event.target.value)}
              />
            </label>
            {createError && <ErrorMessage title={createError.code} message={createError.message} />}
          </form>
        </Dialog>
      )}
    </div>
  );
}
