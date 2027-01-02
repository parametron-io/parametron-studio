import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import {
  LEGACY_BROWSER_SELECTION_STORAGE_KEY,
  LEGACY_WORKING_ON_STORAGE_KEY,
  loadStudioState,
  rememberSettingsSeen,
  resetStudioState,
  studioState,
  updateStudioState,
  wereSettingsSeen,
  type StudioState,
  type WorkingOnEntry,
} from "./studioState";
import { loadWorkingOn } from "./workingOn";

const mockedInvoke = vi.mocked(invoke);
const server = "https://pdm.example.test";

function entry(user: string, repoId = 7): WorkingOnEntry {
  return {
    connectionKey: `${server}|${user}`,
    projectSlug: "alpha",
    repoSlug: `part-${repoId}`,
    repoId,
    branch: "main",
    workspacePath: `/work/${user}/${repoId}`,
    checkedOutAt: "now",
  };
}

/** A stand-in for the Rust side that keeps the file content. */
let file: StudioState | undefined;
let failWrites: boolean;

function calls(command: string) {
  return mockedInvoke.mock.calls.filter(([name]) => name === command);
}

describe("studio state", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetStudioState();
    file = undefined;
    failWrites = false;
    mockedInvoke.mockReset();
    mockedInvoke.mockImplementation(async (command, args) => {
      if (command === "state_load") return { state: file };
      if (command === "state_save") {
        if (failWrites) throw { code: "state_write_failed", message: "disk is full" };
        file = structuredClone((args as { request: { state: StudioState } }).request.state);
        return null;
      }
      return { recorded: true, sequence: 1 };
    });
  });

  it("starts empty and silent when there is no file", async () => {
    await loadStudioState();
    expect(studioState()).toEqual({ workingOn: [] });
    expect(calls("state_save")).toHaveLength(0);
    expect(calls("diagnostics_record")).toHaveLength(0);
  });

  it("reads the file once and keeps two users of one server apart", async () => {
    file = { workingOn: [entry("alice"), entry("bob", 8)] };
    await loadStudioState();
    await loadStudioState();
    expect(calls("state_load")).toHaveLength(1);
    expect(loadWorkingOn(server, "alice").map((item) => item.repoId)).toEqual([7]);
    expect(loadWorkingOn(server, "bob").map((item) => item.repoId)).toEqual([8]);
  });

  it("moves the old list once, removes the old selection, and drops unusable entries", async () => {
    window.localStorage.setItem(
      LEGACY_WORKING_ON_STORAGE_KEY,
      JSON.stringify([entry("alice"), entry("bob", 8), { repoId: "x" }, { ...entry("alice", 9), repoName: 5 }]),
    );
    window.localStorage.setItem(LEGACY_BROWSER_SELECTION_STORAGE_KEY, '{"projectSlug":"alpha"}');
    await loadStudioState();
    await vi.waitFor(() =>
      expect(window.localStorage.getItem(LEGACY_WORKING_ON_STORAGE_KEY)).toBeNull(),
    );
    expect(window.localStorage.getItem(LEGACY_BROWSER_SELECTION_STORAGE_KEY)).toBeNull();
    expect(file?.workingOn.map((item) => item.repoId)).toEqual([7, 8, 9]);
    expect(file?.browserSelection).toBeUndefined();

    resetStudioState();
    await loadStudioState();
    expect(studioState().workingOn).toHaveLength(3);
    expect(calls("state_save")).toHaveLength(1);
  });

  it("keeps the old list when the move fails and tries again at the next start", async () => {
    window.localStorage.setItem(LEGACY_WORKING_ON_STORAGE_KEY, JSON.stringify([entry("alice")]));
    failWrites = true;
    await loadStudioState();
    expect(loadWorkingOn(server, "alice")).toHaveLength(1);
    await vi.waitFor(() => expect(calls("diagnostics_record")).toHaveLength(1));
    expect(window.localStorage.getItem(LEGACY_WORKING_ON_STORAGE_KEY)).not.toBeNull();

    failWrites = false;
    resetStudioState();
    await loadStudioState();
    await vi.waitFor(() =>
      expect(window.localStorage.getItem(LEGACY_WORKING_ON_STORAGE_KEY)).toBeNull(),
    );
    expect(file?.workingOn).toHaveLength(1);
  });

  it("remembers for each server that its settings were opened", async () => {
    await loadStudioState();
    expect(wereSettingsSeen(server)).toBe(false);
    rememberSettingsSeen(server);
    rememberSettingsSeen(server);
    await vi.waitFor(() => expect(file?.settingsSeen).toEqual([server]));
    expect(calls("state_save")).toHaveLength(1);
    resetStudioState();
    await loadStudioState();
    expect(wereSettingsSeen(server)).toBe(true);
    expect(wereSettingsSeen("https://other.example")).toBe(false);
  });

  it("does not bring the old list back over an existing file", async () => {
    file = { workingOn: [] };
    window.localStorage.setItem(LEGACY_WORKING_ON_STORAGE_KEY, JSON.stringify([entry("alice")]));
    await loadStudioState();
    expect(studioState().workingOn).toEqual([]);
    expect(window.localStorage.getItem(LEGACY_WORKING_ON_STORAGE_KEY)).toBeNull();
  });

  it("goes on after a failed write, records only the code, and writes again later", async () => {
    await loadStudioState();
    failWrites = true;
    updateStudioState({ workingOn: [entry("alice")] });
    expect(loadWorkingOn(server, "alice")).toHaveLength(1);
    await vi.waitFor(() => expect(calls("diagnostics_record")).toHaveLength(1));
    expect(calls("diagnostics_record")[0][1]).toEqual({
      request: expect.objectContaining({ component: "state-save", code: "state_write_failed" }),
    });
    expect(JSON.stringify(calls("diagnostics_record"))).not.toContain("/work/");

    failWrites = false;
    updateStudioState({ workingOn: [entry("alice"), entry("alice", 8)] });
    await vi.waitFor(() => expect(file?.workingOn).toHaveLength(2));
  });

  it("starts empty and records it when the file cannot be read", async () => {
    mockedInvoke.mockImplementation(async (command) => {
      if (command === "state_load") throw { code: "state_read_failed", message: "no access" };
      return { recorded: true, sequence: 1 };
    });
    await loadStudioState();
    expect(studioState().workingOn).toEqual([]);
    expect(calls("diagnostics_record")[0][1]).toEqual({
      request: expect.objectContaining({ component: "state-load", code: "state_read_failed" }),
    });
  });

  it("writes one at a time and ends with the newest state", async () => {
    await loadStudioState();
    const releases: Array<() => void> = [];
    const written: number[] = [];
    mockedInvoke.mockImplementation(async (_command, args) => {
      written.push((args as { request: { state: StudioState } }).request.state.workingOn.length);
      await new Promise<void>((resolve) => releases.push(resolve));
      return null;
    });
    updateStudioState({ workingOn: [entry("alice", 1)] });
    updateStudioState({ workingOn: [entry("alice", 1), entry("alice", 2)] });
    updateStudioState({ workingOn: [entry("alice", 1), entry("alice", 2), entry("alice", 3)] });
    expect(written).toEqual([1]);
    releases[0]();
    await vi.waitFor(() => expect(written).toEqual([1, 3]));
    releases[1]();
  });
});
