import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./invoke", () => ({ invoke: vi.fn() }));

import { invoke } from "./invoke";
import {
  createUser,
  getApprovalSettings,
  listProjectTeams,
  listProjectUsers,
  listTeamMembers,
  listUsers,
  replaceTeamMembers,
  updateApprovalSettings,
} from "./projectSettings";

const mockedInvoke = vi.mocked(invoke);
const connection = { baseUrl: "https://pdm.example.test", allowInsecureHttp: false };

describe("projectSettings typed IPC wrappers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedInvoke.mockResolvedValue(null as never);
  });

  it("forwards teams, approval get, and approval update requests", async () => {
    await listProjectTeams({ connection, project: "alpha" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("project_teams", {
      request: { connection, project: "alpha" },
    });
    await getApprovalSettings({ connection, project: "alpha" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("project_approval_settings_get", {
      request: { connection, project: "alpha" },
    });
    await updateApprovalSettings({
      connection,
      project: "alpha",
      team: "managers",
      needed: 2,
      askAgain: false,
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("project_approval_settings_update", {
      request: {
        connection,
        project: "alpha",
        team: "managers",
        needed: 2,
        askAgain: false,
      },
    });
    await createUser({
      connection,
      username: "newbie",
      email: "newbie@example.test",
      password: "secret-pass",
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("user_create", {
      request: {
        connection,
        username: "newbie",
        email: "newbie@example.test",
        password: "secret-pass",
      },
    });
    await listUsers({ connection, limit: 200, offset: 0 });
    expect(mockedInvoke).toHaveBeenLastCalledWith("users_list", {
      request: { connection, limit: 200, offset: 0 },
    });
    await listProjectUsers({ connection, project: "alpha" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("project_users", {
      request: { connection, project: "alpha" },
    });
    await listTeamMembers({ connection, project: "alpha", team: "managers" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("project_team_members_list", {
      request: { connection, project: "alpha", team: "managers" },
    });
    await replaceTeamMembers({ connection, project: "alpha", team: "managers", userIds: [1, 2] });
    expect(mockedInvoke).toHaveBeenLastCalledWith("project_team_members_replace", {
      request: { connection, project: "alpha", team: "managers", userIds: [1, 2] },
    });
  });
});
