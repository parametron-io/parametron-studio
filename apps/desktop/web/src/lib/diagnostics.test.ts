import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";

import {
  diagnosticsEntries,
  diagnosticsExport,
  reportDiagnostic,
  reportFrontendError,
} from "./diagnostics";

const mockedInvoke = vi.mocked(invoke);

describe("redacted diagnostics IPC wrappers", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedInvoke.mockResolvedValue({} as never);
  });

  it("forwards classified diagnostics record/entries/export requests", async () => {
    await reportDiagnostic({
      level: "error",
      component: "browse",
      code: "forbidden",
      requestId: "req-1",
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("diagnostics_record", {
      request: {
        level: "error",
        component: "browse",
        code: "forbidden",
        requestId: "req-1",
      },
    });
    await diagnosticsEntries();
    expect(mockedInvoke).toHaveBeenLastCalledWith("diagnostics_entries");
    await diagnosticsExport({ destination: "/tmp/diagnostics.log" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("diagnostics_export", {
      request: { destination: "/tmp/diagnostics.log" },
    });
  });

  it("reports frontend errors without free-form message/raw content", async () => {
    reportFrontendError("browse", {
      code: "forbidden",
      requestId: "req-9",
      message: "raw user content should not be sent",
    });
    expect(mockedInvoke).toHaveBeenCalledWith("diagnostics_record", {
      request: {
        level: "error",
        component: "browse",
        code: "forbidden",
        requestId: "req-9",
      },
    });
  });
});
