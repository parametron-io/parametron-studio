/* eslint-disable react-hooks/set-state-in-effect -- workflow fetch effects synchronize PDM responses into view state. */
import { useEffect, useMemo, useState } from "react";

import { VirtualList } from "../../components/VirtualList";
import {
  browseProjects,
  browseRepositories,
  type BrowseProject,
  type BrowseRepository,
} from "../../lib/browse";
import { reportFrontendError } from "../../lib/diagnostics";
import { reportNetworkError, reportSessionError } from "../../lib/requestStatus";
import type { AuthConnectionRequest } from "../../lib/ipc";
import {
  attachmentDelete,
  attachmentDownload,
  attachmentUpload,
  pullRequestDetail,
  pullRequestRelease,
  pullRequestReviewAdd,
  pullRequestsList,
  workItemCommentAdd,
  workItemCreate,
  workItemDetail,
  workItemLinkedPathsSet,
  workItemRelationAdd,
  workItemRelationRemove,
  workItemsList,
  type AttachmentDownloadResponse,
  type PullRequestDetailResponse,
  type WorkItemIpc,
  type WorkItemReviewIpc,
} from "../../lib/workflow";
import "./work-items.css";

const PAGE_SIZE = 50;
const ATTACHMENT_CONTENT_TYPES = [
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

interface WorkflowErrorView {
  code: string;
  message: string;
  details?: unknown;
}

interface FieldDiagnostic {
  field: string;
  code: string;
  message: string;
}

interface MergeConflictView {
  path: string;
  kind: string;
  reason: string;
}

function parsePaths(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function describeWorkflowError(error: unknown, fallback: string): WorkflowErrorView {
  reportFrontendError("workflow", error);
  reportNetworkError(error);
  reportSessionError(error);
  let code = "unknown";
  let message = error instanceof Error ? error.message : fallback;
  let details: unknown;
  if (typeof error === "object" && error !== null) {
    const candidate = error as { code?: unknown; message?: unknown; details?: unknown };
    if (typeof candidate.code === "string") {
      code = candidate.code;
    }
    if (typeof candidate.message === "string") {
      message = candidate.message;
    }
    details = candidate.details;
  } else if (typeof error === "string") {
    try {
      const parsed = JSON.parse(error) as {
        code?: unknown;
        message?: unknown;
        details?: unknown;
      };
      if (typeof parsed.code === "string") {
        code = parsed.code;
      }
      if (typeof parsed.message === "string") {
        message = parsed.message;
      }
      details = parsed.details;
    } catch {
      message = error;
    }
  }
  switch (code) {
    case "unauthorized":
    case "authentication_required":
    case "session_expired":
      message = "Your PDM session is not valid. Sign in again to continue.";
      break;
    case "forbidden":
      message = "You do not have permission to perform this workflow operation.";
      break;
    case "invalid_work_item_fields":
      message = "Typed WorkItem fields are invalid. Review the field diagnostics.";
      break;
    case "quota_exceeded":
      message = "Project storage quota is exceeded; attachment upload was not started.";
      break;
    case "attachment_too_large":
      message = "Attachment exceeds the maximum 25 MiB PDM limit.";
      break;
    case "invalid_attachment_path":
      message = "Attachment path or extension is not allowed by PDM.";
      break;
    case "invalid_attachment_type":
      message = "Attachment content type is not allowed by PDM.";
      break;
    case "invalid_attachment_size":
      message = "Attachment must be a non-empty file within the allowed size.";
      break;
    case "invalid_local_path":
      message = "Enter an absolute local file path (or a ~/ path).";
      break;
    case "merge_conflict":
      message = "Pull request has merge conflicts. Choose an explicit resolution source or target.";
      break;
    case "approval_required":
      message = "Config repository pull request requires an approved review before release.";
      break;
    case "workflow_guard_failed":
    case "workflow_transition_not_allowed":
    case "workflow_action_failed":
      message = "PDM workflow guard blocked this operation. Review the policy diagnostics.";
      break;
    case "invalid_work_item_state":
      message = "The WorkItem or pull request is not in a valid state for this operation.";
      break;
    case "invalid_review":
      message = "Review status or commit is not valid for this pull request.";
      break;
    case "invalid_commit":
      message = "commit_sha must be a full commit on the source branch history.";
      break;
    case "invalid_resolution":
      message = "Resolution must be source or target.";
      break;
    case "attachment_exists":
      message = "An attachment already exists at this path; delete it before replacing.";
      break;
    case "attachment_object_missing":
      message = "Attachment object has not been uploaded; retry the upload.";
      break;
    case "object_conflict":
      message = "Existing object size conflicts with this attachment.";
      break;
    case "work_item_not_found":
    case "attachment_not_found":
      message = "The requested WorkItem or attachment was not found.";
      break;
    default:
      break;
  }
  return details === undefined ? { code, message } : { code, message, details };
}

function fieldDiagnostics(error: WorkflowErrorView | null): FieldDiagnostic[] {
  if (!error || typeof error.details !== "object" || error.details === null) {
    return [];
  }
  const diagnostics = (error.details as { diagnostics?: unknown }).diagnostics;
  if (!Array.isArray(diagnostics)) {
    return [];
  }
  return diagnostics
    .filter(
      (item): item is FieldDiagnostic =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as FieldDiagnostic).field === "string" &&
        typeof (item as FieldDiagnostic).code === "string" &&
        typeof (item as FieldDiagnostic).message === "string",
    )
    .map((item) => ({ field: item.field, code: item.code, message: item.message }));
}

function mergeConflicts(error: WorkflowErrorView | null): MergeConflictView[] {
  if (!error || typeof error.details !== "object" || error.details === null) {
    return [];
  }
  const conflicts = (error.details as { conflicts?: unknown }).conflicts;
  if (!Array.isArray(conflicts)) {
    return [];
  }
  return conflicts
    .filter(
      (item): item is MergeConflictView =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as MergeConflictView).path === "string" &&
        typeof (item as MergeConflictView).kind === "string" &&
        typeof (item as MergeConflictView).reason === "string",
    )
    .map((item) => ({ path: item.path, kind: item.kind, reason: item.reason }));
}

function formatFieldValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value === null || value === undefined) {
    return "—";
  }
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function ErrorPanel({ error }: { error: WorkflowErrorView }) {
  const diagnostics = fieldDiagnostics(error);
  const conflicts = mergeConflicts(error);
  const hasDetails = error.details !== undefined && error.details !== null;
  const showGenericDetails =
    hasDetails && diagnostics.length === 0 && conflicts.length === 0;
  return (
    <div className="workflow-error" role="alert">
      <strong>{error.code}</strong>
      <span>{error.message}</span>
      {diagnostics.length > 0 && (
        <ul className="workflow-diagnostics" aria-label="Field diagnostics">
          {diagnostics.map((diagnostic) => (
            <li key={`${diagnostic.field}:${diagnostic.code}:${diagnostic.message}`}>
              <span className="workflow-diagnostic-field">{diagnostic.field}</span>
              <span className="workflow-badge">{diagnostic.code}</span>
              <span>{diagnostic.message}</span>
            </li>
          ))}
        </ul>
      )}
      {showGenericDetails && (
        <pre className="workflow-details" aria-label="Workflow error details">
          {JSON.stringify(error.details, null, 2)}
        </pre>
      )}
    </div>
  );
}

export interface WorkItemsWorkspaceProps {
  connection: AuthConnectionRequest;
  authenticated: boolean;
  scope?: {
    projectSlug: string;
    repository: BrowseRepository;
  };
}

export function WorkItemsWorkspace({ connection, authenticated, scope }: WorkItemsWorkspaceProps) {
  const [tab, setTab] = useState<"items" | "prs">("items");
  const [projects, setProjects] = useState<BrowseProject[]>([]);
  const [repositories, setRepositories] = useState<BrowseRepository[]>([]);
  const [projectSlug, setProjectSlug] = useState(scope?.projectSlug ?? "");
  const [repoSlug, setRepoSlug] = useState(scope?.repository.slug ?? "");

  const [kindFilter, setKindFilter] = useState("all");
  const [stateFilter, setStateFilter] = useState("all");
  const [issueTypeFilter, setIssueTypeFilter] = useState("");
  const [issueTypeDraft, setIssueTypeDraft] = useState("");
  const [itemsOffset, setItemsOffset] = useState(0);
  const [items, setItems] = useState<WorkItemIpc[]>([]);
  const [itemsTotal, setItemsTotal] = useState(0);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [itemsError, setItemsError] = useState<WorkflowErrorView | null>(null);
  const [selectedNumber, setSelectedNumber] = useState<number | null>(null);
  const [detail, setDetail] = useState<{
    workItem: WorkItemIpc;
    comments: import("../../lib/workflow").WorkItemCommentIpc[];
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<WorkflowErrorView | null>(null);
  const [actionError, setActionError] = useState<WorkflowErrorView | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [createIssueType, setCreateIssueType] = useState("defect");
  const [createTitle, setCreateTitle] = useState("");
  const [createBody, setCreateBody] = useState("");
  const [createLabels, setCreateLabels] = useState("");
  const [createFields, setCreateFields] = useState("{}");

  const [commentBody, setCommentBody] = useState("");
  const [relationType, setRelationType] = useState("sub_issue");
  const [relationTarget, setRelationTarget] = useState("");
  const [linkedPathsInput, setLinkedPathsInput] = useState("");

  const [attachmentLocalPath, setAttachmentLocalPath] = useState("");
  const [attachmentPath, setAttachmentPath] = useState("");
  const [attachmentContentType, setAttachmentContentType] = useState("application/pdf");
  const [attachmentDownloads, setAttachmentDownloads] = useState<
    Record<number, AttachmentDownloadResponse>
  >({});

  const [prStateFilter, setPrStateFilter] = useState("all");
  const [pullRequests, setPullRequests] = useState<WorkItemIpc[]>([]);
  const [prsLoading, setPrsLoading] = useState(false);
  const [prsError, setPrsError] = useState<WorkflowErrorView | null>(null);
  const [selectedPrNumber, setSelectedPrNumber] = useState<number | null>(null);
  const [prDetail, setPrDetail] = useState<PullRequestDetailResponse | null>(null);
  const [prDetailLoading, setPrDetailLoading] = useState(false);
  const [prDetailError, setPrDetailError] = useState<WorkflowErrorView | null>(null);
  const [reviewStatus, setReviewStatus] = useState("approved");
  const [reviewBody, setReviewBody] = useState("");
  const [reviewCommitSha, setReviewCommitSha] = useState("");
  const [releaseError, setReleaseError] = useState<WorkflowErrorView | null>(null);
  const [resolution, setResolution] = useState<"source" | "target">("source");

  useEffect(() => {
    if (!authenticated || !connection.baseUrl || scope) {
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
  }, [authenticated, connection, scope]);

  useEffect(() => {
    if (scope) {
      setRepositories([scope.repository]);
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
        setRepoSlug((previous) =>
          response.repositories.some((repo) => repo.slug === previous)
            ? previous
            : (response.repositories[0]?.slug ?? ""),
        );
      })
      .catch(() => {
        if (active) {
          setRepositories([]);
        }
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, projectSlug, scope]);

  const selectedRepository = useMemo(
    () => scope?.repository ?? repositories.find((repo) => repo.slug === repoSlug) ?? null,
    [scope, repositories, repoSlug],
  );

  useEffect(() => {
    if (!authenticated || !selectedRepository || tab !== "items") {
      setItems([]);
      setItemsLoading(false);
      setItemsError(null);
      return;
    }
    let active = true;
    setItemsLoading(true);
    setItemsError(null);
    workItemsList({
      connection,
      repoId: selectedRepository.id,
      kind: kindFilter === "all" ? undefined : kindFilter,
      state: stateFilter === "all" ? undefined : stateFilter,
      issueType: issueTypeFilter || undefined,
      limit: PAGE_SIZE,
      offset: itemsOffset,
    })
      .then((response) => {
        if (!active) {
          return;
        }
        setItems(response.workItems);
        setItemsTotal(response.total);
        setItemsLoading(false);
        setSelectedNumber((previous) =>
          previous && response.workItems.some((item) => item.number === previous)
            ? previous
            : (response.workItems[0]?.number ?? null),
        );
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setItems([]);
        setItemsTotal(0);
        setItemsLoading(false);
        setItemsError(describeWorkflowError(error, "Work items could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [
    authenticated,
    connection,
    selectedRepository,
    tab,
    kindFilter,
    stateFilter,
    issueTypeFilter,
    itemsOffset,
  ]);

  useEffect(() => {
    if (!authenticated || !selectedRepository || tab !== "items" || selectedNumber === null) {
      setDetail(null);
      setDetailLoading(false);
      setDetailError(null);
      return;
    }
    let active = true;
    setDetailLoading(true);
    setDetailError(null);
    workItemDetail({
      connection,
      repoId: selectedRepository.id,
      number: selectedNumber,
    })
      .then((response) => {
        if (!active) {
          return;
        }
        setDetail(response);
        setLinkedPathsInput(response.workItem.linkedPaths.join(", "));
        setDetailLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setDetail(null);
        setDetailLoading(false);
        setDetailError(describeWorkflowError(error, "Work item detail could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, selectedRepository, tab, selectedNumber]);

  useEffect(() => {
    if (!authenticated || !selectedRepository || tab !== "prs") {
      setPullRequests([]);
      setPrsLoading(false);
      setPrsError(null);
      return;
    }
    let active = true;
    setPrsLoading(true);
    setPrsError(null);
    pullRequestsList({
      connection,
      repoId: selectedRepository.id,
      state: prStateFilter === "all" ? undefined : prStateFilter,
    })
      .then((response) => {
        if (!active) {
          return;
        }
        setPullRequests(response.pullRequests);
        setPrsLoading(false);
        setSelectedPrNumber((previous) =>
          previous && response.pullRequests.some((pr) => pr.number === previous)
            ? previous
            : (response.pullRequests[0]?.number ?? null),
        );
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setPullRequests([]);
        setPrsLoading(false);
        setPrsError(describeWorkflowError(error, "Pull requests could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, selectedRepository, tab, prStateFilter]);

  useEffect(() => {
    if (!authenticated || !selectedRepository || tab !== "prs" || selectedPrNumber === null) {
      setPrDetail(null);
      setPrDetailLoading(false);
      setPrDetailError(null);
      return;
    }
    let active = true;
    setPrDetailLoading(true);
    setPrDetailError(null);
    pullRequestDetail({
      connection,
      repoId: selectedRepository.id,
      number: selectedPrNumber,
    })
      .then((response) => {
        if (!active) {
          return;
        }
        setPrDetail(response);
        setPrDetailLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setPrDetail(null);
        setPrDetailLoading(false);
        setPrDetailError(describeWorkflowError(error, "Pull request detail could not be loaded."));
      });
    return () => {
      active = false;
    };
  }, [authenticated, connection, selectedRepository, tab, selectedPrNumber]);

  const runAction = async (action: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    setReleaseError(null);
    setStatusMessage(null);
    try {
      await action();
    } catch (error: unknown) {
      setActionError(describeWorkflowError(error, "Workflow operation failed."));
    } finally {
      setBusy(false);
    }
  };

  const refreshDetail = async () => {
    if (!selectedRepository || !detail) {
      return;
    }
    const response = await workItemDetail({
      connection,
      repoId: selectedRepository.id,
      number: detail.workItem.number,
    });
    setDetail(response);
    setLinkedPathsInput(response.workItem.linkedPaths.join(", "));
  };

  const parseFieldsJson = (raw: string): unknown => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return undefined;
    }
    return JSON.parse(trimmed);
  };

  const submitCreate = () =>
    runAction(async () => {
      if (!selectedRepository || !createTitle.trim()) {
        setActionError({ code: "invalid_request", message: "Title is required to create an issue." });
        return;
      }
      let fields: unknown;
      try {
        fields = parseFieldsJson(createFields);
      } catch {
        setActionError({
          code: "invalid_work_item_fields",
          message: "fields must be valid JSON.",
        });
        return;
      }
      const created = await workItemCreate({
        connection,
        repoId: selectedRepository.id,
        issueType: createIssueType.trim(),
        title: createTitle.trim(),
        body: createBody || undefined,
        labels: parsePaths(createLabels),
        fields,
      });
      setShowCreate(false);
      setCreateTitle("");
      setCreateBody("");
      setCreateFields("{}");
      setStatusMessage(`Created ${created.kind} #${created.number}.`);
      setItemsOffset(0);
      setSelectedNumber(created.number);
      const refreshed = await workItemsList({
        connection,
        repoId: selectedRepository.id,
        kind: kindFilter === "all" ? undefined : kindFilter,
        state: stateFilter === "all" ? undefined : stateFilter,
        issueType: issueTypeFilter || undefined,
        limit: PAGE_SIZE,
        offset: 0,
      });
      setItems(refreshed.workItems);
      setItemsTotal(refreshed.total);
      setActionError(null);
    });

  const submitComment = () =>
    runAction(async () => {
      if (!selectedRepository || !detail) {
        return;
      }
      const comment = await workItemCommentAdd({
        connection,
        repoId: selectedRepository.id,
        number: detail.workItem.number,
        body: commentBody,
      });
      setDetail((previous) =>
        previous ? { ...previous, comments: [...previous.comments, comment] } : previous,
      );
      setCommentBody("");
      setStatusMessage("Comment added.");
    });

  const submitRelation = () =>
    runAction(async () => {
      if (!selectedRepository || !detail) {
        return;
      }
      const target = Number.parseInt(relationTarget, 10);
      if (!Number.isFinite(target) || target <= 0) {
        setActionError({ code: "invalid_relation", message: "Enter a valid target number." });
        return;
      }
      await workItemRelationAdd({
        connection,
        repoId: selectedRepository.id,
        number: detail.workItem.number,
        relationType,
        targetNumber: target,
      });
      setRelationTarget("");
      setStatusMessage("Relation added.");
      await refreshDetail();
    });

  const submitRemoveRelation = (type: string, targetNumber: number) =>
    runAction(async () => {
      if (!selectedRepository || !detail) {
        return;
      }
      await workItemRelationRemove({
        connection,
        repoId: selectedRepository.id,
        number: detail.workItem.number,
        relationType: type,
        targetNumber,
      });
      setStatusMessage("Relation removed.");
      await refreshDetail();
    });

  const submitLinkedPaths = () =>
    runAction(async () => {
      if (!selectedRepository || !detail) {
        return;
      }
      const result = await workItemLinkedPathsSet({
        connection,
        repoId: selectedRepository.id,
        number: detail.workItem.number,
        paths: parsePaths(linkedPathsInput),
      });
      setLinkedPathsInput(result.paths.join(", "));
      setStatusMessage("Linked paths updated.");
      await refreshDetail();
    });

  const submitAttachmentUpload = () =>
    runAction(async () => {
      if (!selectedRepository || !detail) {
        return;
      }
      const response = await attachmentUpload({
        connection,
        repoId: selectedRepository.id,
        number: detail.workItem.number,
        localFilePath: attachmentLocalPath,
        path: attachmentPath,
        contentType: attachmentContentType,
      });
      setAttachmentLocalPath("");
      setAttachmentPath("");
      setStatusMessage(
        response.skippedPresent
          ? `Attachment ${response.attachment.path} reused an existing uploaded object.`
          : `Attachment ${response.attachment.path} uploaded and metadata created.`,
      );
      await refreshDetail();
    });

  const loadAttachmentDownload = (attachmentId: number) =>
    runAction(async () => {
      if (!selectedRepository || !detail) {
        return;
      }
      const response = await attachmentDownload({
        connection,
        repoId: selectedRepository.id,
        number: detail.workItem.number,
        attachmentId,
      });
      setAttachmentDownloads((previous) => ({ ...previous, [attachmentId]: response }));
      setStatusMessage(
        `Attachment ${response.attachment.path} ${response.cacheHit ? "loaded from cache" : "cached"}.`,
      );
    });

  const deleteAttachment = (attachmentId: number) =>
    runAction(async () => {
      if (!selectedRepository || !detail) {
        return;
      }
      const deleted = await attachmentDelete({
        connection,
        repoId: selectedRepository.id,
        number: detail.workItem.number,
        attachmentId,
      });
      setAttachmentDownloads((previous) => {
        const next = { ...previous };
        delete next[attachmentId];
        return next;
      });
      setStatusMessage(`Deleted attachment metadata for ${deleted.path}; object remains for GC.`);
      await refreshDetail();
    });

  const submitReview = () =>
    runAction(async () => {
      if (!selectedRepository || !prDetail) {
        return;
      }
      const review = await pullRequestReviewAdd({
        connection,
        repoId: selectedRepository.id,
        number: prDetail.pullRequest.number,
        status: reviewStatus,
        body: reviewBody || undefined,
        commitSha: reviewCommitSha.trim() || undefined,
      });
      setPrDetail((previous) =>
        previous ? { ...previous, reviews: [...previous.reviews, review] } : previous,
      );
      setReviewBody("");
      setReviewCommitSha("");
      setStatusMessage(`Review submitted: ${review.status}.`);
    });

  const releasePullRequest = (selectedResolution?: "source" | "target") =>
    runAction(async () => {
      if (!selectedRepository || !prDetail) {
        return;
      }
      try {
        const released = await pullRequestRelease({
          connection,
          repoId: selectedRepository.id,
          number: prDetail.pullRequest.number,
          resolution: selectedResolution,
        });
        setPrDetail((previous) =>
          previous
            ? {
                ...previous,
                pullRequest: released,
              }
            : previous,
        );
        setReleaseError(null);
        setStatusMessage(`Pull request #${released.number} released.`);
        setPullRequests((previous) =>
          previous.map((pr) => (pr.number === released.number ? released : pr)),
        );
      } catch (error: unknown) {
        const view = describeWorkflowError(error, "Pull request release failed.");
        setReleaseError(view);
      }
    });

  if (!authenticated) {
    return (
      <section className="workflow-panel" aria-label="Work items and pull requests">
        <div className="workflow-empty" role="status">
          <h2>Sign in to manage Work Items and pull requests</h2>
          <p>Connect to a PDM server and authenticate to browse workflows.</p>
        </div>
      </section>
    );
  }

  const currentConflicts = mergeConflicts(releaseError);
  const itemHasNext = itemsOffset + PAGE_SIZE < itemsTotal;
  const detailWorkItem = detail?.workItem ?? null;

  return (
    <section className="workflow-panel" aria-label="Work items and pull requests">
      <div className="workflow-toolbar">
        {!scope && (
          <>
            <label className="workflow-field">
              <span>Project</span>
              <select
                aria-label="Workflow project"
                value={projectSlug}
                disabled={projects.length === 0}
                onChange={(event) => {
                  setProjectSlug(event.target.value);
                  setRepoSlug("");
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
            <label className="workflow-field">
              <span>Repository</span>
              <select
                aria-label="Workflow repository"
                value={repoSlug}
                disabled={repositories.length === 0}
                onChange={(event) => {
                  setRepoSlug(event.target.value);
                  setSelectedNumber(null);
                  setSelectedPrNumber(null);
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
        <div className="workflow-tabs" role="tablist" aria-label="Workflow view">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "items"}
            onClick={() => setTab("items")}
          >
            Work items
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "prs"}
            onClick={() => setTab("prs")}
          >
            Pull requests
          </button>
        </div>
      </div>

      {actionError && <ErrorPanel error={actionError} />}
      {statusMessage && (
        <p className="workflow-status" role="status">
          {statusMessage}
        </p>
      )}

      {tab === "items" && (
        <>
          <div className="workflow-toolbar workflow-filters">
            <label className="workflow-field">
              <span>Kind</span>
              <select
                aria-label="Work item kind filter"
                value={kindFilter}
                onChange={(event) => {
                  setKindFilter(event.target.value);
                  setItemsOffset(0);
                }}
              >
                <option value="all">All</option>
                <option value="issue">Issue</option>
                <option value="pr">Pull request</option>
              </select>
            </label>
            <label className="workflow-field">
              <span>State</span>
              <select
                aria-label="Work item state filter"
                value={stateFilter}
                onChange={(event) => {
                  setStateFilter(event.target.value);
                  setItemsOffset(0);
                }}
              >
                <option value="all">All</option>
                <option value="open">Open</option>
                <option value="closed">Closed</option>
                <option value="released">Released</option>
              </select>
            </label>
            <label className="workflow-field">
              <span>Issue type</span>
              <input
                aria-label="Issue type filter"
                value={issueTypeDraft}
                onChange={(event) => setIssueTypeDraft(event.target.value)}
                placeholder="defect"
              />
            </label>
            <button
              type="button"
              className="workflow-button workflow-button-secondary"
              onClick={() => {
                setIssueTypeFilter(issueTypeDraft.trim());
                setItemsOffset(0);
              }}
            >
              Apply filters
            </button>
            <button
              type="button"
              className="workflow-button"
              onClick={() => setShowCreate((value) => !value)}
            >
              {showCreate ? "Close new issue" : "New issue"}
            </button>
          </div>

          {showCreate && (
            <form
              className="workflow-card workflow-create-form"
              aria-label="Create issue"
              onSubmit={(event) => {
                event.preventDefault();
                void submitCreate();
              }}
            >
              <h2>New issue</h2>
              <label className="workflow-field">
                <span>Issue type</span>
                <input
                  aria-label="Issue type"
                  value={createIssueType}
                  onChange={(event) => setCreateIssueType(event.target.value)}
                />
              </label>
              <label className="workflow-field workflow-field-wide">
                <span>Title</span>
                <input
                  aria-label="Issue title"
                  value={createTitle}
                  onChange={(event) => setCreateTitle(event.target.value)}
                />
              </label>
              <label className="workflow-field workflow-field-wide">
                <span>Body</span>
                <textarea
                  aria-label="Issue body"
                  rows={2}
                  value={createBody}
                  onChange={(event) => setCreateBody(event.target.value)}
                />
              </label>
              <label className="workflow-field">
                <span>Labels</span>
                <input
                  aria-label="Issue labels"
                  value={createLabels}
                  onChange={(event) => setCreateLabels(event.target.value)}
                  placeholder="mechanical, defect"
                />
              </label>
              <label className="workflow-field workflow-field-wide">
                <span>Typed fields (JSON)</span>
                <textarea
                  aria-label="Issue fields JSON"
                  rows={2}
                  value={createFields}
                  onChange={(event) => setCreateFields(event.target.value)}
                />
              </label>
              <button type="submit" className="workflow-button" disabled={busy}>
                Create issue
              </button>
            </form>
          )}

          {itemsError && <ErrorPanel error={itemsError} />}
          {itemsLoading && (
            <p className="workflow-status" role="status">
              Loading work items...
            </p>
          )}
          {!itemsLoading && !itemsError && selectedRepository && items.length === 0 && (
            <div className="workflow-empty" role="status">
              <h2>No work items found</h2>
              <p>Adjust filters or create a new issue for this repository.</p>
            </div>
          )}

          {selectedRepository && items.length > 0 && (
            <div className="workflow-split">
              <div className="workflow-card">
                <div className="workflow-card-header">
                  <h2>Work items</h2>
                  <span className="workflow-count">{itemsTotal} total</span>
                </div>
                <VirtualList
                  ariaLabel="Work item list"
                  items={items}
                  emptyMessage="No work items."
                  selectedIndex={items.findIndex((item) => item.number === selectedNumber)}
                  onSelect={(_index, item) => setSelectedNumber(item.number)}
                  getKey={(item) => String(item.number)}
                  renderItem={(item) => (
                    <span className="workflow-row">
                      <span className="workflow-row-kind">#{item.number}</span>
                      <span className="workflow-row-label">{item.title}</span>
                      <span className="workflow-badge">{item.state}</span>
                    </span>
                  )}
                />
                <div className="workflow-pagination" aria-label="Work item pagination">
                  <button
                    type="button"
                    className="workflow-button workflow-button-secondary"
                    disabled={busy || itemsOffset === 0}
                    onClick={() => setItemsOffset(Math.max(0, itemsOffset - PAGE_SIZE))}
                  >
                    Previous page
                  </button>
                  <span>
                    {itemsOffset + 1}–{Math.min(itemsOffset + PAGE_SIZE, itemsTotal)} of {itemsTotal}
                  </span>
                  <button
                    type="button"
                    className="workflow-button workflow-button-secondary"
                    disabled={busy || !itemHasNext}
                    onClick={() => setItemsOffset(itemsOffset + PAGE_SIZE)}
                  >
                    Next page
                  </button>
                </div>
              </div>

              <div className="workflow-card">
                <h2>Work item detail</h2>
                {detailLoading && (
                  <p className="workflow-status" role="status">
                    Loading work item detail...
                  </p>
                )}
                {detailError && <ErrorPanel error={detailError} />}
                {detailWorkItem && (
                  <>
                    <dl className="workflow-details">
                      <div>
                        <dt>Number</dt>
                        <dd>#{detailWorkItem.number}</dd>
                      </div>
                      <div>
                        <dt>Kind / type</dt>
                        <dd>
                          {detailWorkItem.kind}
                          {detailWorkItem.issueTypeSlug ? ` · ${detailWorkItem.issueTypeSlug}` : ""}
                        </dd>
                      </div>
                      <div>
                        <dt>State</dt>
                        <dd>{detailWorkItem.state}</dd>
                      </div>
                      <div>
                        <dt>Author</dt>
                        <dd>#{detailWorkItem.authorId}</dd>
                      </div>
                      <div>
                        <dt>Labels</dt>
                        <dd>{detailWorkItem.labels.join(", ") || "—"}</dd>
                      </div>
                    </dl>
                    <h3>{detailWorkItem.title}</h3>
                    {detailWorkItem.body && (
                      <p className="workflow-body">{detailWorkItem.body}</p>
                    )}

                    <section aria-label="Typed fields">
                      <h3>Typed fields</h3>
                      {Object.keys(
                        typeof detailWorkItem.fields === "object" && detailWorkItem.fields !== null
                          ? (detailWorkItem.fields as Record<string, unknown>)
                          : {},
                      ).length === 0 ? (
                        <p className="workflow-muted">No typed fields.</p>
                      ) : (
                        <dl className="workflow-fields">
                          {Object.entries(
                            detailWorkItem.fields as Record<string, unknown>,
                          ).map(([key, value]) => (
                            <div key={key}>
                              <dt>{key}</dt>
                              <dd>{formatFieldValue(value)}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </section>

                    <section aria-label="Linked paths">
                      <h3>Linked paths</h3>
                      <p className="workflow-mono">
                        {detailWorkItem.linkedPaths.join(", ") || "No linked paths."}
                      </p>
                      <div className="workflow-inline-form">
                        <label className="workflow-field workflow-field-wide">
                          <span>Paths (comma or newline separated)</span>
                          <input
                            aria-label="Linked paths"
                            value={linkedPathsInput}
                            onChange={(event) => setLinkedPathsInput(event.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          className="workflow-button workflow-button-secondary"
                          disabled={busy}
                          onClick={() => void submitLinkedPaths()}
                        >
                          Save linked paths
                        </button>
                      </div>
                    </section>

                    <section aria-label="Relations">
                      <h3>Relations</h3>
                      {detailWorkItem.relations.length === 0 ? (
                        <p className="workflow-muted">No relations.</p>
                      ) : (
                        <ul className="workflow-list" aria-label="Work item relations">
                          {detailWorkItem.relations.map((relation) => (
                            <li key={relation.id}>
                              <span className="workflow-badge">{relation.relationType}</span>
                              <span>
                                #{relation.srcNumber} → #{relation.dstNumber}
                              </span>
                              <button
                                type="button"
                                className="workflow-button workflow-button-secondary"
                                disabled={busy}
                                onClick={() =>
                                  void submitRemoveRelation(
                                    relation.relationType,
                                    relation.dstNumber,
                                  )
                                }
                              >
                                Remove relation
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="workflow-inline-form">
                        <label className="workflow-field">
                          <span>Type</span>
                          <select
                            aria-label="Relation type"
                            value={relationType}
                            onChange={(event) => setRelationType(event.target.value)}
                          >
                            <option value="sub_issue">sub_issue</option>
                            <option value="blocks">blocks</option>
                          </select>
                        </label>
                        <label className="workflow-field">
                          <span>Target number</span>
                          <input
                            aria-label="Relation target number"
                            inputMode="numeric"
                            value={relationTarget}
                            onChange={(event) => setRelationTarget(event.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          className="workflow-button"
                          disabled={busy}
                          onClick={() => void submitRelation()}
                        >
                          Add relation
                        </button>
                      </div>
                    </section>

                    <section aria-label="Comments">
                      <h3>Comments</h3>
                      {detail?.comments.length === 0 ? (
                        <p className="workflow-muted">No comments.</p>
                      ) : (
                        <ul className="workflow-comments" aria-label="Work item comments">
                          {detail?.comments.map((comment) => (
                            <li key={comment.id}>
                              <span className="workflow-comment-meta">
                                {comment.authorUsername || `user #${comment.authorId}`} ·{" "}
                                {comment.createdAt}
                              </span>
                              <p>{comment.body}</p>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="workflow-inline-form">
                        <label className="workflow-field workflow-field-wide">
                          <span>Add comment</span>
                          <input
                            aria-label="Comment body"
                            value={commentBody}
                            onChange={(event) => setCommentBody(event.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          className="workflow-button"
                          disabled={busy}
                          onClick={() => void submitComment()}
                        >
                          Add comment
                        </button>
                      </div>
                    </section>

                    <section aria-label="Attachments">
                      <h3>Attachments</h3>
                      {detailWorkItem.attachments.length === 0 ? (
                        <p className="workflow-muted">No attachments.</p>
                      ) : (
                        <ul className="workflow-list" aria-label="Attachments">
                          {detailWorkItem.attachments.map((attachment) => {
                            const download = attachmentDownloads[attachment.id];
                            return (
                              <li key={attachment.id} className="workflow-attachment">
                                <div>
                                  <span className="workflow-mono">{attachment.path}</span>
                                  <span className="workflow-badge">{attachment.contentType}</span>
                                  <span className="workflow-muted">
                                    {attachment.sizeBytes} B · id {attachment.id}
                                  </span>
                                </div>
                                <div className="workflow-inline-form">
                                  <button
                                    type="button"
                                    className="workflow-button workflow-button-secondary"
                                    disabled={busy}
                                    onClick={() =>
                                      void loadAttachmentDownload(attachment.id)
                                    }
                                  >
                                    Download to cache
                                  </button>
                                  <button
                                    type="button"
                                    className="workflow-button workflow-button-secondary"
                                    disabled={busy}
                                    onClick={() => void deleteAttachment(attachment.id)}
                                  >
                                    Delete attachment
                                  </button>
                                </div>
                                {download && (
                                  <div className="workflow-attachment-download">
                                    <p className="workflow-status" role="status">
                                      {download.cacheHit ? "Loaded from cache" : "Cached"} ·{" "}
                                      {download.bytesDownloaded} B
                                      {download.repairedCorrupt
                                        ? " · repaired corrupt cache entry"
                                        : ""}
                                    </p>
                                    {download.textTruncated ? (
                                      <p className="workflow-muted">
                                        Text preview truncated at the preview limit.
                                      </p>
                                    ) : download.textContent !== null &&
                                      download.textContent !== undefined ? (
                                      <pre className="workflow-code" aria-label="Attachment preview">
                                        {download.textContent}
                                      </pre>
                                    ) : (
                                      <p className="workflow-muted">
                                        Binary attachment cached locally; no inline preview.
                                      </p>
                                    )}
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      <div className="workflow-inline-form">
                        <label className="workflow-field workflow-field-wide">
                          <span>Local file path</span>
                          <input
                            aria-label="Attachment local file path"
                            value={attachmentLocalPath}
                            onChange={(event) => setAttachmentLocalPath(event.target.value)}
                            placeholder="/home/user/report.pdf"
                          />
                        </label>
                        <label className="workflow-field">
                          <span>Attachment path</span>
                          <input
                            aria-label="Attachment path"
                            value={attachmentPath}
                            onChange={(event) => setAttachmentPath(event.target.value)}
                            placeholder="reports/analysis.pdf"
                          />
                        </label>
                        <label className="workflow-field">
                          <span>Content type</span>
                          <select
                            aria-label="Attachment content type"
                            value={attachmentContentType}
                            onChange={(event) => setAttachmentContentType(event.target.value)}
                          >
                            {ATTACHMENT_CONTENT_TYPES.map((type) => (
                              <option key={type} value={type}>
                                {type}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          type="button"
                          className="workflow-button"
                          disabled={busy}
                          onClick={() => void submitAttachmentUpload()}
                        >
                          Upload attachment
                        </button>
                      </div>
                      <p className="workflow-muted">
                        Maximum attachment size is 25 MiB. Deleting an attachment removes metadata
                        only; the content-addressed object remains for GC.
                      </p>
                    </section>
                  </>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {tab === "prs" && (
        <>
          <div className="workflow-toolbar workflow-filters">
            <label className="workflow-field">
              <span>State</span>
              <select
                aria-label="Pull request state filter"
                value={prStateFilter}
                onChange={(event) => setPrStateFilter(event.target.value)}
              >
                <option value="all">All</option>
                <option value="open">Open</option>
                <option value="closed">Closed</option>
                <option value="released">Released</option>
              </select>
            </label>
          </div>
          {prsError && <ErrorPanel error={prsError} />}
          {prsLoading && (
            <p className="workflow-status" role="status">
              Loading pull requests...
            </p>
          )}
          {!prsLoading && !prsError && selectedRepository && pullRequests.length === 0 && (
            <div className="workflow-empty" role="status">
              <h2>No pull requests found</h2>
              <p>Adjust the state filter or open a pull request through PDM.</p>
            </div>
          )}
          {selectedRepository && pullRequests.length > 0 && (
            <div className="workflow-split">
              <div className="workflow-card">
                <div className="workflow-card-header">
                  <h2>Pull requests</h2>
                  <span className="workflow-count">{pullRequests.length}</span>
                </div>
                <VirtualList
                  ariaLabel="Pull request list"
                  items={pullRequests}
                  selectedIndex={pullRequests.findIndex(
                    (pr) => pr.number === selectedPrNumber,
                  )}
                  onSelect={(_index, pr) => setSelectedPrNumber(pr.number)}
                  getKey={(pr) => String(pr.number)}
                  renderItem={(pr) => (
                    <span className="workflow-row">
                      <span className="workflow-row-kind">#{pr.number}</span>
                      <span className="workflow-row-label">{pr.title}</span>
                      <span className="workflow-badge">{pr.state}</span>
                    </span>
                  )}
                />
              </div>
              <div className="workflow-card">
                <h2>Pull request detail</h2>
                {prDetailLoading && (
                  <p className="workflow-status" role="status">
                    Loading pull request detail...
                  </p>
                )}
                {prDetailError && <ErrorPanel error={prDetailError} />}
                {prDetail && (
                  <>
                    <dl className="workflow-details">
                      <div>
                        <dt>Number</dt>
                        <dd>#{prDetail.pullRequest.number}</dd>
                      </div>
                      <div>
                        <dt>State</dt>
                        <dd>{prDetail.pullRequest.state}</dd>
                      </div>
                      <div>
                        <dt>Branches</dt>
                        <dd className="workflow-mono">
                          {prDetail.pullRequest.sourceBranch} → {prDetail.pullRequest.targetBranch}
                        </dd>
                      </div>
                      <div>
                        <dt>Head SHA</dt>
                        <dd className="workflow-mono">{prDetail.pullRequest.headSha}</dd>
                      </div>
                    </dl>
                    <h3>{prDetail.pullRequest.title}</h3>
                    {prDetail.pullRequest.body && (
                      <p className="workflow-body">{prDetail.pullRequest.body}</p>
                    )}

                    <section aria-label="Pull request reviews">
                      <h3>Reviews</h3>
                      {prDetail.reviews.length === 0 ? (
                        <p className="workflow-muted">No reviews yet.</p>
                      ) : (
                        <ul className="workflow-comments" aria-label="Review list">
                          {prDetail.reviews.map((review: WorkItemReviewIpc) => (
                            <li key={review.id}>
                              <span className="workflow-comment-meta">
                                {review.reviewerUsername || `user #${review.reviewerId}`} ·{" "}
                                {review.status}
                              </span>
                              {review.body && <p>{review.body}</p>}
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="workflow-inline-form">
                        <label className="workflow-field">
                          <span>Review status</span>
                          <select
                            aria-label="Review status"
                            value={reviewStatus}
                            onChange={(event) => setReviewStatus(event.target.value)}
                          >
                            <option value="approved">approved</option>
                            <option value="changes_requested">changes_requested</option>
                            <option value="commented">commented</option>
                          </select>
                        </label>
                        <label className="workflow-field workflow-field-wide">
                          <span>Review body</span>
                          <input
                            aria-label="Review body"
                            value={reviewBody}
                            onChange={(event) => setReviewBody(event.target.value)}
                          />
                        </label>
                        <label className="workflow-field">
                          <span>Commit SHA (optional)</span>
                          <input
                            aria-label="Review commit SHA"
                            value={reviewCommitSha}
                            onChange={(event) => setReviewCommitSha(event.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          className="workflow-button"
                          disabled={busy}
                          onClick={() => void submitReview()}
                        >
                          Submit review
                        </button>
                      </div>
                    </section>

                    <section aria-label="Pull request release">
                      <h3>Release</h3>
                      {releaseError && <ErrorPanel error={releaseError} />}
                      {currentConflicts.length > 0 && (
                        <div className="workflow-conflicts">
                          <p>Merge conflicts require an explicit resolution:</p>
                          <ul aria-label="Merge conflicts">
                            {currentConflicts.map((conflict) => (
                              <li key={`${conflict.path}:${conflict.kind}`}>
                                <span className="workflow-mono">{conflict.path || "(branch)"}</span>
                                <span className="workflow-badge">{conflict.kind}</span>
                                <span>{conflict.reason}</span>
                              </li>
                            ))}
                          </ul>
                          <label className="workflow-field">
                            <span>Resolution</span>
                            <select
                              aria-label="Merge resolution"
                              value={resolution}
                              onChange={(event) =>
                                setResolution(event.target.value as "source" | "target")
                              }
                            >
                              <option value="source">Prefer source branch</option>
                              <option value="target">Prefer target branch</option>
                            </select>
                          </label>
                          <button
                            type="button"
                            className="workflow-button"
                            disabled={busy}
                            onClick={() => void releasePullRequest(resolution)}
                          >
                            Resolve conflicts and release
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        className="workflow-button"
                        disabled={busy}
                        onClick={() => void releasePullRequest()}
                      >
                        Release pull request
                      </button>
                    </section>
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

export default WorkItemsWorkspace;
