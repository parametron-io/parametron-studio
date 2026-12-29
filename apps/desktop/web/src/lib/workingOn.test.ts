import { beforeEach, describe, expect, it } from "vitest";

import {
  WORKING_ON_STORAGE_KEY,
  addWorkingOn,
  loadWorkingOn,
  removeWorkingOn,
} from "./workingOn";

const base = {
  connectionKey: "https://pdm.example.test|alice",
  projectSlug: "alpha",
  repoSlug: "part",
  repoId: 7,
  branch: "main",
  workspacePath: "/tmp/workspace/alpha/part",
  checkedOutAt: "now",
};

describe("workingOn local list", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("adds, persists, filters by server/user, and removes entries without secrets", () => {
    addWorkingOn(base);
    addWorkingOn({ ...base, repoId: 8, repoSlug: "other", workspacePath: "/tmp/workspace/alpha/other" });
    addWorkingOn({ ...base, connectionKey: "https://pdm.example.test|bob", repoId: 9, repoSlug: "bob" });
    const alice = loadWorkingOn("https://pdm.example.test", "alice");
    expect(alice.map((entry) => entry.repoSlug)).toEqual(["other", "part"]);
    expect(loadWorkingOn("https://pdm.example.test", "bob").map((entry) => entry.repoSlug)).toEqual(["bob"]);
    expect(loadWorkingOn("https://other.example.test", "alice")).toEqual([]);
    const raw = window.localStorage.getItem(WORKING_ON_STORAGE_KEY) ?? "";
    expect(raw).not.toContain("token");
    expect(raw).not.toContain("password");
    const after = removeWorkingOn("https://pdm.example.test", "alice", 7);
    expect(after.map((entry) => entry.repoSlug)).toEqual(["other"]);
    expect(loadWorkingOn("https://pdm.example.test", "bob")).toHaveLength(1);
  });
});
