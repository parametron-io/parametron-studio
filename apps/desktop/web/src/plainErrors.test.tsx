import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { invoke } from "@tauri-apps/api/core";

import { BrowserWorkspace } from "./features/browser/BrowserWorkspace";
import { NotificationInbox } from "./features/notifications/NotificationInbox";
import { ProjectTeamsPage } from "./features/project/ProjectTeamsPage";
import { ProjectWorkflowsPage } from "./features/project/ProjectWorkflowsPage";
import { WorkItemsWorkspace } from "./features/workflow/WorkItemsWorkspace";
import { WorkspacePanel } from "./features/workspace/WorkspacePanel";
import { resetStudioState } from "./lib/studioState";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const connection = { baseUrl: "https://pdm.example.test", allowInsecureHttp: false };
const project = { id: 1, slug: "alpha", name: "Alpha", description: "", ownerId: 1, visibility: "private", degradedPolicy: false, createdAt: "now" };
const repository = { id: 7, projectId: 1, slug: "part", name: "Part", description: "", defaultBranch: "main", visibility: "private", isConfigRepo: false, forkedFromLabel: "", forkedFromSha: "", createdAt: "now" };
const scope = { projectSlug: "alpha", repository };
const attachment = { id: 11, workItemId: 101, repoId: 7, projectId: 1, path: "note.txt", contentType: "text/plain", sizeBytes: 12, sha256: "a".repeat(64), uploadedBy: 1, createdAt: "now" };
const issue = { id: 101, repoId: 7, number: 1, kind: "issue", issueTypeSlug: "defect", title: "Bearing overheating", body: "", state: "open", authorId: 1, sourceBranch: "", targetBranch: "", headSha: "", labels: [], fields: { materials: ["steel", "brass"], size: { width: 2 } }, linkedPaths: [], attachments: [attachment], relations: [{ id: 1, srcItemId: 101, dstItemId: 102, srcNumber: 1, dstNumber: 2, relationType: "sub_issue", createdAt: "now" }], reviews: [], createdAt: "now", updatedAt: "now" };
const pullRequest = { ...issue, id: 201, number: 5, kind: "pr", issueTypeSlug: "", title: "Bearing fix", sourceBranch: "feature/fix", targetBranch: "main", attachments: [], relations: [], fields: {}, mergeability: { mergeable: true, blockers: [] as unknown[] } };
const file = { path: "parts/a.FCStd", sha256: "a".repeat(64), sizeBytes: 8, baseCommitSha: "base", locked: true, writable: true, lockId: 1, lockGroupId: "group-1" };
const workspace = {
  exists: true,
  metadata: { version: 1, projectId: 1, repoId: 7, projectSlug: "alpha", repoSlug: "part", branch: "main", baseCommitSha: "base", lockScope: "repo", lockLost: false, lockGroupId: "group-1", partial: false, lockExpiresAt: "2099-01-01T00:00:00Z", conflicts: [], excludedPaths: [], files: [file], hasPendingCheckin: false },
  changes: [{ path: file.path, action: "modify" }],
  lockState: { hasLockGroup: true, lockGroupId: "group-1", expiresAt: "2099-01-01T00:00:00Z", expired: false },
};
const user = { id: 3, username: "bob", email: "bob@example.test", isInstanceAdmin: false, disabled: false, createdAt: "now" };
const page = { total: 1, limit: 50, offset: 0 };

const ANSWERS: Record<string, unknown> = {
  browse_projects: { projects: [project] },
  browse_repositories: { repositories: [repository] },
  browse_branches: { repoId: 7, defaultBranch: "main", branches: [{ name: "main", commitSha: "c" }] },
  browse_tree: { repoId: 7, branch: "main", commitSha: "c", path: "", recursive: false, entries: [{ path: "a.txt", type: "file", mode: "100644", sizeBytes: 3, sha256: "a".repeat(64) }], total: 1, limit: 100, offset: 0 },
  workspace_load: workspace,
  workspace_locks: { repoId: 7, locks: [] },
  work_items_list: { workItems: [issue], ...page },
  work_item_detail: { workItem: issue, comments: [] },
  pull_requests_list: { pullRequests: [pullRequest], ...page },
  pull_request_detail: { pullRequest, reviews: [] },
  pull_request_diff: { repoId: 7, baseSha: "a", commitSha: "c", files: [{ path: "a.FCStd", changeType: "modified", binary: true, truncated: false }], ...page },
  project_teams: { projectSlug: "alpha", teams: [{ slug: "managers", name: "Managers" }] },
  admin_users_list: { users: [] },
  admin_user_options: { role: "member", maxProjects: 5, minPasswordLength: 8, changeTemporaryPassword: true, email: "ready" },
  admin_password_new: { password: ["made", "by", "test"].join("-") },
  project_users: { projectSlug: "alpha", users: [] },
  users_list: { users: [user] },
  project_team_members_list: { projectSlug: "alpha", teamSlug: "managers", members: [] },
  project_approval_settings_get: { team: "managers", needed: 1, askAgain: true, defaulted: false, reason: "" },
  notifications_list: { notifications: [{ id: 1, eventType: "pr.merged", actorId: 2, repoId: 7, projectId: 1, targetType: "work_item", targetId: "5", summary: "merged", summaryPayload: {}, read: false, createdAt: "now" }], unreadCount: 1, unreadCountCapped: false },
};

let failing: { command: string; error: unknown } | null = null;

beforeEach(() => {
  resetStudioState();
  failing = null;
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (command: string) => {
    if (failing?.command === command) {
      throw failing.error;
    }
    return ANSWERS[command] ?? {};
  });
});
afterEach(cleanup);

const click = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole("button", { name }));
const type = async (label: string, value: string) =>
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
const openPullRequests = async () =>
  fireEvent.click(await screen.findByRole("tab", { name: "Pull requests" }));

const browser = <BrowserWorkspace connection={connection} authenticated />;
const workspacePanel = (
  <WorkspacePanel
    connection={connection}
    authenticated
    online
    repositoryScope={{ projectSlug: "alpha", repository, project }}
    defaultWorkspaceFolder="/work"
  />
);
const workItems = <WorkItemsWorkspace connection={connection} authenticated scope={scope} />;
const teams = <ProjectTeamsPage connection={connection} authenticated isInstanceAdmin projectSlug="alpha" projectName="Alpha" />;
const approvals = <ProjectWorkflowsPage connection={connection} authenticated projectSlug="alpha" />;
const inbox = <NotificationInbox connection={connection} authenticated />;

interface Case {
  title: string;
  command: string;
  screen: ReactElement;
  /** A code that the screen has a sentence for. */
  known: [code: string, message: string];
  act?: () => Promise<unknown>;
}

const NO_PERMISSION = "You do not have permission to do this.";

const CASES: Case[] = [
  { title: "The projects could not be loaded", command: "browse_projects", screen: browser, known: ["forbidden", "You do not have permission to see this."] },
  { title: "The repositories could not be loaded", command: "browse_repositories", screen: browser, known: ["project_not_found", "It was not found on the server."] },
  { title: "The files could not be loaded", command: "browse_tree", screen: browser, known: ["invalid_path", "The path is not valid."] },
  { title: "The local workspace could not be read", command: "workspace_load", screen: workspacePanel, known: ["workspace_not_found", "This repository is not checked out in this folder."] },
  { title: "The lock could not be renewed", command: "workspace_heartbeat", screen: workspacePanel, known: ["forbidden", NO_PERMISSION], act: () => click("Heartbeat locks") },
  { title: "The repository could not be released", command: "workspace_release_locks", screen: workspacePanel, known: ["lock_group_required", "This repository is not checked out here now."], act: () => click("Release") },
  { title: "The file could not be opened", command: "cad_open_workspace_file", screen: workspacePanel, known: ["cad_launch_failed", "FreeCAD could not be opened."], act: () => click(/^Open in FreeCAD/) },
  { title: "The CAD settings could not be loaded", command: "cad_config_get", screen: workspacePanel, known: ["cad_config_invalid", "The CAD settings are not valid."], act: () => click("CAD settings") },
  {
    title: "The check-in did not work",
    command: "workspace_checkin",
    screen: workspacePanel,
    known: ["stale_base", "Someone else checked in on this branch. Refresh before you check in."],
    act: async () => {
      await click("Check in");
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Check in" }));
    },
  },
  { title: "The issues and pull requests could not be loaded", command: "work_items_list", screen: workItems, known: ["forbidden", NO_PERMISSION] },
  { title: "The issue could not be loaded", command: "work_item_detail", screen: workItems, known: ["work_item_not_found", "The issue or attachment was not found."] },
  {
    title: "The issue could not be created",
    command: "work_item_create",
    screen: workItems,
    known: ["forbidden", NO_PERMISSION],
    act: async () => {
      await click("New issue");
      await type("Issue title", "New");
      await click("Create issue");
    },
  },
  {
    title: "The attachment could not be uploaded",
    command: "attachment_upload",
    screen: workItems,
    known: ["attachment_exists", "An attachment already exists at this path; delete it before replacing."],
    act: async () => {
      await type("Attachment local file path", "/tmp/a.pdf");
      await type("Attachment path", "a.pdf");
      await click("Upload attachment");
    },
  },
  { title: "The pull requests could not be loaded", command: "pull_requests_list", screen: workItems, known: ["forbidden", NO_PERMISSION], act: openPullRequests },
  { title: "The pull request could not be loaded", command: "pull_request_detail", screen: workItems, known: ["work_item_not_found", "The pull request was not found."], act: openPullRequests },
  { title: "The changed files could not be loaded", command: "pull_request_diff", screen: workItems, known: ["forbidden", NO_PERMISSION], act: openPullRequests },
  {
    title: "The pull request could not be created",
    command: "pull_request_create",
    screen: workItems,
    known: ["branch_not_found", "The source or target branch does not exist. Choose branches that exist."],
    act: async () => {
      await openPullRequests();
      await click("New pull request");
      await type("Source branch", "feature/fix");
      await type("Title", "Fix");
      await click("Create pull request");
    },
  },
  {
    title: "The pull request could not be merged",
    command: "pull_request_release",
    screen: workItems,
    known: ["workflow_guard_failed", "A rule of this project is not met."],
    act: async () => {
      await openPullRequests();
      await click("Merge into main");
    },
  },
  {
    title: "The review could not be sent",
    command: "pull_request_review_add",
    screen: workItems,
    known: ["self_review_not_allowed", "Pull request authors cannot approve their own pull request."],
    act: async () => {
      await openPullRequests();
      await click("Comment");
    },
  },
  {
    title: "The file could not be opened",
    command: "cad_open_workspace_file",
    screen: workItems,
    known: ["cad_launch_failed", "FreeCAD could not be opened."],
    act: async () => {
      await openPullRequests();
      await click("Open in FreeCAD");
    },
  },
  { title: "The teams could not be loaded", command: "project_teams", screen: teams, known: ["project_archived", "This project is archived; team membership cannot be changed."] },
  { title: "The members of the team could not be loaded", command: "project_team_members_list", screen: teams, known: ["team_not_found", "The selected team was not found."] },
  { title: "The team could not be saved", command: "project_team_members_replace", screen: teams, known: ["self_lockout", "This change would leave the project without an active policy administrator."], act: () => click("Add to team") },
  {
    title: "The user could not be added",
    command: "admin_user_create",
    screen: teams,
    known: ["email_not_set_up", "Email is not set up on this server. Try again without the email."],
    act: async () => {
      await click("New user");
      await type("Username", "ann");
      await type("Email", "ann@example.test");
      await type("Temporary password", ["long", "enough"].join("-"));
      await within(screen.getByRole("dialog")).findByRole("option", { name: "Managers" });
      await click("Add user");
    },
  },
  { title: "The approval settings could not be loaded", command: "project_approval_settings_get", screen: approvals, known: ["project_not_found", "The project was not found."] },
  { title: "The approval settings could not be saved", command: "project_approval_settings_update", screen: approvals, known: ["invalid_team", "Choose an existing project team."], act: () => click("Save approval settings") },
  { title: "The notifications could not be loaded", command: "notifications_list", screen: inbox, known: ["forbidden", "You do not have permission to read the notifications of this account."] },
  { title: "The notification could not be marked as read", command: "notifications_mark_read", screen: inbox, known: ["invalid_request", "The server did not accept the filter or the request."], act: () => click("Mark read") },
];

/** The text of the page without what stands in a closed "Details". */
function shownText(): string {
  const copy = document.body.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("details:not([open]) > :not(summary)").forEach((node) => node.remove());
  copy.querySelectorAll("textarea").forEach((node) => node.remove());
  return copy.textContent ?? "";
}

async function checkError(item: Case, code: string, serverMessage: string, message: string) {
  failing = {
    command: item.command,
    error: { code, message: serverMessage, requestId: "req-9", details: { raw_key: { inner: 1 } } },
  };
  render(item.screen);
  await item.act?.();
  const alert = (await screen.findByText(item.title)).closest("[role='alert']") as HTMLElement;
  expect(alert).not.toBeNull();
  expect(alert.textContent).toBe(`${item.title}${message}Details${code}, request req-9`);
  const details = alert.querySelector("details") as HTMLDetailsElement;
  expect(details.open).toBe(false);
  for (const raw of [code, "req-9", "raw_key", "{", "}"]) {
    expect(shownText()).not.toContain(raw);
  }
  // The log keeps what the page does not show.
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("diagnostics_record", {
      request: expect.objectContaining({ code, requestId: "req-9" }) as unknown,
    }),
  );
}

describe("errors in words", () => {
  it.each(CASES)("$command: $title, a known code", async (item) => {
    await checkError(item, item.known[0], "raw server text", item.known[1]);
  });

  it.each(CASES)("$command: $title, an unknown code", async (item) => {
    await checkError(item, "brand_new_code", "the gearbox is stuck", "The gearbox is stuck.");
  });

  it("shows only the title when the server gives no message", async () => {
    await checkError(CASES[0], "brand_new_code", "", "");
  });

  it("explains each reason before a merge in one sentence", async () => {
    const blockers = [
      { code: "branch_not_found", message: "m", details: { branch: "feature/fix", role: "source" } },
      { code: "changes_requested_blocked", message: "m", details: { blockers: [{ reviewerUsername: "ann" }, { reviewerUsername: "bob" }] } },
      { code: "approval_required", message: "m", details: { required: 2, valid: 0, missing: 2, staleApprovals: 1, ineligibleApprovals: 0 } },
      { code: "workflow_guard_failed", message: "workflow guard failed", details: { guard: "locks_empty", failedGuards: ["locks_empty", "ci_passed"], details: { locks: [{ path: "a", ownerUsername: "ann" }] } } },
      { code: "workflow_guard_failed", message: "workflow guard failed", details: { guard: "blocking-issues-closed", failedGuards: ["blocking-issues-closed"], details: { blockingIssues: [{ number: 3 }, { number: 8 }] } } },
      { code: "merge_conflict", message: "m", details: { conflicts: [{ path: "a.txt", kind: "text", reason: "both_modified_text" }] } },
      { code: "merge_conflict", message: "m", details: { conflicts: [{ path: "", kind: "branch", reason: "no_merge_base" }] } },
      { code: "brand_new_code", message: "the moon is full", details: { raw_key: 1 } },
    ];
    vi.mocked(invoke).mockImplementation(async (command: string) =>
      command === "pull_request_detail"
        ? { pullRequest: { ...pullRequest, mergeability: { mergeable: false, blockers } }, reviews: [] }
        : (ANSWERS[command] ?? {}),
    );
    render(workItems);
    await openPullRequests();
    const list = await screen.findByRole("list", { name: "Mergeability checklist" });
    expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "The source branch feature/fix does not exist or has no commits.",
      "ann, bob asked for changes.",
      "2 more approvals are needed. 1 approval is for an older version.",
      "Files of this repository are still checked out by ann. The automatic checks have not passed yet.",
      "Issues that block it are still open: #3, #8.",
      "Both branches changed the same files: a.txt.",
      "The two branches have no common start.",
      "The moon is full.",
    ]);
    expect(list.querySelector(".workflow-badge")).toBeNull();
  });

  it("names the wrong fields of an issue as the form does", async () => {
    failing = {
      command: "work_item_create",
      error: {
        code: "invalid_work_item_fields",
        message: "work item fields are invalid",
        details: {
          diagnostics: [
            { field: "labels", code: "invalid_value", message: 'label "x" is not defined' },
            { field: "estimated_days", code: "missing_required", message: "required field is missing" },
          ],
        },
      },
    };
    render(workItems);
    await click("New issue");
    await type("Issue title", "New");
    await click("Create issue");
    const list = await screen.findByLabelText("Fields to check");
    expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      'Labels: Label "x" is not defined.',
      "estimated_days: Required field is missing.",
    ]);
    expect(shownText()).not.toMatch(/invalid_value|missing_required|invalid_work_item_fields|[{}]/);
    expect(shownText()).toContain("steel, brass");
    expect(shownText()).toContain("width: 2");
  });
});
