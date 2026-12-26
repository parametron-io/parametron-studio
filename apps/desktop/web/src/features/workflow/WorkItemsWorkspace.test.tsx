import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/browse", () => ({
  browseProjects: vi.fn(),
  browseRepositories: vi.fn(),
}));

vi.mock("../../lib/workflow", () => ({
  attachmentDelete: vi.fn(),
  attachmentDownload: vi.fn(),
  attachmentUpload: vi.fn(),
  attachmentsList: vi.fn(),
  pullRequestDetail: vi.fn(),
  pullRequestRelease: vi.fn(),
  pullRequestReviewAdd: vi.fn(),
  pullRequestsList: vi.fn(),
  workItemCommentAdd: vi.fn(),
  workItemCreate: vi.fn(),
  workItemDetail: vi.fn(),
  workItemLinkedPathsSet: vi.fn(),
  workItemPatch: vi.fn(),
  workItemRelationAdd: vi.fn(),
  workItemRelationRemove: vi.fn(),
  workItemsList: vi.fn(),
}));

import {
  browseProjects,
  browseRepositories,
  type BrowseProject,
  type BrowseRepository,
} from "../../lib/browse";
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
  type WorkItemIpc,
} from "../../lib/workflow";
import { WorkItemsWorkspace } from "./WorkItemsWorkspace";

const connection = { baseUrl: "https://pdm.example.test", allowInsecureHttp: false };
const projects: BrowseProject[] = [
  {
    id: 1,
    slug: "alpha",
    name: "Alpha",
    description: "",
    ownerId: 1,
    visibility: "private",
    degradedPolicy: false,
    createdAt: "now",
  },
];
const repositories: BrowseRepository[] = [
  {
    id: 7,
    projectId: 1,
    slug: "part",
    name: "Part",
    description: "",
    defaultBranch: "main",
    visibility: "private",
    isConfigRepo: false,
    forkedFromLabel: "",
    forkedFromSha: "",
    createdAt: "now",
  },
];

const attachment = {
  id: 11,
  workItemId: 101,
  repoId: 7,
  projectId: 1,
  path: "note.txt",
  contentType: "text/plain",
  sizeBytes: 12,
  sha256: "a".repeat(64),
  uploadedBy: 1,
  createdAt: "now",
};

function workItem(overrides: Partial<WorkItemIpc> = {}): WorkItemIpc {
  return {
    id: 101,
    repoId: 7,
    number: 1,
    kind: "issue",
    issueTypeSlug: "defect",
    title: "Bearing overheating",
    body: "Check tolerance",
    state: "open",
    authorId: 1,
    sourceBranch: "",
    targetBranch: "",
    headSha: "",
    labels: ["mechanical"],
    fields: { priority: "high", estimated_days: 2, needs_review: true },
    linkedPaths: ["parts/bearing.FCStd"],
    attachments: [attachment],
    relations: [
      {
        id: 1,
        srcItemId: 101,
        dstItemId: 102,
        srcNumber: 1,
        dstNumber: 2,
        relationType: "sub_issue",
        createdAt: "now",
      },
    ],
    reviews: [],
    createdAt: "now",
    updatedAt: "now",
    ...overrides,
  };
}

function pullRequest(overrides: Partial<WorkItemIpc> = {}): WorkItemIpc {
  return workItem({
    id: 201,
    number: 5,
    kind: "pr",
    issueTypeSlug: "",
    title: "Release bearing fix",
    sourceBranch: "feature/fix",
    targetBranch: "main",
    headSha: "c".repeat(40),
    attachments: [],
    relations: [],
    fields: {},
    ...overrides,
  });
}

describe("WorkItemsWorkspace WorkItem, attachment, and pull-request flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(browseProjects).mockResolvedValue({ projects });
    vi.mocked(browseRepositories).mockResolvedValue({ repositories });
    vi.mocked(workItemsList).mockResolvedValue({
      workItems: [workItem()],
      total: 1,
      limit: 50,
      offset: 0,
    });
    vi.mocked(workItemDetail).mockResolvedValue({
      workItem: workItem(),
      comments: [
        {
          id: 1,
          workItemId: 101,
          authorId: 1,
          authorUsername: "alice",
          body: "first comment",
          createdAt: "now",
        },
      ],
    });
    vi.mocked(workItemCreate).mockResolvedValue(workItem());
    vi.mocked(workItemCommentAdd).mockResolvedValue({
      id: 2,
      workItemId: 101,
      authorId: 1,
      authorUsername: "alice",
      body: "looks good",
      createdAt: "now",
    });
    vi.mocked(workItemRelationAdd).mockResolvedValue({
      id: 2,
      srcItemId: 101,
      dstItemId: 105,
      srcNumber: 1,
      dstNumber: 5,
      relationType: "blocks",
      createdAt: "now",
    });
    vi.mocked(workItemRelationRemove).mockResolvedValue({ removed: true });
    vi.mocked(workItemLinkedPathsSet).mockResolvedValue({
      workItemId: 101,
      number: 1,
      paths: ["parts/bearing.FCStd", "docs/spec.md"],
    });
    vi.mocked(attachmentUpload).mockResolvedValue({
      attachment,
      uploaded: true,
      skippedPresent: false,
    });
    vi.mocked(attachmentDownload).mockResolvedValue({
      attachment,
      cacheHit: false,
      repairedCorrupt: false,
      bytesDownloaded: 12,
      textContent: "attachment-content",
      textTruncated: false,
    });
    vi.mocked(attachmentDelete).mockResolvedValue(attachment);
    vi.mocked(pullRequestsList).mockResolvedValue({
      pullRequests: [pullRequest()],
      total: 1,
      limit: 50,
      offset: 0,
    });
    vi.mocked(pullRequestDetail).mockResolvedValue({
      pullRequest: pullRequest(),
      reviews: [
        {
          id: 1,
          workItemId: 201,
          reviewerId: 2,
          reviewerUsername: "bob",
          status: "commented",
          commitSha: "c".repeat(40),
          body: "looks ok",
          createdAt: "now",
        },
      ],
    });
    vi.mocked(pullRequestReviewAdd).mockResolvedValue({
      id: 2,
      workItemId: 201,
      reviewerId: 1,
      reviewerUsername: "alice",
      status: "approved",
      commitSha: "c".repeat(40),
      body: "lgtm",
      createdAt: "now",
    });
    vi.mocked(pullRequestRelease).mockResolvedValue(pullRequest({ state: "released" }));
  });

  it("shows WorkItem detail, typed fields, comments, relations, links, and validation diagnostics", async () => {
    render(<WorkItemsWorkspace connection={connection} authenticated />);
    expect(await screen.findByText("Bearing overheating")).toBeInTheDocument();
    expect(await screen.findByText("high")).toBeInTheDocument();
    expect(screen.getByText("first comment")).toBeInTheDocument();
    expect(screen.getByText("parts/bearing.FCStd")).toBeInTheDocument();
    expect(screen.getByText("#1 → #2")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Comment body"), {
      target: { value: "looks good" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
    await waitFor(() => {
      expect(workItemCommentAdd).toHaveBeenCalledWith({
        connection,
        repoId: 7,
        number: 1,
        body: "looks good",
      });
    });
    expect(await screen.findByText("looks good")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Relation type"), { target: { value: "blocks" } });
    fireEvent.change(screen.getByLabelText("Relation target number"), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add relation" }));
    await waitFor(() => {
      expect(workItemRelationAdd).toHaveBeenCalledWith({
        connection,
        repoId: 7,
        number: 1,
        relationType: "blocks",
        targetNumber: 5,
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove relation" }));
    await waitFor(() => {
      expect(workItemRelationRemove).toHaveBeenCalledWith({
        connection,
        repoId: 7,
        number: 1,
        relationType: "sub_issue",
        targetNumber: 2,
      });
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Linked paths" }), {
      target: { value: "parts/bearing.FCStd, docs/spec.md" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save linked paths" }));
    await waitFor(() => {
      expect(workItemLinkedPathsSet).toHaveBeenCalledWith({
        connection,
        repoId: 7,
        number: 1,
        paths: ["parts/bearing.FCStd", "docs/spec.md"],
      });
    });

    vi.mocked(workItemCreate).mockRejectedValueOnce({
      code: "invalid_work_item_fields",
      message: "work item fields are invalid",
      details: {
        diagnostics: [
          { field: "estimated_days", code: "invalid_value", message: "must be a number" },
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "New issue" }));
    fireEvent.change(screen.getByLabelText("Issue title"), { target: { value: "Bad fields" } });
    fireEvent.change(screen.getByLabelText("Issue fields JSON"), {
      target: { value: '{"estimated_days":"three"}' },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create issue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("invalid_work_item_fields");
    const diagnostics = await screen.findByLabelText("Field diagnostics");
    expect(diagnostics).toHaveTextContent("estimated_days");
    expect(diagnostics).toHaveTextContent("must be a number");
  });

  it("uploads, downloads through cache, deletes metadata, and presents attachment errors", async () => {
    render(<WorkItemsWorkspace connection={connection} authenticated />);
    await screen.findByText("Bearing overheating");
    await screen.findByText("first comment");
    fireEvent.click(screen.getByRole("button", { name: "Download to cache" }));
    expect(await screen.findByLabelText("Attachment preview")).toHaveTextContent(
      "attachment-content",
    );
    expect(attachmentDownload).toHaveBeenCalledWith({
      connection,
      repoId: 7,
      number: 1,
      attachmentId: 11,
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete attachment" }));
    await waitFor(() => {
      expect(attachmentDelete).toHaveBeenCalledWith({
        connection,
        repoId: 7,
        number: 1,
        attachmentId: 11,
      });
    });

    fireEvent.change(screen.getByLabelText("Attachment local file path"), {
      target: { value: "/tmp/report.pdf" },
    });
    fireEvent.change(screen.getByLabelText("Attachment path"), {
      target: { value: "reports/report.pdf" },
    });
    fireEvent.change(screen.getByLabelText("Attachment content type"), {
      target: { value: "application/pdf" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Upload attachment" }));
    await waitFor(() => {
      expect(attachmentUpload).toHaveBeenCalledWith({
        connection,
        repoId: 7,
        number: 1,
        localFilePath: "/tmp/report.pdf",
        path: "reports/report.pdf",
        contentType: "application/pdf",
      });
    });

    vi.mocked(attachmentUpload).mockRejectedValueOnce({
      code: "quota_exceeded",
      message: "quota exceeded",
    });
    fireEvent.click(screen.getByRole("button", { name: "Upload attachment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("quota_exceeded");
    expect(screen.getByRole("alert")).toHaveTextContent("quota is exceeded");
  });

  it("submits PR reviews, resolves merge conflicts explicitly, and shows policy errors", async () => {
    render(<WorkItemsWorkspace connection={connection} authenticated />);
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    expect(await screen.findByText("Release bearing fix")).toBeInTheDocument();
    await waitFor(() => expect(pullRequestDetail).toHaveBeenCalled());
    expect(await screen.findByText("looks ok")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Review status"), { target: { value: "approved" } });
    fireEvent.change(screen.getByLabelText("Review body"), { target: { value: "lgtm" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit review" }));
    await waitFor(() => {
      expect(pullRequestReviewAdd).toHaveBeenCalledWith({
        connection,
        repoId: 7,
        number: 5,
        status: "approved",
        body: "lgtm",
        commitSha: undefined,
      });
    });
    expect(await screen.findByText("lgtm")).toBeInTheDocument();

    vi.mocked(pullRequestRelease).mockRejectedValueOnce({
      code: "merge_conflict",
      message: "merge conflict",
      details: {
        conflicts: [
          { path: "parts/a.FCStd", kind: "binary", reason: "both_modified" },
          { path: "docs/spec.md", kind: "text", reason: "both_modified" },
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Release pull request" }));
    expect(await screen.findByLabelText("Merge conflicts")).toHaveTextContent(
      "parts/a.FCStd",
    );
    expect(screen.getByLabelText("Merge conflicts")).toHaveTextContent("binary");
    fireEvent.change(screen.getByLabelText("Merge resolution"), { target: { value: "target" } });
    fireEvent.click(screen.getByRole("button", { name: "Resolve conflicts and release" }));
    await waitFor(() => {
      expect(pullRequestRelease).toHaveBeenLastCalledWith({
        connection,
        repoId: 7,
        number: 5,
        resolution: "target",
      });
    });
    expect(await screen.findByText(/Pull request #5 released/)).toBeInTheDocument();

    vi.mocked(pullRequestRelease).mockRejectedValueOnce({
      code: "approval_required",
      message: "config repository pull request requires an approved review",
      details: {
        workflow: "config",
        event: "pr.merged",
        rule: "config-approval",
        guard: "approved_review",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Release pull request" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("approval_required");
    expect(alert).toHaveTextContent("approved review");
    expect(await screen.findByLabelText("Workflow error details")).toHaveTextContent(
      "config-approval",
    );
  });

  it("shows RBAC errors, empty states, and sign-in prompt", async () => {
    vi.mocked(workItemsList).mockRejectedValueOnce({
      code: "forbidden",
      message: "work-items:read required",
    });
    const first = render(<WorkItemsWorkspace connection={connection} authenticated />);
    expect(await screen.findByRole("alert")).toHaveTextContent("forbidden");
    expect(screen.getByRole("alert")).toHaveTextContent("do not have permission");
    first.unmount();

    vi.mocked(workItemsList).mockResolvedValue({
      workItems: [],
      total: 0,
      limit: 50,
      offset: 0,
    });
    const second = render(<WorkItemsWorkspace connection={connection} authenticated />);
    expect(await screen.findByText("No work items found")).toBeInTheDocument();
    second.unmount();

    vi.mocked(browseProjects).mockClear();
    render(<WorkItemsWorkspace connection={connection} authenticated={false} />);
    expect(screen.getByText("Sign in to manage Work Items and pull requests")).toBeInTheDocument();
    expect(browseProjects).not.toHaveBeenCalled();
  });
});
