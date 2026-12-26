import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";

import { cadConfigGet, cadConfigSave, cadOpenWorkspaceFile } from "./cad";

const mockedInvoke = vi.mocked(invoke);

describe("typed CAD launch IPC wrappers", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedInvoke.mockResolvedValue({} as never);
  });

  it("forwards CAD config get/save and workspace file open requests", async () => {
    await cadConfigGet();
    expect(mockedInvoke).toHaveBeenLastCalledWith("cad_config_get");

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
    await cadConfigSave({ config });
    expect(mockedInvoke).toHaveBeenLastCalledWith("cad_config_save", { request: { config } });

    await cadOpenWorkspaceFile({ workspaceRoot: "/tmp/ws", path: "parts/a.FCStd" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("cad_open_workspace_file", {
      request: { workspaceRoot: "/tmp/ws", path: "parts/a.FCStd" },
    });
  });
});
