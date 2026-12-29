import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";

import {
  browseBranches,
  browseCommit,
  browseCommitChanges,
  browseCommitDiff,
  browseCommits,
  browseCompare,
  browseFileContent,
  browseFileMetadata,
  browseProjects,
  browseRepositories,
  browseTree,
} from "./browse";

const mockedInvoke = vi.mocked(invoke);
const connection = {
  baseUrl: "https://pdm.example.test",
  allowInsecureHttp: false,
};

describe("typed read-only browsing IPC wrappers", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedInvoke.mockResolvedValue({} as never);
  });

  it("forwards project/repository selection requests", async () => {
    await browseProjects({ connection, includeArchived: true });
    expect(mockedInvoke).toHaveBeenLastCalledWith("browse_projects", {
      request: { connection, includeArchived: true },
    });
    await browseRepositories({ connection, project: "alpha", includeArchived: false });
    expect(mockedInvoke).toHaveBeenLastCalledWith("browse_repositories", {
      request: { connection, project: "alpha", includeArchived: false },
    });
  });

  it("forwards deterministic pagination and diff queries", async () => {
    await browseTree({
      connection,
      repoId: 7,
      branch: "main",
      path: "src",
      recursive: false,
      limit: 100,
      offset: 200,
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("browse_tree", {
      request: {
        connection,
        repoId: 7,
        branch: "main",
        path: "src",
        recursive: false,
        limit: 100,
        offset: 200,
      },
    });
    await browseCommits({
      connection,
      repoId: 7,
      branch: "main",
      limit: 50,
      offset: 50,
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("browse_commits", {
      request: { connection, repoId: 7, branch: "main", limit: 50, offset: 50 },
    });
    await browseCommitChanges({
      connection,
      repoId: 7,
      commitSha: "abc",
      limit: 50,
      offset: 0,
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("browse_commit_changes", {
      request: { connection, repoId: 7, commitSha: "abc", limit: 50, offset: 0 },
    });
    await browseCommitDiff({
      connection,
      repoId: 7,
      commitSha: "abc",
      path: "part.FCStd",
      limit: 50,
      offset: 0,
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("browse_commit_diff", {
      request: {
        connection,
        repoId: 7,
        commitSha: "abc",
        path: "part.FCStd",
        limit: 50,
        offset: 0,
      },
    });
    await browseCompare({
      connection,
      repoId: 7,
      base: "aaa",
      head: "bbb",
      limit: 50,
      offset: 0,
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("browse_compare", {
      request: { connection, repoId: 7, base: "aaa", head: "bbb", limit: 50, offset: 0 },
    });
  });

  it("forwards repository branch listing requests", async () => {
    await browseBranches({ connection, repoId: 7 });
    expect(mockedInvoke).toHaveBeenLastCalledWith("browse_branches", {
      request: { connection, repoId: 7 },
    });
  });

  it("forwards file metadata/content and single commit requests", async () => {
    await browseFileMetadata({
      connection,
      repoId: 7,
      path: "docs/a.txt",
      branch: "main",
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("browse_file_metadata", {
      request: { connection, repoId: 7, path: "docs/a.txt", branch: "main" },
    });
    await browseFileContent({
      connection,
      repoId: 7,
      path: "docs/a.txt",
      branch: "main",
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("browse_file_content", {
      request: { connection, repoId: 7, path: "docs/a.txt", branch: "main" },
    });
    await browseCommit({ connection, repoId: 7, commitSha: "abc" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("browse_commit", {
      request: { connection, repoId: 7, commitSha: "abc" },
    });
  });
});
