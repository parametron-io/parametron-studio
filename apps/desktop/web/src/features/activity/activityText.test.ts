import { describe, expect, it } from "vitest";

import contract from "./activityContract.json";
import { UNKNOWN_ACTION, describeActivity, type Names } from "./activityText";

const names: Names = {
  users: new Map([
    [1, "elif.kaya"],
    [2, "mert.demir"],
    [3, "selin.oz"],
  ]),
  runners: new Map([[7, "lab-runner"]]),
};
const describeWith = (action: string, details: Record<string, unknown>) =>
  describeActivity({ action, details }, names);
const sentence = (action: string, details: Record<string, unknown> = {}) =>
  describeWith(action, details)
    .parts.map((part) => (typeof part === "string" ? part : part.name))
    .join("");

/** Something for every key of the contract. */
function anything(key: string): unknown {
  if (/Id$|number|Number|Count$|Bytes$|^attempt/.test(key)) return 7;
  if (/^(paths|added|removed|ownerIds|changedFields|userIds)$/.test(key)) return [7];
  if (key === "changes") return { name: { old: "a", new: "b" } };
  return "word";
}

describe("activity text", () => {
  // From `audit/catalog.go` of parametron-pdm. A new action needs a line there and a sentence.
  it.each(Object.entries(contract))("has a sentence for %s", (action, { details }) => {
    const full = Object.fromEntries(details.map((key) => [key, anything(key)]));
    for (const given of [{}, full]) {
      const text = sentence(action, given);
      expect(text).not.toBe(UNKNOWN_ACTION);
      expect(text).toMatch(/^[A-Z]/);
      expect(text).not.toMatch(/undefined|null|NaN|\[object|[{}]|_| {2}|[a-z]\.[a-z]/);
      expect(text).not.toContain(action);
    }
  });

  it("says that it does not know an action, with its code under the details", () => {
    for (const action of ["moon.landed", "toString"]) {
      expect(describeWith(action, { a: 1 })).toEqual({ parts: [UNKNOWN_ACTION], unknown: action });
    }
  });

  it.each<[string, string, Record<string, unknown>]>([
    [
      "Changed the storage limit from 20 GB to 50 GB",
      "project.updated",
      { changes: { storage_limit_bytes: { old: 20 * 1024 ** 3, new: 50 * 1024 ** 3 } } },
    ],
    [
      "Changed the name from Gear to Gearbox, made selin.oz the owner and changed the storage limit from 5 GB to no limit",
      "project.updated",
      {
        changes: {
          name: { old: "Gear", new: "Gearbox" },
          ownerId: { old: 1, new: 3 },
          storage_limit_bytes: { old: 5 * 1024 ** 3, new: null },
        },
      },
    ],
    [
      "Made the repository as visible as the project and turned off deleting branches after a merge",
      "repo.updated",
      {
        changes: {
          visibility_follows_project: { old: false, new: true },
          delete_merged_branch: { old: true, new: false },
        },
      },
    ],
    [
      "Changed the largest file from no limit to 500 MB",
      "repo.updated",
      { changes: { max_file_bytes: { old: null, new: 500 * 1024 ** 2 } } },
    ],
    [
      "Changed the storage limit from no limit to 1 GB",
      "project.quota_updated",
      { oldStorageQuotaBytes: null, newStorageQuotaBytes: 1024 ** 3 },
    ],
    [
      "Changed the storage limit of new projects from 20 GB to no limit, changed the approvals that new projects need from 0 to 1 and changed the largest file of new repositories from 2 GB to 500 MB",
      "server.settings_updated",
      {
        changes: {
          "defaults.project.storage_limit_gb": { old: 20, new: null },
          "defaults.project.approvals": { old: 0, new: 1 },
          "defaults.repository.max_file_mb": { old: 2048, new: 500 },
        },
      },
    ],
    [
      "Set the company name to ACME, changed the visibility of new projects from private to internal, turned on changing temporary passwords and changed how long people stay signed in from 7 days to 12 hours",
      "server.settings_updated",
      {
        changes: {
          "company.name": { old: null, new: "ACME" },
          "defaults.project.visibility": { old: "private", new: "internal" },
          "defaults.user.change_temporary_password": { old: false, new: true },
          "defaults.user.session_hours": { old: 168, new: 12 },
        },
      },
    ],
    [
      "Changed the schedule: Back up the server",
      "server.settings_updated",
      {
        changes: {
          "tasks.backup.every": { old: "never", new: "day" },
          "tasks.backup.keep": { old: 7, new: 14 },
        },
      },
    ],
    ["Found 2 damaged files", "check_files.damaged", { files: 18204, damaged: 2 }],
    ["Found 1 damaged file", "check_files.damaged", { files: 18204, damaged: 1 }],
    [
      "Changed the main branch name of new repositories from Main to Trunk",
      "server.settings_updated",
      { changes: { "defaults.repository.main_branch": { old: "Main", new: "Trunk" } } },
    ],
    [
      "Renamed mert to mert.demir, changed the role of mert.demir from member to manager, changed the email of mert.demir and set the project limit of mert.demir to 5",
      "auth.user_updated",
      {
        userId: 2,
        username: "mert.demir",
        oldUsername: "mert",
        changedUsername: "mert.demir",
        oldRole: "member",
        role: "manager",
        oldEmail: "a@acme.example",
        changedEmail: "b@acme.example",
        projectLimitOwn: true,
        projectLimit: 5,
      },
    ],
    [
      "Removed the project limit of mert.demir",
      "auth.user_updated",
      { userId: 2, oldRole: "manager", role: "manager", projectLimitOwn: true, projectLimit: null },
    ],
    [
      "Gave mert.demir the project limit of the server",
      "auth.user_updated",
      { userId: 2, oldRole: "manager", projectLimitOwn: false },
    ],
    [
      "Changed the account of mert.demir",
      "auth.user_updated",
      { userId: 2, oldRole: "member", role: "member" },
    ],
    [
      "Refused a sign-in as mert, there is no such user",
      "auth.login_failed",
      { username: "mert", reason: "unknown_user" },
    ],
    ["Signed out", "auth.api_token_revoked", { name: "Studio", via: "logout" }],
    ["Removed the access token “Laptop”", "auth.api_token_revoked", { name: "Laptop" }],
    [
      "Added elif.kaya and someone to the team reviewers and removed selin.oz from the team reviewers",
      "project.team_members_updated",
      { teamSlug: "reviewers", added: [1, 99], removed: [3] },
    ],
    [
      "Released the lock of mert.demir",
      "repo.lock_released",
      { releasedByAdmin: true, targetUserId: 2, paths: ["a", "b"] },
    ],
    ["Released 2 files", "repo.lock_released", { paths: ["a", "b"] }],
    ["Released the whole repository", "repo.lock_released", { paths: ["*"] }],
    ["Checked out the whole repository", "repo.lock_acquired", { scope: "repo", paths: ["a"] }],
    ["Checked in shaft.FCStd", "repo.checkin", { paths: ["shaft.FCStd"] }],
    ["Finished job #41", "job.completed", { jobId: 41, status: "passed" }],
    ["Finished job #41, it failed", "job.completed", { jobId: 41, status: "failed" }],
    [
      "Put job #41 back in the list. Its runner went offline",
      "job.requeued",
      { jobId: 41, recovered: true, reason: "runner_offline" },
    ],
    ["Tried job #41 again", "job.requeued", { jobId: 41, reason: "" }],
    ["Lost the connection to lab-runner", "runner.offline", { runnerId: 7, name: "lab-runner" }],
    ["Reached lab-runner again", "runner.online", { runnerId: 7, name: "lab-runner" }],
    // Older entries have no name. The runner can be known from the list, or be gone.
    ["Made a new key for lab-runner", "runner.credential_rotated", { runnerId: 7 }],
    ["Gave old-runner its key", "runner.credential_issued", { runnerId: 9, name: "old-runner" }],
    ["Took the key from old-runner", "runner.credential_revoked", { runnerId: 9, name: "old-runner" }],
    ["Made a new key for old-runner", "runner.credential_rotated", { runnerId: 9, name: "old-runner" }],
    ["Merged pull request #12", "pr.merged", { number: 12 }],
    [
      "Renamed issue #3 to “Shaft”",
      "issue.title_changed",
      { number: 3, oldTitle: "x", newTitle: "Shaft" },
    ],
    ["Tested the file storage, it does not work", "server.storage_tested", { ok: false }],
    ["Tested sending email", "server.email_tested", { ok: true }],
    ["Added the webhook “Team chat”", "server.webhook_created", { name: "Team chat" }],
    ["Removed the webhook “Team chat”", "server.webhook_deleted", { name: "Team chat" }],
    [
      "Changed the webhook “Team chat”",
      "server.webhook_updated",
      { name: "Team chat", changedFields: ["name", "secret"], enabled: true },
    ],
    [
      "Turned on the webhook “Team chat”",
      "server.webhook_updated",
      { name: "Team chat", changedFields: ["enabled"], enabled: true },
    ],
    [
      "Turned off the webhook “Team chat”",
      "server.webhook_updated",
      { name: "Team chat", changedFields: ["enabled"], enabled: false },
    ],
    [
      "Delivered a message to the webhook “Team chat”",
      "server.webhook_delivered",
      { name: "Team chat", eventType: "pr.merged" },
    ],
    [
      "Delivered a test to the webhook “Team chat”",
      "server.webhook_delivered",
      { name: "Team chat", eventType: "test" },
    ],
    [
      "Could not deliver a message to the webhook “Team chat”",
      "server.webhook_failed",
      { name: "Team chat", eventType: "job.failed", failureCode: "webhook_timeout" },
    ],
    [
      "Could not deliver a test to the webhook “Team chat”",
      "server.webhook_failed",
      { name: "Team chat", eventType: "test", error: "webhook returned status 500" },
    ],
    ["Set up the server for ACME", "setup.completed", { company: "ACME" }],
  ])("says: %s", (text, action, details) => {
    expect(sentence(action, details)).toBe(text);
  });

  it("names a change of a newer server under the details", () => {
    const changes = { slug: { old: "a", new: "b" }, color: { old: 1, new: 2 } };
    expect(describeWith("project.updated", { changes })).toEqual({
      parts: ["Changed the short name from a to b"],
      unknown: "project.updated, color",
    });
    expect(describeWith("repo.updated", { changes: { color: null } })).toEqual({
      parts: ["Changed the repository"],
      unknown: "repo.updated, color",
    });
  });

  it("leads to people and runners that have a page", () => {
    expect(describeWith("auth.user_created", { userId: 2, username: "mert" }).parts).toEqual([
      "Added user ",
      { kind: "user", id: 2, name: "mert" },
    ]);
    expect(describeWith("auth.login_failed", { username: "ghost" }).parts).toEqual([
      "Refused a sign-in as ghost",
    ]);
    expect(describeWith("runner.joined", { runnerId: 7, name: "lab" }).parts[1]).toEqual({
      kind: "runner",
      id: 7,
      name: "lab",
    });
    expect(describeWith("runner.revoked", { runnerId: 8, name: "old" }).parts).toEqual([
      "Removed runner old",
    ]);
  });
});
