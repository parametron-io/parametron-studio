import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./lib/adminServer", () => ({ adminServerGet: vi.fn() }));
vi.mock("./lib/adminTasks", () => ({ adminTasksList: vi.fn() }));
vi.mock("./lib/adminSettings", () => ({
  adminSettingsChangedBy: vi.fn(),
  adminSettingsGet: vi.fn(),
  adminSettingsLogo: vi.fn(),
  adminSettingsSave: vi.fn(),
}));
vi.mock("./lib/adminProjects", () => ({ adminProjectsList: vi.fn(), adminProjectGet: vi.fn() }));
vi.mock("./lib/adminUsers", () => ({
  adminUsersList: vi.fn(),
  adminUserOptions: vi.fn(),
  adminUserGet: vi.fn(),
  adminUserUpdate: vi.fn(),
}));
vi.mock("./lib/ipc", () => ({
  ping: vi.fn(),
  onStudioEvent: vi.fn(),
  authStatus: vi.fn(),
  authLogin: vi.fn(),
  authChangePassword: vi.fn(),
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
  browseBranches: vi.fn(),
  browseProjects: vi.fn(),
  browseRepositories: vi.fn(),
  browseTree: vi.fn(),
}));

vi.mock("./lib/workspace", () => ({
  workspaceAppend: vi.fn(),
  workspaceCheckin: vi.fn(),
  workspaceCheckout: vi.fn(),
  workspaceHeartbeat: vi.fn(),
  workspaceCheckoutRepository: vi.fn(),
  workspaceLocks: vi.fn(),
  workspaceLoad: vi.fn(),
  workspaceReleaseLocks: vi.fn(),
  workspaceTransferLock: vi.fn(),
}));

vi.mock("./lib/versions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/versions")>();
  return {
    ...actual,
    studioVersion: vi.fn(),
    pdmHealth: vi.fn(),
  };
});

vi.mock("./lib/diagnostics", () => ({
  diagnosticsExport: vi.fn(),
  diagnosticsEntries: vi.fn(),
  reportDiagnostic: vi.fn(),
  reportFrontendError: vi.fn(),
}));

vi.mock("./lib/studioState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/studioState")>()),
  loadStudioState: vi.fn(),
}));

vi.mock("./lib/setup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/setup")>()),
  setupStatus: vi.fn(),
  setupVerify: vi.fn(),
  setupComplete: vi.fn(),
}));

vi.mock("./lib/runners", () => ({
  runnersList: vi.fn(),
  runnerCreate: vi.fn(),
  runnerReconnect: vi.fn(),
  runnerCheck: vi.fn(),
  runnerRemove: vi.fn(),
  runnerUpdateCommand: vi.fn(),
}));

vi.mock("./lib/projects", () => ({
  createProject: vi.fn(),
}));

vi.mock("./lib/repositories", () => ({
  createRepository: vi.fn(),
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
  pullRequestCreate: vi.fn(),
  pullRequestDetail: vi.fn(),
  pullRequestDiff: vi.fn(),
  pullRequestRequestReview: vi.fn(),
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

vi.mock("./lib/cad", async (original) => ({
  ...(await original<typeof import("./lib/cad")>()),
  cadConfigGet: vi.fn(),
  cadConfigSave: vi.fn(),
  cadOpenWorkspaceFile: vi.fn(),
}));


vi.mock("./lib/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/settings")>();
  return {
    ...actual,
    settingsLoad: vi.fn(),
    settingsSave: vi.fn(),
    settingsMigrateLegacy: vi.fn(),
    settingsDiscoverFreecad: vi.fn(),
    settingsPrepareWorkspaceFolder: vi.fn(),
    pickDirectory: vi.fn(),
    pickFile: vi.fn(),
  };
});

import { App } from "./App";
import { diagnosticsExport, reportFrontendError } from "./lib/diagnostics";
import { adminServerGet } from "./lib/adminServer";
import { adminTasksList } from "./lib/adminTasks";
import { adminSettingsGet, adminSettingsSave } from "./lib/adminSettings";
import { adminProjectsList } from "./lib/adminProjects";
import {
  adminUserGet,
  adminUserOptions,
  adminUserUpdate,
  adminUsersList,
  type AdminUser,
} from "./lib/adminUsers";
import { browseBranches, browseProjects, browseRepositories, browseTree, type BrowseProject, type BrowseRepository } from "./lib/browse";
import { createProject } from "./lib/projects";
import { runnerCreate, runnersList, type Runner } from "./lib/runners";
import { createRepository } from "./lib/repositories";
import { authChangePassword, authLogin, authLogout, authStatus, authValidateSession, onStudioEvent, type AuthStatusResponse, type StudioEvent } from "./lib/ipc";
import { notificationsList, notificationsStreamStart, notificationsStreamStop } from "./lib/notifications";
import { pullRequestsList, workItemsList } from "./lib/workflow";
import { workspaceLocks, workspaceLoad } from "./lib/workspace";
import { cadConfigGet } from "./lib/cad";
import {
  pickDirectory,
  pickFile,
  settingsDiscoverFreecad,
  settingsPrepareWorkspaceFolder,
  settingsLoad,
  settingsMigrateLegacy,
  settingsSave,
  type SettingsSaveRequest,
  type StudioSettingsIpc,
} from "./lib/settings";
import {
  setupComplete,
  setupStatus,
  setupVerify,
  type SetupStatusResponse,
} from "./lib/setup";
import { loadStudioState } from "./lib/studioState";
import { STUDIO_PASSWORD_CHANGE_EVENT, STUDIO_SESSION_ERROR_EVENT } from "./lib/requestStatus";
import { pdmHealth, studioVersion, type PdmHealthResponse } from "./lib/versions";
import { LEGACY_THEME_STORAGE_KEY, THEME_STORAGE_KEY } from "./theme/theme";

const mockedAuthStatus = vi.mocked(authStatus);
const mockedAuthLogin = vi.mocked(authLogin);
const mockedAuthLogout = vi.mocked(authLogout);
const mockedAuthValidateSession = vi.mocked(authValidateSession);
const mockedOnStudioEvent = vi.mocked(onStudioEvent);
const mockedBrowseBranches = vi.mocked(browseBranches);
const mockedBrowseProjects = vi.mocked(browseProjects);
const mockedBrowseRepositories = vi.mocked(browseRepositories);
const mockedBrowseTree = vi.mocked(browseTree);
const mockedCreateProject = vi.mocked(createProject);
const mockedCreateRepository = vi.mocked(createRepository);
const mockedWorkspaceLoad = vi.mocked(workspaceLoad);
const mockedWorkspaceLocks = vi.mocked(workspaceLocks);
const mockedNotificationsList = vi.mocked(notificationsList);
const mockedNotificationsStreamStart = vi.mocked(notificationsStreamStart);
const mockedNotificationsStreamStop = vi.mocked(notificationsStreamStop);
const mockedWorkItemsList = vi.mocked(workItemsList);
const mockedPullRequestsList = vi.mocked(pullRequestsList);
const mockedSettingsLoad = vi.mocked(settingsLoad);
const mockedSettingsSave = vi.mocked(settingsSave);
const mockedSettingsMigrateLegacy = vi.mocked(settingsMigrateLegacy);
const mockedSettingsDiscoverFreecad = vi.mocked(settingsDiscoverFreecad);
const mockedPickDirectory = vi.mocked(pickDirectory);
const mockedPickFile = vi.mocked(pickFile);
const mockedCadConfigGet = vi.mocked(cadConfigGet);
const mockedStudioVersion = vi.mocked(studioVersion);
const mockedPdmHealth = vi.mocked(pdmHealth);
const mockedSetupStatus = vi.mocked(setupStatus);
const mockedSetupVerify = vi.mocked(setupVerify);
const mockedSetupComplete = vi.mocked(setupComplete);

const defaultSettings: StudioSettingsIpc = {
  serverUrl: "http://127.0.0.1:8080",
  allowInsecureHttp: false,
  workspaceFolder: "~/Parametron",
};

const emptySettings: StudioSettingsIpc = { allowInsecureHttp: false };
const settingsPath = "/home/alice/.parametron/studio/settings.toml";
const loadedFrom = { path: settingsPath, managed: false, damaged: false };

function settingsFromRequest(request: SettingsSaveRequest): StudioSettingsIpc {
  return {
    serverUrl: (request.serverUrl ?? defaultSettings.serverUrl)?.replace(/\/$/, ""),
    allowInsecureHttp: request.allowInsecureHttp ?? defaultSettings.allowInsecureHttp,
    workspaceFolder: request.workspaceFolder ?? defaultSettings.workspaceFolder,
    theme: request.theme,
  };
}

const eventHandlers: Array<(event: StudioEvent) => void> = [];

function emitStudioEvent(event: StudioEvent) {
  for (const handler of [...eventHandlers]) {
    handler(event);
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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
    mockedSettingsLoad.mockResolvedValue({
      ...loadedFrom,
      settings: defaultSettings,
    });
    vi.mocked(loadStudioState).mockResolvedValue(undefined);
    mockedSettingsSave.mockImplementation(async (request) => settingsFromRequest(request));
    mockedSettingsMigrateLegacy.mockResolvedValue({
      settings: defaultSettings,
      migrated: false,
    });
    mockedSettingsDiscoverFreecad.mockResolvedValue({ path: "/usr/bin/freecad" });
    vi.mocked(settingsPrepareWorkspaceFolder).mockReset();
    mockedPickDirectory.mockResolvedValue(null);
    mockedSetupStatus.mockResolvedValue({ state: "unsupported" });
    mockedPickFile.mockResolvedValue(null);
    mockedCadConfigGet.mockResolvedValue({ version: 1, applications: [] });
    mockedStudioVersion.mockResolvedValue({ version: "0.1.0" });
    mockedPdmHealth.mockResolvedValue({
      status: "ok",
      service: "parametron-pdm",
      version: "0.1.0",
    });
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
    mockedCreateProject.mockResolvedValue({
      ...projects[0],
      id: 9,
      slug: "packaging-line",
      name: "Packaging line",
      description: "",
      visibility: "internal",
    });
    mockedCreateRepository.mockResolvedValue({
      ...repositories[0],
      id: 12,
      slug: "frame-assembly",
      name: "frame-assembly",
    });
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
    mockedWorkspaceLocks.mockResolvedValue({ locks: [] });
    mockedBrowseBranches.mockResolvedValue({
      repoId: 7,
      branches: [{ name: "main", headCommitSha: "abc", default: true }],
    });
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

  describe("runners", () => {
    const admin = { ...alice, isInstanceAdmin: true };
    const runner: Runner = {
      id: 4,
      name: "lab-runner",
      phase: "waiting",
      os: "linux",
      version: "",
      cadVersion: "",
      allowsCommands: false,
      createdAt: "2026-12-31T12:00:00Z",
    };
    const account: AdminUser = {
      id: admin.id,
      username: admin.username,
      email: admin.email,
      role: "admin",
      ownProjectLimit: false,
      projectsOwned: 0,
      projectsCount: 0,
      createdAt: "2026-12-31T12:00:00Z",
      lastSignInAt: "2026-12-31T12:00:00Z",
      disabled: false,
      sessions: 1,
      serverAccount: false,
    };
    const answer = (runners: Runner[]) => ({ runners, runnerImage: "example/runner:0.2.0" });
    const button = (name: string) => screen.findByRole("button", { name });

    beforeEach(() => {
      const signedIn = { authenticated: true, baseUrl: "http://127.0.0.1:8080", user: admin };
      mockedAuthStatus.mockResolvedValue(signedIn);
      mockedAuthValidateSession.mockResolvedValue(signedIn);
      vi.mocked(runnersList).mockResolvedValue(answer([]));
      vi.mocked(adminUsersList).mockResolvedValue([account]);
      vi.mocked(adminUserGet).mockResolvedValue({ user: account, projects: [], checkedOut: [] });
      vi.mocked(adminUserOptions).mockResolvedValue({
        role: "member",
        minPasswordLength: 8,
        changeTemporaryPassword: true,
        email: "not_set_up",
      });
    });

    it("begins with the overview, which leads to the other pages", async () => {
      vi.mocked(adminProjectsList).mockResolvedValue([]);
      render(<App />);
      fireEvent.click(await button("Admin"));
      // There is no project, so the server is new.
      const title = await screen.findByRole("heading", { name: "Welcome to your new server" });
      expect(title).toHaveFocus();
      const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
      expect(breadcrumb).toHaveTextContent(/^Admin\/Overview$/);
      expect(within(menu()).getByRole("button", { name: "Overview" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      fireEvent.click(await button("Open settings"));
      await waitFor(() => expect(breadcrumb).toHaveTextContent(/^Admin\/Settings$/));
      fireEvent.click(await button("Back"));
      await waitFor(() => expect(breadcrumb).toHaveTextContent(/^Admin\/Overview$/));
    });

    it("asks the server who is signed in after a new own name", async () => {
      render(<App />);
      fireEvent.click(await button("Admin"));
      fireEvent.click(await button("Users"));
      await waitFor(() => expect(screen.getByRole("heading", { name: "Users" })).toHaveFocus());
      fireEvent.click(await button(admin.username));
      await waitFor(() =>
        expect(screen.getByRole("heading", { name: admin.username })).toHaveFocus(),
      );
      const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
      expect(breadcrumb).toHaveTextContent(`Admin/Users/${admin.username}`);
      expect(screen.getByText(/^This is you\. You cannot deactivate/)).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText("Username"), { target: { value: "new.name" } });
      mockedAuthValidateSession.mockClear();
      mockedAuthValidateSession.mockResolvedValue({
        authenticated: true,
        baseUrl: "http://127.0.0.1:8080",
        user: { ...admin, username: "new.name" },
      });
      vi.mocked(adminUserUpdate).mockResolvedValue();
      const renamed = { ...account, username: "new.name" };
      vi.mocked(adminUsersList).mockResolvedValue([renamed]);
      vi.mocked(adminUserGet).mockResolvedValue({ user: renamed, projects: [], checkedOut: [] });
      fireEvent.click(await button("Save"));
      expect(await screen.findByRole("heading", { name: "new.name" })).toBeInTheDocument();
      expect(breadcrumb).toHaveTextContent("Admin/Users/new.name");
      // The new name is at the top, and the page is still this one.
      expect(await screen.findByText("NE")).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "new.name" })).toBeInTheDocument();
      fireEvent.click(within(breadcrumb).getByRole("button", { name: "Users" }));
      expect(await screen.findByRole("heading", { name: "Users" })).toBeInTheDocument();
    });

    it("has a way in only for instance administrators", async () => {
      const signedIn = { authenticated: true, baseUrl: "http://127.0.0.1:8080", user: alice };
      mockedAuthStatus.mockResolvedValue(signedIn);
      mockedAuthValidateSession.mockResolvedValue(signedIn);
      render(<App />);
      expect(await screen.findByText("Alpha")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Admin" })).not.toBeInTheDocument();
    });

    it("never keeps the key in the history, and going back skips the form", async () => {
      render(<App />);
      fireEvent.click(await button("Admin"));
      fireEvent.click(await button("Runners"));
      expect(await screen.findByText("No runners yet")).toBeInTheDocument();
      fireEvent.click(await button("Add runner"));
      expect(await screen.findByRole("heading", { name: "Add a runner" })).toHaveFocus();
      vi.mocked(runnerCreate).mockResolvedValue({
        runner,
        command: "docker run join-abcde",
        expiresAt: "",
      });
      vi.mocked(runnersList).mockResolvedValue(answer([runner]));
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "lab-runner" } });
      fireEvent.change(screen.getByLabelText("Server address"), {
        target: { value: "https://pdm.example.test" },
      });
      fireEvent.click(await button("Create command"));
      expect(await screen.findByLabelText("Command")).toHaveTextContent("join-abcde");
      expect(screen.getByRole("heading", { name: "Connect lab-runner" })).toHaveFocus();
      const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
      expect(breadcrumb).toHaveTextContent("Admin/Runners/lab-runner");
      expect(JSON.stringify(window.history.state)).not.toContain("join-abcde");
      expect(JSON.stringify(window.history.state)).toContain("lab-runner");
      fireEvent.click(await button("Back"));
      expect(await screen.findByRole("heading", { name: "Runners" })).toBeInTheDocument();
      expect(document.body.innerHTML).not.toContain("join-abcde");
    });

    const signIn = (isInstanceAdmin: boolean) => {
      const signedIn = {
        authenticated: true,
        baseUrl: "http://127.0.0.1:8080",
        user: { ...alice, isInstanceAdmin },
      };
      mockedAuthStatus.mockResolvedValue(signedIn);
      mockedAuthValidateSession.mockResolvedValue(signedIn);
    };
    const menu = () => screen.getByRole("navigation", { name: "Admin" });

    it("has a menu in front of the page, with the current page", async () => {
      render(<App />);
      fireEvent.click(await button("Admin"));
      fireEvent.click(await button("Runners"));
      await waitFor(() =>
        expect(screen.getByRole("heading", { name: "Runners" })).toHaveFocus(),
      );
      const entry = within(menu()).getByRole("button", { name: "Runners" });
      const activity = within(menu()).getByRole("button", { name: "Activity" });
      const server = within(menu()).getByRole("button", { name: "Server" });
      const users = within(menu()).getByRole("button", { name: "Users" });
      const projects = within(menu()).getByRole("button", { name: "Projects" });
      const settings = within(menu()).getByRole("button", { name: "Settings" });
      expect(within(menu()).getAllByRole("button")).toEqual([
        within(menu()).getByRole("button", { name: "Overview" }),
        users,
        projects,
        settings,
        entry,
        within(menu()).getByRole("button", { name: "Webhooks" }),
        within(menu()).getByRole("button", { name: "Tasks" }),
        activity,
        server,
      ]);
      expect(entry).toHaveAttribute("aria-current", "page");
      expect(menu().compareDocumentPosition(screen.getByRole("main"))).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent(
        /^Admin\/Runners$/,
      );
      fireEvent.click(await button("Add runner"));
      expect(await screen.findByRole("heading", { name: "Add a runner" })).toBeInTheDocument();
      expect(entry).toHaveAttribute("aria-current", "page");
      fireEvent.click(entry);
      await waitFor(() =>
        expect(screen.getByRole("heading", { name: "Runners" })).toHaveFocus(),
      );
    });

    it("opens the server page from the menu, with the address of the admin", async () => {
      vi.mocked(adminTasksList).mockResolvedValue({ tasks: [], timeZone: "UTC" });
      vi.mocked(adminServerGet).mockResolvedValue({
        version: "0.1.0",
        database: { status: "working" },
        storage: { status: "working", kind: "local" },
        email: { status: "working" },
      });
      render(<App />);
      fireEvent.click(await button("Admin"));
      fireEvent.click(await button("Server"));
      await waitFor(() =>
        expect(screen.getByRole("heading", { name: "Server", level: 1 })).toHaveFocus(),
      );
      expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent(
        /^Admin\/Server$/,
      );
      expect(within(menu()).getByRole("button", { name: "Server" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      fireEvent.click(await button("Send test email"));
      expect(screen.getByLabelText("To")).toHaveValue(admin.email);
      fireEvent.click(await button("Cancel"));
      fireEvent.click(await button("Open tasks"));
      await waitFor(() =>
        expect(screen.getByRole("heading", { name: "Tasks", level: 1 })).toHaveFocus(),
      );
      expect(within(menu()).getByRole("button", { name: "Tasks" })).toHaveAttribute(
        "aria-current",
        "page",
      );
    });

    describe("the settings of the server", () => {
      const saved = {
        revision: "a1",
        settings: {
          version: 1,
          company: { name: "Acme", time_zone: "UTC" },
          defaults: { project: {}, user: {}, repository: { main_branch: "main" } },
        },
        hasLogo: false,
        text: "version: 1",
      };
      const company = (name: string) => ({ state: "done" as const, company: { name } });
      const nameField = () => screen.findByLabelText("Company name");
      const change = async () => {
        render(<App />);
        fireEvent.click(await button("Admin"));
        await screen.findByRole("navigation", { name: "Admin" });
        fireEvent.click(within(menu()).getByRole("button", { name: "Settings" }));
        fireEvent.change(await nameField(), { target: { value: "Acme Machines" } });
      };
      const question = () => screen.findByRole("dialog", { name: "Leave without saving?" });
      const answer = async (name: string) =>
        fireEvent.click(within(await question()).getByRole("button", { name }));

      beforeEach(() => {
        vi.mocked(adminSettingsGet).mockResolvedValue(saved);
        mockedSetupStatus.mockResolvedValue(company("Acme"));
      });

      it("asks before another page opens, and only then", async () => {
        await change();
        fireEvent.click(within(menu()).getByRole("button", { name: "Server" }));
        await answer("Stay here");
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(await nameField()).toHaveValue("Acme Machines");
        fireEvent.click(within(menu()).getByRole("button", { name: "Server" }));
        await answer("Leave without saving");
        expect(within(menu()).getByRole("button", { name: "Server" })).toHaveAttribute(
          "aria-current",
          "page",
        );
        fireEvent.click(within(menu()).getByRole("button", { name: "Settings" }));
        expect(await nameField()).toHaveValue("Acme");
        fireEvent.click(within(menu()).getByRole("button", { name: "Users" }));
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });

      it("asks when going back, and goes back after the answer", async () => {
        await change();
        fireEvent.click(await button("Back"));
        await answer("Stay here");
        expect(await nameField()).toHaveValue("Acme Machines");
        expect(window.history.state).toMatchObject({ studioRoute: { name: "server_settings" } });
        fireEvent.click(await button("Back"));
        await answer("Leave without saving");
        await waitFor(() =>
          expect(within(menu()).getByRole("button", { name: "Overview" })).toHaveAttribute(
            "aria-current",
            "page",
          ),
        );
        expect(window.history.state).toMatchObject({ studioRoute: { name: "overview" } });
      });

      it("asks before signing out", async () => {
        await change();
        fireEvent.click(await button("Profile: alice"));
        fireEvent.click(
          within(screen.getByRole("dialog")).getByRole("button", { name: "Sign out" }),
        );
        await answer("Stay here");
        expect(mockedAuthLogout).not.toHaveBeenCalled();
      });

      it("shows a new company name at the next sign-in", async () => {
        await change();
        vi.mocked(adminSettingsSave).mockImplementation(async ({ settings }) => ({
          ...saved,
          revision: "b2",
          settings,
        }));
        mockedSetupStatus.mockResolvedValue(company("Acme Machines"));
        fireEvent.click(await button("Save settings"));
        await screen.findByText(/Settings saved/);
        fireEvent.click(await button("Profile: alice"));
        fireEvent.click(
          within(screen.getByRole("dialog")).getByRole("button", { name: "Sign out" }),
        );
        expect(await screen.findByText("Acme Machines")).toBeVisible();
      });
    });

    it("comes back to the page that was open last", async () => {
      vi.mocked(runnersList).mockResolvedValue(answer([runner]));
      render(<App />);
      fireEvent.click(await button("Admin"));
      fireEvent.click(await button("Runners"));
      fireEvent.click(await button("lab-runner"));
      expect(await screen.findByRole("heading", { name: "Connect lab-runner" })).toBeInTheDocument();
      fireEvent.click(await button("parametron"));
      expect(await screen.findByText("Alpha")).toBeInTheDocument();
      expect(screen.queryByRole("navigation", { name: "Admin" })).not.toBeInTheDocument();
      fireEvent.click(await button("Admin"));
      expect(await screen.findByRole("heading", { name: "Connect lab-runner" })).toBeInTheDocument();
    });

    it("says so when the admin role is lost, and never shows the area again", async () => {
      render(<App />);
      fireEvent.click(await button("Admin"));
      fireEvent.click(await button("Runners"));
      fireEvent.click(await button("Add runner"));
      expect(await screen.findByRole("heading", { name: "Add a runner" })).toBeInTheDocument();
      signIn(false);
      vi.mocked(runnersList).mockRejectedValue({ code: "forbidden", message: "" });
      // A window that comes back to the front asks the server again.
      fireEvent(document, new Event("visibilitychange"));
      await waitFor(() =>
        expect(screen.getByRole("heading", { name: "This area is for admins" })).toHaveFocus(),
      );
      expect(screen.queryByRole("navigation", { name: "Admin" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Admin" })).not.toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent(/^Admin$/);

      fireEvent.click(await button("Go to my projects"));
      expect(await screen.findByText("Alpha")).toBeInTheDocument();
      vi.mocked(runnersList).mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
      fireEvent.click(await button("Back"));
      await screen.findByText("Alpha");
      // One more step back is the form for a runner.
      const back = new Promise((resolve) =>
        window.addEventListener("popstate", () => resolve(window.history.state), {
          capture: true,
          once: true,
        }),
      );
      await act(async () => {
        window.history.back();
        expect(await back).toMatchObject({ studioRoute: { name: "runner_add" } });
      });
      expect(await screen.findByText("Alpha")).toBeInTheDocument();
      expect(window.history.state).toMatchObject({ studioRoute: { name: "projects" } });
      expect(screen.queryByText("This area is for admins")).not.toBeInTheDocument();
      expect(runnersList).not.toHaveBeenCalled();
    });

    it("sends someone who is not an admin from the history to the projects", async () => {
      signIn(false);
      window.history.replaceState({ studioRoute: { name: "runners" } }, "");
      render(<App />);
      expect(await screen.findByText("Alpha")).toBeInTheDocument();
      expect(screen.queryByText("This area is for admins")).not.toBeInTheDocument();
      expect(window.history.state).toMatchObject({ studioRoute: { name: "projects" } });
      expect(runnersList).not.toHaveBeenCalled();
    });

    it("shows one message when the connection is lost", async () => {
      render(<App />);
      fireEvent.click(await button("Admin"));
      fireEvent.click(await button("Runners"));
      expect(await screen.findByText("No runners yet")).toBeInTheDocument();
      act(() => {
        window.dispatchEvent(new Event("offline"));
      });
      expect(await screen.findByText(/No connection to the server/)).toBeInTheDocument();
      expect(screen.queryByText(/You are offline/)).not.toBeInTheDocument();
    });
  });

  it("reads the remembered state before the first screen", async () => {
    const state = deferred<void>();
    vi.mocked(loadStudioState).mockReturnValue(state.promise);
    render(<App />);
    await waitFor(() => expect(mockedSettingsLoad).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole("heading", { name: "Projects" })).not.toBeInTheDocument();
    state.resolve();
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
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
    expect(await screen.findByRole("button", { name: "Open repository part" })).toBeInTheDocument();
    expect(mockedBrowseRepositories).toHaveBeenCalledWith(
      expect.objectContaining({ project: "alpha", includeArchived: false }),
    );

    fireEvent.click(await screen.findByRole("button", { name: "Open repository part" }));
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
    expect(await screen.findByText(/alpha\/part/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check out" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Workspace project")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Workspace repository")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Checkout paths")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Work items & pull requests" }));
    expect(await screen.findByRole("tab", { name: "Work items" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Workflow project")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Workflow repository")).not.toBeInTheDocument();
    expect(mockedWorkItemsList).toHaveBeenCalledWith(expect.objectContaining({ repoId: 7 }));
  });

  it("supports sign-in server change, Settings values/diagnostics, and profile theme/sign-out", async () => {
    mockedAuthStatus.mockResolvedValue({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "logged_out",
    });
    render(<App />);

    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "127.0.0.1:8080" })).toBeInTheDocument();
    expect(screen.queryByText(/Authentication tokens stay/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Backend v/i)).not.toBeInTheDocument();
    expect(window.localStorage.getItem("parametron-studio:connection")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Use another server" }));
    fireEvent.change(screen.getByLabelText("Server address"), {
      target: { value: "https://pdm.example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(mockedSettingsSave).toHaveBeenCalledWith(
        expect.objectContaining({
          serverUrl: "https://pdm.example.test",
          allowInsecureHttp: false,
        }),
      );
    });
    await waitFor(() => {
      expect(mockedAuthStatus).toHaveBeenLastCalledWith(
        expect.objectContaining({ baseUrl: "https://pdm.example.test" }),
      );
    });
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();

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
    expect(window.localStorage.getItem("parametron-studio:connection")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeVisible();
    expect(await screen.findByText(/Signed in as/)).toHaveTextContent("alice");
    expect(screen.getByLabelText("Workspace folder")).toHaveValue("~/Parametron");
    await waitFor(() => {
      expect(screen.getByLabelText("FreeCAD executable")).toHaveValue("/usr/bin/freecad");
    });
    fireEvent.change(screen.getByLabelText("Workspace folder"), {
      target: { value: "/tmp/work-folder" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => {
      expect(mockedSettingsSave).toHaveBeenLastCalledWith(
        expect.objectContaining({
          workspaceFolder: "/tmp/work-folder",
          freecadPath: "/usr/bin/freecad",
        }),
      );
    });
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
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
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

  it("shows distinct sign-in errors for wrong password, unreachable server and certificate problems", async () => {
    mockedAuthStatus.mockResolvedValue({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "logged_out",
    });
    render(<App />);
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong" } });

    mockedAuthLogin.mockRejectedValueOnce({
      code: "invalid_credentials",
      message: "invalid credentials",
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong username or password.");
    expect(screen.queryByText("PDM offline")).not.toBeInTheDocument();
    expect(screen.queryByText("The PDM server is not reachable.")).not.toBeInTheDocument();

    mockedAuthLogin.mockRejectedValueOnce({
      code: "connect_failed",
      message: "connection refused",
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("PDM server is not reachable.");

    mockedAuthLogin.mockRejectedValueOnce({
      code: "certificate_error",
      message: "certificate verify failed",
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "PDM server certificate could not be verified.",
    );
  });

  it("returns to Projects and blocks old history when the server address or user changes", async () => {
    const first = render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open project Alpha" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open repository part" }));
    expect(await screen.findByRole("heading", { name: "Part" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.change(screen.getByLabelText("PDM server URL"), {
      target: { value: "https://other.example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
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
    fireEvent.click(await screen.findByRole("button", { name: "Open repository part" }));
    expect(await screen.findByRole("heading", { name: "Part" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Profile: alice" }));
    const dialog = await screen.findByRole("dialog", { name: "Profile" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    const bob = { ...alice, id: 2, username: "bob", email: "bob@example.test" };
    mockedAuthLogin.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: bob,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "bob" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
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
    fireEvent.click(await screen.findByRole("button", { name: "Open repository part" }));
    await screen.findByRole("heading", { name: "Part" });

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("heading", { name: "Alpha" });

    fireEvent.click(await screen.findByRole("button", { name: "Open repository part" }));
    await screen.findByRole("heading", { name: "Part" });
    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    await screen.findByRole("heading", { name: "Alpha" });

    fireEvent.click(await screen.findByRole("button", { name: "Open repository part" }));
    await screen.findByRole("heading", { name: "Part" });
    fireEvent.mouseUp(window, { button: 3 });
    await screen.findByRole("heading", { name: "Alpha" });
  });

  it("surfaces connection errors on the sign-in screen without crashing", async () => {
    mockedAuthStatus.mockRejectedValue({
      code: "insecure_http_rejected",
      message: "insecure http",
    });
    render(<App />);
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("HTTPS is required");
  });

  it("maps credential store failures to signed-out sign-in with a clear password vault message", async () => {
    for (const code of ["credential_store_unavailable", "credential_store_operation_failed"]) {
      mockedAuthStatus.mockRejectedValueOnce({
        code,
        message: `${code} message`,
      });
      const rendered = render(<App />);
      expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("system password vault (Secret Service) is unavailable");
      expect(alert).toHaveTextContent(`${code} message`);
      expect(screen.queryByText("PDM offline")).not.toBeInTheDocument();
      rendered.unmount();
    }
  });

  it("shows server problem for unknown validation errors and recovers on the next check", async () => {
    mockedAuthValidateSession.mockRejectedValueOnce({
      code: "unexpected_status",
      message: "unexpected status",
    });
    render(<App />);
    expect(await screen.findByText("PDM server problem")).toBeInTheDocument();
    mockedAuthValidateSession.mockResolvedValueOnce({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: alice,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    fireEvent(window, new Event("focus"));
    expect(await screen.findByText("PDM connected")).toBeInTheDocument();
  });

  it.each([
    ["", false],
    [" and connecting to the same server again", true],
  ])("returns to the same page after session expiry%s, with the typed text", async (_name, reconnect) => {
    const saved = { ...defaultSettings, serverUrl: "https://pdm.example.test" };
    mockedSettingsLoad.mockResolvedValue({ ...loadedFrom, settings: saved });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open project Alpha" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open repository part" }));
    expect(await screen.findByRole("heading", { name: "Part" })).toBeVisible();
    mockedWorkspaceLoad.mockResolvedValue({
      exists: true,
      metadata: {
        version: 1,
        projectId: 1,
        repoId: 7,
        projectSlug: "alpha",
        repoSlug: "part",
        branch: "main",
        baseCommitSha: "abc",
        lockScope: "repo",
        lockLost: false,
        lockGroupId: "group-1",
        partial: false,
        lockExpiresAt: "2099-01-01T00:00:00Z",
        conflicts: [],
        excludedPaths: [],
        files: [],
        hasPendingCheckin: false,
      },
      changes: [],
      lockState: {
        hasLockGroup: true,
        lockGroupId: "group-1",
        expiresAt: "2099-01-01T00:00:00Z",
        expired: false,
      },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Workspace" }));
    fireEvent.click(await screen.findByRole("button", { name: "CAD settings" }));
    const draft = await screen.findByLabelText("CAD launch config JSON");
    fireEvent.change(draft, { target: { value: '{"version":1,"applications":[]}' } });

    mockedAuthValidateSession.mockResolvedValueOnce({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "unauthorized",
    });
    fireEvent(window, new Event("focus"));
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    expect(screen.getByText(/Your session expired/)).toBeInTheDocument();
    if (reconnect) {
      fireEvent.click(screen.getByRole("button", { name: "Use another server" }));
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      expect(await screen.findByText(/Your session expired/)).toBeInTheDocument();
    }

    mockedAuthLogin.mockResolvedValue({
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
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Part" })).toBeVisible();
    expect(screen.queryByRole("form", { name: "Sign in" })).not.toBeInTheDocument();
    expect(await screen.findByLabelText("CAD launch config JSON")).toHaveValue(
      '{"version":1,"applications":[]}',
    );
  });

  it("asks for the server, the sign-in, then the work folder, with FreeCAD skipped", async () => {
    mockedSettingsLoad.mockResolvedValue({ ...loadedFrom, settings: emptySettings });
    mockedSettingsSave.mockImplementation(async (request) => ({
      serverUrl: "https://pdm.example.test",
      allowInsecureHttp: false,
      workspaceFolder: request.workspaceFolder,
    }));
    mockedSettingsDiscoverFreecad.mockResolvedValue({});
    mockedAuthStatus.mockResolvedValue({
      authenticated: false,
      baseUrl: "https://pdm.example.test",
      reason: "logged_out",
    });
    mockedPickDirectory.mockResolvedValue("/tmp/studio-work");
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Server address"), {
      target: { value: "pdm.example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    expect(mockedSettingsSave).toHaveBeenLastCalledWith({
      serverUrl: "https://pdm.example.test",
      allowInsecureHttp: false,
    });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { name: "Set up this computer" })).toBeVisible();
    expect(screen.getByLabelText("Work folder")).toHaveValue("~/Parametron");
    expect(await screen.findByText("Not found")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Work folder")).toHaveValue("/tmp/studio-work");
    });
    fireEvent.click(screen.getByRole("button", { name: "Start working" }));
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    expect(mockedSettingsSave).toHaveBeenLastCalledWith({
      workspaceFolder: "/tmp/studio-work",
    });
  });

  it("shows the damaged settings warning on the connect screen", async () => {
    mockedSettingsLoad.mockResolvedValue({
      ...loadedFrom,
      settings: emptySettings,
      damaged: true,
      backupPath: "/home/alice/.parametron/studio/settings.toml.corrupt",
      warning: "Settings file was damaged. A copy was kept; Studio started with defaults.",
    });
    window.localStorage.setItem(
      "parametron-studio:connection",
      JSON.stringify({ baseUrl: "https://legacy.example.test" }),
    );
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Connect to your server" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Settings file was damaged");
    expect(mockedSettingsMigrateLegacy).not.toHaveBeenCalled();
  });

  it("saves the FreeCAD path it found", async () => {
    mockedSettingsLoad.mockResolvedValue({
      ...loadedFrom,
      settings: { ...emptySettings, serverUrl: "http://127.0.0.1:8080" },
    });
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("/usr/bin/freecad")).toBeVisible();
    });
    fireEvent.click(screen.getByRole("button", { name: "Start working" }));
    await waitFor(() => {
      expect(mockedSettingsSave).toHaveBeenCalledWith({
        workspaceFolder: "~/Parametron",
        freecadPath: "/usr/bin/freecad",
      });
    });
  });

  describe("connect and company of the server", () => {
    const acme = { name: "Acme Machinery", logo: "data:image/png;base64,QUNNRQ==" };
    const signedOut = {
      authenticated: false,
      baseUrl: "https://pdm.example.test",
      reason: "logged_out" as const,
    };

    beforeEach(() => {
      mockedAuthStatus.mockResolvedValue(signedOut);
    });

    async function changeServer(address: string) {
      fireEvent.click(await screen.findByRole("button", { name: "Use another server" }));
      fireEvent.change(screen.getByLabelText("Server address"), { target: { value: address } });
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    }

    it("shows the company and logo of the saved server", async () => {
      mockedSetupStatus.mockResolvedValue({ state: "done", company: acme });
      const { container } = render(<App />);
      expect(await screen.findByRole("heading", { name: "Acme Machinery" })).toBeVisible();
      expect(screen.getByText("127.0.0.1:8080")).toBeVisible();
      expect(container.querySelector(".studio-auth-logo img")).toHaveAttribute("src", acme.logo);
    });

    it("shows sign-in when the company cannot be asked", async () => {
      mockedSetupStatus.mockRejectedValue({ code: "connect_failed", message: "refused" });
      render(<App />);
      expect(await screen.findByRole("heading", { name: "127.0.0.1:8080" })).toBeVisible();
      expect(screen.getByLabelText("Username")).toHaveFocus();
    });

    it("never shows the late answer of another server", async () => {
      const late = deferred<SetupStatusResponse>();
      mockedSetupStatus.mockReturnValueOnce(late.promise);
      mockedSetupStatus.mockResolvedValue({ state: "done", company: { name: "Other Company" } });
      const { container } = render(<App />);
      await changeServer("other.example.test");
      expect(await screen.findByRole("heading", { name: "Other Company" })).toBeVisible();
      await act(async () => {
        late.resolve({ state: "done", company: acme });
        await late.promise;
      });
      expect(screen.getByRole("heading", { name: "Other Company" })).toBeVisible();
      expect(screen.getByText("other.example.test")).toBeVisible();
      expect(container.querySelector(".studio-auth-logo")).toHaveTextContent("OC");
      expect(container.querySelector(".studio-auth-logo img")).toBeNull();
      expect(screen.queryByText("Acme Machinery")).not.toBeInTheDocument();
    });

    it("does not keep company or typed user for a server without a company", async () => {
      mockedSetupStatus.mockResolvedValueOnce({ state: "done", company: acme });
      render(<App />);
      await screen.findByRole("heading", { name: "Acme Machinery" });
      fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
      await changeServer("other.example.test");
      expect(await screen.findByRole("heading", { name: "other.example.test" })).toBeVisible();
      expect(screen.queryByText("Acme Machinery")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Username")).toHaveValue("");
    });

    describe("setup of a new server", () => {
      const code = () => screen.findByLabelText("Setup code");
      const next = () => fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      const type = (label: string, value: string) =>
        fireEvent.change(screen.getByLabelText(label), { target: { value } });

      beforeEach(() => {
        mockedSetupStatus.mockResolvedValue({ state: "required" });
        mockedSetupVerify.mockResolvedValue({
          database: "ok",
          storage: "ok",
          email: "not_configured",
        });
      });

      it("signs the new administrator in and forgets code and password", async () => {
        const signedIn = {
          authenticated: true,
          baseUrl: "http://127.0.0.1:8080",
          user: alice,
        };
        mockedSetupComplete.mockResolvedValue(signedIn);
        mockedAuthValidateSession.mockResolvedValue(signedIn);
        const { container } = render(<App />);
        fireEvent.change(await code(), { target: { value: "k7qf2m9x" } });
        next();
        fireEvent.change(await screen.findByLabelText("Company name"), {
          target: { value: "Acme" },
        });
        next();
        type("Username", "elif.kaya");
        type("Email", "elif@acme.example");
        type("Password", "example-pass");
        type("Password again", "example-pass");
        next();
        fireEvent.click(screen.getByRole("radio", { name: /We are a team/ }));
        next();
        fireEvent.click(screen.getByRole("button", { name: "Finish setup" }));
        expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();

        mockedSetupStatus.mockResolvedValue({ state: "done", company: { name: "Acme" } });
        fireEvent.click(screen.getByRole("button", { name: /Profile/ }));
        fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
        expect(await screen.findByRole("heading", { name: "Acme" })).toBeVisible();
        expect(screen.getByLabelText("Password")).toHaveValue("");
        const kept = JSON.stringify([
          container.innerHTML,
          { ...window.localStorage },
          { ...window.sessionStorage },
          window.history.state,
          vi.mocked(reportFrontendError).mock.calls,
          mockedSettingsSave.mock.calls,
        ]);
        expect(kept).not.toMatch(/example-pass|K7QF/i);
      });

      it("keeps the entries, but not the code, after a look at the server address", async () => {
        render(<App />);
        fireEvent.change(await code(), { target: { value: "k7qf2m9x" } });
        next();
        fireEvent.change(await screen.findByLabelText("Company name"), {
          target: { value: "Acme" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Back" }));
        fireEvent.click(screen.getByRole("button", { name: "Back" }));
        expect(screen.getByLabelText("Server address")).toHaveValue("http://127.0.0.1:8080");
        fireEvent.click(screen.getByRole("checkbox", { name: /Connect without encryption/ }));
        fireEvent.click(screen.getByRole("button", { name: "Connect" }));
        expect(await code()).toHaveValue("");
        fireEvent.change(await code(), { target: { value: "k7qf2m9x" } });
        next();
        expect(await screen.findByLabelText("Company name")).toHaveValue("Acme");
      });

      it("opens the sign-in of a server that someone else set up", async () => {
        mockedSetupVerify.mockRejectedValue({ code: "setup_already_done", message: "" });
        render(<App />);
        fireEvent.change(await code(), { target: { value: "k7qf2m9x" } });
        next();
        mockedSetupStatus.mockResolvedValue({ state: "done", company: { name: "Other" } });
        fireEvent.click(await screen.findByRole("button", { name: "Go to sign in" }));
        expect(await screen.findByRole("heading", { name: "Other" })).toBeVisible();
        expect(screen.getByLabelText("Username")).toHaveValue("");
      });
    });

    it("keeps the old server when the new one does not answer", async () => {
      render(<App />);
      await screen.findByRole("form", { name: "Sign in" });
      mockedSetupStatus.mockRejectedValue({ code: "connect_failed", message: "refused" });
      await changeServer("other.example.test");
      expect(await screen.findByText("No answer from other.example.test")).toBeVisible();
      expect(mockedSettingsSave).not.toHaveBeenCalled();
    });
  });

  it("migrates legacy localStorage settings once and clears the legacy keys", async () => {
    window.localStorage.setItem(
      "parametron-studio:connection",
      JSON.stringify({ baseUrl: "https://legacy.example.test", allowInsecureHttp: false }),
    );
    window.localStorage.setItem(
      "parametron-studio:workspace-root",
      "/tmp/legacy-workspace",
    );
    mockedSettingsLoad.mockResolvedValue({
      ...loadedFrom,
      settings: emptySettings,
    });
    mockedSettingsMigrateLegacy.mockResolvedValueOnce({
      settings: {
        ...defaultSettings,
        serverUrl: "https://legacy.example.test",
        workspaceFolder: "/tmp/legacy-workspace",
      },
      migrated: true,
    });
    const first = render(<App />);
    await waitFor(() => {
      expect(mockedSettingsMigrateLegacy).toHaveBeenCalledWith({
        serverUrl: "https://legacy.example.test",
        allowInsecureHttp: false,
        workspaceFolder: "/tmp/legacy-workspace",
      });
    });
    expect(window.localStorage.getItem("parametron-studio:connection")).toBeNull();
    expect(window.localStorage.getItem("parametron-studio:workspace-root")).toBeNull();
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    first.unmount();

    mockedSettingsLoad.mockResolvedValue({
      settings: {
        ...defaultSettings,
        serverUrl: "https://legacy.example.test",
        workspaceFolder: "/tmp/legacy-workspace",
      },
      ...loadedFrom,
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    expect(mockedSettingsMigrateLegacy).toHaveBeenCalledTimes(1);
  });

  it("moves the theme of 0.1.0 to settings.toml once, then follows the file", async () => {
    window.localStorage.setItem(LEGACY_THEME_STORAGE_KEY, "light");
    const first = render(<App />);
    await waitFor(() => expect(mockedSettingsSave).toHaveBeenCalledWith({ theme: "light" }));
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("light"));
    expect(window.localStorage.getItem(LEGACY_THEME_STORAGE_KEY)).toBeNull();
    first.unmount();

    mockedSettingsLoad.mockResolvedValue({
      ...loadedFrom,
      settings: { ...defaultSettings, theme: "dark" },
    });
    render(<App />);
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"));
    expect(mockedSettingsSave).toHaveBeenCalledTimes(1);
  });

  it("uses a read-only settings file without trying to change it", async () => {
    window.localStorage.setItem(LEGACY_THEME_STORAGE_KEY, "light");
    mockedSettingsLoad.mockResolvedValue({
      ...loadedFrom,
      managed: true,
      settings: { ...defaultSettings, theme: "dark" },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    expect(await screen.findByText("Managed by a file")).toBeVisible();
    expect(screen.getByText(settingsPath)).toBeVisible();
    for (const label of ["PDM server URL", "Workspace folder", "FreeCAD executable"]) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Profile: alice" }));
    fireEvent.click(await screen.findByRole("button", { name: "Light" }));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(mockedSettingsSave).not.toHaveBeenCalled();
  });

  it("does not clear a CAD application that Settings could not read", async () => {
    mockedCadConfigGet.mockRejectedValue({ code: "cad_config_invalid", message: "invalid" });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(mockedSettingsSave).toHaveBeenCalled());
    expect(mockedSettingsSave.mock.calls[0][0].freecadPath).toBeUndefined();
  });

  it("tells the user when the CAD list of 0.1.0 could not be moved over", async () => {
    mockedSettingsLoad.mockResolvedValue({
      ...loadedFrom,
      settings: defaultSettings,
      warning: "The list of CAD applications was damaged.",
    });
    render(<App />);
    expect(await screen.findByText("The list of CAD applications was damaged.")).toBeVisible();
    expect(screen.queryByText("Settings file was damaged")).not.toBeInTheDocument();
  });

  it("shows unwritable work folder errors during first-run setup", async () => {
    mockedSettingsLoad.mockResolvedValue({
      ...loadedFrom,
      settings: { ...emptySettings, serverUrl: "http://127.0.0.1:8080" },
    });
    mockedSettingsSave.mockRejectedValueOnce({
      code: "workspace_folder_unwritable",
      message: "workspace folder is not writable",
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Set up this computer" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Start working" }));
    expect(await screen.findByText("Choose a writable work folder.")).toBeInTheDocument();
    expect(screen.getByLabelText("Work folder")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("heading", { name: "Set up this computer" })).toBeVisible();
  });

  it("uses the work folder until Studio closes when the settings file is read-only", async () => {
    mockedSettingsLoad.mockResolvedValue({
      ...loadedFrom,
      managed: true,
      settings: { ...emptySettings, serverUrl: "http://127.0.0.1:8080" },
    });
    vi.mocked(settingsPrepareWorkspaceFolder)
      .mockRejectedValueOnce({
        code: "workspace_folder_unwritable",
        message: "workspace folder is not writable",
      })
      .mockResolvedValueOnce(undefined);
    render(<App />);
    expect(await screen.findByText("Managed by a file")).toBeVisible();
    expect(screen.getByText(settingsPath)).toBeVisible();
    const start = screen.getByRole("button", { name: "Start working" });
    fireEvent.click(start);
    expect(await screen.findByText("Choose a writable work folder.")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Work folder"), { target: { value: "~/Work" } });
    fireEvent.click(screen.getByRole("button", { name: "Start working" }));
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    expect(settingsPrepareWorkspaceFolder).toHaveBeenLastCalledWith("~/Work");
    expect(mockedSettingsSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByLabelText("Workspace folder")).toHaveValue("~/Work");
  });

  it("names the company, or the host when the server has none", async () => {
    mockedSettingsLoad.mockResolvedValue({
      ...loadedFrom,
      settings: { ...emptySettings, serverUrl: "http://127.0.0.1:8080" },
    });
    mockedSetupStatus.mockResolvedValue({ state: "done", company: { name: "Acme $& Co" } });
    const first = render(<App />);
    expect(
      await screen.findByText(/^You are signed in to Acme \$& Co as alice\. One last thing/),
    ).toBeVisible();
    first.unmount();
    mockedSetupStatus.mockRejectedValue({ code: "connect_failed", message: "no answer" });
    render(<App />);
    expect(await screen.findByText(/^You are signed in to 127\.0\.0\.1:8080 as alice\./)).toBeVisible();
  });

  it("never asks a computer that already has a work folder", async () => {
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    expect(screen.queryByText("Set up this computer")).not.toBeInTheDocument();
    expect(mockedSetupStatus).not.toHaveBeenCalled();
  });

  it.each([
    [true, "Your server is ready. Start with a project."],
    [
      false,
      "You are not in a project yet. Ask your administrator to add you, or create your own.",
    ],
  ])("says that there are no projects yet (administrator: %s)", async (isInstanceAdmin, lead) => {
    const signedIn = {
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: { ...alice, isInstanceAdmin },
    };
    mockedAuthStatus.mockResolvedValue(signedIn);
    mockedAuthValidateSession.mockResolvedValue(signedIn);
    const answer = deferred<{ projects: typeof projects }>();
    mockedBrowseProjects.mockReturnValue(answer.promise);
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    answer.resolve({ projects: [] });
    expect(await screen.findByRole("heading", { level: 1, name: "No projects yet" })).toBeVisible();
    expect(screen.getByText(lead)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  });
  it("removes the shell on manual logout and loads fresh data for the next user", async () => {
    let currentUser = "alice";
    const bob = { ...alice, id: 2, username: "bob", email: "bob@example.test" };
    const bobProjects = [
      { ...projects[0], id: 2, slug: "bob-project", name: "Bob Project" },
    ];
    mockedBrowseProjects.mockImplementation(async () => ({
      projects: currentUser === "bob" ? bobProjects : projects,
    }));
    render(<App />);
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Profile: alice" }));
    const dialog = await screen.findByRole("dialog", { name: "Profile" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Projects" })).not.toBeInTheDocument();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open project Alpha" })).not.toBeInTheDocument();

    currentUser = "bob";
    mockedAuthLogin.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: bob,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "bob" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("button", { name: "Open project Bob Project" })).toBeVisible();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    expect(mockedBrowseProjects.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("drops the previous user shell when a different user signs in after session expiry", async () => {
    const bob = { ...alice, id: 2, username: "bob", email: "bob@example.test" };
    const bobProjects = [
      { ...projects[0], id: 2, slug: "bob-project", name: "Bob Project" },
    ];
    let currentUser = "alice";
    mockedBrowseProjects.mockImplementation(async () => ({
      projects: currentUser === "bob" ? bobProjects : projects,
    }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open project Alpha" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open repository part" }));
    fireEvent.click(screen.getByRole("tab", { name: "Workspace" }));
    expect(await screen.findByText(/alpha\/part/)).toBeInTheDocument();
    mockedAuthValidateSession.mockResolvedValueOnce({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "unauthorized",
    });
    fireEvent(window, new Event("focus"));
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    currentUser = "bob";
    mockedAuthLogin.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: bob,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "bob" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("button", { name: "Open project Bob Project" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Projects" })).toBeVisible();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    expect(screen.queryByText(/alpha\/part/)).not.toBeInTheDocument();
  });

  it("does not fetch projects for a changed server until sign-in succeeds", async () => {
    const otherUrl = "https://other.example.test";
    const otherProject = {
      ...projects[0],
      id: 2,
      slug: "other-project",
      name: "Other Project",
    };
    mockedAuthStatus.mockImplementation(async (connection) =>
      connection.baseUrl === otherUrl
        ? { authenticated: false, baseUrl: otherUrl, reason: "logged_out" }
        : {
            authenticated: true,
            baseUrl: connection.baseUrl,
            user: alice,
            tokenKind: "session",
            expiresAt: "2099-01-01T00:00:00Z",
          },
    );
    mockedAuthValidateSession.mockImplementation(async (connection) =>
      connection.baseUrl === otherUrl
        ? { authenticated: false, baseUrl: otherUrl, reason: "logged_out" }
        : {
            authenticated: true,
            baseUrl: connection.baseUrl,
            user: alice,
            tokenKind: "session",
            expiresAt: "2099-01-01T00:00:00Z",
          },
    );
    mockedBrowseProjects.mockImplementation(async (request) => ({
      projects: request.connection.baseUrl === otherUrl ? [otherProject] : projects,
    }));
    render(<App />);
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.change(await screen.findByLabelText("PDM server URL"), {
      target: { value: otherUrl },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Projects" })).not.toBeInTheDocument();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    mockedBrowseProjects.mockClear();
    await new Promise((resolve) => window.setTimeout(resolve, 20));
    expect(mockedBrowseProjects).not.toHaveBeenCalled();
    expect(screen.queryByText(/not authenticated/i)).not.toBeInTheDocument();

    mockedAuthLogin.mockResolvedValue({
      authenticated: true,
      baseUrl: otherUrl,
      user: alice,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("button", { name: "Open project Other Project" })).toBeVisible();
    expect(mockedBrowseProjects).toHaveBeenCalledWith(
      expect.objectContaining({
        connection: expect.objectContaining({ baseUrl: otherUrl }),
      }),
    );
    expect(screen.queryByText(/not authenticated/i)).not.toBeInTheDocument();
  });

  it("validates immediately once on unauthorized request errors and reloads after same-user login", async () => {
    let validationCalls = 0;
    const secondValidation = deferred<AuthStatusResponse>();
    mockedAuthValidateSession.mockImplementation(() => {
      validationCalls += 1;
      if (validationCalls === 1) {
        return Promise.resolve({
          authenticated: true,
          baseUrl: "http://127.0.0.1:8080",
          user: alice,
          tokenKind: "session",
          expiresAt: "2099-01-01T00:00:00Z",
        });
      }
      return secondValidation.promise;
    });
    let projectCalls = 0;
    mockedBrowseProjects.mockImplementation(async () => {
      projectCalls += 1;
      if (projectCalls === 2) {
        throw { code: "unauthorized", message: "session expired" };
      }
      return { projects };
    });
    render(<App />);
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    expect(validationCalls).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("button", { name: "Projects" }));
    await waitFor(() => expect(validationCalls).toBe(2));
    window.dispatchEvent(new CustomEvent(STUDIO_SESSION_ERROR_EVENT));
    window.dispatchEvent(new CustomEvent(STUDIO_SESSION_ERROR_EVENT));
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(validationCalls).toBe(2));
    secondValidation.resolve({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "unauthorized",
    });
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    mockedAuthLogin.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: alice,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    expect(projectCalls).toBeGreaterThanOrEqual(3);
  });

  it("validates immediately when the notification stream reports unauthorized", async () => {
    let validationCalls = 0;
    const secondValidation = deferred<AuthStatusResponse>();
    mockedAuthValidateSession.mockImplementation(() => {
      validationCalls += 1;
      if (validationCalls === 1) {
        return Promise.resolve({
          authenticated: true,
          baseUrl: "http://127.0.0.1:8080",
          user: alice,
          tokenKind: "session",
          expiresAt: "2099-01-01T00:00:00Z",
        });
      }
      return secondValidation.promise;
    });
    render(<App />);
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    emitStudioEvent({
      kind: "notification-stream-state",
      state: "unauthorized",
      retryInMs: undefined,
      code: "unauthorized",
    });
    await waitFor(() => expect(validationCalls).toBe(2));
    secondValidation.resolve({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "unauthorized",
    });
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
  });

  it("shows real object error messages for sign-in server save and browse dialogs", async () => {
    mockedAuthStatus.mockResolvedValue({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "logged_out",
    });
    mockedSettingsSave.mockRejectedValueOnce({
      code: "settings_io_failed",
      message: "Disk is full for settings",
    });
    const first = render(<App />);
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Use another server" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Connect without encryption/ }));
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Disk is full for settings");
    first.unmount();

    mockedSettingsLoad.mockResolvedValue({
      ...loadedFrom,
      settings: { ...emptySettings, serverUrl: "http://127.0.0.1:8080" },
    });
    mockedAuthStatus.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: alice,
    });
    mockedPickDirectory.mockRejectedValueOnce({
      code: "dialog_failed",
      message: "Folder picker unavailable",
    });
    const second = render(<App />);
    expect(await screen.findByRole("heading", { name: "Set up this computer" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    expect(await screen.findByText("Folder picker unavailable.")).toBeInTheDocument();
    second.unmount();

    mockedSettingsLoad.mockResolvedValue({ ...loadedFrom, settings: defaultSettings });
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
    mockedPickFile.mockRejectedValueOnce({
      code: "dialog_failed",
      message: "File picker unavailable",
    });
    render(<App />);
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await waitFor(() => {
      expect(screen.getByLabelText("FreeCAD executable")).toHaveValue("/usr/bin/freecad");
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Browse..." })[1]);
    expect(await screen.findByText("File picker unavailable.")).toBeInTheDocument();
  });

  it("shows FreeCAD field errors and clears the saved FreeCAD path from Settings", async () => {
    mockedSettingsLoad.mockResolvedValue({ ...loadedFrom, settings: defaultSettings });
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
    mockedSettingsSave.mockRejectedValueOnce({
      code: "freecad_not_found",
      message: "FreeCAD executable was not found at the selected path",
    });
    const secondSettings = render(<App />);
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await waitFor(() => {
      expect(screen.getByLabelText("FreeCAD executable")).toHaveValue("/usr/bin/freecad");
    });
    fireEvent.change(screen.getByLabelText("FreeCAD executable"), {
      target: { value: "/missing/freecad" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(
      await screen.findByText("FreeCAD executable was not found at the selected path"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("FreeCAD executable")).toHaveAttribute("aria-invalid", "true");
    secondSettings.unmount();

    mockedCadConfigGet.mockResolvedValue({
      version: 1,
      applications: [
        {
          id: "freecad",
          name: "FreeCAD",
          extensions: ["fcstd"],
          platforms: {
            linux: { command: "/usr/bin/freecad", args: ["{file}"] },
          },
        },
      ],
    });
    render(<App />);
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await waitFor(() => {
      expect(screen.getByLabelText("FreeCAD executable")).toHaveValue("/usr/bin/freecad");
    });
    fireEvent.change(screen.getByLabelText("FreeCAD executable"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => {
      expect(mockedSettingsSave).toHaveBeenLastCalledWith(
        expect.objectContaining({ freecadPath: "" }),
      );
    });
  });
  describe("a temporary password", () => {
    const baseUrl = defaultSettings.serverUrl ?? "";
    const signedOut: AuthStatusResponse = { authenticated: false, baseUrl, reason: "logged_out" };
    const free: AuthStatusResponse = {
      authenticated: true,
      baseUrl,
      user: { ...alice, role: "member", projectsOwned: 0, mustChangePassword: false },
    };
    const held: AuthStatusResponse = {
      ...free,
      user: { ...alice, role: "member", mustChangePassword: true, minPasswordLength: 12 },
    };
    const screenTitle = { name: "Choose a new password" };
    const type = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const signIn = async () => {
      await screen.findByRole("button", { name: "Sign in" });
      type("Username", "alice");
      type("Password", "temporary-one");
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      await screen.findByRole("heading", screenTitle);
    };
    const choose = (value = "my-own-secret") => {
      type("New password", value);
      type("Repeat it", value);
      fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    };
    /** Everything that Studio would ask the server by itself. */
    const asked = () =>
      [
        mockedAuthValidateSession,
        mockedPdmHealth,
        mockedSetupStatus,
        mockedNotificationsList,
        mockedNotificationsStreamStart,
        mockedBrowseProjects,
      ].map((request) => request.mock.calls.length);

    beforeEach(() => {
      vi.mocked(authChangePassword).mockReset().mockImplementation(async () => {
        mockedAuthValidateSession.mockResolvedValue(free);
        return { ...free, user: { ...alice, role: "member", mustChangePassword: false } };
      });
      mockedAuthValidateSession.mockResolvedValue(free);
      mockedBrowseProjects.mockResolvedValue({ projects });
    });

    it("is replaced right after the sign-in, before anything else is asked", async () => {
      mockedSettingsLoad.mockResolvedValue({
        ...loadedFrom,
        settings: { ...defaultSettings, workspaceFolder: undefined },
      });
      mockedAuthStatus.mockResolvedValue(signedOut);
      mockedAuthLogin.mockResolvedValue(held);
      render(<App />);
      await screen.findByRole("button", { name: "Sign in" });
      await waitFor(() => expect(mockedPdmHealth).toHaveBeenCalled());
      const before = asked();
      await signIn();
      expect(screen.getByLabelText("New password")).toHaveFocus();
      expect(screen.getByText("At least 12 characters.")).toBeInTheDocument();
      expect(screen.queryByLabelText("Temporary password")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Admin|Settings|Notifications|Profile/ })).toBeNull();
      fireEvent.focus(window);
      fireEvent(document, new Event("visibilitychange"));
      fireEvent(window, new Event("online"));
      await act(async () => undefined);
      expect(asked()).toEqual(before);

      choose();
      // The normal start follows, here on a new computer.
      expect(await screen.findByRole("heading", { name: "Set up this computer" })).toBeInTheDocument();
      expect(authChangePassword).toHaveBeenCalledExactlyOnceWith({
        connection: expect.objectContaining({ baseUrl }),
        currentPassword: "temporary-one",
        newPassword: "my-own-secret",
      });
      await waitFor(() => expect(mockedAuthValidateSession).toHaveBeenCalled());
    });

    it("is asked for after a restart, and kept nowhere", async () => {
      mockedAuthStatus.mockResolvedValue(held);
      mockedAuthValidateSession.mockResolvedValue(held);
      render(<App />);
      await screen.findByRole("heading", screenTitle);
      type("Temporary password", "temporary-one");
      choose();
      expect(await screen.findByRole("heading", { name: "Projects" })).toBeInTheDocument();
      expect(authChangePassword).toHaveBeenCalledTimes(1);
      const kept = JSON.stringify([
        { ...window.localStorage },
        { ...window.sessionStorage },
        window.history.state,
        mockedSettingsSave.mock.calls,
        vi.mocked(reportFrontendError).mock.calls,
      ]);
      expect(kept).not.toMatch(/temporary-one|my-own-secret/);
      expect(document.body.innerHTML).not.toMatch(/temporary-one|my-own-secret/);
    });

    it("opens the screen over the page that was open, and the page comes back", async () => {
      mockedAuthStatus.mockResolvedValue(free);
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: /Alpha/ }));
      const page = await screen.findByRole("heading", { name: "Alpha" });
      await waitFor(() => expect(mockedNotificationsStreamStart).toHaveBeenCalled());
      mockedAuthValidateSession.mockResolvedValue(held);
      fireEvent(window, new CustomEvent(STUDIO_PASSWORD_CHANGE_EVENT));
      await screen.findByRole("heading", screenTitle);
      expect(page).toBeInTheDocument();
      expect(page.closest("[inert]")).not.toBeNull();
      await waitFor(() => expect(mockedNotificationsStreamStop).toHaveBeenCalled());
      const before = asked();
      const repositoriesBefore = mockedBrowseRepositories.mock.calls.length;
      fireEvent.focus(window);
      fireEvent(window, new CustomEvent(STUDIO_PASSWORD_CHANGE_EVENT));
      await act(async () => undefined);
      expect(asked()).toEqual(before);
      expect(mockedBrowseRepositories).toHaveBeenCalledTimes(repositoriesBefore);

      type("Temporary password", "temporary-one");
      choose();
      await waitFor(() => expect(screen.queryByRole("heading", screenTitle)).toBeNull());
      expect(page).toBeInTheDocument();
      expect(page.closest("[inert]")).toBeNull();
    });

    it("goes back to the sign-in when the session ended", async () => {
      mockedAuthStatus.mockResolvedValue(signedOut);
      mockedAuthLogin.mockResolvedValue(held);
      vi.mocked(authChangePassword).mockRejectedValue({ code: "unauthorized", message: "x" });
      render(<App />);
      await signIn();
      choose();
      expect(await screen.findByText(/Your session expired/)).toBeInTheDocument();
      expect(screen.getByLabelText("Password")).toHaveValue("");
    });

    it("can sign out", async () => {
      mockedAuthStatus.mockResolvedValue(signedOut);
      mockedAuthLogin.mockResolvedValue(held);
      mockedAuthLogout.mockResolvedValue(signedOut);
      render(<App />);
      await signIn();
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
      expect(authChangePassword).not.toHaveBeenCalled();
    });

    it("asks for the newest one when it was changed elsewhere meanwhile", async () => {
      mockedAuthStatus.mockResolvedValue(signedOut);
      mockedAuthLogin.mockResolvedValue(held);
      vi.mocked(authChangePassword).mockRejectedValueOnce({ code: "wrong_password", message: "x" });
      render(<App />);
      await signIn();
      choose();
      const field = await screen.findByLabelText("Temporary password");
      // The focus moves just after the field appears.
      await waitFor(() => expect(field).toHaveFocus());
      expect(field).toHaveAccessibleDescription(/does not accept this temporary password/);
      expect(screen.getByLabelText("New password")).toHaveValue("my-own-secret");
      type("Temporary password", "temporary-two");
      fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
      expect(await screen.findByRole("heading", { name: "Projects" })).toBeInTheDocument();
      expect(authChangePassword).toHaveBeenLastCalledWith(
        expect.objectContaining({ currentPassword: "temporary-two" }),
      );
    });
  });

  describe("roles and limits", () => {
    const signedInAs = (more: object) => ({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: { ...alice, ...more },
    });
    const manager = (projectsOwned: number, projectLimit?: number) =>
      signedInAs({ role: "manager", canCreateProjects: true, projectsOwned, projectLimit });
    const member = signedInAs({ role: "member", canCreateProjects: false, projectsOwned: 0 });
    const newProject = () => screen.queryByRole("button", { name: "New project" });

    it("tells a member without projects whom to ask", async () => {
      mockedAuthStatus.mockResolvedValue(member);
      mockedAuthValidateSession.mockResolvedValue(member);
      mockedBrowseProjects.mockResolvedValue({ projects: [] });
      render(<App />);
      expect(
        await screen.findByText("You are not in a project yet. Ask your admin to add you."),
      ).toBeVisible();
      expect(newProject()).not.toBeInTheDocument();
    });

    it("follows a change of the role and the limit without a new sign-in", async () => {
      mockedAuthStatus.mockResolvedValue(manager(5, 5));
      mockedAuthValidateSession.mockResolvedValue(manager(5, 5));
      render(<App />);
      expect(await screen.findByText("You own 5 of 5 projects. Ask your admin for more.")).toBeVisible();
      mockedAuthValidateSession.mockResolvedValue(manager(5, 10));
      fireEvent(window, new Event("focus"));
      await waitFor(() => expect(newProject()).not.toHaveAttribute("aria-disabled"));
      mockedAuthValidateSession.mockResolvedValue(member);
      fireEvent(window, new Event("focus"));
      await waitFor(() => expect(newProject()).not.toBeInTheDocument());
      expect(screen.getByText("Alpha")).toBeVisible();
    });

    it("asks for the limit when only the role is known, and again after a new project", async () => {
      mockedAuthStatus.mockResolvedValue(signedInAs({ role: "manager" }));
      mockedAuthValidateSession.mockResolvedValue(manager(4, 5));
      render(<App />);
      await screen.findByText("Alpha");
      fireEvent.click(newProject() as HTMLElement);
      expect(await screen.findByText("This is project 5 of 5.")).toBeVisible();
      mockedAuthValidateSession.mockResolvedValue(manager(5, 5));
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Packaging line" } });
      fireEvent.click(screen.getByRole("button", { name: "Create project" }));
      expect(
        await screen.findByRole("heading", { level: 1, name: "Packaging line" }),
      ).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "parametron" }));
      expect(await screen.findByText("You own 5 of 5 projects. Ask your admin for more.")).toBeVisible();
    });
  });

  it("creates a project, opens it, and returns to Projects with the new project listed", async () => {
    const createdProject = {
      ...projects[0],
      id: 9,
      slug: "packaging-line",
      name: "Packaging line",
      description: "",
      visibility: "internal",
    };
    let created = false;
    mockedBrowseProjects.mockImplementation(async () => ({
      projects: created ? [...projects, createdProject] : projects,
    }));
    mockedCreateProject.mockImplementation(async () => {
      created = true;
      return createdProject;
    });
    render(<App />);
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Packaging line" },
    });
    expect(within(dialog).getByLabelText("Identifier")).toHaveValue("packaging-line");
    fireEvent.change(within(dialog).getByLabelText("Visibility"), {
      target: { value: "internal" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    expect(await screen.findByRole("heading", { name: "Packaging line" })).toBeVisible();
    expect(mockedCreateProject).toHaveBeenCalledWith({
      connection: expect.objectContaining({
        baseUrl: "http://127.0.0.1:8080",
        allowInsecureHttp: false,
      }),
      name: "Packaging line",
      slug: "packaging-line",
      visibility: "internal",
    });
    expect(screen.queryByRole("dialog", { name: "New project" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    expect(
      await screen.findByRole("button", { name: "Open project Packaging line" }),
    ).toBeVisible();
    expect(mockedBrowseProjects.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("ignores a late create response after session expiry and user change", async () => {
    const pendingCreate = deferred<BrowseProject>();
    mockedCreateProject.mockReturnValue(pendingCreate.promise);
    const bob = { ...alice, id: 2, username: "bob", email: "bob@example.test" };
    const bobProject = { ...projects[0], id: 2, slug: "bob-project", name: "Bob Project" };
    let currentUser = "alice";
    mockedBrowseProjects.mockImplementation(async () => ({
      projects: currentUser === "bob" ? [bobProject] : projects,
    }));
    render(<App />);
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Packaging line" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    expect(mockedCreateProject).toHaveBeenCalledTimes(1);

    mockedAuthValidateSession.mockResolvedValueOnce({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "unauthorized",
    });
    fireEvent(window, new Event("focus"));
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    expect(screen.queryByRole("dialog", { name: "New project" })).not.toBeInTheDocument();

    currentUser = "bob";
    mockedAuthLogin.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: bob,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    mockedAuthValidateSession.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: bob,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "bob" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("button", { name: "Open project Bob Project" })).toBeVisible();
    pendingCreate.resolve({
      ...projects[0],
      id: 9,
      slug: "packaging-line",
      name: "Packaging line",
    });
    await new Promise((resolve) => window.setTimeout(resolve, 20));
    expect(screen.getByRole("heading", { name: "Projects" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Packaging line" })).not.toBeInTheDocument();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
  });

  it("ignores a late create response after session expiry and server change", async () => {
    const pendingCreate = deferred<BrowseProject>();
    mockedCreateProject.mockReturnValue(pendingCreate.promise);
    const otherUrl = "https://other.example.test";
    const otherProject = {
      ...projects[0],
      id: 2,
      slug: "other-project",
      name: "Other Project",
    };
    let expired = false;
    mockedAuthStatus.mockImplementation(async (connection) =>
      connection.baseUrl === otherUrl
        ? { authenticated: false, baseUrl: otherUrl, reason: "logged_out" }
        : {
            authenticated: true,
            baseUrl: connection.baseUrl,
            user: alice,
            tokenKind: "session",
            expiresAt: "2099-01-01T00:00:00Z",
          },
    );
    mockedAuthValidateSession.mockImplementation(async (connection) => {
      if (expired || connection.baseUrl === otherUrl) {
        return {
          authenticated: false,
          baseUrl: connection.baseUrl,
          reason: "unauthorized",
        };
      }
      return {
        authenticated: true,
        baseUrl: connection.baseUrl,
        user: alice,
        tokenKind: "session",
        expiresAt: "2099-01-01T00:00:00Z",
      };
    });
    mockedAuthLogin.mockImplementation(async ({ connection }) => ({
      authenticated: true,
      baseUrl: connection.baseUrl,
      user: alice,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    }));
    mockedBrowseProjects.mockImplementation(async (request) => ({
      projects: request.connection.baseUrl === otherUrl ? [otherProject] : projects,
    }));
    render(<App />);
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Packaging line" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    expired = true;
    fireEvent(window, new Event("focus"));
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Use another server" }));
    fireEvent.change(screen.getByLabelText("Server address"), {
      target: { value: otherUrl },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(mockedSettingsSave).toHaveBeenCalled());
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    expired = false;
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("button", { name: "Open project Other Project" })).toBeVisible();
    pendingCreate.resolve({
      ...projects[0],
      id: 9,
      slug: "packaging-line",
      name: "Packaging line",
    });
    await new Promise((resolve) => window.setTimeout(resolve, 20));
    expect(screen.getByRole("heading", { name: "Projects" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Packaging line" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open project Other Project" })).toBeVisible();
  });

  it("walks sign-in to project to repository in at most four clicks", async () => {
    mockedAuthStatus.mockResolvedValue({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "logged_out",
    });
    render(<App />);
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    let clicks = 0;
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    clicks += 1;
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: "Open project Alpha" }));
    clicks += 1;
    expect(await screen.findByRole("heading", { name: "Alpha" })).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: "Open repository part" }));
    clicks += 1;
    expect(await screen.findByRole("heading", { name: "Part" })).toBeVisible();
    const repositorySections = await screen.findByRole("tablist", {
      name: "Repository sections",
    });
    expect(within(repositorySections).getByRole("tab", { name: "Files" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(clicks).toBeLessThanOrEqual(4);
  });

  it("creates a repository, opens its empty page without error, and lists it after Back", async () => {
    const createdRepo: BrowseRepository = {
      ...repositories[0],
      id: 12,
      slug: "frame-assembly",
      name: "frame-assembly",
      visibility: "internal",
    };
    let created = false;
    mockedBrowseRepositories.mockImplementation(async () => ({
      repositories: created ? [...repositories, createdRepo] : repositories,
    }));
    mockedCreateRepository.mockImplementation(async () => {
      created = true;
      return createdRepo;
    });
    mockedBrowseTree.mockImplementation(async (request) => {
      if (request.repoId === createdRepo.id) {
        return {
          repoId: request.repoId,
          branch: "main",
          commitSha: "",
          path: "",
          recursive: false,
          entries: [],
          total: 0,
          limit: 100,
          offset: 0,
        };
      }
      return {
        repoId: request.repoId,
        branch: request.branch,
        commitSha: "abc",
        path: request.path ?? "",
        recursive: false,
        entries: [],
        total: 0,
        limit: 100,
        offset: 0,
      };
    });
    render(<App />);
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open project Alpha" }));
    expect(await screen.findByRole("button", { name: "Open repository part" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New repository" }));
    const dialog = await screen.findByRole("dialog", { name: "New repository" });
    expect(within(dialog).queryByLabelText("Name")).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Identifier"), {
      target: { value: "frame-assembly" },
    });
    fireEvent.change(within(dialog).getByLabelText("Visibility"), {
      target: { value: "internal" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create repository" }));
    expect(await screen.findByRole("heading", { name: "frame-assembly" })).toBeVisible();
    expect(await screen.findByText("No commits yet")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(mockedCreateRepository).toHaveBeenCalledWith({
      connection: expect.objectContaining({
        baseUrl: "http://127.0.0.1:8080",
        allowInsecureHttp: false,
      }),
      project: "alpha",
      slug: "frame-assembly",
      visibility: "internal",
    });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { name: "Alpha" })).toBeVisible();
    expect(
      await screen.findByRole("button", { name: "Open repository frame-assembly" }),
    ).toBeVisible();
    expect(screen.queryByText("part", { selector: ".studio-identifier-title" })).toBeInTheDocument();
  });

  it("ignores a late repository create response after session expiry and user change", async () => {
    const pendingCreate = deferred<BrowseRepository>();
    mockedCreateRepository.mockReturnValue(pendingCreate.promise);
    const bob = { ...alice, id: 2, username: "bob", email: "bob@example.test" };
    const bobProject = { ...projects[0], id: 2, slug: "bob-project", name: "Bob Project" };
    let currentUser = "alice";
    mockedBrowseProjects.mockImplementation(async () => ({
      projects: currentUser === "bob" ? [bobProject] : projects,
    }));
    mockedBrowseRepositories.mockImplementation(async () => ({ repositories }));
    render(<App />);
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open project Alpha" }));
    expect(await screen.findByRole("button", { name: "Open repository part" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New repository" }));
    const dialog = await screen.findByRole("dialog", { name: "New repository" });
    fireEvent.change(within(dialog).getByLabelText("Identifier"), {
      target: { value: "frame-assembly" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create repository" }));
    expect(mockedCreateRepository).toHaveBeenCalledTimes(1);

    mockedAuthValidateSession.mockResolvedValueOnce({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "unauthorized",
    });
    fireEvent(window, new Event("focus"));
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    currentUser = "bob";
    mockedAuthLogin.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: bob,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    mockedAuthValidateSession.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: bob,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "bob" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("button", { name: "Open project Bob Project" })).toBeVisible();
    pendingCreate.resolve({
      ...repositories[0],
      id: 12,
      slug: "frame-assembly",
      name: "frame-assembly",
    });
    await new Promise((resolve) => window.setTimeout(resolve, 20));
    expect(screen.getByRole("heading", { name: "Projects" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "frame-assembly" })).not.toBeInTheDocument();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
  });

  it("ignores a late repository create response after session expiry and server change", async () => {
    const pendingCreate = deferred<BrowseRepository>();
    mockedCreateRepository.mockReturnValue(pendingCreate.promise);
    const otherUrl = "https://other.example.test";
    const otherProject = {
      ...projects[0],
      id: 2,
      slug: "other-project",
      name: "Other Project",
    };
    const otherRepo: BrowseRepository = {
      ...repositories[0],
      projectId: 2,
      id: 20,
      slug: "other-repo",
      name: "other-repo",
    };
    let expired = false;
    mockedAuthStatus.mockImplementation(async (connection) =>
      connection.baseUrl === otherUrl
        ? { authenticated: false, baseUrl: otherUrl, reason: "logged_out" }
        : {
            authenticated: true,
            baseUrl: connection.baseUrl,
            user: alice,
            tokenKind: "session",
            expiresAt: "2099-01-01T00:00:00Z",
          },
    );
    mockedAuthValidateSession.mockImplementation(async (connection) => {
      if (expired || connection.baseUrl === otherUrl) {
        return { authenticated: false, baseUrl: connection.baseUrl, reason: "unauthorized" };
      }
      return {
        authenticated: true,
        baseUrl: connection.baseUrl,
        user: alice,
        tokenKind: "session",
        expiresAt: "2099-01-01T00:00:00Z",
      };
    });
    mockedAuthLogin.mockImplementation(async ({ connection }) => ({
      authenticated: true,
      baseUrl: connection.baseUrl,
      user: alice,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    }));
    mockedBrowseProjects.mockImplementation(async (request) => ({
      projects: request.connection.baseUrl === otherUrl ? [otherProject] : projects,
    }));
    mockedBrowseRepositories.mockImplementation(async (request) => ({
      repositories: request.connection.baseUrl === otherUrl ? [otherRepo] : repositories,
    }));
    render(<App />);
    expect(await screen.findByRole("button", { name: "Open project Alpha" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open project Alpha" }));
    expect(await screen.findByRole("button", { name: "Open repository part" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "New repository" }));
    const dialog = await screen.findByRole("dialog", { name: "New repository" });
    fireEvent.change(within(dialog).getByLabelText("Identifier"), {
      target: { value: "frame-assembly" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create repository" }));
    expired = true;
    fireEvent(window, new Event("focus"));
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Use another server" }));
    fireEvent.change(screen.getByLabelText("Server address"), {
      target: { value: otherUrl },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(mockedSettingsSave).toHaveBeenCalled());
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    expired = false;
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("button", { name: "Open project Other Project" })).toBeVisible();
    pendingCreate.resolve({
      ...repositories[0],
      id: 12,
      slug: "frame-assembly",
      name: "frame-assembly",
    });
    await new Promise((resolve) => window.setTimeout(resolve, 20));
    expect(screen.getByRole("heading", { name: "Projects" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "frame-assembly" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open project Other Project" })).toBeVisible();
  });

  it("shows a non-blocking version mismatch banner and version details in Settings", async () => {
    mockedPdmHealth.mockResolvedValue({
      status: "ok",
      service: "parametron-pdm",
      version: "0.2.0",
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    expect(await screen.findByText(/Version mismatch:/)).toBeInTheDocument();
    expect(screen.getByText(/Studio 0\.1\.0 is connected to PDM 0\.2\.0/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open project Alpha" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeVisible();
    const versionsCard = screen.getByText("Studio version").closest("section");
    expect(versionsCard).not.toBeNull();
    expect(within(versionsCard as HTMLElement).getByText("0.1.0")).toBeInTheDocument();
    expect(within(versionsCard as HTMLElement).getByText("0.2.0")).toBeInTheDocument();
  });

  it("does not warn on matching v-prefixed versions and displays them in Settings", async () => {
    mockedPdmHealth.mockResolvedValue({
      status: "ok",
      service: "parametron-pdm",
      version: "v0.1.0",
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    await waitFor(() =>
      expect(mockedPdmHealth).toHaveBeenCalledWith({
        connection: expect.objectContaining({ baseUrl: "http://127.0.0.1:8080" }),
      }),
    );
    await waitFor(() => expect(screen.queryByText(/Version mismatch:/)).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const versionsCard = (await screen.findByText("Studio version")).closest("section");
    expect(within(versionsCard as HTMLElement).getByText("0.1.0")).toBeInTheDocument();
    expect(within(versionsCard as HTMLElement).getByText("v0.1.0")).toBeInTheDocument();
  });

  it("shows Offline/Unknown without a fake mismatch when health fails or version is empty", async () => {
    mockedPdmHealth.mockRejectedValue({ code: "transport_connect_failed", message: "refused" });
    const first = render(<App />);
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    await waitFor(() => expect(mockedPdmHealth).toHaveBeenCalled());
    expect(screen.queryByText(/Version mismatch:/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const offlineCard = (await screen.findByText("PDM version")).closest("section");
    await waitFor(() =>
      expect(within(offlineCard as HTMLElement).getByText("Offline")).toBeInTheDocument(),
    );
    first.unmount();

    mockedPdmHealth.mockResolvedValue({
      status: "ok",
      service: "parametron-pdm",
      version: "",
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    await waitFor(() => expect(mockedPdmHealth).toHaveBeenCalled());
    expect(screen.queryByText(/Version mismatch:/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const unknownCard = (await screen.findByText("PDM version")).closest("section");
    await waitFor(() =>
      expect(within(unknownCard as HTMLElement).getByText("Unknown")).toBeInTheDocument(),
    );
  });

  it("ignores stale health responses after session drop or server switch", async () => {
    const oldHealth = deferred<PdmHealthResponse>();
    mockedPdmHealth.mockReset();
    mockedPdmHealth
      .mockReturnValueOnce(oldHealth.promise)
      .mockResolvedValue({ status: "ok", service: "parametron-pdm", version: "0.1.0" });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    await waitFor(() => expect(mockedPdmHealth).toHaveBeenCalled());
    const callsBeforeSessionDrop = mockedPdmHealth.mock.calls.length;
    mockedAuthValidateSession.mockResolvedValueOnce({
      authenticated: false,
      baseUrl: "http://127.0.0.1:8080",
      reason: "unauthorized",
    });
    fireEvent(window, new Event("focus"));
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeVisible();
    await waitFor(() =>
      expect(mockedPdmHealth.mock.calls.length).toBeGreaterThan(callsBeforeSessionDrop),
    );
    await act(async () => {
      oldHealth.resolve({ status: "ok", service: "parametron-pdm", version: "0.2.0" });
    });
    expect(screen.queryByText(/Version mismatch:/)).not.toBeInTheDocument();

    // Server switch also cancels/ignores a previous server's late health reply.
    const staleSwitchHealth = deferred<PdmHealthResponse>();
    mockedPdmHealth.mockReset();
    mockedPdmHealth
      .mockReturnValueOnce(staleSwitchHealth.promise)
      .mockResolvedValue({ status: "ok", service: "parametron-pdm", version: "0.1.0" });
    mockedAuthStatus.mockResolvedValue({
      authenticated: true,
      baseUrl: "http://127.0.0.1:8080",
      user: alice,
      tokenKind: "session",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    const second = render(<App />);
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
    await waitFor(() => expect(mockedPdmHealth).toHaveBeenCalled());
    const callsBeforeSwitch = mockedPdmHealth.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.change(await screen.findByLabelText("PDM server URL"), {
      target: { value: "https://other.example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(mockedSettingsSave).toHaveBeenCalled());
    await waitFor(() =>
      expect(mockedPdmHealth.mock.calls.length).toBeGreaterThan(callsBeforeSwitch),
    );
    await act(async () => {
      staleSwitchHealth.resolve({ status: "ok", service: "parametron-pdm", version: "0.2.0" });
    });
    expect(screen.queryByText(/Version mismatch:/)).not.toBeInTheDocument();
    second.unmount();
  });

});
