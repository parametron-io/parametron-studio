import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./invoke", () => ({ invoke: vi.fn() }));

import {
  adminSettingsChangedBy,
  adminSettingsGet,
  adminSettingsLogo,
  adminSettingsSave,
} from "./adminSettings";
import { invoke } from "./invoke";

const connection = { baseUrl: "https://pdm.example.test" };
const answer = { revision: "a1", settings: { version: 1 }, hasLogo: false, text: "version: 1" };

describe("adminSettings", () => {
  beforeEach(() => void vi.mocked(invoke).mockReset().mockResolvedValue(answer));

  it("sends every request as it was given", async () => {
    expect(await adminSettingsGet(connection)).toBe(answer);
    expect(invoke).toHaveBeenLastCalledWith("admin_settings_get", { request: connection });
    const save = { connection, revision: "a1", settings: { version: 1, later: null } };
    expect(await adminSettingsSave(save)).toBe(answer);
    expect(invoke).toHaveBeenLastCalledWith("admin_settings_save", { request: save });
    const logo = { connection, revision: "a1", logoBase64: "iVBORw0=" };
    expect(await adminSettingsLogo(logo)).toBe(answer);
    expect(invoke).toHaveBeenLastCalledWith("admin_settings_logo", { request: logo });
  });

  it("knows who changed the settings only when the server tells it", async () => {
    const user = { id: 1, username: "elif.kaya" };
    vi.mocked(invoke).mockResolvedValueOnce({ user });
    expect(await adminSettingsChangedBy(connection)).toEqual(user);
    vi.mocked(invoke).mockResolvedValueOnce({});
    expect(await adminSettingsChangedBy(connection)).toBeUndefined();
  });
});
