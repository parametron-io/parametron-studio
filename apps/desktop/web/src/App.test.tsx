import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./lib/ipc", () => ({
  ping: vi.fn(),
  onStudioEvent: vi.fn(),
  authStatus: vi.fn(),
  authLogin: vi.fn(),
  authLogout: vi.fn(),
  authValidateSession: vi.fn(),
}));

vi.mock("./lib/browse", () => ({
  browseCommit: vi.fn(),
  browseCommitChanges: vi.fn(),
  browseCommitDiff: vi.fn(),
  browseCommits: vi.fn(),
  browseFileContent: vi.fn(),
  browseFileMetadata: vi.fn(),
  browseProjects: vi.fn(),
  browseRepositories: vi.fn(),
  browseTree: vi.fn(),
}));

vi.mock("./lib/workspace", () => ({
  workspaceAppend: vi.fn(),
  workspaceCheckin: vi.fn(),
  workspaceCheckout: vi.fn(),
  workspaceCleanupMetadata: vi.fn(),
  workspaceHeartbeat: vi.fn(),
  workspaceLoad: vi.fn(),
  workspaceReleaseLocks: vi.fn(),
  workspaceTransferLock: vi.fn(),
}));

vi.mock("./lib/diagnostics", () => ({
  diagnosticsExport: vi.fn(),
  diagnosticsEntries: vi.fn(),
  reportDiagnostic: vi.fn(),
  reportFrontendError: vi.fn(),
}));

vi.mock("./lib/notifications", () => ({
  notificationsList: vi.fn(),
  notificationsMarkRead: vi.fn(),
  notificationsStreamStart: vi.fn(),
  notificationsStreamStop: vi.fn(),
}));

vi.mock("./lib/workflow", () => ({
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

vi.mock("./lib/cad", () => ({
  cadConfigGet: vi.fn(),
  cadConfigSave: vi.fn(),
  cadOpenWorkspaceFile: vi.fn(),
}));

import { App } from "./App";
import { diagnosticsExport } from "./lib/diagnostics";
import { browseProjects, browseRepositories, browseTree } from "./lib/browse";
import { authLogin, authLogout, authStatus, authValidateSession, onStudioEvent, type StudioEvent } from "./lib/ipc";
import { notificationsList, notificationsStreamStart, notificationsStreamStop } from "./lib/notifications";
import { pullRequestsList, workItemsList } from "./lib/workflow";
import { workspaceLoad } from "./lib/workspace";
import { THEME_STORAGE_KEY } from "./theme/theme";

const mockedAuthStatus = vi.mocked(authStatus);
const mockedAuthLogin = vi.mocked(authLogin);
const mockedAuthLogout = vi.mocked(authLogout);
const mockedAuthValidateSession = vi.mocked(authValidateSession);
const mockedOnStudioEvent = vi.mocked(onStudioEvent);
const mockedBrowseProjects = vi.mocked(browseProjects);
const mockedBrowseRepositories = vi.mocked(browseRepositories);
const mockedBrowseTree = vi.mocked(browseTree);
const mockedWorkspaceLoad = vi.mocked(workspaceLoad);
const mockedNotificationsList = vi.mocked(notificationsList);
const mockedNotificationsStreamStart = vi.mocked(notificationsStreamStart);
const mockedNotificationsStreamStop = vi.mocked(notificationsStreamStop);
const mockedWorkItemsList = vi.mocked(workItemsList);
const mockedPullRequestsList = vi.mocked(pullRequestsList);

const eventHandlers: Array<(event: StudioEvent) => void> = [];

function emitStudioEvent(event: StudioEvent) {
  for (const handler of [...eventHandlers]) {
    handler(event);
  }
}

function inboxNotification(id: number, summary: string) {
  return {
    id,
    projectId: 1,
    repoId: 7,
    recipientUserId: 1,
    eventType: "checkin.committed",
    actorId: 2,
    targetType: "work_item",
    targetId: "1",
    summaryPayload: { summary },
    isRead: false,
    createdAt: "now",
  };
}

const alice = {
  id: 1,
  username: "alice",
  email: "alice@example.test",
  isInstanceAdmin: false,
  disabled: false,
  createdAt: "now",
};

const projects = [
  {
    id: 1,
    slug: "alpha",
    name: "Alpha",
    description: "Alpha project",
    ownerId: 1,
    visibility: "private",
    degradedPolicy: false,
    createdAt: "now",
  },
];

const repositories = [
  {
    id: 7,
    projectId: 1,
    slug: "part",
    name: "Part",
    description: "Part repository",
    defaultBranch: "main",
    visibility: "private",
    isConfigRepo: false,
    forkedFromLabel: "",
    forkedFromSha: "",
    createdAt: "now",
  },
];

describe("App shell and PDM connection/auth boundary", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
    vi.clearAllMocks();
    eventHandlers.length = 0;
    mockedOnStudioEvent.mockImplementation(async (handler) => {
      eventHandlers.push(handler);
      return () => {
        const index = eventHandlers.indexOf(handler);
        if (index >= 0) {
          eventHandlers.splice(index, 1);
        }
      };
    });
    mockedAuthStatus.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: alice,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    mockedAuthValidateSession.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: alice,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    mockedAuthLogin.mockResolvedValue({
      authenticated: true,
      baseUrl: "https://pdm.example.test",
      user: alice,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    mockedAuthLogout.mockResolvedValue({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "logged_out",
    });
    vi.mocked(diagnosticsExport).mockResolvedValue({
      path: "/tmp/studio-diagnostics.log",
      entries: 2,
      bytes: 120,
    });
    mockedBrowseProjects.mockResolvedValue({ projects });
    mockedBrowseRepositories.mockResolvedValue({ repositories });
    mockedBrowseTree.mockImplementation(async (request) => ({
      repoId: request.repoId,
      branch: request.branch,
      commitSha: "abc",
      path: request.path ?? "",
      recursive: false,
      entries: [],
      total: 0,
      limit: 100,
      offset: request.offset ?? 0,
    }));
    mockedWorkspaceLoad.mockResolvedValue({ exists: false, changes: [] });
    mockedNotificationsList.mockResolvedValue({
      notifications: [],
      unreadCount: 0,
      unreadCountCapped: false,
    });
    mockedNotificationsStreamStart.mockResolvedValue({ started: true });
    mockedNotificationsStreamStop.mockResolvedValue({ stopped: true });
    mockedWorkItemsList.mockResolvedValue({ workItems: [], total: 0, limit: 50, offset: 0 });
    mockedPullRequestsList.mockResolvedValue({ pullRequests: [], total: 0, limit: 50, offset: 0 });
  });

  it("renders the top bar, projects page, PDM status, and no dead search/technical text", async () => {
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    expect(screen.getByRole("button", { name: "parametron" })).toBeVisible();
    expect(screen.getByText("PDM connected")).toBeInTheDocument();
    expect(await screen.findByText("Alpha")).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.queryByText(/Authentication tokens stay/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Backend v/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/coming soon/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Skip to main content" })).toHaveAttribute(
      "href",
      "#studio-main",
    );
    const settingsButton = screen.getByRole("button", { name: "Settings" });
    const gearPath = settingsButton.querySelector("path")?.getAttribute("d") ?? "";
    expect(gearPath).toContain("19.4 15");
    expect(gearPath).not.toContain("M10 2.8v1.6");
  });

  it("navigates projects to project to repository with scoped existing features", async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open project Alpha" }));

    expect(await screen.findByRole("heading", { name: "Alpha" })).toBeVisible();
    expect(await screen.findByRole("button", { name: "Open repository Part" })).toBeInTheDocument();
    expect(mockedBrowseRepositories).toHaveBeenCalledWith(
      expect.objectContaining({ project: "alpha", includeArchived: false }),
    );

    fireEvent.click(await screen.findByRole("button", { name: "Open repository Part" }));
    expect(await screen.findByRole("heading", { name: "Part" })).toBeVisible();
    const repositoryTabs = screen.getByRole("tablist", { name: "Repository sections" });
    expect(within(repositoryTabs).getByRole("tab", { name: "Files" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await screen.findByRole("tab", { name: "History" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Project")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Repository")).not.toBeInTheDocument();
    expect(mockedBrowseTree).toHaveBeenCalledWith(expect.objectContaining({ repoId: 7 }));

    fireEvent.click(screen.getByRole("tab", { name: "Workspace" }));
    expect(await screen.findByLabelText("Workspace folder")).toBeInTheDocument();
    expect(screen.queryByLabelText("Workspace project")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Workspace repository")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Work items & pull requests" }));
    expect(await screen.findByRole("tab", { name: "Work items" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Workflow project")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Workflow repository")).not.toBeInTheDocument();
    expect(mockedWorkItemsList).toHaveBeenCalledWith(expect.objectContaining({ repoId: 7 }));
  });

  it("keeps connection/login and diagnostics in Settings and profile theme/sign-out in profile menu", async () => {
    mockedAuthStatus.mockResolvedValue({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "logged_out",
    });
    render(<App />);

    expect(await screen.findByText("Sign in to view projects")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeVisible();
    expect(screen.queryByText(/Authentication tokens stay/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("PDM server URL"), {
      target: { value: "https://pdm.example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply connection" }));
    await waitFor(() => {
      expect(mockedAuthStatus).toHaveBeenLastCalledWith(
        expect.objectContaining({
          baseUrl: "https://pdm.example.test",
          allowInsecureHttp: false,
        }),
      );
    });
    expect(window.localStorage.getItem("parametron-studio:connection")).toContain(
      "https://pdm.example.test",
    );
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));

    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    expect(mockedAuthLogin).toHaveBeenCalledWith({
      connection: expect.objectContaining({
        baseUrl: "https://pdm.example.test",
        allowInsecureHttp: false,
      }),
      username: "alice",
      password: "secret",
    });
    expect(window.localStorage.getItem("parametron-studio:connection")).not.toContain("secret");

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByText(/Signed in as/)).toHaveTextContent("alice");
    fireEvent.click(screen.getByRole("button", { name: "Export diagnostics" }));
    await waitFor(() => {
      expect(diagnosticsExport).toHaveBeenCalledWith({});
    });
    expect(
      await screen.findByText(/Diagnostics exported \(2 entries\): \/tmp\/studio-diagnostics\.log/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Profile: alice" }));
    const dialog = await screen.findByRole("dialog", { name: "Profile" });
    expect(within(dialog).getByText("alice")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Light" }));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign out" }));
    await waitFor(() => {
      expect(mockedAuthLogout).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("starts one notification stream at App level, shows live unread count and does not double count", async () => {
    mockedNotificationsList.mockResolvedValue({
      notifications: [],
      unreadCount: 4,
      unreadCountCapped: false,
    });
    const { unmount } = render(<App />);
    expect(await screen.findByTestId("notifications-unread-badge")).toHaveTextContent("4");
    expect(mockedNotificationsStreamStart).toHaveBeenCalledTimes(1);

    emitStudioEvent({ kind: "notification-stream-state", state: "connected" });
    await waitFor(() => {
      expect(mockedNotificationsList).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 1 }),
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    expect(await screen.findByRole("heading", { name: "Notifications" })).toBeVisible();
    expect(await screen.findByText("No notifications yet")).toBeInTheDocument();
    expect(screen.getByText("Live stream connected")).toBeInTheDocument();
    expect(screen.queryByText("Connecting live notification stream...")).not.toBeInTheDocument();
    expect(screen.getByTestId("unread-count")).toHaveTextContent("4");
    expect(mockedNotificationsStreamStart).toHaveBeenCalledTimes(1);

    emitStudioEvent({
      kind: "notification-received",
      notification: inboxNotification(11, "Live check-in"),
    });
    emitStudioEvent({
      kind: "notification-received",
      notification: inboxNotification(11, "Live check-in"),
    });
    await waitFor(() => {
      expect(screen.getByTestId("notifications-unread-badge")).toHaveTextContent("5");
    });
    expect(screen.getAllByText("Live check-in")).toHaveLength(1);
    expect(screen.getByTestId("unread-count")).toHaveTextContent("5");

    mockedNotificationsList.mockResolvedValue({
      notifications: [],
      unreadCount: 7,
      unreadCountCapped: false,
    });
    emitStudioEvent({ kind: "notification-stream-state", state: "reconnecting", retryInMs: 500 });
    emitStudioEvent({ kind: "notification-stream-state", state: "connected" });
    await waitFor(() => {
      expect(screen.getByTestId("notifications-unread-badge")).toHaveTextContent("7");
    });
    expect(screen.getByTestId("unread-count")).toHaveTextContent("7");

    unmount();
    expect(mockedNotificationsStreamStop).toHaveBeenCalled();
  });

  it("validates the real server connection on startup, focus, interval and network failures without clearing the session", async () => {
    const intervalSpy = vi.spyOn(window, "setInterval");
    render(<App />);
    expect(await screen.findByText("PDM connected")).toBeInTheDocument();
    expect(mockedAuthValidateSession).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: "http://127.0.0.1:8080" }),
    );
    expect(intervalSpy).toHaveBeenCalledWith(expect.any(Function), 60000);

    mockedAuthValidateSession.mockRejectedValueOnce({
      code: "connect_failed",
      message: "connection refused",
    });
    fireEvent(window, new Event("focus"));
    expect(await screen.findByText("PDM offline")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Profile: alice" })).toBeInTheDocument();

    mockedAuthValidateSession.mockResolvedValueOnce({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: alice,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    fireEvent(window, new Event("focus"));
    expect(await screen.findByText("PDM connected")).toBeInTheDocument();
    intervalSpy.mockRestore();
  });

  it("updates status immediately when any feature request reports a network error", async () => {
    mockedBrowseProjects.mockRejectedValueOnce({
      code: "connect_failed",
      message: "connection refused",
    });
    render(<App />);
    expect(await screen.findByText("PDM offline")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Profile: alice" })).toBeInTheDocument();
  });

  it("maps wrong password to signed out and session expiry to session expired from error codes", async () => {
    mockedAuthStatus.mockResolvedValue({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "logged_out",
    });
    const first = render(<App />);
    expect(await screen.findByText("PDM signed out")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong" } });
    mockedAuthLogin.mockRejectedValueOnce({
      code: "invalid_credentials",
      message: "invalid credentials",
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("invalid credentials");
    expect(screen.getByText("PDM signed out")).toBeInTheDocument();
    expect(screen.queryByText("PDM offline")).not.toBeInTheDocument();
    first.unmount();

    mockedAuthStatus.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: alice,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    mockedAuthValidateSession.mockResolvedValueOnce({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "unauthorized",
    });
    render(<App />);
    expect(await screen.findByText("PDM session expired")).toBeInTheDocument();
  });

  it("returns to Projects and blocks old history when the server address or user changes", async () => {
    const first = render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open project Alpha" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open repository Part" }));
    expect(await screen.findByRole("heading", { name: "Part" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.change(screen.getByLabelText("PDM server URL"), {
      target: { value: "https://other.example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply connection" }));
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    window.history.back();
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Projects" })).toBeVisible();
    });
    expect(screen.queryByRole("heading", { name: "Part" })).not.toBeInTheDocument();
    first.unmount();

    window.history.replaceState(null, "", "/");
    mockedAuthStatus.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: alice,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    mockedAuthValidateSession.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: alice,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open project Alpha" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open repository Part" }));
    expect(await screen.findByRole("heading", { name: "Part" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Profile: alice" }));
    const dialog = await screen.findByRole("dialog", { name: "Profile" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    window.history.back();
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Projects" })).toBeVisible();
    });
    expect(screen.queryByRole("heading", { name: "Part" })).not.toBeInTheDocument();
  });

  it("supports back via button, keyboard and mouse back button with heading focus", async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open project Alpha" }));
    const projectHeading = await screen.findByRole("heading", { name: "Alpha" });
    await waitFor(() => {
      expect(projectHeading).toHaveFocus();
    });
    fireEvent.click(await screen.findByRole("button", { name: "Open repository Part" }));
    await screen.findByRole("heading", { name: "Part" });

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("heading", { name: "Alpha" });

    fireEvent.click(await screen.findByRole("button", { name: "Open repository Part" }));
    await screen.findByRole("heading", { name: "Part" });
    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    await screen.findByRole("heading", { name: "Alpha" });

    fireEvent.click(await screen.findByRole("button", { name: "Open repository Part" }));
    await screen.findByRole("heading", { name: "Part" });
    fireEvent.mouseUp(window, { button: 3 });
    await screen.findByRole("heading", { name: "Alpha" });
  });

  it("surfaces connection errors in settings without crashing the shell", async () => {
    mockedAuthStatus.mockRejectedValue({
      code: "insecure_http_rejected",
      message: "insecure http",
    });
    render(<App />);
    expect(await screen.findByText("Sign in to view projects")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("HTTPS is required");
  });

  it("maps credential store failures to signed out and shows the error message", async () => {
    for (const code of ["credential_store_unavailable", "credential_store_operation_failed"]) {
      mockedAuthStatus.mockRejectedValueOnce({
        code,
        message: `${code} message`,
      });
      const rendered = render(<App />);
      expect(await screen.findByText("PDM signed out")).toBeInTheDocument();
      expect(screen.queryByText("PDM offline")).not.toBeInTheDocument();
      expect(await screen.findByRole("alert")).toHaveTextContent(`${code} message`);
      rendered.unmount();
    }
  });
});
