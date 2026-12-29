import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";

import { createProject } from "./projects";

const mockedInvoke = vi.mocked(invoke);
const connection = {
  baseUrl: "https://pdm.example.test",
  allowInsecureHttp: false,
};

describe("project creation IPC wrapper", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedInvoke.mockResolvedValue({} as never);
  });

  it("forwards typed create_project requests", async () => {
    await createProject({
      connection,
      name: "Packaging line",
      slug: "packaging-line",
      visibility: "internal",
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("create_project", {
      request: {
        connection,
        name: "Packaging line",
        slug: "packaging-line",
        visibility: "internal",
      },
    });
  });
});
