import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/browse", () => ({
  browseProjects: vi.fn(),
  browseRepositories: vi.fn(),
}));

vi.mock("../../lib/cad", () => ({
  cadConfigGet: vi.fn(),
  cadConfigSave: vi.fn(),
  cadOpenWorkspaceFile: vi.fn(),
}));

vi.mock("../../lib/workspace", () => ({
  workspaceAppend: vi.fn(),
  workspaceCheckin: vi.fn(),
  workspaceCheckout: vi.fn(),
  workspaceCleanupMetadata: vi.fn(),
  workspaceHeartbeat: vi.fn(),
  workspaceLoad: vi.fn(),
  workspaceReleaseLocks: vi.fn(),
  workspaceTransferLock: vi.fn(),
}));

import { browseProjects, browseRepositories, type BrowseProject, type BrowseRepository } from "../../lib/browse";
import { cadConfigGet, cadConfigSave, cadOpenWorkspaceFile } from "../../lib/cad";
import {
  workspaceAppend,
  workspaceCheckin,
  workspaceCheckout,
  workspaceCleanupMetadata,
  workspaceHeartbeat,
  workspaceLoad,
  workspaceReleaseLocks,
  workspaceTransferLock,
  type WorkspaceMetadataIpc,
} from "../../lib/workspace";
import { WorkspacePanel } from "./WorkspacePanel";

const connection = { baseUrl: "https://pdm.example.test", allowInsecureHttp: false };
const root = "/tmp/studio-workspace";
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

const metadata: WorkspaceMetadataIpc = {
  version: 1,
  projectId: 1,
  repoId: 7,
  projectSlug: "alpha",
  repoSlug: "part",
  branch: "main",
  baseCommitSha: "base-commit-1",
  lockScope: "dependencies",
  lockGroupId: "group-1",
  partial: false,
  lockExpiresAt: "2099-01-01T00:00:00Z",
  conflicts: [],
  excludedPaths: ["library/bolt.FCStd"],
  files: [
    {
      path: "parts/a.FCStd",
      sha256: "a".repeat(64),
      sizeBytes: 8,
      baseCommitSha: "base-commit-1",
      locked: true,
      writable: true,
      lockId: 1,
      lockGroupId: "group-1",
    },
    {
      path: "library/bolt.FCStd",
      sha256: "b".repeat(64),
      sizeBytes: 4,
      baseCommitSha: "base-commit-1",
      locked: false,
      writable: false,
      lockGroupId: "",
    },
  ],
  hasPendingCheckin: false,
};

describe("WorkspacePanel checkout, check-in, and lock workflows", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    vi.mocked(cadConfigGet).mockResolvedValue({ version: 1, applications: [] });
    vi.mocked(cadConfigSave).mockResolvedValue({
      version: 1,
      applications: [
        {
          id: "freecad",
          name: "FreeCAD",
          extensions: ["fcstd"],
          platforms: { linux: { command: "/usr/bin/freecad", args: ["{file}"] } },
        },
      ],
    });
    vi.mocked(cadOpenWorkspaceFile).mockResolvedValue({
      applicationId: "freecad",
      applicationName: "FreeCAD",
      filePath: "parts/a.FCStd",
      program: "/usr/bin/freecad",
      args: ["/tmp/workspace/files/parts/a.FCStd"],
      pid: 4242,
    });
    vi.mocked(browseProjects).mockResolvedValue({ projects });
    vi.mocked(browseRepositories).mockResolvedValue({ repositories });
    vi.mocked(workspaceLoad).mockResolvedValue({
      exists: true,
      metadata,
      changes: [],
      lockState: {
        hasLockGroup: true,
        lockGroupId: "group-1",
        expiresAt: "2099-01-01T00:00:00Z",
        expired: false,
      },
    });
    vi.mocked(workspaceCheckout).mockResolvedValue({
      metadata,
      files: [
        {
          path: "parts/a.FCStd",
          sha256: "a".repeat(64),
          sizeBytes: 8,
          locked: true,
          writable: true,
          lockId: 1,
          status: "materialized",
          cacheHit: false,
          repairedCorrupt: false,
          bytesDownloaded: 8,
        },
      ],
      localConflicts: [],
    });
    vi.mocked(workspaceAppend).mockResolvedValue({
      metadata: { ...metadata, partial: true },
      files: [],
      localConflicts: [],
    });
    vi.mocked(workspaceCheckin).mockResolvedValue({
      metadata: { ...metadata, baseCommitSha: "commit-2", hasPendingCheckin: false },
      result: {
        repoId: 7,
        branch: "main",
        baseCommitSha: "base-commit-1",
        commitSha: "commit-2",
        requestHash: "hash",
        idempotencyKey: "studio-key",
        changedPaths: ["parts/a.FCStd"],
      },
      uploadedObjects: 1,
      skippedPresentObjects: 0,
    });
    vi.mocked(workspaceHeartbeat).mockResolvedValue({
      metadata: { ...metadata, lockExpiresAt: "2099-02-01T00:00:00Z" },
      result: {
        repoId: 7,
        lockGroupId: "group-1",
        extendedPaths: ["parts/a.FCStd"],
        expiresAt: "2099-02-01T00:00:00Z",
      },
    });
    vi.mocked(workspaceTransferLock).mockResolvedValue({
      metadata,
      lock: {
        id: 1,
        repoId: 7,
        ownerId: 2,
        lockGroupId: "group-1",
        scope: "dependencies",
        path: "parts/a.FCStd",
        expiresAt: "2099-01-01T00:00:00Z",
        createdAt: "now",
      },
    });
    vi.mocked(workspaceReleaseLocks).mockResolvedValue({
      metadata: { ...metadata, lockGroupId: "", lockExpiresAt: undefined, files: metadata.files.map((file) => ({ ...file, locked: false, writable: false, lockId: undefined, lockGroupId: "" })) },
      result: {
        repoId: 7,
        lockGroupId: "group-1",
        releasedPaths: ["parts/a.FCStd"],
      },
    });
    vi.mocked(workspaceCleanupMetadata).mockResolvedValue({ removed: true });
  });

  it("checks out repository paths with the selected scope", async () => {
    render(<WorkspacePanel connection={connection} authenticated />);
    await screen.findByRole("option", { name: "part" });
    fireEvent.change(screen.getByLabelText("Workspace folder"), { target: { value: root } });
    fireEvent.change(screen.getByLabelText("Checkout paths"), {
      target: { value: "parts/a.FCStd, assemblies/top.FCStd" },
    });
    fireEvent.change(screen.getByLabelText("Lock scope"), { target: { value: "dependencies" } });
    fireEvent.click(screen.getByLabelText(/Partial read-only checkout/));
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    await waitFor(() => {
      expect(workspaceCheckout).toHaveBeenCalledWith({
        connection,
        workspaceRoot: root,
        repoId: 7,
        projectSlug: "alpha",
        repoSlug: "part",
        scope: "dependencies",
        branch: "main",
        paths: ["parts/a.FCStd", "assemblies/top.FCStd"],
        partial: true,
      });
    });
    expect(await screen.findByText("Workspace state")).toBeInTheDocument();
    expect(screen.getByText(/Checked out 1 file/)).toBeInTheDocument();
    expect(screen.getByText("parts/a.FCStd")).toBeInTheDocument();
    expect(screen.getAllByText("library/bolt.FCStd").length).toBeGreaterThan(0);
    expect(screen.getByText("read-only")).toBeInTheDocument();
  });

  it("uses the default workspace folder provided by settings", () => {
    render(
      <WorkspacePanel
        connection={connection}
        authenticated
        defaultWorkspaceFolder="/tmp/parametron-settings-folder"
      />,
    );
    expect(screen.getByLabelText("Workspace folder")).toHaveValue(
      "/tmp/parametron-settings-folder",
    );
    expect(window.localStorage.getItem("parametron-studio:workspace-root")).toBeNull();
  });

  it("supports append, check-in, heartbeat, transfer, release, and metadata cleanup", async () => {
    vi.mocked(workspaceLoad).mockResolvedValue({
      exists: true,
      metadata,
      changes: [
        {
          action: "modify",
          path: "parts/a.FCStd",
          sha256: "c".repeat(64),
          sizeBytes: 12,
          writable: true,
        },
      ],
      lockState: {
        hasLockGroup: true,
        lockGroupId: "group-1",
        expiresAt: "2099-01-01T00:00:00Z",
        expired: false,
      },
    });
    render(<WorkspacePanel connection={connection} authenticated />);
    await screen.findByRole("option", { name: "part" });
    fireEvent.change(screen.getByLabelText("Workspace folder"), { target: { value: root } });
    fireEvent.click(screen.getByRole("button", { name: "Load workspace" }));
    expect(await screen.findByText("Local changes")).toBeInTheDocument();
    expect(screen.getByText("modify")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Append paths"), { target: { value: "parts/new.FCStd" } });
    fireEvent.click(screen.getByLabelText("Partial append"));
    fireEvent.click(screen.getByRole("button", { name: "Append locks" }));
    await waitFor(() => {
      expect(workspaceAppend).toHaveBeenCalledWith({
        connection,
        workspaceRoot: root,
        paths: ["parts/new.FCStd"],
        partial: true,
      });
    });

    fireEvent.change(screen.getByLabelText("Idempotency key"), { target: { value: "retry-key" } });
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    expect(await screen.findByText(/Checked in commit commit-2/)).toBeInTheDocument();
    expect(workspaceCheckin).toHaveBeenCalledWith({
      connection,
      workspaceRoot: root,
      idempotencyKey: "retry-key",
    });

    fireEvent.click(screen.getByRole("button", { name: "Heartbeat locks" }));
    expect(await screen.findByText(/Lock lease extended to 2099-02-01/)).toBeInTheDocument();
    expect(workspaceHeartbeat).toHaveBeenCalledWith({ connection, workspaceRoot: root });

    fireEvent.change(screen.getByLabelText("Transfer lock id"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Transfer target username"), { target: { value: "bob" } });
    fireEvent.click(screen.getByRole("button", { name: "Transfer lock" }));
    expect(await screen.findByText(/Transferred lock 1/)).toBeInTheDocument();
    expect(workspaceTransferLock).toHaveBeenCalledWith({
      connection,
      workspaceRoot: root,
      lockId: 1,
      username: "bob",
    });

    fireEvent.click(screen.getByRole("button", { name: "Release locks" }));
    expect(await screen.findByText(/Released 1 lock/)).toBeInTheDocument();
    expect(workspaceReleaseLocks).toHaveBeenCalledWith({ connection, workspaceRoot: root });

    vi.mocked(workspaceLoad).mockResolvedValue({ exists: false, changes: [] });
    fireEvent.click(screen.getByRole("button", { name: "Clean up metadata" }));
    expect(await screen.findByText(/Workspace metadata removed/)).toBeInTheDocument();
    expect(workspaceCleanupMetadata).toHaveBeenCalledWith({ workspaceRoot: root });
  });

  it("maps stale-base, lock-conflict, read-only, and expired-lock errors deterministically", async () => {
    vi.mocked(workspaceLoad).mockResolvedValue({
      exists: true,
      metadata,
      changes: [],
    });
    render(<WorkspacePanel connection={connection} authenticated />);
    await screen.findByRole("option", { name: "part" });
    fireEvent.change(screen.getByLabelText("Workspace folder"), { target: { value: root } });
    fireEvent.click(screen.getByRole("button", { name: "Load workspace" }));
    await screen.findByText("Workspace state");

    vi.mocked(workspaceCheckin).mockRejectedValueOnce({
      code: "stale_base",
      message: "base commit is stale",
    });
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    let alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("stale_base");
    expect(alert).toHaveTextContent(/branch head moved/);

    vi.mocked(workspaceCheckin).mockRejectedValueOnce({
      code: "read_only_path",
      message: "read only",
    });
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("read_only_path");
    expect(alert).toHaveTextContent(/read-only/);

    vi.mocked(workspaceCheckout).mockRejectedValueOnce({
      code: "lock_conflict",
      message: "path is locked",
    });
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("lock_conflict");
    expect(alert).toHaveTextContent(/locked by another session/);

    vi.mocked(workspaceCheckin).mockRejectedValueOnce({
      code: "lock_expired",
      message: "expired",
    });
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("lock_expired");
    expect(alert).toHaveTextContent(/lock lease expired/);
    expect(workspaceCheckin).toHaveBeenCalled();
  });

  it("opens checked-out workspace files in CAD and manages CAD launch settings", async () => {
    vi.mocked(workspaceLoad).mockResolvedValue({
      exists: true,
      metadata,
      changes: [],
    });
    render(<WorkspacePanel connection={connection} authenticated />);
    await screen.findByRole("option", { name: "part" });
    fireEvent.change(screen.getByLabelText("Workspace folder"), { target: { value: root } });
    fireEvent.click(screen.getByRole("button", { name: "Load workspace" }));
    await screen.findByText("Workspace state");

    const openButtons = await screen.findAllByRole("button", { name: "Open in CAD" });
    fireEvent.click(openButtons[0]);
    await waitFor(() => {
      expect(cadOpenWorkspaceFile).toHaveBeenCalledWith({
        workspaceRoot: root,
        path: "parts/a.FCStd",
      });
    });
    expect(await screen.findByText(/Opened parts\/a.FCStd in FreeCAD \(pid 4242\)/)).toBeInTheDocument();

    vi.mocked(cadOpenWorkspaceFile).mockRejectedValueOnce({
      code: "workspace_file_not_checked_out",
      message: "missing",
    });
    fireEvent.click(openButtons[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent("workspace_file_not_checked_out");
    expect(screen.getByRole("alert")).toHaveTextContent("not checked out locally");

    fireEvent.click(screen.getByRole("button", { name: "CAD settings" }));
    await waitFor(() => expect(cadConfigGet).toHaveBeenCalled());
    const editor = await screen.findByLabelText("CAD launch config JSON");
    await waitFor(() => expect(editor).toHaveValue(JSON.stringify({ version: 1, applications: [] }, null, 2)));
    const config = {
      version: 1,
      applications: [
        {
          id: "freecad",
          name: "FreeCAD",
          extensions: ["fcstd"],
          platforms: { linux: { command: "/usr/bin/freecad", args: ["{file}"] } },
        },
      ],
    };
    fireEvent.change(editor, { target: { value: JSON.stringify(config) } });
    fireEvent.click(screen.getByRole("button", { name: "Save CAD settings" }));
    await waitFor(() => {
      expect(cadConfigSave).toHaveBeenCalledWith({ config });
    });
    expect(await screen.findByText("CAD launch configuration saved.")).toBeInTheDocument();
  });

  it("uses the repository scope for checkout without asking for project or repository", async () => {
    render(
      <WorkspacePanel
        connection={connection}
        authenticated
        repositoryScope={{ projectSlug: "alpha", repository: repositories[0] }}
      />,
    );
    expect(screen.queryByLabelText("Workspace project")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Workspace repository")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Checkout paths"), {
      target: { value: "parts/a.FCStd" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    await waitFor(() => {
      expect(workspaceCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          repoId: 7,
          projectSlug: "alpha",
          repoSlug: "part",
          branch: "main",
          paths: ["parts/a.FCStd"],
        }),
      );
    });
  });

  it("hides files and operations and disables checkout when the loaded folder belongs to another repository", async () => {
    vi.mocked(workspaceLoad).mockResolvedValueOnce({
      exists: true,
      metadata: { ...metadata, repoId: 99, projectSlug: "beta", repoSlug: "other" },
      changes: [],
      lockState: {
        hasLockGroup: true,
        lockGroupId: "group-1",
        expiresAt: "2099-01-01T00:00:00Z",
        expired: false,
      },
    });
    render(
      <WorkspacePanel
        connection={connection}
        authenticated
        repositoryScope={{ projectSlug: "alpha", repository: repositories[0] }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Load workspace" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This folder belongs to beta/other",
    );
    expect(screen.getByRole("button", { name: "Checkout" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Check in" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Append locks" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Heartbeat locks" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Release locks" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Transfer lock" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clean up metadata" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open in CAD" })).not.toBeInTheDocument();
    expect(screen.queryByText("Workspace state")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Workspace folder")).toBeInTheDocument();

    vi.mocked(workspaceLoad).mockResolvedValueOnce({
      exists: true,
      metadata,
      changes: [],
      lockState: {
        hasLockGroup: true,
        lockGroupId: "group-1",
        expiresAt: "2099-01-01T00:00:00Z",
        expired: false,
      },
    });
    fireEvent.change(screen.getByLabelText("Workspace folder"), {
      target: { value: "/tmp/other-workspace" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Load workspace" }));
    expect(await screen.findByText("Workspace state")).toBeInTheDocument();
    expect(screen.queryByText(/This folder belongs to/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Checkout" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Check in" })).toBeInTheDocument();
  });

  it("clears the loaded snapshot when the workspace folder field changes", async () => {
    vi.mocked(workspaceLoad).mockResolvedValueOnce({
      exists: true,
      metadata,
      changes: [],
      lockState: {
        hasLockGroup: true,
        lockGroupId: "group-1",
        expiresAt: "2099-01-01T00:00:00Z",
        expired: false,
      },
    });
    render(
      <WorkspacePanel
        connection={connection}
        authenticated
        repositoryScope={{ projectSlug: "alpha", repository: repositories[0] }}
      />,
    );
    fireEvent.change(screen.getByLabelText("Workspace folder"), {
      target: { value: "/tmp/workspace-a" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Load workspace" }));
    expect(await screen.findByText("Workspace state")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check in" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Workspace folder"), {
      target: { value: "/tmp/workspace-b" },
    });
    expect(screen.queryByText("Workspace state")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check in" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open in CAD" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Workspace folder")).toHaveValue("/tmp/workspace-b");
  });

  it("ignores a late load response from an older workspace folder", async () => {
    let resolveLoad: (value: Awaited<ReturnType<typeof workspaceLoad>>) => void = () => undefined;
    const pending = new Promise<Awaited<ReturnType<typeof workspaceLoad>>>((resolve) => {
      resolveLoad = resolve;
    });
    vi.mocked(workspaceLoad).mockReturnValueOnce(pending);
    render(
      <WorkspacePanel
        connection={connection}
        authenticated
        repositoryScope={{ projectSlug: "alpha", repository: repositories[0] }}
      />,
    );
    fireEvent.change(screen.getByLabelText("Workspace folder"), {
      target: { value: "/tmp/workspace-a" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Load workspace" }));
    fireEvent.change(screen.getByLabelText("Workspace folder"), {
      target: { value: "/tmp/workspace-b" },
    });
    await act(async () => {
      resolveLoad({
        exists: true,
        metadata,
        changes: [],
        lockState: {
          hasLockGroup: true,
          lockGroupId: "group-1",
          expiresAt: "2099-01-01T00:00:00Z",
          expired: false,
        },
      });
      await Promise.resolve();
    });
    expect(screen.queryByText("Workspace state")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check in" })).not.toBeInTheDocument();
  });

  it("uses the loaded workspace folder path for all workspace operations", async () => {
    vi.mocked(workspaceLoad).mockResolvedValue({
      exists: true,
      metadata,
      changes: [],
      lockState: {
        hasLockGroup: true,
        lockGroupId: "group-1",
        expiresAt: "2099-01-01T00:00:00Z",
        expired: false,
      },
    });
    render(
      <WorkspacePanel
        connection={connection}
        authenticated
        repositoryScope={{ projectSlug: "alpha", repository: repositories[0] }}
      />,
    );
    fireEvent.change(screen.getByLabelText("Workspace folder"), {
      target: { value: "/tmp/loaded-a" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Load workspace" }));
    await screen.findByText("Workspace state");

    fireEvent.change(screen.getByLabelText("Append paths"), {
      target: { value: "parts/new.FCStd" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Append locks" }));
    await waitFor(() => {
      expect(workspaceAppend).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceRoot: "/tmp/loaded-a" }),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    await waitFor(() => {
      expect(workspaceCheckin).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceRoot: "/tmp/loaded-a" }),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Heartbeat locks" }));
    await waitFor(() => {
      expect(workspaceHeartbeat).toHaveBeenCalledWith({
        connection,
        workspaceRoot: "/tmp/loaded-a",
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Release locks" }));
    await waitFor(() => {
      expect(workspaceReleaseLocks).toHaveBeenCalledWith({
        connection,
        workspaceRoot: "/tmp/loaded-a",
      });
    });

    fireEvent.change(screen.getByLabelText("Transfer lock id"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Transfer target username"), {
      target: { value: "bob" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Transfer lock" }));
    await waitFor(() => {
      expect(workspaceTransferLock).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceRoot: "/tmp/loaded-a" }),
      );
    });

    fireEvent.click(screen.getAllByRole("button", { name: "Open in CAD" })[0]);
    await waitFor(() => {
      expect(cadOpenWorkspaceFile).toHaveBeenCalledWith({
        workspaceRoot: "/tmp/loaded-a",
        path: "parts/a.FCStd",
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Clean up metadata" }));
    await waitFor(() => {
      expect(workspaceCleanupMetadata).toHaveBeenCalledWith({
        workspaceRoot: "/tmp/loaded-a",
      });
    });
  });

  it("shows a sign-in prompt when unauthenticated", () => {
    render(<WorkspacePanel connection={connection} authenticated={false} />);
    expect(screen.getByText("Sign in to manage PDM workspaces")).toBeInTheDocument();
    expect(browseProjects).not.toHaveBeenCalled();
  });
});
