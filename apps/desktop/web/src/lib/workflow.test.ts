import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";

import {
  attachmentDelete,
  attachmentDownload,
  attachmentUpload,
  attachmentsList,
  pullRequestCreate,
  pullRequestDetail,
  pullRequestDiff,
  pullRequestRequestReview,
  pullRequestRelease,
  pullRequestReviewAdd,
  pullRequestsList,
  workItemCommentAdd,
  workItemCreate,
  workItemDetail,
  workItemLinkedPathsSet,
  workItemRelationAdd,
  workItemRelationRemove,
  workItemsList,
} from "./workflow";

const mockedInvoke = vi.mocked(invoke);
const connection = { baseUrl: "https://pdm.example.test", allowInsecureHttp: false };

describe("typed workflow IPC wrappers", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedInvoke.mockResolvedValue({} as never);
  });

  it("forwards WorkItem list/detail/create/comment/relation/link requests", async () => {
    await workItemsList({
      connection,
      repoId: 7,
      kind: "issue",
      state: "open",
      issueType: "defect",
      limit: 50,
      offset: 100,
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("work_items_list", {
      request: {
        connection,
        repoId: 7,
        kind: "issue",
        state: "open",
        issueType: "defect",
        limit: 50,
        offset: 100,
      },
    });
    await workItemDetail({ connection, repoId: 7, number: 1 });
    expect(mockedInvoke).toHaveBeenLastCalledWith("work_item_detail", {
      request: { connection, repoId: 7, number: 1 },
    });
    await workItemCreate({
      connection,
      repoId: 7,
      issueType: "defect",
      title: "title",
      fields: { priority: "high" },
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("work_item_create", {
      request: {
        connection,
        repoId: 7,
        issueType: "defect",
        title: "title",
        fields: { priority: "high" },
      },
    });
    await workItemCommentAdd({ connection, repoId: 7, number: 1, body: "note" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("work_item_comment_add", {
      request: { connection, repoId: 7, number: 1, body: "note" },
    });
    await workItemRelationAdd({
      connection,
      repoId: 7,
      number: 1,
      relationType: "blocks",
      targetNumber: 2,
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("work_item_relation_add", {
      request: { connection, repoId: 7, number: 1, relationType: "blocks", targetNumber: 2 },
    });
    await workItemRelationRemove({
      connection,
      repoId: 7,
      number: 1,
      relationType: "blocks",
      targetNumber: 2,
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("work_item_relation_remove", {
      request: { connection, repoId: 7, number: 1, relationType: "blocks", targetNumber: 2 },
    });
    await workItemLinkedPathsSet({
      connection,
      repoId: 7,
      number: 1,
      paths: ["parts/a.FCStd"],
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("work_item_linked_paths_set", {
      request: { connection, repoId: 7, number: 1, paths: ["parts/a.FCStd"] },
    });
  });

  it("forwards attachment and pull-request workflow requests", async () => {
    await attachmentsList({ connection, repoId: 7, number: 1, path: "a.pdf" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("attachments_list", {
      request: { connection, repoId: 7, number: 1, path: "a.pdf" },
    });
    await attachmentUpload({
      connection,
      repoId: 7,
      number: 1,
      localFilePath: "/tmp/a.pdf",
      path: "a.pdf",
      contentType: "application/pdf",
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("attachment_upload", {
      request: {
        connection,
        repoId: 7,
        number: 1,
        localFilePath: "/tmp/a.pdf",
        path: "a.pdf",
        contentType: "application/pdf",
      },
    });
    await attachmentDownload({ connection, repoId: 7, number: 1, attachmentId: 9 });
    expect(mockedInvoke).toHaveBeenLastCalledWith("attachment_download", {
      request: { connection, repoId: 7, number: 1, attachmentId: 9 },
    });
    await attachmentDelete({ connection, repoId: 7, number: 1, attachmentId: 9 });
    expect(mockedInvoke).toHaveBeenLastCalledWith("attachment_delete", {
      request: { connection, repoId: 7, number: 1, attachmentId: 9 },
    });
    await pullRequestsList({ connection, repoId: 7, state: "open" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("pull_requests_list", {
      request: { connection, repoId: 7, state: "open" },
    });
    await pullRequestCreate({
      connection,
      repoId: 7,
      title: "Brake fix",
      sourceBranch: "feature/brake",
      targetBranch: "main",
      body: "Details",
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("pull_request_create", {
      request: {
        connection,
        repoId: 7,
        title: "Brake fix",
        sourceBranch: "feature/brake",
        targetBranch: "main",
        body: "Details",
      },
    });
    await pullRequestDetail({ connection, repoId: 7, number: 1 });
    expect(mockedInvoke).toHaveBeenLastCalledWith("pull_request_detail", {
      request: { connection, repoId: 7, number: 1 },
    });
    await pullRequestDiff({ connection, repoId: 7, number: 1, limit: 50, offset: 0 });
    expect(mockedInvoke).toHaveBeenLastCalledWith("pull_request_diff", {
      request: { connection, repoId: 7, number: 1, limit: 50, offset: 0 },
    });
    await pullRequestReviewAdd({
      connection,
      repoId: 7,
      number: 1,
      status: "approved",
      body: "lgtm",
    });
    expect(mockedInvoke).toHaveBeenLastCalledWith("pull_request_review_add", {
      request: { connection, repoId: 7, number: 1, status: "approved", body: "lgtm" },
    });
    await pullRequestRequestReview({ connection, repoId: 7, number: 1 });
    expect(mockedInvoke).toHaveBeenLastCalledWith("pull_request_request_review", {
      request: { connection, repoId: 7, number: 1 },
    });
    await pullRequestRelease({ connection, repoId: 7, number: 1, resolution: "source" });
    expect(mockedInvoke).toHaveBeenLastCalledWith("pull_request_release", {
      request: { connection, repoId: 7, number: 1, resolution: "source" },
    });
  });
});
