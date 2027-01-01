import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./invoke", () => ({ invoke: vi.fn() }));

import {
  adminProjectApprovals,
  adminProjectArchive,
  adminProjectCreate,
  adminProjectDelete,
  adminProjectGet,
  adminProjectUpdate,
  adminProjectsList,
  adminRepositoryRelease,
  adminRepositoryUpdate,
} from "./adminProjects";
import { invoke } from "./invoke";

const connection = { baseUrl: "https://pdm.example.test" };
const at = { connection, project: "gearbox" };

describe("adminProjects", () => {
  beforeEach(() => void vi.mocked(invoke).mockReset().mockResolvedValue(undefined));

  it("sends every request as it was given", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({ projects: [] });
    expect(await adminProjectsList(connection)).toEqual([]);
    expect(invoke).toHaveBeenLastCalledWith("admin_projects_list", { request: connection });
    vi.mocked(invoke).mockResolvedValueOnce({ pullRequest: 4 });
    const approvals = { ...at, approvals: 2, askAgain: true };
    expect(await adminProjectApprovals(approvals)).toBe(4);
    expect(invoke).toHaveBeenLastCalledWith("admin_project_approvals", { request: approvals });

    const calls: [string, (request: never) => Promise<unknown>, object][] = [
      ["admin_project_get", adminProjectGet, at],
      ["admin_project_create", adminProjectCreate, { connection, slug: "a", name: "A", ownerId: 1 }],
      ["admin_project_update", adminProjectUpdate, { ...at, storageLimitBytes: null }],
      ["admin_project_archive", adminProjectArchive, { ...at, archived: true }],
      ["admin_project_delete", adminProjectDelete, at],
      ["admin_repository_update", adminRepositoryUpdate, { ...at, repository: "housing" }],
      ["admin_repository_release", adminRepositoryRelease, { ...at, repository: "b", userId: 2 }],
    ];
    for (const [command, send, request] of calls) {
      await send(request as never);
      expect(invoke).toHaveBeenLastCalledWith(command, { request });
    }
  });
});
