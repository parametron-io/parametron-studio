import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./invoke", () => ({ invoke: vi.fn() }));

import { invoke } from "./invoke";
import {
  getApprovalSettings,
  listProjectTeams,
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
  });
});
