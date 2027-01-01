import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke as tauriInvoke } from "@tauri-apps/api/core";

import { invoke } from "./invoke";
import { authChangePassword } from "./ipc";
import { STUDIO_PASSWORD_CHANGE_EVENT } from "./requestStatus";

describe("invoke", () => {
  beforeEach(() => vi.mocked(tauriInvoke).mockReset());

  it.each(["browse_projects", "runners_list", "auth_list_api_tokens"])(
    "says that %s needs a new password first, and passes the error on",
    async (command) => {
      const heard = vi.fn();
      window.addEventListener(STUDIO_PASSWORD_CHANGE_EVENT, heard);
      const error = { code: "password_change_required", message: "x" };
      vi.mocked(tauriInvoke).mockRejectedValueOnce(error);
      await expect(invoke(command)).rejects.toBe(error);
      vi.mocked(tauriInvoke).mockRejectedValueOnce({ code: "forbidden", message: "x" });
      await expect(invoke(command)).rejects.toMatchObject({ code: "forbidden" });
      window.removeEventListener(STUDIO_PASSWORD_CHANGE_EVENT, heard);
      expect(heard).toHaveBeenCalledTimes(1);
    },
  );

  it("sends both passwords to the command for the new one", async () => {
    const request = {
      connection: { baseUrl: "https://pdm.example.test" },
      currentPassword: "temporary-one",
      newPassword: "my-own-secret",
    };
    await authChangePassword(request);
    expect(tauriInvoke).toHaveBeenCalledExactlyOnceWith("auth_change_password", { request });
  });
});
