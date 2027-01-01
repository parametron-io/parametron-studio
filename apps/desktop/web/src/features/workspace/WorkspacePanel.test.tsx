import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/browse", () => ({
  browseBranches: vi.fn(),
  browseProjects: vi.fn(),
  browseRepositories: vi.fn(),
}));

vi.mock("../../lib/cad", () => ({
  cadConfigGet: vi.fn(),
  cadConfigSave: vi.fn(),
  cadOpenWorkspaceFile: vi.fn(),
}));

vi.mock("../../lib/workspace", () => ({
  workspaceCheckoutRepository: vi.fn(),
  workspaceCheckin: vi.fn(),
  workspaceHeartbeat: vi.fn(),
  workspaceLocks: vi.fn(),
  workspaceLoad: vi.fn(),
  workspaceReleaseLocks: vi.fn(),
}));

import { browseBranches, type BrowseProject, type BrowseRepository } from "../../lib/browse";
import { cadConfigGet, cadOpenWorkspaceFile } from "../../lib/cad";
import {
  workspaceCheckin,
  workspaceCheckoutRepository,
  workspaceHeartbeat,
  workspaceLocks,
  workspaceLoad,
  workspaceReleaseLocks,
  type WorkspaceCheckoutResponse,
  type WorkspaceLoadResponse,
  type WorkspaceMetadataIpc,
} from "../../lib/workspace";
import { resetStudioState, studioState } from "../../lib/studioState";
import { WorkspacePanel } from "./WorkspacePanel";

const mockedBrowseBranches = vi.mocked(browseBranches);
const mockedCadConfigGet = vi.mocked(cadConfigGet);
const mockedCadOpen = vi.mocked(cadOpenWorkspaceFile);
const mockedCheckout = vi.mocked(workspaceCheckoutRepository);
const mockedCheckin = vi.mocked(workspaceCheckin);
const mockedHeartbeat = vi.mocked(workspaceHeartbeat);
const mockedLocks = vi.mocked(workspaceLocks);
const mockedLoad = vi.mocked(workspaceLoad);
const mockedRelease = vi.mocked(workspaceReleaseLocks);

const connection = { baseUrl: "https://pdm.example.test", allowInsecureHttp: false };
const folder = "/tmp/studio-workspace";
const workspacePath = `${folder}/alpha/part`;
const project: BrowseProject = {
  id: 1,
  slug: "alpha",
  name: "Alpha",
  description: "",
  ownerId: 1,
  visibility: "private",
  degradedPolicy: false,
  createdAt: "now",
};
const repository: BrowseRepository = {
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
};
const repositoryScope = { projectSlug: "alpha", repository, project };

const metadata: WorkspaceMetadataIpc = {
  version: 1,
  projectId: 1,
  repoId: 7,
  projectSlug: "alpha",
  repoSlug: "part",
  branch: "main",
  baseCommitSha: "base-commit-1",
  lockScope: "repo",
  lockLost: false,
  lockGroupId: "group-1",
  partial: false,
  lockExpiresAt: "2099-01-01T00:00:00Z",
  conflicts: [],
  excludedPaths: [],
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

const readonlyMetadata: WorkspaceMetadataIpc = {
  ...metadata,
  lockGroupId: "",
  lockExpiresAt: undefined,
  files: metadata.files.map((file) => ({ ...file, locked: false, writable: false, lockId: undefined, lockGroupId: "" })),
};

const loadedResponse: WorkspaceLoadResponse = {
  exists: true,
  metadata,
  changes: [],
  lockState: {
    hasLockGroup: true,
    lockGroupId: "group-1",
    expiresAt: "2099-01-01T00:00:00Z",
    expired: false,
  },
};

function checkoutResponse(branch = "main"): WorkspaceCheckoutResponse {
  return {
    metadata: { ...metadata, branch },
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
    keptFiles: [],
    workspacePath,
  };
}

function renderPanel(overrides: Partial<Parameters<typeof WorkspacePanel>[0]> = {}) {
  return render(
    <WorkspacePanel
      connection={connection}
      authenticated
      online
      currentUsername="alice"
      repositoryScope={repositoryScope}
      defaultWorkspaceFolder={folder}
      {...overrides}
    />,
  );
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

describe("WorkspacePanel repository checkout and locks", () => {
  beforeEach(() => {
    resetStudioState();
    vi.clearAllMocks();
    mockedBrowseBranches.mockResolvedValue({
      repoId: 7,
      branches: [
        { name: "main", headCommitSha: "abc", default: true },
        { name: "feature-x", headCommitSha: "def", default: false },
      ],
    });
    mockedLocks.mockResolvedValue({ locks: [] });
    mockedLoad.mockResolvedValue({ exists: false, changes: [] });
    mockedCheckout.mockResolvedValue(checkoutResponse());
    mockedCheckin.mockResolvedValue({
      metadata: readonlyMetadata,
      result: {
        repoId: 7,
        branch: "main",
        baseCommitSha: "base-commit-1",
        commitSha: "commit-2",
        requestHash: "hash",
        idempotencyKey: "key",
        changedPaths: ["parts/a.FCStd"],
      },
      uploadedObjects: 1,
      skippedPresentObjects: 0,
    });
    mockedHeartbeat.mockResolvedValue({
      metadata: { ...metadata, lockExpiresAt: "2099-02-01T00:00:00Z" },
      result: {
        repoId: 7,
        lockGroupId: "group-1",
        extendedPaths: ["*"],
        expiresAt: "2099-02-01T00:00:00Z",
      },
    });
    mockedRelease.mockResolvedValue({
      metadata: readonlyMetadata,
      result: { repoId: 7, lockGroupId: "group-1", releasedPaths: ["*"] },
    });
    mockedCadConfigGet.mockResolvedValue({ version: 1, applications: [] });
    mockedCadOpen.mockResolvedValue({
      applicationId: "freecad",
      applicationName: "FreeCAD",
      filePath: "parts/a.FCStd",
      program: "/usr/bin/freecad",
      args: [`${workspacePath}/parts/a.FCStd`],
      pid: 4242,
    });
  });

  it("offers only branch selection, checks out an existing branch, adds Working on, and shows writable files", async () => {
    let exists = false;
    mockedLoad.mockImplementation(async () => (exists ? loadedResponse : { exists: false, changes: [] }));
    mockedCheckout.mockImplementation(async (request) => {
      exists = true;
      return checkoutResponse(request.branch);
    });
    renderPanel();
    expect(await screen.findByRole("button", { name: "Check out" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Check out" }));
    const dialog = await screen.findByRole("dialog", { name: "Check out repository" });
    expect(within(dialog).queryByText(/Lock scope/i)).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/Checkout paths/i)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/dependencies/i)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Partial/i)).not.toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByLabelText("Branch")).toHaveValue("main"));
    fireEvent.change(within(dialog).getByLabelText("Branch"), { target: { value: "feature-x" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Check out" }));

    await waitFor(() => {
      expect(mockedCheckout).toHaveBeenCalledWith({
        connection,
        workspaceFolder: folder,
        projectSlug: "alpha",
        repoSlug: "part",
        repoId: 7,
        branch: "feature-x",
        createBranch: false,
      });
    });
    expect((await screen.findAllByText(/alpha\/part/)).length).toBeGreaterThan(0);
    expect(await screen.findByText(workspacePath)).toBeInTheDocument();
    const workingOn = screen.getByRole("list", { name: "Working on" });
    expect(within(workingOn).getByText("alpha/part")).toBeInTheDocument();
    expect(within(workingOn).getByText("feature-x")).toBeInTheDocument();
    expect(within(workingOn).getByText(workspacePath)).toBeInTheDocument();
    expect(screen.getByText("writable")).toBeInTheDocument();
    const stored = studioState().workingOn;
    expect(stored).toHaveLength(1);
    expect(stored[0].workspacePath).toBe(workspacePath);
    expect(JSON.stringify(stored)).not.toContain("token");
  });

  it("checks out a new branch atomically and sends one request for double click/Enter", async () => {
    const pending = deferred<WorkspaceCheckoutResponse>();
    mockedCheckout.mockReturnValueOnce(pending.promise);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Check out" }));
    const dialog = await screen.findByRole("dialog", { name: "Check out repository" });
    fireEvent.click(within(dialog).getByLabelText("New branch"));
    const input = within(dialog).getByLabelText("New branch name");
    fireEvent.change(input, { target: { value: "feature/new-work" } });
    const submit = within(dialog).getByRole("button", { name: "Check out" });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(mockedCheckout).toHaveBeenCalledTimes(1);
    pending.resolve(checkoutResponse("feature/new-work"));
    await waitFor(() => expect(mockedCheckout).toHaveBeenCalledTimes(1));
    await waitFor(() => {
      expect(mockedCheckout).toHaveBeenCalledWith(
        expect.objectContaining({ branch: "feature/new-work", createBranch: true }),
      );
    });
    expect(screen.queryByRole("dialog", { name: "Check out repository" })).not.toBeInTheDocument();
  });

  it("shows another holder with expiry and prevents double checkout", async () => {
    mockedLocks.mockResolvedValue({
      locks: [
        {
          id: 4,
          lockGroupId: "group-deniz",
          scope: "repo",
          holder: { id: 2, username: "Deniz" },
          createdAt: "2026-01-01T00:00:00Z",
          expiresAt: "2099-03-04T05:06:07Z",
        },
      ],
    });
    renderPanel({ currentUsername: "alice" });
    expect((await screen.findAllByText("Deniz has it")).length).toBeGreaterThan(0);
    expect(screen.getByText(/2099-03-04T05:06:07Z/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check out" })).toBeDisabled();
    expect(mockedCheckout).not.toHaveBeenCalled();
  });

  it("shows read-only state after check-in and release and removes the Working on entry", async () => {
    let current: WorkspaceLoadResponse = loadedResponse;
    mockedLoad.mockImplementation(async () => current);
    resetStudioState({
      workingOn: [
        {
          connectionKey: `${connection.baseUrl}|alice`,
          projectSlug: "alpha",
          repoSlug: "part",
          repoId: 7,
          branch: "main",
          workspacePath,
          checkedOutAt: "now",
        },
      ],
    });
    renderPanel();
    expect(await screen.findByText("Checked out repository")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Working on" })).toBeInTheDocument();
    expect(screen.getByText("writable")).toBeInTheDocument();
    expect(screen.getByText("read-only")).toBeInTheDocument();

    mockedCheckin.mockImplementation(async () => {
      current = { ...loadedResponse, metadata: readonlyMetadata, lockState: { hasLockGroup: false, lockGroupId: "", expiresAt: undefined, expired: false } };
      return {
        metadata: readonlyMetadata,
        result: {
          repoId: 7,
          branch: "main",
          baseCommitSha: "base-commit-1",
          commitSha: "commit-2",
          requestHash: "hash",
          idempotencyKey: "key",
          changedPaths: ["parts/a.FCStd"],
        },
        uploadedObjects: 1,
        skippedPresentObjects: 0,
      };
    });
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    const dialog = await screen.findByRole("dialog", { name: "Check in changes" });
    expect(within(dialog).getByLabelText("Message (optional)")).toHaveValue("");
    fireEvent.click(within(dialog).getByRole("button", { name: "Check in" }));
    await waitFor(() => expect(mockedCheckin).toHaveBeenCalled());
    expect(await screen.findByText("No repositories checked out yet.")).toBeInTheDocument();
    expect(screen.queryByText("writable")).not.toBeInTheDocument();
    expect(screen.getAllByText("read-only").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("button", { name: "Check in" })).toBeDisabled();
  });

  it("names a file that is too large and keeps the check-in for the next try", async () => {
    const small = loadedResponse.changes ?? [];
    const big = { ...small[0], path: "parts/big.FCStd" };
    let current: WorkspaceLoadResponse = {
      ...loadedResponse,
      changes: [...small, big],
    };
    mockedLoad.mockImplementation(async () => current);
    mockedCheckin.mockRejectedValueOnce({
      code: "file_too_large",
      message: "raw",
      details: {
        path: big.path,
        size_bytes: 612 * 1024 ** 2,
        limit_bytes: 500 * 1024 ** 2,
      },
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Check in" }));
    const dialog = await screen.findByRole("dialog", { name: "Check in changes" });
    const message = within(dialog).getByLabelText("Message (optional)");
    fireEvent.change(message, { target: { value: "New parts" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Check in" }));
    expect(
      await within(dialog).findByText(
        "parts/big.FCStd is too large: 612 MB. This repository takes files up to 500 MB. Nothing was checked in.",
      ),
    ).toBeVisible();
    expect(within(dialog).getByText("This file is too large")).toBeVisible();
    expect(within(dialog).queryByText("file_too_large")).not.toBeInTheDocument();
    expect(message).toHaveValue("New parts");
    expect(within(dialog).getByText(big.path)).toBeVisible();

    // The person takes the file out of the folder.
    current = loadedResponse;
    await waitFor(() => expect(within(dialog).queryByText(big.path)).not.toBeInTheDocument(), {
      timeout: 3000,
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Check in" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(mockedCheckin).toHaveBeenCalledTimes(2);
    expect(mockedCheckin.mock.calls[1][0]).toEqual(mockedCheckin.mock.calls[0][0]);
  });

  it.each(["Check in", "Release"])("can check out again after: %s", async (action) => {
    const onBranch = (from: WorkspaceMetadataIpc) => ({ ...from, branch: "feature-x" });
    let current: WorkspaceLoadResponse = { ...loadedResponse, metadata: onBranch(metadata) };
    mockedLoad.mockImplementation(async () => current);
    const giveBackLock = async <T extends { metadata: WorkspaceMetadataIpc }>(answer: T): Promise<T> => {
      current = { ...loadedResponse, metadata: onBranch(readonlyMetadata), lockState: undefined };
      return { ...answer, metadata: onBranch(readonlyMetadata) };
    };
    const sentence = "The files are read-only now. Check out starts the next change.";
    const checkin = await workspaceCheckin({ connection, workspaceRoot: workspacePath });
    const release = await workspaceReleaseLocks({ connection, workspaceRoot: workspacePath });
    mockedCheckin.mockImplementation(() => giveBackLock(checkin));
    mockedRelease.mockImplementation(() => giveBackLock(release));
    renderPanel();

    // With a lock.
    expect(await screen.findByRole("button", { name: "Checked out" })).toBeDisabled();
    expect(screen.queryByText(sentence)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clean up metadata" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: action }));
    if (action === "Check in") {
      const checkinDialog = await screen.findByRole("dialog", { name: "Check in changes" });
      fireEvent.click(within(checkinDialog).getByRole("button", { name: "Check in" }));
    }

    // Without one.
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Check out" })).toBeEnabled());
    expect(screen.queryByRole("button", { name: "Clean up metadata" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Check out" }));
    const dialog = await screen.findByRole("dialog", { name: "Check out repository" });
    await waitFor(() => expect(within(dialog).getByLabelText("Branch")).toBeEnabled());
    expect(within(dialog).getByLabelText("Branch")).toHaveValue("feature-x");

    // The checkout works in the folder: do not look at the files meanwhile.
    await act(async () => undefined);
    mockedLoad.mockClear();
    fireEvent.focus(window);
    expect(mockedLoad).not.toHaveBeenCalled();

    const location = `${folder}/Kept files/alpha/part/2026-12-31 14-05-09/parts/a.FCStd`;
    mockedCheckout.mockImplementation(async (request) => {
      current = { ...loadedResponse, metadata: onBranch(metadata) };
      return { ...checkoutResponse(request.branch), keptFiles: [{ path: "parts/a.FCStd", location }] };
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Check out" }));
    expect(await screen.findByText(location)).toBeInTheDocument();
    expect(mockedCheckout).toHaveBeenCalledWith(expect.objectContaining({ branch: "feature-x", createBranch: false }));
    expect(screen.getByText(/The files of this computer were kept here/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Checked out" })).toBeDisabled();
    expect(screen.queryByText(sentence)).not.toBeInTheDocument();
  });

  describe("when the lock is gone on the server", () => {
    const message =
      "Your lock is gone: it ran out or was removed. Your changes are still here. Check out to go on.";
    const lostMetadata = { ...readonlyMetadata, lockLost: true };
    const lockLost = { code: "lock_lost", message };
    let current: WorkspaceLoadResponse;

    /** What the core does before it answers: the record has no lock any more. */
    const loseLock = () => {
      current = {
        exists: true,
        metadata: lostMetadata,
        changes: [{ action: "modify", path: "parts/a.FCStd", sha256: "c".repeat(64), sizeBytes: 10, writable: false }],
      };
    };

    beforeEach(() => {
      current = loadedResponse;
      mockedLoad.mockImplementation(async () => current);
      resetStudioState({
        workingOn: [
          {
            connectionKey: `${connection.baseUrl}|alice`,
            projectSlug: "alpha",
            repoSlug: "part",
            repoId: 7,
            branch: "main",
            workspacePath,
            checkedOutAt: "now",
          },
        ],
      });
      const rejected = async () => {
        loseLock();
        throw lockLost;
      };
      mockedCheckin.mockImplementation(rejected);
      mockedHeartbeat.mockImplementation(rejected);
      mockedRelease.mockImplementation(async () => {
        loseLock();
        return { metadata: lostMetadata, result: { repoId: 7, lockGroupId: "group-1", releasedPaths: [] } };
      });
    });

    const expectLost = () => {
      expect(screen.getByText(message)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Check out" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Release" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Check in" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Heartbeat locks" })).toBeDisabled();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.queryByText(/The files are read-only now/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Released/)).not.toBeInTheDocument();
      expect(within(screen.getByRole("list", { name: "Local changes" })).getByText("modify")).toBeInTheDocument();
      expect(studioState().workingOn).toEqual([]);
    };

    it.each(["Heartbeat locks", "Release", "Check in"])("says so and lets the person go on after: %s", async (action) => {
      renderPanel();
      fireEvent.click(await screen.findByRole("button", { name: action }));
      if (action === "Check in") {
        const dialog = await screen.findByRole("dialog", { name: "Check in changes" });
        fireEvent.click(within(dialog).getByRole("button", { name: "Check in" }));
      }
      expect(await screen.findByRole("list", { name: "Local changes" })).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole("button", { name: "Check out" })).toBeEnabled());
      expectLost();
    });

    it("is noticed in the background, and is still shown after a restart", async () => {
      vi.useFakeTimers();
      try {
        const rendered = renderPanel();
        await act(async () => vi.advanceTimersByTimeAsync(0));
        fireEvent.click(screen.getByRole("button", { name: "Check in" }));
        await act(async () => vi.advanceTimersByTimeAsync(60_000));
        expectLost();
        rendered.unmount();
        renderPanel();
        await act(async () => vi.advanceTimersByTimeAsync(0));
        expectLost();
      } finally {
        vi.useRealTimers();
      }
    });

    it("leaves it to a running check-in, which gives the lock back too", async () => {
      vi.useFakeTimers();
      try {
        const running = deferred<Awaited<ReturnType<typeof workspaceCheckin>>>();
        mockedCheckin.mockImplementation(() => running.promise);
        renderPanel();
        await act(async () => vi.advanceTimersByTimeAsync(0));
        fireEvent.click(screen.getByRole("button", { name: "Check in" }));
        const dialog = screen.getByRole("dialog", { name: "Check in changes" });
        fireEvent.click(within(dialog).getByRole("button", { name: "Check in" }));
        await act(async () => vi.advanceTimersByTimeAsync(60_000));
        expect(mockedHeartbeat).toHaveBeenCalled();
        expect(screen.queryByText(message)).not.toBeInTheDocument();
        expect(dialog).toBeInTheDocument();
        current = { exists: true, metadata: readonlyMetadata, changes: [] };
        await act(async () =>
          running.resolve({
            metadata: readonlyMetadata,
            result: {
              repoId: 7,
              branch: "main",
              baseCommitSha: "base-commit-1",
              commitSha: "commit-2",
              requestHash: "hash",
              idempotencyKey: "key",
              changedPaths: ["parts/a.FCStd"],
            },
            uploadedObjects: 1,
            skippedPresentObjects: 0,
          }),
        );
        expect(screen.getByText(/Checked in commit commit-2/)).toBeInTheDocument();
        expect(screen.queryByText(message)).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("selects the default branch when the last one is gone from the server", async () => {
    mockedLoad.mockResolvedValue({ ...loadedResponse, metadata: { ...readonlyMetadata, branch: "gone" } });
    renderPanel();
    expect(await screen.findByText("Checked out repository")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Check out" }));
    const dialog = await screen.findByRole("dialog", { name: "Check out repository" });
    await waitFor(() => expect(within(dialog).getByLabelText("Branch")).toHaveValue("main"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Check out" }));
    await waitFor(() => expect(mockedCheckout).toHaveBeenCalledWith(expect.objectContaining({ branch: "main" })));
  });

  it("releases locks, clears Working on, and disables server actions when offline preserves local work", async () => {
    mockedLoad.mockResolvedValue(loadedResponse);
    resetStudioState({
      workingOn: [
        {
          connectionKey: `${connection.baseUrl}|alice`,
          projectSlug: "alpha",
          repoSlug: "part",
          repoId: 7,
          branch: "main",
          workspacePath,
          checkedOutAt: "now",
        },
      ],
    });
    const { rerender } = renderPanel();
    expect(await screen.findByText("Checked out repository")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Release" }));
    await waitFor(() => expect(mockedRelease).toHaveBeenCalledWith({ connection, workspaceRoot: workspacePath }));
    expect(await screen.findByText("No repositories checked out yet.")).toBeInTheDocument();

    mockedLoad.mockResolvedValue({
      ...loadedResponse,
      changes: [
        { action: "modify", path: "parts/a.FCStd", sha256: "c".repeat(64), sizeBytes: 10, writable: true },
      ],
    });
    rerender(
      <WorkspacePanel
        connection={connection}
        authenticated
        online={false}
        currentUsername="alice"
        repositoryScope={repositoryScope}
        defaultWorkspaceFolder={folder}
      />,
    );
    expect(await screen.findByText(/You are offline\. Local work is preserved/)).toBeInTheDocument();
    expect(screen.getByText("parts/a.FCStd")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Checked out" })).toBeDisabled();
    expect(screen.getByText("Offline · checked out")).toBeInTheDocument();
    expect(screen.queryByText("Available")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check in" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Heartbeat locks" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Release" })).toBeDisabled();
    expect(mockedCheckout).not.toHaveBeenCalled();
    expect(mockedCheckin).not.toHaveBeenCalled();
    expect(mockedHeartbeat).not.toHaveBeenCalled();
    expect(mockedRelease).toHaveBeenCalledTimes(1);
  });

  it("renews the active lock in the background while checked out", async () => {
    vi.useFakeTimers();
    try {
      mockedLoad.mockResolvedValue(loadedResponse);
      renderPanel();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByText("Checked out repository")).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(mockedHeartbeat).toHaveBeenCalledWith({ connection, workspaceRoot: workspacePath });
      expect(mockedHeartbeat).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores late checkout responses after session, user, or server changes", async () => {
    mockedLocks.mockResolvedValue({ locks: [] });
    const first = deferred<WorkspaceCheckoutResponse>();
    mockedCheckout.mockReturnValueOnce(first.promise);
    const rendered = renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Check out" }));
    const dialog = await screen.findByRole("dialog", { name: "Check out repository" });
    fireEvent.click(within(dialog).getByLabelText("New branch"));
    fireEvent.change(within(dialog).getByLabelText("New branch name"), { target: { value: "late-branch" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Check out" }));
    rendered.rerender(
      <WorkspacePanel connection={connection} authenticated={false} currentUsername="alice" repositoryScope={repositoryScope} defaultWorkspaceFolder={folder} />,
    );
    first.resolve(checkoutResponse("late-branch"));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(studioState().workingOn).toEqual([]);
    rendered.unmount();

    const second = deferred<WorkspaceCheckoutResponse>();
    mockedCheckout.mockReturnValueOnce(second.promise);
    const next = renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Check out" }));
    const nextDialog = await screen.findByRole("dialog", { name: "Check out repository" });
    fireEvent.click(within(nextDialog).getByLabelText("New branch"));
    fireEvent.change(within(nextDialog).getByLabelText("New branch name"), { target: { value: "late-branch-2" } });
    fireEvent.click(within(nextDialog).getByRole("button", { name: "Check out" }));
    next.rerender(
      <WorkspacePanel
        connection={{ ...connection, baseUrl: "https://other.example.test" }}
        authenticated
        online
        currentUsername="bob"
        repositoryScope={repositoryScope}
        defaultWorkspaceFolder={folder}
      />,
    );
    second.resolve(checkoutResponse("late-branch-2"));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(studioState().workingOn).toEqual([]);
  });

  it("opens workspace files in FreeCAD and manages CAD settings", async () => {
    mockedLoad.mockResolvedValue(loadedResponse);
    renderPanel();
    expect(await screen.findByText("Checked out repository")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Open in FreeCAD" })[0]);
    await waitFor(() =>
      expect(mockedCadOpen).toHaveBeenCalledWith({ workspaceRoot: workspacePath, path: "parts/a.FCStd" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "CAD settings" }));
    expect(await screen.findByLabelText("CAD launch config JSON")).toBeInTheDocument();
  });

  it("loads local workspace and locks for the configured project/repo path", async () => {
    renderPanel();
    await waitFor(() => {
      expect(mockedLoad).toHaveBeenCalledWith({ workspaceRoot: workspacePath });
      expect(mockedLocks).toHaveBeenCalledWith({ connection, repoId: 7 });
    });
  });
  it("shows modified/new changes and normalizes optional check-in message tabs and length", async () => {
    mockedLoad.mockResolvedValue({
      ...loadedResponse,
      changes: [
        { action: "modify", path: "parts/a.FCStd", sha256: "c".repeat(64), sizeBytes: 10, writable: true },
        { action: "add", path: "notes/new.txt", sha256: "d".repeat(64), sizeBytes: 5, writable: true },
      ],
    });
    mockedCheckin.mockResolvedValueOnce({
      metadata: { ...readonlyMetadata, baseCommitSha: "commit-2" },
      result: {
        repoId: 7,
        branch: "main",
        baseCommitSha: "base-commit-1",
        commitSha: "commit-2",
        requestHash: "hash",
        idempotencyKey: "key",
        changedPaths: ["notes/new.txt", "parts/a.FCStd"],
      },
      uploadedObjects: 2,
      skippedPresentObjects: 0,
    });
    renderPanel();
    const changeList = await screen.findByRole("list", { name: "Local changes" });
    expect(within(changeList).getByText("parts/a.FCStd")).toBeInTheDocument();
    expect(within(changeList).getByText("notes/new.txt")).toBeInTheDocument();
    expect(within(changeList).getByText("modify")).toBeInTheDocument();
    expect(within(changeList).getByText("add")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    const dialog = await screen.findByRole("dialog", { name: "Check in changes" });
    const message = within(dialog).getByLabelText("Message (optional)");
    fireEvent.change(message, { target: { value: "Fix\tframe\r\nsecond line" } });
    expect(message).toHaveValue("Fix    frame\nsecond line");
    expect(within(dialog).getByText("24 / 4096")).toBeInTheDocument();
    fireEvent.change(message, { target: { value: "a".repeat(5000) } });
    expect((message as HTMLTextAreaElement).value).toHaveLength(4096);
    expect(within(dialog).getByText("4096 / 4096")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Check in" }));
    await waitFor(() =>
      expect(mockedCheckin).toHaveBeenCalledWith({
        connection,
        workspaceRoot: workspacePath,
        message: "a".repeat(4096),
      }),
    );
    expect(await screen.findByText("No repositories checked out yet.")).toBeInTheDocument();
    expect(await screen.findByText(/Checked in commit commit-2/)).toBeInTheDocument();
  });

  it("preserves local changes and typed message when check-in fails, then recovers on retry", async () => {
    mockedLoad.mockResolvedValue({
      ...loadedResponse,
      changes: [
        { action: "modify", path: "parts/a.FCStd", sha256: "c".repeat(64), sizeBytes: 10, writable: true },
      ],
    });
    mockedCheckin.mockRejectedValueOnce({
      code: "network_unreachable",
      message: "PDM server is not reachable",
    });
    renderPanel();
    expect(await within(await screen.findByRole("list", { name: "Local changes" })).findByText("parts/a.FCStd")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    const dialog = await screen.findByRole("dialog", { name: "Check in changes" });
    const message = within(dialog).getByLabelText("Message (optional)");
    fireEvent.change(message, { target: { value: "Keep\tthis message" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Check in" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "PDM server is not reachable",
    );
    expect(within(dialog).getByLabelText("Message (optional)")).toHaveValue("Keep    this message");
    expect(screen.getByRole("dialog", { name: "Check in changes" })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Local changes" })).getByText("parts/a.FCStd")).toBeInTheDocument();
    mockedCheckin.mockResolvedValueOnce({
      metadata: readonlyMetadata,
      result: {
        repoId: 7,
        branch: "main",
        baseCommitSha: "base-commit-1",
        commitSha: "commit-2",
        requestHash: "hash",
        idempotencyKey: "new-key",
        changedPaths: ["parts/a.FCStd"],
      },
      uploadedObjects: 1,
      skippedPresentObjects: 0,
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Check in" }));
    await waitFor(() =>
      expect(mockedCheckin).toHaveBeenLastCalledWith({
        connection,
        workspaceRoot: workspacePath,
        message: "Keep    this message",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Check in changes" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("list", { name: "Local changes" })).toBeInTheDocument();
  });

  it("shows an offline badge instead of Available when no workspace is checked out", async () => {
    mockedLoad.mockResolvedValue({ exists: false, changes: [] });
    renderPanel({ online: false });
    expect(await screen.findByText(/You are offline\. Local work is preserved/)).toBeInTheDocument();
    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(screen.queryByText("Available")).not.toBeInTheDocument();
  });

  it("auto-refreshes local changes on window focus without manual refresh", async () => {
    mockedLoad.mockResolvedValue(loadedResponse);
    renderPanel();
    expect(await screen.findByText("Checked out repository")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Local changes" })).not.toBeInTheDocument();
    mockedLoad.mockResolvedValue({
      ...loadedResponse,
      changes: [
        { action: "modify", path: "parts/a.FCStd", sha256: "c".repeat(64), sizeBytes: 10, writable: true },
      ],
    });
    const callsBeforeFocus = mockedLoad.mock.calls.length;
    fireEvent.focus(window);
    await waitFor(() => expect(mockedLoad.mock.calls.length).toBeGreaterThan(callsBeforeFocus));
    const changeList = await screen.findByRole("list", { name: "Local changes" });
    expect(within(changeList).getByText("parts/a.FCStd")).toBeInTheDocument();
  });

  it("auto-refreshes local changes on the polling interval when a file is saved", async () => {
    vi.useFakeTimers();
    try {
      mockedLoad.mockResolvedValue(loadedResponse);
      renderPanel();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByText("Checked out repository")).toBeInTheDocument();
      mockedLoad.mockResolvedValue({
        ...loadedResponse,
        changes: [
          { action: "add", path: "notes/saved.txt", sha256: "e".repeat(64), sizeBytes: 5, writable: true },
        ],
      });
      const callsBeforeTimer = mockedLoad.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(mockedLoad.mock.calls.length).toBeGreaterThan(callsBeforeTimer);
      expect(screen.getByText("notes/saved.txt")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps offline local refresh working while server actions stay paused", async () => {
    mockedLoad.mockResolvedValue({
      ...loadedResponse,
      changes: [],
    });
    renderPanel({ online: false });
    expect(await screen.findByText("Offline · checked out")).toBeInTheDocument();
    expect(mockedLocks).not.toHaveBeenCalled();
    expect(screen.queryByRole("list", { name: "Local changes" })).not.toBeInTheDocument();
    mockedLoad.mockResolvedValue({
      ...loadedResponse,
      changes: [
        { action: "add", path: "notes/offline-save.txt", sha256: "f".repeat(64), sizeBytes: 5, writable: true },
      ],
    });
    fireEvent.focus(window);
    const changeList = await screen.findByRole("list", { name: "Local changes" });
    expect(within(changeList).getByText("notes/offline-save.txt")).toBeInTheDocument();
    expect(mockedLocks).not.toHaveBeenCalled();
    expect(mockedCheckout).not.toHaveBeenCalled();
    expect(mockedHeartbeat).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Check in" })).toBeDisabled();
    expect(screen.getByText("Offline · checked out")).toBeInTheDocument();
  });

  it("ignores auto-refresh after session expiry and shows clear FreeCAD errors", async () => {
    mockedLoad.mockResolvedValue(loadedResponse);
    const rendered = renderPanel();
    expect(await screen.findByText("Checked out repository")).toBeInTheDocument();
    rendered.rerender(
      <WorkspacePanel connection={connection} authenticated={false} currentUsername="alice" repositoryScope={repositoryScope} defaultWorkspaceFolder={folder} />,
    );
    const callsBeforeFocus = mockedLoad.mock.calls.length;
    fireEvent.focus(window);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedLoad.mock.calls.length).toBe(callsBeforeFocus);
    rendered.unmount();

    renderPanel();
    expect(await screen.findByText("Checked out repository")).toBeInTheDocument();
    mockedCadOpen.mockRejectedValueOnce({
      code: "cad_application_not_configured",
      message: "no CAD application configured",
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Open in FreeCAD" })[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "FreeCAD is not configured. Set the FreeCAD executable in Settings.",
    );
    mockedCadOpen.mockRejectedValueOnce({
      code: "freecad_not_found",
      message: "missing",
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Open in FreeCAD" })[0]);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "FreeCAD was not found at the configured path. Choose the FreeCAD executable again in Settings.",
      ),
    );
    mockedCadOpen.mockRejectedValueOnce({
      code: "workspace_file_not_checked_out",
      message: "missing file",
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Open in FreeCAD" })[0]);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "This file is not available in the local workspace and cannot be opened.",
      ),
    );
  });

  describe("checking the working files", () => {
    const changed = (path: string): WorkspaceLoadResponse => ({
      ...loadedResponse,
      changes: [{ action: "modify", path, sha256: "c".repeat(64), sizeBytes: 10, writable: true }],
    });

    /** The metadata comes at once. Every check of the files waits for the test. */
    function holdChecks() {
      const checks: { root: string; answer: (response: WorkspaceLoadResponse) => Promise<void> }[] = [];
      mockedLoad.mockImplementation((request) => {
        if (request.metadataOnly) return Promise.resolve({ ...loadedResponse, changes: null });
        const check = deferred<WorkspaceLoadResponse>();
        checks.push({
          root: request.workspaceRoot,
          answer: (response) => act(async () => check.resolve(response)),
        });
        return check.promise;
      });
      return checks;
    }

    const other = {
      ...repositoryScope,
      repository: { ...repository, id: 8, slug: "other", name: "Other" },
    };
    const panel = (overrides: Partial<Parameters<typeof WorkspacePanel>[0]>) => (
      <WorkspacePanel
        connection={connection}
        authenticated
        online
        currentUsername="alice"
        repositoryScope={repositoryScope}
        defaultWorkspaceFolder={folder}
        {...overrides}
      />
    );

    it("shows that the files are being checked while the rest can be used", async () => {
      const checks = holdChecks();
      renderPanel();
      expect(await screen.findByText("Checking the files…")).toBeInTheDocument();
      expect(screen.queryByText("No local changes detected.")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Checked out" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Release" })).toBeEnabled();
      fireEvent.click(screen.getAllByRole("button", { name: "Open in FreeCAD" })[0]);
      expect(await screen.findByText(/Opened parts\/a\.FCStd/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Check in" }));
      const dialog = await screen.findByRole("dialog", { name: "Check in changes" });
      expect(within(dialog).getByText("Checking the files…")).toBeInTheDocument();

      await checks[0].answer(loadedResponse);
      expect(screen.queryByText("Checking the files…")).not.toBeInTheDocument();
      expect(screen.getByText("No local changes detected.")).toBeInTheDocument();
    });

    it("does not start a second refresh while one is running", async () => {
      vi.useFakeTimers();
      try {
        const checks = holdChecks();
        renderPanel();
        await act(async () => vi.advanceTimersByTimeAsync(5_000));
        fireEvent.focus(window);
        fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
        expect(checks).toHaveLength(1);
        await checks[0].answer(loadedResponse);
        await act(async () => vi.advanceTimersByTimeAsync(1_000));
        expect(checks).toHaveLength(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      ["repository", { repositoryScope: other }],
      ["server", { connection: { ...connection, baseUrl: "https://other.example.test" } }],
    ])("ignores a late answer after changing the %s", async (_name, next) => {
      const checks = holdChecks();
      const rendered = renderPanel();
      await waitFor(() => expect(checks).toHaveLength(1));
      rendered.rerender(panel(next));
      // The new one does not wait for the old one.
      await waitFor(() => expect(checks).toHaveLength(2));
      await checks[0].answer(changed("late.FCStd"));
      expect(screen.queryByText("late.FCStd")).not.toBeInTheDocument();
      expect(screen.getByText("Checking the files…")).toBeInTheDocument();
      await checks[1].answer(changed("right.FCStd"));
      expect(screen.getByText("right.FCStd")).toBeInTheDocument();
    });

    it("asks again when an action finished during a refresh", async () => {
      const checks = holdChecks();
      renderPanel();
      expect(await screen.findByText("Locks held")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Release" }));
      expect(await screen.findByText("No locks")).toBeInTheDocument();
      await checks[0].answer(loadedResponse);
      expect(screen.getByText("No locks")).toBeInTheDocument();
      expect(checks).toHaveLength(2);
      await checks[1].answer({ ...loadedResponse, metadata: readonlyMetadata });
      expect(screen.getByText("No local changes detected.")).toBeInTheDocument();
    });
  });
});
