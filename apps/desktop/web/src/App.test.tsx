import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./lib/ipc", () => ({
  ping: vi.fn(),
  onStudioEvent: vi.fn(),
  authStatus: vi.fn(),
  authLogin: vi.fn(),
  authLogout: vi.fn(),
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

import { App } from "./App";
import { diagnosticsExport } from "./lib/diagnostics";
import { browseProjects } from "./lib/browse";
import { authLogin, authStatus, onStudioEvent, ping } from "./lib/ipc";

const mockedPing = vi.mocked(ping);
const mockedOnStudioEvent = vi.mocked(onStudioEvent);
const mockedAuthStatus = vi.mocked(authStatus);
const mockedAuthLogin = vi.mocked(authLogin);
const mockedBrowseProjects = vi.mocked(browseProjects);

describe("App shell and PDM connection/auth boundary", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    mockedPing.mockResolvedValue({
      pong: true,
      service: "parametron-studio",
      version: "0.1.0",
      echo: "web",
    });
    mockedOnStudioEvent.mockResolvedValue(() => undefined);
    vi.mocked(diagnosticsExport).mockResolvedValue({
      path: "/tmp/studio-diagnostics.log",
      entries: 2,
      bytes: 120,
    });
    mockedBrowseProjects.mockResolvedValue({ projects: [] });
    mockedAuthStatus.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: {
        id: 1,
        username: "alice",
        email: "alice@example.test",
        isInstanceAdmin: false,
        disabled: false,
        createdAt: "now",
      },
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
  });

  it("renders the repository browser shell with authenticated connection details", async () => {
    render(<App />);

    expect(screen.getByRole("heading", { name: "Repository browser" })).toBeVisible();
    expect(screen.getByLabelText("PDM server URL")).toHaveValue("http://127.0.0.1:8080");
    expect(await screen.findByText(/Signed in as/)).toHaveTextContent("alice");
    expect(await screen.findByText("No projects available")).toBeInTheDocument();
    expect(screen.getByText("Backend v0.1.0")).toBeInTheDocument();
  });

  it("applies connection settings and logs in through typed auth IPC", async () => {
    mockedAuthStatus.mockResolvedValue({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "logged_out",
    });
    mockedAuthLogin.mockResolvedValue({
      authenticated: true,
      baseUrl: "https://pdm.example.test",
      user: {
        id: 1,
        username: "alice",
        email: "alice@example.test",
        isInstanceAdmin: false,
        disabled: false,
        createdAt: "now",
      },
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    render(<App />);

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

    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(/Signed in as/)).toHaveTextContent("alice");
    expect(mockedAuthLogin).toHaveBeenCalledWith({
      connection: expect.objectContaining({
        baseUrl: "https://pdm.example.test",
        allowInsecureHttp: false,
      }),
      username: "alice",
      password: "secret",
    });
    expect(window.localStorage.getItem("parametron-studio:connection")).not.toContain("secret");
  });

  it("switches to the workspace checkout and lock view", async () => {
    render(<App />);
    await screen.findByText(/Signed in as/);
    fireEvent.click(screen.getByRole("button", { name: "Workspace flows" }));
    expect(
      screen.getByRole("heading", { name: "Workspace checkout and locks" }),
    ).toBeVisible();
    expect(screen.getByLabelText("Workspace folder")).toBeInTheDocument();
    await screen.findByText("No projects"); // workspace project selector has no visible projects
  });

  it("switches to the notification inbox view", async () => {
    const { notificationsList, notificationsStreamStart, notificationsStreamStop } = await import(
      "./lib/notifications"
    );
    vi.mocked(notificationsList).mockResolvedValue({
      notifications: [],
      unreadCount: 0,
      unreadCountCapped: false,
    });
    vi.mocked(notificationsStreamStart).mockResolvedValue({ started: true });
    vi.mocked(notificationsStreamStop).mockResolvedValue({ stopped: true });
    render(<App />);
    await screen.findByText(/Signed in as/);
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    expect(await screen.findByRole("heading", { name: "Notification inbox" })).toBeVisible();
    expect(await screen.findByText("No notifications yet")).toBeInTheDocument();
  });

  it("switches to the Work Items and pull requests view", async () => {
    const { pullRequestsList, workItemsList } = await import("./lib/workflow");
    vi.mocked(workItemsList).mockResolvedValue({
      workItems: [],
      total: 0,
      limit: 50,
      offset: 0,
    });
    vi.mocked(pullRequestsList).mockResolvedValue({
      pullRequests: [],
      total: 0,
      limit: 50,
      offset: 0,
    });
    render(<App />);
    await screen.findByText(/Signed in as/);
    fireEvent.click(screen.getByRole("button", { name: "Work Items" }));
    expect(
      await screen.findByRole("heading", { name: "Work Items and pull requests" }),
    ).toBeVisible();
    expect(await screen.findByRole("tab", { name: "Work items" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("supports keyboard shortcuts, focus management, offline banner, and diagnostics export", async () => {
    render(<App />);
    await screen.findByText(/Signed in as/);
    const heading = screen.getByRole("heading", { name: "Repository browser" });
    expect(heading).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("link", { name: "Skip to main content" })).toHaveAttribute(
      "href",
      "#studio-main",
    );

    fireEvent.keyDown(window, { key: "3", altKey: true });
    expect(
      await screen.findByRole("heading", { name: "Notification inbox" }),
    ).toBeVisible();
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "Notification inbox" }),
      );
    });
    expect(
      screen.getByRole("button", { name: "Notifications" }),
    ).toHaveAttribute("aria-keyshortcuts", "Alt+3");

    fireEvent(window, new Event("offline"));
    expect(await screen.findByText(/You are offline/)).toBeInTheDocument();
    fireEvent(window, new Event("online"));
    await waitFor(() => {
      expect(screen.queryByText(/You are offline/)).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Export diagnostics" }));
    await waitFor(() => {
      expect(diagnosticsExport).toHaveBeenCalledWith({});
    });
    expect(
      await screen.findByText(/Diagnostics exported \(2 entries\): \/tmp\/studio-diagnostics\.log/),
    ).toBeInTheDocument();
  });

  it("surfaces connection errors without crashing the shell", async () => {
    mockedAuthStatus.mockRejectedValue({
      code: "insecure_http_rejected",
      message: "insecure http",
    });
    render(<App />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("HTTPS is required");
    expect(screen.getByText("Sign in to browse PDM repositories")).toBeInTheDocument();
  });
});
