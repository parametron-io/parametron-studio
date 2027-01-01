import { describe, expect, it } from "vitest";

import { limitMessageOf, limitTitleOf, projectCreationOf, sizeText, storageText } from "./limits";

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const user = {
  id: 2,
  username: "mert.aydin",
  email: "mert@acme.example",
  isInstanceAdmin: false,
  disabled: false,
  createdAt: "now",
};
const manager = { ...user, role: "manager", canCreateProjects: true };

describe("projectCreationOf", () => {
  it.each([
    ["nobody", undefined, { kind: "open" }],
    ["an older server", user, { kind: "open" }],
    [
      "a member",
      { ...user, role: "member", canCreateProjects: false, projectsOwned: 2 },
      { kind: "forbidden" },
    ],
    ["a member right after the sign-in", { ...user, role: "member" }, { kind: "forbidden" }],
    [
      "a manager below the limit",
      { ...manager, projectsOwned: 2, projectLimit: 5 },
      { kind: "limited", next: 3, limit: 5 },
    ],
    [
      "a manager at the limit",
      { ...manager, projectsOwned: 5, projectLimit: 5 },
      { kind: "full", owned: 5, limit: 5 },
    ],
    [
      "a manager above a lowered limit",
      { ...manager, projectsOwned: 6, projectLimit: 3 },
      { kind: "full", owned: 6, limit: 3 },
    ],
    ["a manager without a limit", { ...manager, projectsOwned: 9 }, { kind: "open" }],
    [
      "an admin",
      { ...manager, isInstanceAdmin: true, role: "admin", projectsOwned: 9 },
      { kind: "open" },
    ],
  ])("knows %s", (_who, person, expected) => {
    expect(projectCreationOf(person)).toEqual(expected);
  });
});

describe("sizes", () => {
  it("are short and count with 1024", () => {
    expect([0, 1023, 1024, 18.24 * GB, GB - 1, 2 * 1024 * GB].map((size) => sizeText(size))).toEqual([
      "0 B",
      "1023 B",
      "1 KB",
      "18.2 GB",
      "1 GB",
      "2 TB",
    ]);
  });

  it("show the limit only when there is one", () => {
    expect(storageText(3 * GB, 20 * GB)).toBe("3 GB of 20 GB used");
    expect(storageText(3 * GB, undefined)).toBe("3 GB used");
    expect(storageText(0, 0)).toBe("0 B of 0 B used");
  });
});

describe("limitMessageOf", () => {
  it.each([
    ["project_create_forbidden", {}, "Your account cannot create projects. Ask your admin."],
    [
      "project_limit_reached",
      { limit: 5, owned: 5 },
      "You own 5 of 5 projects. Ask your admin for more.",
    ],
    [
      "repository_limit_reached",
      { limit: 50 },
      "This project has 50 of 50 repositories. An admin can raise the limit.",
    ],
    [
      "quota_exceeded",
      { limit_bytes: 20 * GB, used_bytes: 19 * GB, reserved_bytes: GB / 2, additional_bytes: GB },
      "This project has not enough storage left. 19.5 GB of 20 GB is used, and this needs 1 GB more.",
    ],
    [
      "file_too_large",
      { path: "parts/frame.FCStd", size_bytes: 500 * MB + 1, limit_bytes: 500 * MB },
      "parts/frame.FCStd is too large: 500.1 MB. This repository takes files up to 500 MB. Nothing was checked in.",
    ],
  ])("explains %s", (code, details, message) => {
    expect(limitMessageOf({ code, message: "raw", details })).toBe(message);
    // Without the numbers there is still a sentence, and never an empty place.
    expect(limitMessageOf({ code, message: "raw" })).toMatch(/^[^{}]+\.$/);
  });

  it("counts the listed repositories when the limit was lowered later", () => {
    const error = { code: "repository_limit_reached", message: "raw", details: { limit: 40 } };
    expect(limitMessageOf(error, 50)).toBe(
      "This project has 50 of 40 repositories. An admin can raise the limit.",
    );
    expect(limitMessageOf(error, 39)).toBe(
      "This project has 40 of 40 repositories. An admin can raise the limit.",
    );
  });

  it("has a title for the errors of a check-in", () => {
    expect(limitTitleOf("file_too_large")).toBe("This file is too large");
    expect(limitTitleOf("quota_exceeded")).toBe("Not enough storage");
    expect(limitTitleOf("lock_conflict")).toBeNull();
  });

  it("leaves other errors alone", () => {
    expect(limitMessageOf({ code: "forbidden", message: "raw" })).toBeNull();
  });
});
