import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/browse", () => ({
  browseProjects: vi.fn(),
  browseRepositories: vi.fn(),
}));

vi.mock("../../lib/cad", () => ({
  cadOpenWorkspaceFile: vi.fn(),
}));

vi.mock("../../lib/workflow", () => ({
  attachmentDelete: vi.fn(),
  attachmentDownload: vi.fn(),
  attachmentUpload: vi.fn(),
  attachmentsList: vi.fn(),
  pullRequestCreate: vi.fn(),
  pullRequestDetail: vi.fn(),
  pullRequestDiff: vi.fn(),
  pullRequestRelease: vi.fn(),
  pullRequestRequestReview: vi.fn(),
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
import { cadOpenWorkspaceFile } from "../../lib/cad";
import {
  attachmentDelete,
  attachmentDownload,
  attachmentUpload,
  pullRequestCreate,
  pullRequestDetail,
  pullRequestDiff,
  pullRequestRelease,
  pullRequestRequestReview,
  pullRequestReviewAdd,
  pullRequestsList,
  workItemCommentAdd,
  workItemCreate,
  workItemDetail,
  workItemLinkedPathsSet,
  workItemRelationAdd,
  workItemRelationRemove,
  workItemsList,
  type PullRequestDetailResponse,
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
      pullRequest: pullRequest({
        mergeability: { mergeable: true, blockers: [] },
      }),
      reviews: [],
    });
    vi.mocked(pullRequestDiff).mockResolvedValue({
      repoId: 7,
      baseSha: "a".repeat(40),
      commitSha: "c".repeat(40),
      files: [],
      total: 0,
      limit: 50,
      offset: 0,
    });
    vi.mocked(pullRequestCreate).mockResolvedValue(pullRequest());
    vi.mocked(pullRequestRelease).mockResolvedValue(pullRequest({ state: "released" }));
    vi.mocked(pullRequestRequestReview).mockResolvedValue({
      id: 1,
      repoId: 7,
      workItemId: 201,
      pullRequestNumber: 5,
      requestedBy: 1,
      requestedByUsername: "alice",
      sourceHead: "c".repeat(40),
      dismissedReviewIds: [9],
      dismissedCount: 1,
      remainingCurrentHeadReviewIds: [],
      createdAt: "now",
    });
    vi.mocked(pullRequestReviewAdd).mockResolvedValue({
      id: 9,
      workItemId: 201,
      reviewerId: 2,
      reviewerUsername: "carol",
      status: "approved",
      commitSha: "c".repeat(40),
      body: "Looks good",
      createdAt: "now",
    });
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
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The issue could not be createdSome fields are not right. Check the ones below.",
    );
    expect(screen.getByLabelText("Fields to check")).toHaveTextContent(
      /^estimated_days: Must be a number\.$/,
    );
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
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Not enough storageThis project has not enough storage left.",
    );

    const GB = 1024 ** 3;
    vi.mocked(attachmentUpload).mockRejectedValueOnce({
      code: "quota_exceeded",
      message: "quota exceeded",
      details: { limit_bytes: 20 * GB, used_bytes: 19 * GB, additional_bytes: 2 * GB },
    });
    fireEvent.click(screen.getByRole("button", { name: "Upload attachment" }));
    // The title, the sentence and the closed details.
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "Not enough storageThis project has not enough storage left. 19 GB of 20 GB is used, and this needs 2 GB more.Detailsquota_exceeded",
      ),
    );
  });

  it("creates a pull request with single-flight double click/Enter guard and refreshes the list", async () => {
    const created = pullRequest({
      id: 202,
      number: 6,
      title: "Add brake bracket",
      sourceBranch: "feature/brake",
      targetBranch: "main",
    });
    let resolveCreate!: (value: WorkItemIpc) => void;
    const pending = new Promise<WorkItemIpc>((resolve) => {
      resolveCreate = resolve;
    });
    vi.mocked(pullRequestCreate).mockReturnValueOnce(pending);
    render(<WorkItemsWorkspace connection={connection} authenticated />);
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    expect(await screen.findByText("Release bearing fix")).toBeInTheDocument();
    vi.mocked(pullRequestsList).mockResolvedValue({
      pullRequests: [created, pullRequest()],
      total: 2,
      limit: 50,
      offset: 0,
    });
    fireEvent.click(screen.getByRole("button", { name: "New pull request" }));
    await screen.findByRole("dialog", { name: "New pull request" });
    fireEvent.change(screen.getByLabelText("Source branch"), { target: { value: "feature/brake" } });
    fireEvent.change(screen.getByLabelText("Target branch"), { target: { value: "main" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Add brake bracket" } });
    fireEvent.change(screen.getByLabelText("Body (optional)"), { target: { value: "New bracket" } });
    expect(pullRequestCreate).not.toHaveBeenCalled();
    const submit = screen.getByRole("button", { name: "Create pull request" });
    fireEvent.click(submit);
    fireEvent.click(submit);
    fireEvent.keyDown(screen.getByLabelText("Title"), { key: "Enter" });
    expect(pullRequestCreate).toHaveBeenCalledTimes(1);
    expect(pullRequestCreate).toHaveBeenCalledWith({
      connection,
      repoId: 7,
      title: "Add brake bracket",
      sourceBranch: "feature/brake",
      targetBranch: "main",
      body: "New bracket",
    });
    resolveCreate(created);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "New pull request" })).not.toBeInTheDocument();
    });
    expect(await screen.findByText("Opened pull request #6.")).toBeInTheDocument();
    expect(await screen.findByText("Add brake bracket")).toBeInTheDocument();
  });

  it("maps PDM pull request creation errors clearly and preserves typed fields", async () => {
    vi.mocked(pullRequestCreate).mockRejectedValueOnce({
      code: "branch_not_found",
      message: "source branch does not exist or has no commits",
    });
    render(<WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />);
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    await screen.findByText("Release bearing fix");
    fireEvent.click(screen.getByRole("button", { name: "New pull request" }));
    fireEvent.change(screen.getByLabelText("Source branch"), { target: { value: "missing" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Keep this title" } });
    fireEvent.click(screen.getByRole("button", { name: "Create pull request" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("branch_not_found");
    expect(alert).toHaveTextContent("branch does not exist");
    expect(screen.getByLabelText("Source branch")).toHaveValue("missing");
    expect(screen.getByLabelText("Title")).toHaveValue("Keep this title");
    expect(screen.getByRole("dialog", { name: "New pull request" })).toBeInTheDocument();
  });

  it("renders PDM mergeability blockers directly and shows Approve instead of Merge when approval is required", async () => {
    const blocked = pullRequest({
      mergeability: {
        mergeable: false,
        blockers: [
          { code: "changes_requested_blocked", message: "Changes requested must be resolved first." },
          { code: "merge_conflict", message: "Pull request has merge conflicts." },
          { code: "approval_required", message: "Config repository requires an approval." },
        ],
      },
    });
    vi.mocked(pullRequestDetail).mockResolvedValue({ pullRequest: blocked, reviews: [] });
    render(<WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />);
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    expect(await screen.findByText("Before it can be merged")).toBeInTheDocument();
    const checklist = await screen.findByRole("list", { name: "Mergeability checklist" });
    const items = Array.from(checklist.querySelectorAll("li"));
    expect(items.map((item) => item.getAttribute("data-blocker-code"))).toEqual([
      "changes_requested_blocked",
      "merge_conflict",
      "approval_required",
    ]);
    expect(items.map((item) => item.textContent)).toEqual([
      "A reviewer asked for changes.",
      "Both branches changed the same files.",
      "More approvals are needed.",
    ]);
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Request changes" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Comment" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask to review again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Merge into main" })).not.toBeInTheDocument();
    expect(screen.queryByText(/3D/i)).not.toBeInTheDocument();
  });

  it("shows text diffs and only Open in FreeCAD for binary CAD files", async () => {
    vi.mocked(pullRequestDiff).mockResolvedValue({
      repoId: 7,
      baseSha: "a".repeat(40),
      commitSha: "b".repeat(40),
      total: 2,
      limit: 50,
      offset: 0,
      files: [
        {
          path: "docs/spec.md",
          changeType: "modified",
          binary: false,
          oldSizeBytes: 10,
          newSizeBytes: 12,
          diff: "-old line\n+new line",
          binarySummary: "",
          truncated: false,
        },
        {
          path: "parts/bracket.FCStd",
          changeType: "modified",
          binary: true,
          oldSizeBytes: 100,
          newSizeBytes: 120,
          diff: "",
          binarySummary: "binary files differ",
          truncated: false,
        },
      ],
    });
    vi.mocked(cadOpenWorkspaceFile).mockResolvedValue({
      applicationId: "freecad",
      applicationName: "FreeCAD",
      filePath: "parts/bracket.FCStd",
      program: "/usr/bin/freecad",
      args: ["/tmp/ws/parts/bracket.FCStd"],
      pid: 55,
    });
    render(
      <WorkItemsWorkspace
        connection={connection}
        authenticated
        defaultWorkspaceFolder="/tmp/workspace"
        scope={{ projectSlug: "alpha", repository: repositories[0] }}
      />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    expect(await screen.findByText("docs/spec.md")).toBeInTheDocument();
    expect(screen.getByLabelText("Diff for docs/spec.md")).toHaveTextContent("+new line");
    const cadItem = screen.getByText("parts/bracket.FCStd").closest("li");
    expect(cadItem).not.toBeNull();
    expect(cadItem).toHaveTextContent("binary files differ");
    expect(cadItem?.querySelector("pre")).toBeNull();
    expect(screen.queryByLabelText("Diff for parts/bracket.FCStd")).not.toBeInTheDocument();
    expect(screen.queryByText(/3D/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open in FreeCAD" }));
    await waitFor(() =>
      expect(cadOpenWorkspaceFile).toHaveBeenCalledWith({
        workspaceRoot: "/tmp/workspace/alpha/part",
        path: "parts/bracket.FCStd",
      }),
    );
  });

  it("preserves loaded pull request data offline and ignores stale responses after session/user change", async () => {
    let resolveDetail!: (value: PullRequestDetailResponse) => void;
    const detailPending = new Promise<PullRequestDetailResponse>((resolve) => {
      resolveDetail = resolve;
    });
    vi.mocked(pullRequestDetail).mockReturnValueOnce(detailPending);
    const rendered = render(
      <WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    expect(await screen.findByText("Release bearing fix")).toBeInTheDocument();
    rendered.rerender(
      <WorkItemsWorkspace connection={connection} authenticated={false} scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    resolveDetail({ pullRequest: pullRequest(), reviews: [] });
    expect(screen.getByText("Sign in to manage Work Items and pull requests")).toBeInTheDocument();
    rendered.unmount();

    const online = render(
      <WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    await screen.findByText("Release bearing fix");
    // The details come after the list, and only loaded ones are kept offline.
    await screen.findByRole("button", { name: "Merge into main" });
    const callsBeforeOffline = vi.mocked(pullRequestsList).mock.calls.length;
    online.rerender(
      <WorkItemsWorkspace
        connection={connection}
        authenticated
        online={false}
        scope={{ projectSlug: "alpha", repository: repositories[0] }}
      />,
    );
    expect(await screen.findByText(/You are offline\. Pull requests and diffs are not refreshed/)).toBeInTheDocument();
    expect(vi.mocked(pullRequestsList).mock.calls.length).toBe(callsBeforeOffline);
    expect(screen.getByRole("button", { name: "New pull request" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Merge into main" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ask to review again" })).toBeDisabled();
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
  it("shows pull request loading, empty, and error states", async () => {
    let resolveList!: (value: { pullRequests: WorkItemIpc[]; total: number; limit: number; offset: number }) => void;
    const pendingList = new Promise<{ pullRequests: WorkItemIpc[]; total: number; limit: number; offset: number }>(
      (resolve) => {
        resolveList = resolve;
      },
    );
    vi.mocked(pullRequestsList).mockReturnValueOnce(pendingList);
    const rendered = render(
      <WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    expect(await screen.findByText("Loading pull requests...")).toBeInTheDocument();
    resolveList({ pullRequests: [], total: 0, limit: 50, offset: 0 });
    expect(await screen.findByText("No pull requests found")).toBeInTheDocument();
    rendered.unmount();

    vi.mocked(pullRequestsList).mockRejectedValueOnce({ code: "forbidden", message: "work-items:read required" });
    render(<WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />);
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("forbidden");
    expect(alert).toHaveTextContent("do not have permission");
  });

  it("ignores stale pull request list responses after server change", async () => {
    let resolveOld!: (value: { pullRequests: WorkItemIpc[]; total: number; limit: number; offset: number }) => void;
    const oldPending = new Promise<{ pullRequests: WorkItemIpc[]; total: number; limit: number; offset: number }>(
      (resolve) => {
        resolveOld = resolve;
      },
    );
    const oldPr = pullRequest({ number: 5, title: "Old server PR" });
    const newPr = pullRequest({ number: 9, title: "New server PR" });
    vi.mocked(pullRequestsList).mockReturnValueOnce(oldPending);
    vi.mocked(pullRequestsList).mockResolvedValue({
      pullRequests: [newPr],
      total: 1,
      limit: 50,
      offset: 0,
    });
    const rendered = render(
      <WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    await screen.findByText("Loading pull requests...");
    rendered.rerender(
      <WorkItemsWorkspace
        connection={{ ...connection, baseUrl: "https://other.example.test" }}
        authenticated
        scope={{ projectSlug: "alpha", repository: repositories[0] }}
      />,
    );
    expect(await screen.findByText("New server PR")).toBeInTheDocument();
    resolveOld({ pullRequests: [oldPr], total: 1, limit: 50, offset: 0 });
    await waitFor(() => expect(screen.queryByText("Old server PR")).not.toBeInTheDocument());
    expect(screen.getByText("New server PR")).toBeInTheDocument();
  });

  it("opens the pull request it was asked for, and says who can approve in the settings repository", async () => {
    const mergeability = {
      mergeable: false,
      blockers: [{ code: "approval_required", message: "needs approval" }],
    };
    const second = pullRequest({ id: 78, number: 8, title: "Update approval policy settings", mergeability });
    vi.mocked(pullRequestsList).mockResolvedValue({
      pullRequests: [pullRequest(), second],
      total: 2,
      limit: 50,
      offset: 0,
    });
    vi.mocked(pullRequestDetail).mockResolvedValue({ pullRequest: second, reviews: [] });
    render(
      <WorkItemsWorkspace
        connection={connection}
        authenticated
        pullRequest={8}
        scope={{ projectSlug: "alpha", repository: { ...repositories[0], isConfigRepo: true } }}
      />,
    );
    const checklist = await screen.findByRole("list", { name: "Mergeability checklist" });
    expect(checklist).toHaveTextContent(
      "More approvals are needed. The approval has to come from the owner of this project, or from a team that may change its settings. Being an admin of the server is not enough.",
    );
    expect(pullRequestDetail).toHaveBeenCalledWith(expect.objectContaining({ number: 8 }));
    expect(screen.getByRole("tab", { name: "Pull requests" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("submits Approve, Request changes, and Comment with single-flight double click and clear refusals", async () => {
    vi.mocked(pullRequestDetail).mockResolvedValue({
      pullRequest: pullRequest({
        mergeability: {
          mergeable: false,
          blockers: [
            {
              code: "approval_required",
              message: "pull request requires additional valid approvals",
              details: { required: 1, valid: 0, missing: 1 },
            },
          ],
        },
      }),
      reviews: [],
    });
    let resolveReview!: (value: Awaited<ReturnType<typeof pullRequestReviewAdd>>) => void;
    const pendingReview = new Promise<Awaited<ReturnType<typeof pullRequestReviewAdd>>>((resolve) => {
      resolveReview = resolve;
    });
    vi.mocked(pullRequestReviewAdd).mockReturnValueOnce(pendingReview);
    render(
      <WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    expect(await screen.findByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Merge into main" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Review comment"), { target: { value: "Looks good" } });
    const approve = screen.getByRole("button", { name: "Approve" });
    fireEvent.click(approve);
    fireEvent.click(approve);
    expect(pullRequestReviewAdd).toHaveBeenCalledTimes(1);
    expect(pullRequestReviewAdd).toHaveBeenCalledWith({
      connection,
      repoId: 7,
      number: 5,
      status: "approved",
      body: "Looks good",
      commitSha: undefined,
    });
    resolveReview({
      id: 91,
      workItemId: 201,
      reviewerId: 2,
      reviewerUsername: "carol",
      status: "approved",
      commitSha: "c".repeat(40),
      body: "Looks good",
      createdAt: "now",
    });
    expect(await screen.findByText("Approval recorded.")).toBeInTheDocument();
    expect(await screen.findByText("Looks good")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Review comment"), { target: { value: "Please add a test" } });
    vi.mocked(pullRequestReviewAdd).mockResolvedValueOnce({
      id: 92,
      workItemId: 201,
      reviewerId: 2,
      reviewerUsername: "carol",
      status: "changes_requested",
      commitSha: "c".repeat(40),
      body: "Please add a test",
      createdAt: "now",
    });
    fireEvent.click(screen.getByRole("button", { name: "Request changes" }));
    await waitFor(() =>
      expect(pullRequestReviewAdd).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "changes_requested", body: "Please add a test" }),
      ),
    );

    fireEvent.change(screen.getByLabelText("Review comment"), { target: { value: "Question about flange" } });
    vi.mocked(pullRequestReviewAdd).mockResolvedValueOnce({
      id: 93,
      workItemId: 201,
      reviewerId: 2,
      reviewerUsername: "carol",
      status: "commented",
      commitSha: "c".repeat(40),
      body: "Question about flange",
      createdAt: "now",
    });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() =>
      expect(pullRequestReviewAdd).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "commented", body: "Question about flange" }),
      ),
    );
    expect(await screen.findByText("Comment added.")).toBeInTheDocument();
    expect(screen.getByLabelText("Review comment")).toHaveValue("");

    vi.mocked(pullRequestReviewAdd).mockRejectedValueOnce({
      code: "self_review_not_allowed",
      message: "pull request author cannot approve their own pull request",
    });
    fireEvent.change(screen.getByLabelText("Review comment"), { target: { value: "Self approval" } });
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Pull request authors cannot approve their own pull request.",
    );
    expect(screen.getByLabelText("Review comment")).toHaveValue("Self approval");
  });

  it("shows Merge into main directly when PDM reports zero approvals needed and guards double click", async () => {
    vi.mocked(pullRequestDetail).mockResolvedValue({
      pullRequest: pullRequest({
        mergeability: { mergeable: true, blockers: [] },
      }),
      reviews: [],
    });
    let resolveRelease!: (value: WorkItemIpc) => void;
    const pendingRelease = new Promise<WorkItemIpc>((resolve) => {
      resolveRelease = resolve;
    });
    vi.mocked(pullRequestRelease).mockReturnValueOnce(pendingRelease);
    render(
      <WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    const merge = await screen.findByRole("button", { name: "Merge into main" });
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    fireEvent.click(merge);
    fireEvent.click(merge);
    expect(pullRequestRelease).toHaveBeenCalledTimes(1);
    expect(pullRequestRelease).toHaveBeenCalledWith({
      connection,
      repoId: 7,
      number: 5,
      resolution: undefined,
    });
    resolveRelease(pullRequest({ state: "released" }));
    expect(await screen.findByText("Merged pull request #5 into main.")).toBeInTheDocument();
  });

  it("refreshes mergeability after approval and lets an approved unmerged PR ask to review again", async () => {
    vi.mocked(pullRequestDetail)
      .mockResolvedValueOnce({
        pullRequest: pullRequest({
          mergeability: {
            mergeable: false,
            blockers: [
              { code: "approval_required", message: "pull request requires additional valid approvals", details: { required: 1, valid: 0 } },
            ],
          },
        }),
        reviews: [],
      })
      .mockResolvedValue({
        pullRequest: pullRequest({
          mergeability: { mergeable: true, blockers: [] },
        }),
        reviews: [],
      });
    let resolveRequest!: (value: Awaited<ReturnType<typeof pullRequestRequestReview>>) => void;
    const pendingRequest = new Promise<Awaited<ReturnType<typeof pullRequestRequestReview>>>((resolve) => {
      resolveRequest = resolve;
    });
    vi.mocked(pullRequestRequestReview).mockReturnValueOnce(pendingRequest);
    render(
      <WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    expect(await screen.findByRole("button", { name: "Approve" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("button", { name: "Merge into main" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    const askAgain = screen.getByRole("button", { name: "Ask to review again" });
    fireEvent.click(askAgain);
    fireEvent.click(askAgain);
    expect(pullRequestRequestReview).toHaveBeenCalledTimes(1);
    expect(pullRequestRequestReview).toHaveBeenCalledWith({ connection, repoId: 7, number: 5 });
    resolveRequest({
      id: 2,
      repoId: 7,
      workItemId: 201,
      pullRequestNumber: 5,
      requestedBy: 1,
      requestedByUsername: "alice",
      sourceHead: "c".repeat(40),
      dismissedReviewIds: [9],
      dismissedCount: 1,
      remainingCurrentHeadReviewIds: [],
      createdAt: "now",
    });
    expect(
      await screen.findByText("Asked reviewers to review again. Dismissed 1 older change request(s)."),
    ).toBeInTheDocument();

    vi.mocked(pullRequestRequestReview).mockRejectedValueOnce({
      code: "new_commit_required",
      message: "a new source-branch commit is required before requesting review again",
    });
    fireEvent.click(screen.getByRole("button", { name: "Ask to review again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Check in a change to the source branch first, then ask the reviewers again.",
    );
  });

  it("asks which version to keep on CAD merge conflict and sends resolution to release", async () => {
    vi.mocked(pullRequestDetail).mockResolvedValue({
      pullRequest: pullRequest({
        mergeability: { mergeable: true, blockers: [] },
      }),
      reviews: [],
    });
    vi.mocked(pullRequestRelease).mockRejectedValueOnce({
      code: "merge_conflict",
      message: "pull request has merge conflicts; provide resolution source or target",
      details: {
        conflicts: [
          { path: "parts/bracket.FCStd", kind: "binary", reason: "both_modified" },
          { path: "docs/spec.md", kind: "text", reason: "both_modified" },
        ],
      },
    });
    vi.mocked(pullRequestRelease).mockResolvedValueOnce(pullRequest({ state: "released" }));
    render(
      <WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    await screen.findByRole("button", { name: "Merge into main" });
    fireEvent.click(screen.getByRole("button", { name: "Merge into main" }));
    const dialog = await screen.findByRole("dialog", { name: "Choose which version to keep" });
    expect(dialog).toHaveTextContent("parts/bracket.FCStd");
    expect(dialog).toHaveTextContent("Both branches changed this file.");
    expect(dialog).not.toHaveTextContent("both_modified");
    expect(pullRequestRelease).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Keep source version" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep target version" }));
    await waitFor(() =>
      expect(pullRequestRelease).toHaveBeenLastCalledWith({
        connection,
        repoId: 7,
        number: 5,
        resolution: "target",
      }),
    );
    expect(await screen.findByText("Merged pull request #5 into main.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Choose which version to keep" })).not.toBeInTheDocument();
  });

  it("shows PDM merge refusals in words without recalculating rules", async () => {
    vi.mocked(pullRequestDetail).mockResolvedValue({
      pullRequest: pullRequest({
        mergeability: { mergeable: true, blockers: [] },
      }),
      reviews: [],
    });
    vi.mocked(pullRequestRelease).mockRejectedValueOnce({
      code: "workflow_guard_failed",
      message: "workflow guard failed for pr.merged",
      details: { workflow: "Standard machine", event: "pr.merged", rule: "checkout-empty", guard: "locks_empty" },
    });
    render(
      <WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    fireEvent.click(await screen.findByRole("button", { name: "Merge into main" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "The pull request could not be mergedFiles of this repository are still checked out.Detailsworkflow_guard_failed",
    );
  });

  it("shows the real state when a merge got no answer", async () => {
    vi.mocked(pullRequestRelease).mockRejectedValueOnce({
      code: "merge_unanswered",
      message: "The server did not answer the merge. Pull request #5 is closed.",
    });
    render(
      <WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    const merge = await screen.findByRole("button", { name: "Merge into main" });
    vi.mocked(pullRequestDetail).mockResolvedValue({
      pullRequest: pullRequest({ state: "closed" }),
      reviews: [],
    });
    const listCalls = vi.mocked(pullRequestsList).mock.calls.length;
    fireEvent.click(merge);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The server did not answer the merge. Pull request #5 is closed.",
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Merge into main" })).not.toBeInTheDocument(),
    );
    expect(vi.mocked(pullRequestsList).mock.calls.length).toBeGreaterThan(listCalls);
    expect(pullRequestRelease).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Merged pull request #5 into main.")).not.toBeInTheDocument();
  });

  it("ignores stale review/merge responses after session or server change", async () => {
    vi.mocked(pullRequestDetail).mockResolvedValue({
      pullRequest: pullRequest({
        mergeability: { mergeable: false, blockers: [{ code: "approval_required", message: "needs approval", details: { required: 1 } }] },
      }),
      reviews: [],
    });
    let resolveReview!: (value: Awaited<ReturnType<typeof pullRequestReviewAdd>>) => void;
    const pendingReview = new Promise<Awaited<ReturnType<typeof pullRequestReviewAdd>>>((resolve) => {
      resolveReview = resolve;
    });
    vi.mocked(pullRequestReviewAdd).mockReturnValueOnce(pendingReview);
    const rendered = render(
      <WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    rendered.rerender(
      <WorkItemsWorkspace connection={connection} authenticated={false} scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    resolveReview({
      id: 99,
      workItemId: 201,
      reviewerId: 2,
      reviewerUsername: "carol",
      status: "approved",
      commitSha: "c".repeat(40),
      body: "",
      createdAt: "now",
    });
    expect(screen.getByText("Sign in to manage Work Items and pull requests")).toBeInTheDocument();
    expect(screen.queryByText("Approval recorded.")).not.toBeInTheDocument();
    rendered.unmount();

    vi.mocked(pullRequestDetail).mockResolvedValue({
      pullRequest: pullRequest({ mergeability: { mergeable: true, blockers: [] } }),
      reviews: [],
    });
    let resolveRelease!: (value: WorkItemIpc) => void;
    const pendingRelease = new Promise<WorkItemIpc>((resolve) => {
      resolveRelease = resolve;
    });
    vi.mocked(pullRequestRelease).mockReturnValueOnce(pendingRelease);
    const second = render(
      <WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    fireEvent.click(await screen.findByRole("button", { name: "Merge into main" }));
    second.rerender(
      <WorkItemsWorkspace
        connection={{ ...connection, baseUrl: "https://other.example.test" }}
        authenticated
        scope={{ projectSlug: "alpha", repository: repositories[0] }}
      />,
    );
    resolveRelease(pullRequest({ state: "released" }));
    await waitFor(() => expect(screen.queryByText("Merged pull request #5 into main.")).not.toBeInTheDocument());
    second.unmount();
  });

  it("treats PDM approval blocker required 0 as direct merge without Approve", async () => {
    vi.mocked(pullRequestDetail).mockResolvedValue({
      pullRequest: pullRequest({
        mergeability: {
          mergeable: false,
          blockers: [
            {
              code: "approval_required",
              message: "approval details reported by PDM",
              details: { required: 0, valid: 0, missing: 0 },
            },
          ],
        },
      }),
      reviews: [],
    });
    render(
      <WorkItemsWorkspace connection={connection} authenticated scope={{ projectSlug: "alpha", repository: repositories[0] }} />,
    );
    await screen.findByText("Bearing overheating");
    fireEvent.click(screen.getByRole("tab", { name: "Pull requests" }));
    expect(await screen.findByRole("button", { name: "Merge into main" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

});
