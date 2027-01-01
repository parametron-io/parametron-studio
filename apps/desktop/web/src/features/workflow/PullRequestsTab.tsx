/* eslint-disable react-hooks/set-state-in-effect -- PR fetch effects synchronize PDM responses into view state. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { cadOpenWorkspaceFile } from "../../lib/cad";
import { reportFrontendError } from "../../lib/diagnostics";
import { errorViewOf, sentence, type ErrorView } from "../../lib/errors";
import { detailsOf, errorCodeOf, reportNetworkError, reportSessionError } from "../../lib/requestStatus";
import type { BrowseRepository } from "../../lib/browse";
import type { AuthConnectionRequest } from "../../lib/ipc";
import {
  pullRequestCreate,
  pullRequestDetail,
  pullRequestDiff,
  pullRequestRelease,
  pullRequestRequestReview,
  pullRequestReviewAdd,
  pullRequestsList,
  type PullRequestDetailResponse,
  type PullRequestDiffResponse,
  type WorkItemReviewIpc,
  type WorkItemIpc,
} from "../../lib/workflow";
import { conflictReasonText, knownBlockerText } from "./blockerText";
import { Button, Dialog, ErrorNote, Input, catalogue } from "../../ui";

type PRDialogField = "source" | "target" | "title";

function joinWorkspacePath(folder: string | undefined, projectSlug: string | undefined, repoSlug: string): string {
  const base = (folder || "~/Parametron").trim().replace(/\/+$/, "");
  if (!base) return "";
  const joined = projectSlug ? `${base}/${projectSlug}/${repoSlug}` : `${base}/${repoSlug}`;
  return joined;
}

function knownMessage(error: unknown): string | null {
  const code = errorCodeOf(error);
  switch (code) {
    case "unauthorized":
    case "authentication_required":
    case "session_expired":
      return catalogue.errors.signInAgain;
    case "forbidden":
      return "You do not have permission to do this.";
    case "branch_not_found":
      return "The source or target branch does not exist. Choose branches that exist.";
    case "work_item_not_found":
      return "The pull request was not found.";
    case "self_review_not_allowed":
      return "Pull request authors cannot approve their own pull request.";
    case "invalid_commit":
      return "The review is for a commit that is not on the source branch.";
    case "new_commit_required":
      return "Check in a change to the source branch first, then ask the reviewers again.";
    // The same reasons as in the list of what stands in the way.
    case "approval_required":
    case "changes_requested_blocked":
    case "workflow_guard_failed":
    case "project_archived":
    case "repository_archived":
    case "repository_read_only":
      return knownBlockerText({ code, details: detailsOf(error) });
    case "workflow_transition_not_allowed":
    case "workflow_action_failed":
      return catalogue.errors.notAllowedByRules;
    case "branch_in_use":
      return "A check-in or a merge on this branch is not finished yet. Try again in a moment.";
    case "merge_conflict":
      return knownBlockerText({ code, details: detailsOf(error) });
    case "stale_base":
      return "The branch changed in the meantime. Refresh the pull request and try again.";
    case "invalid_resolution":
      return "Choose whether the source or target version stays.";
    case "cad_application_not_configured":
      return "FreeCAD is not configured. Set the FreeCAD executable in Settings.";
    case "freecad_not_found":
      return "FreeCAD was not found at the configured path. Choose the FreeCAD executable again in Settings.";
    case "cad_application_not_found":
      return "The configured FreeCAD executable was not found. Check the FreeCAD location in Settings.";
    case "cad_application_not_executable":
      return "The configured FreeCAD executable cannot be run. Check the FreeCAD location in Settings.";
    case "workspace_file_not_checked_out":
      return "This CAD file is not checked out in the local workspace. Check out the repository on this branch first.";
    case "cad_launch_failed":
      return "FreeCAD could not be opened.";
    case "invalid_cad_argument":
    case "invalid_cad_command":
    case "cad_config_invalid":
      return "The CAD settings are not valid.";
    default:
      return null;
  }
}

function describePRError(error: unknown, title: string): ErrorView {
  reportFrontendError("workflow", error);
  reportNetworkError(error);
  reportSessionError(error);
  return errorViewOf(error, title, knownMessage(error));
}

function isCadFile(path: string, binary: boolean): boolean {
  return binary || /\.(fcstd|fcbak|step|stp|iges|igs|stl|brep|dxf)$/i.test(path);
}

interface MergeConflictEntry {
  path: string;
  kind: string;
  reason: string;
}

function extractMergeConflicts(error: unknown): MergeConflictEntry[] {
  if (typeof error !== "object" || error === null) return [];
  const details = (error as { details?: unknown }).details;
  if (typeof details !== "object" || details === null) return [];
  const conflicts = (details as { conflicts?: unknown }).conflicts;
  if (!Array.isArray(conflicts)) return [];
  return conflicts
    .filter(
      (item): item is MergeConflictEntry =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as MergeConflictEntry).path === "string" &&
        typeof (item as MergeConflictEntry).kind === "string" &&
        typeof (item as MergeConflictEntry).reason === "string",
    )
    .map((item) => ({ path: item.path, kind: item.kind, reason: item.reason }));
}

function approvalBlockerNeedsApproval(mergeability: WorkItemIpc["mergeability"] | null): boolean {
  if (!mergeability) return false;
  const approvalBlockers = mergeability.blockers.filter((blocker) => blocker.code === "approval_required");
  if (approvalBlockers.length === 0) return false;
  return approvalBlockers.some((blocker) => {
    if (typeof blocker.details === "object" && blocker.details !== null) {
      const required = (blocker.details as { required?: unknown }).required;
      if (typeof required === "number") return required > 0;
    }
    return true;
  });
}

export interface PullRequestsTabProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  online?: boolean;
  repository: BrowseRepository | null;
  projectSlug?: string;
  defaultWorkspaceFolder?: string;
  currentUsername?: string;
  /** Number of the pull request that is selected first. */
  openFirst?: number;
}

export function PullRequestsTab({
  connection,
  authenticated,
  online = true,
  repository,
  projectSlug,
  defaultWorkspaceFolder,
  currentUsername,
  openFirst,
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
  const [listError, setListError] = useState<ErrorView | null>(null);
  const [selectedNumber, setSelectedNumber] = useState<number | null>(null);
  const [detail, setDetail] = useState<PullRequestDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<ErrorView | null>(null);
  const [diff, setDiff] = useState<PullRequestDiffResponse | null>(null);
  const [diffOffset, setDiffOffset] = useState(0);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<ErrorView | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [sourceBranch, setSourceBranch] = useState("");
  const [targetBranch, setTargetBranch] = useState(repository?.defaultBranch ?? "main");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<ErrorView | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<PRDialogField, string>>>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [cadBusyPath, setCadBusyPath] = useState<string | null>(null);
  const [cadError, setCadError] = useState<ErrorView | null>(null);
  const [reviewBody, setReviewBody] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<ErrorView | null>(null);
  const [conflicts, setConflicts] = useState<MergeConflictEntry[]>([]);
  const [conflictDialogOpen, setConflictDialogOpen] = useState(false);
  const [conflictError, setConflictError] = useState<ErrorView | null>(null);

  const mountedRef = useRef(true);
  const authRef = useRef(authenticated);
  const onlineRef = useRef(online);
  const identityRef = useRef(identity);
  const connectionRef = useRef(connection);
  const createSubmittingRef = useRef(false);
  const actionSubmittingRef = useRef(false);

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
    setReviewBody("");
    setActionError(null);
    setConflictError(null);
    setConflictDialogOpen(false);
    setConflicts([]);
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
        const has = (number: number | null | undefined) =>
          response.pullRequests.some((pr) => pr.number === number);
        setSelectedNumber((previous) =>
          has(previous)
            ? previous
            : has(openFirst)
              ? (openFirst ?? null)
              : (response.pullRequests[0]?.number ?? null),
        );
      })
      .catch((error: unknown) => {
        if (!active) return;
        setPullRequests([]);
        setListLoading(false);
        setListError(describePRError(error, catalogue.errors.titles.pullRequestsLoad));
      });
    return () => {
      active = false;
    };
  }, [authenticated, online, connection, repository, stateFilter, listRefresh, openFirst]);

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
        setDetailError(describePRError(error, catalogue.errors.titles.pullRequestLoad));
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
        setDiffError(describePRError(error, catalogue.errors.titles.pullRequestFilesLoad));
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
      setCreateError(describePRError(error, catalogue.errors.titles.pullRequestCreate));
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
    setActionError(null);
    setConflictError(null);
    setConflictDialogOpen(false);
    setConflicts([]);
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
      setCadError(describePRError(error, catalogue.errors.titles.cadOpen));
    } finally {
      if (isCurrent(capturedIdentity, capturedBase)) setCadBusyPath(null);
    }
  };

  const beginMutation = () => {
    if (actionSubmittingRef.current || actionBusy || !authenticated || !online || !repository) {
      return null;
    }
    const context = {
      connection,
      repoId: repository.id,
      identity: identityRef.current,
      baseUrl: connection.baseUrl,
    };
    actionSubmittingRef.current = true;
    setActionBusy(true);
    setActionError(null);
    setConflictError(null);
    setStatusMessage(null);
    return context;
  };

  const finishMutation = (context: { identity: string; baseUrl: string } | null) => {
    actionSubmittingRef.current = false;
    if (context && isCurrent(context.identity, context.baseUrl)) {
      setActionBusy(false);
    }
  };

  const refreshDetailSilently = async (
    context: {
      connection: AuthConnectionRequest;
      repoId: number;
      identity: string;
      baseUrl: string;
      number: number;
    },
    pendingReview?: WorkItemReviewIpc,
  ) => {
    try {
      const fresh = await pullRequestDetail({
        connection: context.connection,
        repoId: context.repoId,
        number: context.number,
      });
      if (!isCurrent(context.identity, context.baseUrl)) return;
      if (pendingReview && !fresh.reviews.some((item) => item.id === pendingReview.id)) {
        setDetail({ ...fresh, reviews: [...fresh.reviews, pendingReview] });
      } else {
        setDetail(fresh);
      }
    } catch {
      // The mutation succeeded; keep the current detail until the next refresh.
    }
  };

  const submitReview = async (status: "approved" | "changes_requested" | "commented") => {
    if (!selected) return;
    const context = beginMutation();
    if (!context) return;
    const prNumber = selected.number;
    const body = reviewBody.trim() ? reviewBody : undefined;
    try {
      const review = await pullRequestReviewAdd({
        connection: context.connection,
        repoId: context.repoId,
        number: prNumber,
        status,
        body,
        commitSha: undefined,
      });
      if (!isCurrent(context.identity, context.baseUrl)) return;
      setDetail((previous) =>
        previous ? { ...previous, reviews: [...previous.reviews, review] } : previous,
      );
      setReviewBody("");
      setStatusMessage(
        status === "approved"
          ? "Approval recorded."
          : status === "changes_requested"
            ? "Changes requested."
            : "Comment added.",
      );
      await refreshDetailSilently({ ...context, number: prNumber }, review);
    } catch (error: unknown) {
      if (!isCurrent(context.identity, context.baseUrl)) return;
      setActionError(describePRError(error, catalogue.errors.titles.review));
    } finally {
      finishMutation(context);
    }
  };

  const askToReviewAgain = async () => {
    if (!selected) return;
    const context = beginMutation();
    if (!context) return;
    const prNumber = selected.number;
    try {
      const marker = await pullRequestRequestReview({
        connection: context.connection,
        repoId: context.repoId,
        number: prNumber,
      });
      if (!isCurrent(context.identity, context.baseUrl)) return;
      setStatusMessage(
        marker.dismissedCount > 0
          ? `Asked reviewers to review again. Dismissed ${marker.dismissedCount} older change request(s).`
          : "Asked reviewers to review again.",
      );
      setListRefresh((value) => value + 1);
      await refreshDetailSilently({ ...context, number: prNumber });
    } catch (error: unknown) {
      if (!isCurrent(context.identity, context.baseUrl)) return;
      setActionError(describePRError(error, catalogue.errors.titles.reviewAgain));
    } finally {
      finishMutation(context);
    }
  };

  const mergeIntoMain = async (resolution?: "source" | "target") => {
    if (!selected) return;
    const context = beginMutation();
    if (!context) return;
    const prNumber = selected.number;
    try {
      const released = await pullRequestRelease({
        connection: context.connection,
        repoId: context.repoId,
        number: prNumber,
        resolution,
      });
      if (!isCurrent(context.identity, context.baseUrl)) return;
      setDetail((previous) =>
        previous ? { ...previous, pullRequest: released } : previous,
      );
      setPullRequests((previous) =>
        previous.map((item) => (item.number === released.number ? released : item)),
      );
      setConflictDialogOpen(false);
      setConflicts([]);
      setConflictError(null);
      setStatusMessage(`Merged pull request #${released.number} into main.`);
      setListRefresh((value) => value + 1);
    } catch (error: unknown) {
      if (!isCurrent(context.identity, context.baseUrl)) return;
      const view = describePRError(error, catalogue.errors.titles.pullRequestMerge);
      if (view.code === "merge_conflict") {
        const conflictEntries = extractMergeConflicts(error);
        if (conflictEntries.length > 0) {
          setConflicts(conflictEntries);
          setConflictDialogOpen(true);
          setConflictError(resolution ? view : null);
          if (!resolution) setActionError(null);
          return;
        }
      }
      if (view.code === "merge_unanswered" || view.code === "merge_in_progress") {
        // The error tells the state of the pull request: show the same state.
        setConflictDialogOpen(false);
        setConflicts([]);
        setActionError(view);
        await refreshDetailSilently({ ...context, number: prNumber });
        setListRefresh((value) => value + 1);
        return;
      }
      if (conflictDialogOpen || resolution) {
        setConflictError(view);
      } else {
        setActionError(view);
      }
    } finally {
      finishMutation(context);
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
      {listError && <ErrorNote error={listError} />}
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
            {detailError && <ErrorNote error={detailError} />}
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
                              {knownBlockerText(blocker) ??
                                sentence(blocker.message || catalogue.blockers.noReason)}
                              {/* The server has no field for this rule of the settings repository. */}
                              {repository.isConfigRepo &&
                                blocker.code === "approval_required" &&
                                ` ${catalogue.blockers.settingsApproval}`}
                            </li>
                          ))}
                        </ul>
                      ) : mergeability.mergeable ? null : (
                        <p className="workflow-muted">PDM reports this pull request is not mergeable yet.</p>
                      )}
                    </>
                  )}
                </section>
                {selected.state !== "open" && actionError && <ErrorNote error={actionError} />}
                {selected.state === "open" && (
                  <section className="pr-actions" aria-label="Pull request review and merge">
                    <h3>Review and merge</h3>
                    {actionError && <ErrorNote error={actionError} />}
                    <label className="workflow-field workflow-field-wide">
                      <span>Review comment</span>
                      <textarea
                        aria-label="Review comment"
                        rows={3}
                        value={reviewBody}
                        disabled={actionBusy}
                        onChange={(event) => setReviewBody(event.target.value)}
                        placeholder="Leave a review comment (optional for approve, useful for changes requested)"
                      />
                    </label>
                    <div className="workflow-inline-form pr-action-buttons">
                      {approvalBlockerNeedsApproval(mergeability) && (
                        <Button
                          disabled={actionBusy || !online}
                          onClick={() => void submitReview("approved")}
                        >
                          Approve
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        disabled={actionBusy || !online}
                        onClick={() => void submitReview("changes_requested")}
                      >
                        Request changes
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={actionBusy || !online}
                        onClick={() => void submitReview("commented")}
                      >
                        Comment
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={actionBusy || !online}
                        onClick={() => void askToReviewAgain()}
                      >
                        Ask to review again
                      </Button>
                      {!approvalBlockerNeedsApproval(mergeability) && (
                        <Button
                          disabled={actionBusy || !online}
                          onClick={() => void mergeIntoMain()}
                        >
                          Merge into main
                        </Button>
                      )}
                    </div>
                    <p className="workflow-muted">
                      PDM decides permissions, approvals, and merge readiness; actions send your request and
                      show PDM refusals without recalculating rules in Studio.
                    </p>
                  </section>
                )}
                <section className="pr-reviews" aria-label="Pull request reviews and comments">
                  <h3>Reviews and comments</h3>
                  {detail?.reviews.length === 0 ? (
                    <p className="workflow-muted">No reviews or comments yet.</p>
                  ) : (
                    <ul className="workflow-comments" aria-label="Pull request reviews and comments">
                      {detail?.reviews.map((review: WorkItemReviewIpc) => (
                        <li key={review.id}>
                          <span className="workflow-comment-meta">
                            {review.reviewerUsername || `user #${review.reviewerId}`} · {review.status}
                          </span>
                          {review.body && <p>{review.body}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <section className="pr-files" aria-label="Changed files">
                  <h3>Changed files</h3>
                  {diffLoading && (
                    <p className="workflow-status" role="status">
                      Loading changed files...
                    </p>
                  )}
                  {diffError && <ErrorNote error={diffError} />}
                  {cadError && <ErrorNote error={cadError} />}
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

      {conflictDialogOpen && (
        <Dialog
          open
          title="Choose which version to keep"
          onClose={() => {
            if (!actionBusy) setConflictDialogOpen(false);
          }}
          footer={
            <Button variant="secondary" disabled={actionBusy} onClick={() => setConflictDialogOpen(false)}>
              Cancel
            </Button>
          }
        >
          <div className="pr-conflict-dialog">
            <p>
              Both branches changed the same file{conflicts.length === 1 ? "" : "s"}. Choose which version
              stays when merging into <span className="workflow-mono">{selected?.targetBranch}</span>.
            </p>
            <ul className="pr-conflict-list" aria-label="Merge conflicts">
              {conflicts.map((conflict) => (
                <li key={`${conflict.path}:${conflict.kind}:${conflict.reason}`}>
                  <span className="workflow-mono">{conflict.path || "(branch)"}</span>
                  <span className="workflow-muted">{conflictReasonText(conflict.reason)}</span>
                </li>
              ))}
            </ul>
            {conflictError && <ErrorNote error={conflictError} />}
            <div className="pr-action-buttons">
              <Button
                disabled={actionBusy || !online}
                onClick={() => void mergeIntoMain("source")}
              >
                Keep source version
              </Button>
              <Button
                variant="secondary"
                disabled={actionBusy || !online}
                onClick={() => void mergeIntoMain("target")}
              >
                Keep target version
              </Button>
            </div>
          </div>
        </Dialog>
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
            {createError && <ErrorNote error={createError} />}
          </form>
        </Dialog>
      )}
    </div>
  );
}
