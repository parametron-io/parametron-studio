import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./invoke", () => ({ invoke: vi.fn() }));

import { invoke } from "./invoke";
import {
  normalizeVersion,
  pdmHealth,
  pdmVersionDisplay,
  studioVersion,
  versionsMismatch,
} from "./versions";

const mockedInvoke = vi.mocked(invoke);
const connection = { baseUrl: "https://pdm.example.test", allowInsecureHttp: false };

describe("Studio/PDM version comparison", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedInvoke.mockResolvedValue(null as never);
  });

  it("normalizes leading v and compares conservatively", () => {
    expect(normalizeVersion("v0.1.0")).toBe("0.1.0");
    expect(normalizeVersion("  V0.1.0 ")).toBe("0.1.0");
    expect(versionsMismatch("0.1.0", "v0.1.0")).toBe(false);
    expect(versionsMismatch("0.1.0", "0.1.0")).toBe(false);
    expect(versionsMismatch("0.1.0", "dev")).toBe(true);
    expect(versionsMismatch("0.1.0", "0.2.0")).toBe(true);
    expect(versionsMismatch("0.1.0", "")).toBe(false);
    expect(versionsMismatch("", "0.1.0")).toBe(false);
    expect(versionsMismatch(undefined, undefined)).toBe(false);
  });

  it("formats Unknown/Offline/version display labels", () => {
    expect(pdmVersionDisplay({ kind: "unknown" })).toBe("Unknown");
    expect(pdmVersionDisplay({ kind: "checking" })).toBe("Unknown");
    expect(pdmVersionDisplay({ kind: "offline" })).toBe("Offline");
    expect(pdmVersionDisplay({ kind: "ok", version: "0.2.0" })).toBe("0.2.0");
    expect(pdmVersionDisplay({ kind: "ok", version: " " })).toBe("Unknown");
  });

  it("forwards typed studio_version and pdm_health commands", async () => {
    await studioVersion();
    expect(mockedInvoke).toHaveBeenLastCalledWith("studio_version");
    await pdmHealth({ connection });
    expect(mockedInvoke).toHaveBeenLastCalledWith("pdm_health", {
      request: { connection },
    });
  });
});
