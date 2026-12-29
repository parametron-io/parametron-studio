import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";

import { createRepository } from "./repositories";

const mockedInvoke = vi.mocked(invoke);
const connection = {
  baseUrl: "https://pdm.example.test",
  allowInsecureHttp: false,
};

describe("repository creation IPC wrapper", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedInvoke.mockResolvedValue({} as never);
  });

  it("forwards typed create_repository requests", async () => {
    await createRepository({
      connection,
      project: "alpha",
      slug: "frame-assembly",
      visibility: "internal",
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("create_repository", {
      request: {
        connection,
        project: "alpha",
        slug: "frame-assembly",
        visibility: "internal",
      },
    });
  });
});
