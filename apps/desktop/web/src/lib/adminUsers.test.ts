import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./invoke", () => ({ invoke: vi.fn() }));

import {
  adminPasswordNew,
  adminUserAddToTeam,
  adminUserCreate,
  adminUserDeactivate,
  adminUserGet,
  adminUserOptions,
  adminUserPasswordSet,
  adminUserReactivate,
  adminUserRelease,
  adminUserSignOut,
  adminUserUpdate,
  adminUsersList,
} from "./adminUsers";
import { invoke } from "./invoke";

const connection = { baseUrl: "https://pdm.example.test" };
const one = { connection, userId: 3 };

describe("adminUsers", () => {
  beforeEach(() => void vi.mocked(invoke).mockReset().mockResolvedValue(null));

  it("unwraps the list and the password", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({ users: [] });
    expect(await adminUsersList(connection)).toEqual([]);
    expect(invoke).toHaveBeenLastCalledWith("admin_users_list", { request: connection });
    const made = ["made", "by", "test"].join("-");
    vi.mocked(invoke).mockResolvedValueOnce({ password: made });
    expect(await adminPasswordNew(12)).toBe(made);
    expect(invoke).toHaveBeenLastCalledWith("admin_password_new", { request: { minLength: 12 } });
    await adminUserOptions(connection);
    expect(invoke).toHaveBeenLastCalledWith("admin_user_options", { request: connection });
  });

  it.each([
    ["admin_user_get", adminUserGet, {}],
    ["admin_user_create", adminUserCreate, { username: "ann", role: "member" }],
    ["admin_user_add_to_team", adminUserAddToTeam, { project: "a", team: "b" }],
    ["admin_user_update", adminUserUpdate, { projectLimit: { kind: "own", projects: 3 } }],
    ["admin_user_password_set", adminUserPasswordSet, { sendEmail: true }],
    ["admin_user_sign_out", adminUserSignOut, {}],
    ["admin_user_deactivate", adminUserDeactivate, { releaseCheckedOut: false }],
    ["admin_user_reactivate", adminUserReactivate, {}],
    ["admin_user_release", adminUserRelease, { project: "a", repository: "b" }],
  ])("sends %s as it was given", async (command, send, more) => {
    const request = { ...one, ...more };
    await (send as (value: object) => Promise<unknown>)(request);
    expect(invoke).toHaveBeenCalledExactlyOnceWith(command, { request });
  });
});
