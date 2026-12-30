import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/browse", () => ({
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

import {
  browseCommit,
  browseCommitChanges,
  browseCommitDiff,
  browseCommits,
  browseFileContent,
  browseFileMetadata,
  browseProjects,
  browseRepositories,
  browseTree,
  type BrowseCommit,
  type BrowseProject,
  type BrowseRepository,
  type BrowseTreeEntry,
} from "../../lib/browse";
import { resetStudioState, studioState } from "../../lib/studioState";
import { BrowserWorkspace } from "./BrowserWorkspace";

const connection = { baseUrl: "https://pdm.example.test", allowInsecureHttp: false };
const sha = "a".repeat(64);

const projects: BrowseProject[] = [
  {
    id: 1,
    slug: "alpha",
    name: "Alpha",
    description: "Alpha project",
    ownerId: 1,
    visibility: "private",
    degradedPolicy: false,
    createdAt: "2026-01-01T00:00:00Z",
  },
  {
    id: 2,
    slug: "zeta",
    name: "Zeta",
    description: "Zeta project",
    ownerId: 1,
    visibility: "public",
    degradedPolicy: false,
    createdAt: "2026-01-01T00:00:00Z",
  },
];

const repositories: BrowseRepository[] = [
  {
    id: 10,
    projectId: 1,
    slug: "a-repo",
    name: "A Repo",
    description: "",
    defaultBranch: "main",
    visibility: "private",
    isConfigRepo: false,
    forkedFromLabel: "",
    forkedFromSha: "",
    createdAt: "2026-01-01T00:00:00Z",
  },
  {
    id: 11,
    projectId: 1,
    slug: "z-repo",
    name: "Z Repo",
    description: "",
    defaultBranch: "main",
    visibility: "public",
    isConfigRepo: false,
    forkedFromLabel: "",
    forkedFromSha: "",
    createdAt: "2026-01-01T00:00:00Z",
  },
];

const treeEntries: BrowseTreeEntry[] = [
  { path: "README.md", name: "README.md", entryType: "file", sha256: sha, sizeBytes: 18 },
  { path: "part.FCStd", name: "part.FCStd", entryType: "file", sha256: "b".repeat(64), sizeBytes: 128 },
  { path: "large.txt", name: "large.txt", entryType: "file", sha256: "c".repeat(64), sizeBytes: 900000 },
  { path: "src", name: "src", entryType: "directory" },
];

const commit: BrowseCommit = {
  sha: "1111111111111111111111111111111111111111",
  treeSha: "2222222222222222222222222222222222222222",
  parents: [],
  authorName: "Alice",
  authorEmail: "alice@example.test",
  authoredAt: "2026-01-01T00:00:00Z",
  committerName: "Alice",
  committerEmail: "alice@example.test",
  committedAt: "2026-01-01T00:00:00Z",
  subject: "Add CAD part",
  message: "Add CAD part",
};

describe("BrowserWorkspace read-only browsing UI", () => {
  beforeEach(() => {
    resetStudioState();
    vi.clearAllMocks();
    vi.mocked(browseProjects).mockResolvedValue({ projects });
    vi.mocked(browseRepositories).mockResolvedValue({ repositories });
    vi.mocked(browseTree).mockImplementation(async (request) => ({
      repoId: request.repoId,
      branch: request.branch,
      commitSha: "abc",
      path: request.path ?? "",
      recursive: false,
      entries: treeEntries,
      total: treeEntries.length,
      limit: 100,
      offset: request.offset ?? 0,
    }));
    vi.mocked(browseFileMetadata).mockImplementation(async (request) => ({
      repoId: request.repoId,
      branch: request.branch,
      commitSha: "abc",
      path: request.path,
      sha256: request.path === "part.FCStd" ? "b".repeat(64) : sha,
      sizeBytes: request.path === "part.FCStd" ? 128 : 18,
      binary: request.path === "part.FCStd",
    }));
    vi.mocked(browseFileContent).mockImplementation(async (request) => {
      if (request.path === "part.FCStd") {
        return {
          repoId: request.repoId,
          commitSha: "abc",
          path: request.path,
          sha256: "b".repeat(64),
          sizeBytes: 128,
          binary: true,
          cacheHit: true,
          repairedCorrupt: false,
          bytesDownloaded: 0,
          textTruncated: false,
        };
      }
      if (request.path === "large.txt") {
        return {
          repoId: request.repoId,
          commitSha: "abc",
          path: request.path,
          sha256: "c".repeat(64),
          sizeBytes: 900000,
          binary: false,
          cacheHit: false,
          repairedCorrupt: false,
          bytesDownloaded: 900000,
          textTruncated: true,
        };
      }
      return {
        repoId: request.repoId,
        commitSha: "abc",
        path: request.path,
        sha256: sha,
        sizeBytes: 18,
        binary: false,
        cacheHit: false,
        repairedCorrupt: false,
        bytesDownloaded: 18,
        textContent: "hello from browser\n",
        textTruncated: false,
      };
    });
    vi.mocked(browseCommits).mockImplementation(async (request) => ({
      repoId: request.repoId,
      branch: request.branch,
      startCommitSha: "abc",
      commits: [commit],
      total: 55,
      limit: 50,
      offset: request.offset ?? 0,
    }));
    vi.mocked(browseCommit).mockResolvedValue(commit);
    vi.mocked(browseCommitChanges).mockResolvedValue({
      repoId: 10,
      commitSha: commit.sha,
      baseSha: "base",
      changes: [
        {
          path: "part.FCStd",
          changeType: "modified",
          binary: true,
          oldSizeBytes: 100,
          newSizeBytes: 128,
        },
        {
          path: "docs/notes.md",
          changeType: "added",
          binary: false,
          newSha256: sha,
          oldSizeBytes: 0,
          newSizeBytes: 12,
        },
      ],
      total: 2,
      limit: 50,
      offset: 0,
    });
    vi.mocked(browseCommitDiff).mockResolvedValue({
      repoId: 10,
      baseSha: "base",
      commitSha: commit.sha,
      files: [
        {
          path: "part.FCStd",
          changeType: "modified",
          binary: true,
          oldSizeBytes: 100,
          newSizeBytes: 128,
          diff: "",
          binarySummary: "Binary CAD file changed",
          truncated: false,
        },
        {
          path: "docs/notes.md",
          changeType: "modified",
          binary: false,
          oldSizeBytes: 10,
          newSizeBytes: 12,
          diff: "@@ -1 +1 @@\n-old\n+new\n",
          binarySummary: "",
          truncated: true,
        },
      ],
      total: 2,
      limit: 50,
      offset: 0,
    });
  });

  it("loads file metadata and previews text/binary content through the cache result", async () => {
    render(<BrowserWorkspace connection={connection} authenticated />);
    const tree = await screen.findByRole("listbox", { name: "Repository tree" });
    fireEvent.click(within(tree).getByRole("option", { name: /README\.md/ }));
    expect(await screen.findByText("Text")).toBeInTheDocument();
    expect(screen.getByText(sha)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load text preview" }));
    expect(await screen.findByLabelText("File content")).toHaveTextContent(
      "hello from browser",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Downloaded and cached");

    fireEvent.click(within(tree).getByRole("option", { name: /part\.FCStd/ }));
    expect(await screen.findByText("Binary")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cache binary file" }));
    expect(await screen.findByText(/Binary file cached locally/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loaded from cache");

    fireEvent.click(within(tree).getByRole("option", { name: /large\.txt/ }));
    expect(await screen.findByText("Text")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load text preview" }));
    expect(
      await screen.findByText(/Text preview truncated because the file exceeds the preview limit/),
    ).toBeInTheDocument();
  });

  it("supports history view with binary markers, truncation, diffs, and commit pagination", async () => {
    render(<BrowserWorkspace connection={connection} authenticated />);
    await screen.findByRole("listbox", { name: "Repository tree" });
    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    const history = await screen.findByRole("listbox", { name: "Commit history" });
    expect(within(history).getByText("Add CAD part")).toBeInTheDocument();
    expect(await screen.findByText("Changed paths")).toBeInTheDocument();
    expect(screen.getAllByText("Binary").length).toBeGreaterThan(0);
    expect(screen.getByText("Binary CAD file changed")).toBeInTheDocument();
    expect(screen.getByLabelText("Diff docs/notes.md")).toHaveTextContent("+new");
    expect(screen.getAllByText("Truncated").length).toBeGreaterThan(0);
    expect(screen.getByText(/Diff truncated at the PDM output limit/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next commit page" }));
    await waitFor(() => {
      expect(browseCommits).toHaveBeenLastCalledWith(
        expect.objectContaining({ offset: 50, limit: 50 }),
      );
    });
  });

  it("paginates large trees and supports keyboard selection", async () => {
    vi.mocked(browseTree).mockImplementation(async (request) => ({
      repoId: request.repoId,
      branch: request.branch,
      commitSha: "abc",
      path: request.path ?? "",
      recursive: false,
      entries:
        (request.offset ?? 0) === 0
          ? treeEntries
          : [{ path: "page2.txt", name: "page2.txt", entryType: "file", sha256: sha, sizeBytes: 7 }],
      total: 150,
      limit: 100,
      offset: request.offset ?? 0,
    }));
    render(<BrowserWorkspace connection={connection} authenticated />);
    const tree = await screen.findByRole("listbox", { name: "Repository tree" });
    expect(screen.getByRole("button", { name: "Previous tree page" })).toBeDisabled();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(await screen.findByText("Text")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next tree page" }));
    await waitFor(() => {
      expect(browseTree).toHaveBeenLastCalledWith(
        expect.objectContaining({ offset: 100, limit: 100 }),
      );
    });
    expect(await screen.findByText("page2.txt")).toBeInTheDocument();
  });

  const savedSelection = {
    connectionKey: `${connection.baseUrl}|alice`,
    projectSlug: "zeta",
    repoSlug: "z-repo",
    branch: "main",
    mode: "history" as const,
    treePath: "",
    selectedFile: "",
  };

  it("restores and keeps the selection of the same server and user", async () => {
    resetStudioState({ workingOn: [], browserSelection: savedSelection });
    render(<BrowserWorkspace connection={connection} authenticated currentUsername="alice" />);
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Project" })).toHaveValue("zeta");
    });
    expect(screen.getByRole("combobox", { name: "Repository" })).toHaveValue("z-repo");
    expect(screen.getByRole("tab", { name: "History" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await screen.findByRole("listbox", { name: "Commit history" });
    await waitFor(() => {
      expect(studioState().browserSelection?.commitSha).toBe(commit.sha);
    });
    expect(studioState().browserSelection).toMatchObject(savedSelection);
    expect(JSON.stringify(studioState())).not.toContain("token");
  });

  it.each([
    ["another server", "https://other.example.test", "alice"],
    ["another user", connection.baseUrl, "bob"],
  ])("opens at the normal start when the selection belongs to %s", async (_, baseUrl, user) => {
    resetStudioState({ workingOn: [], browserSelection: savedSelection });
    render(
      <BrowserWorkspace
        connection={{ ...connection, baseUrl }}
        authenticated
        currentUsername={user}
      />,
    );
    // Only the newest selection is kept. It is saved just after the page shows it.
    await waitFor(() => {
      expect(studioState().browserSelection).toMatchObject({
        connectionKey: `${baseUrl}|${user}`,
        projectSlug: "alpha",
        mode: "files",
      });
    });
    expect(screen.getByRole("combobox", { name: "Project" })).toHaveValue("alpha");
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
  });

  it("does not save a selection while nobody is signed in", async () => {
    resetStudioState({ workingOn: [], browserSelection: savedSelection });
    const { rerender } = render(
      <BrowserWorkspace connection={connection} authenticated currentUsername="alice" />,
    );
    await waitFor(() => {
      expect(studioState().browserSelection?.commitSha).toBe(commit.sha);
    });
    const before = studioState().browserSelection;
    rerender(<BrowserWorkspace connection={connection} authenticated={false} />);
    expect(studioState().browserSelection).toBe(before);
  });

  describe("inside one repository", () => {
    const [repositoryA, repositoryB] = repositories;

    function open(repository: BrowseRepository) {
      return render(
        <BrowserWorkspace
          connection={connection}
          authenticated
          currentUsername="alice"
          scope={{ project: projects[0], repository }}
        />,
      );
    }

    beforeEach(() => {
      const listTree = vi.mocked(browseTree).getMockImplementation()!;
      vi.mocked(browseTree).mockImplementation(async (request) => {
        if (request.repoId === repositoryB.id && request.path) {
          throw { code: "not_found", message: "no such folder" };
        }
        if (request.path === "src") {
          return {
            ...(await listTree(request)),
            entries: [{ path: "src/README.md", name: "README.md", entryType: "file", sha256: sha }],
            total: 1,
          };
        }
        return listTree(request);
      });
    });

    async function openFileInFolder() {
      fireEvent.click(await screen.findByRole("option", { name: /src/ }));
      fireEvent.click(await screen.findByRole("option", { name: /README\.md/ }));
      await waitFor(() =>
        expect(studioState().browserSelection).toMatchObject({
          repoSlug: repositoryA.slug,
          treePath: "src",
          selectedFile: "src/README.md",
        }),
      );
    }

    it("starts another repository at its top folder without a file", async () => {
      const first = open(repositoryA);
      await openFileInFolder();
      first.unmount();
      vi.mocked(browseTree).mockClear();
      vi.mocked(browseFileMetadata).mockClear();

      open(repositoryB);
      expect(await screen.findByRole("option", { name: /part\.FCStd/ })).toBeInTheDocument();
      expect(browseTree).toHaveBeenCalledTimes(1);
      expect(vi.mocked(browseTree).mock.calls[0][0]).toMatchObject({
        repoId: repositoryB.id,
        branch: "main",
        path: undefined,
      });
      expect(browseFileMetadata).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("starts another repository in Files without the selected commit", async () => {
      const first = open(repositoryA);
      fireEvent.click(await screen.findByRole("tab", { name: "History" }));
      await waitFor(() =>
        expect(studioState().browserSelection).toMatchObject({
          mode: "history",
          commitSha: commit.sha,
        }),
      );
      first.unmount();
      vi.mocked(browseCommit).mockClear();

      open(repositoryB);
      expect(await screen.findByRole("option", { name: /part\.FCStd/ })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
      await waitFor(() =>
        expect(studioState().browserSelection?.repoSlug).toBe(repositoryB.slug),
      );
      expect(studioState().browserSelection?.commitSha).toBeUndefined();
      expect(browseCommit).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("restores the place when the same repository is opened again", async () => {
      const first = open(repositoryA);
      await openFileInFolder();
      first.unmount();
      vi.mocked(browseTree).mockClear();

      open(repositoryA);
      expect(await screen.findByRole("button", { name: "Load text preview" })).toBeInTheDocument();
      expect(vi.mocked(browseFileMetadata).mock.lastCall?.[0]).toMatchObject({ path: "src/README.md" });
      expect(vi.mocked(browseTree).mock.calls[0][0]).toMatchObject({ path: "src" });
    });
  });

  it("maps RBAC/path/session errors and empty states without crashing", async () => {
    vi.mocked(browseProjects).mockRejectedValueOnce({
      code: "forbidden",
      message: "repo:read required",
    });
    const { unmount } = render(<BrowserWorkspace connection={connection} authenticated />);
    const forbidden = await screen.findByRole("alert");
    expect(forbidden).toHaveTextContent("forbidden");
    expect(forbidden).toHaveTextContent("You do not have permission");
    unmount();

    vi.mocked(browseProjects).mockResolvedValue({ projects });
    vi.mocked(browseTree).mockRejectedValueOnce({
      code: "invalid_path",
      message: "bad path",
    });
    const second = render(<BrowserWorkspace connection={connection} authenticated />);
    expect(await screen.findByRole("alert")).toHaveTextContent("invalid_path");
    expect(screen.getByRole("alert")).toHaveTextContent("repository path is invalid");
    second.unmount();

    vi.mocked(browseProjects).mockResolvedValue({ projects: [] });
    const empty = render(<BrowserWorkspace connection={connection} authenticated />);
    expect(await screen.findByText("No projects available")).toBeInTheDocument();
    empty.unmount();

    vi.mocked(browseProjects).mockResolvedValue({ projects });
    vi.mocked(browseTree).mockResolvedValue({
      repoId: 10,
      branch: "main",
      commitSha: "abc",
      path: "",
      recursive: false,
      entries: [],
      total: 0,
      limit: 100,
      offset: 0,
    });
    render(<BrowserWorkspace connection={connection} authenticated />);
    expect(await screen.findByText("This directory is empty.")).toBeInTheDocument();
  });

  it("shows a clear empty state for a repository with no commits", async () => {
    vi.mocked(browseTree).mockResolvedValue({
      repoId: 10,
      branch: "main",
      commitSha: "",
      path: "",
      recursive: false,
      entries: [],
      total: 0,
      limit: 100,
      offset: 0,
    });
    render(
      <BrowserWorkspace
        connection={connection}
        authenticated
        scope={{ project: projects[0], repository: repositories[0] }}
      />,
    );
    expect(await screen.findByText("No commits yet")).toBeInTheDocument();
    expect(
      screen.getByText("This repository has no commits yet. Check in files to create the first commit."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("This directory is empty.")).not.toBeInTheDocument();
  });

  it("shows sign-in prompt when unauthenticated without fetching remote data", () => {
    render(<BrowserWorkspace connection={connection} authenticated={false} />);
    expect(screen.getByText("Sign in to browse PDM repositories")).toBeInTheDocument();
    expect(browseProjects).not.toHaveBeenCalled();
  });
});
