import { invoke } from "./invoke";

import type { AuthConnectionRequest } from "./ipc";

export interface WorkItemAttachmentIpc {
  id: number;
  workItemId: number;
  repoId: number;
  projectId: number;
  path: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  uploadedBy: number;
  createdAt: string;
}

export interface WorkItemRelationIpc {
  id: number;
  srcItemId: number;
  dstItemId: number;
  relationType: string;
  srcNumber: number;
  dstNumber: number;
  createdAt: string;
}

export interface WorkItemReviewIpc {
  id: number;
  workItemId: number;
  reviewerId: number;
  reviewerUsername: string;
  status: string;
  commitSha: string;
  body: string;
  createdAt: string;
}

export interface WorkItemCommentIpc {
  id: number;
  workItemId: number;
  authorId: number;
  authorUsername: string;
  body: string;
  createdAt: string;
}

export interface PullRequestBlockerIpc {
  code: string;
  message: string;
  details?: unknown;
}

export interface PullRequestMergeabilityIpc {
  mergeable: boolean;
  blockers: PullRequestBlockerIpc[];
}

export interface WorkItemIpc {
  id: number;
  repoId: number;
  number: number;
  kind: string;
  issueTypeSlug: string;
  title: string;
  body: string;
  state: string;
  authorId: number;
  sourceBranch: string;
  targetBranch: string;
  headSha: string;
  labels: string[];
  fields: unknown;
  linkedPaths: string[];
  attachments: WorkItemAttachmentIpc[];
  relations: WorkItemRelationIpc[];
  reviews: WorkItemReviewIpc[];
  mergeability?: PullRequestMergeabilityIpc;
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
}

export interface WorkItemsListRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  kind?: string;
  state?: string;
  issueType?: string;
  hasAttachments?: boolean;
  attachmentPath?: string;
  attachmentContentType?: string;
  limit?: number;
  offset?: number;
}

export interface WorkItemsListResponse {
  workItems: WorkItemIpc[];
  total: number;
  limit: number;
  offset: number;
}

export interface WorkItemDetailRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
}

export interface WorkItemDetailResponse {
  workItem: WorkItemIpc;
  comments: WorkItemCommentIpc[];
}

export interface WorkItemCreateRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  issueType: string;
  title: string;
  body?: string;
  labels?: string[];
  fields?: unknown;
}

export interface WorkItemPatchRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
  title?: string;
  body?: string;
  state?: string;
  labels?: string[];
  fields?: unknown;
}

export interface WorkItemCommentAddRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
  body: string;
}

export interface WorkItemRelationAddRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
  relationType: string;
  targetNumber: number;
}

export interface WorkItemRelationRemoveRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
  relationType: string;
  targetNumber: number;
}

export interface WorkItemLinkedPathsSetRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
  paths: string[];
}

export interface WorkItemLinkedPathsResponse {
  workItemId: number;
  number: number;
  paths: string[];
}

export interface AttachmentsListRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
  path?: string;
  contentType?: string;
  sha256?: string;
}

export interface AttachmentsListResponse {
  workItemId: number;
  number: number;
  attachments: WorkItemAttachmentIpc[];
}

export interface AttachmentUploadRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
  localFilePath: string;
  path: string;
  contentType: string;
}

export interface AttachmentUploadResponse {
  attachment: WorkItemAttachmentIpc;
  uploaded: boolean;
  skippedPresent: boolean;
}

export interface AttachmentDownloadRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
  attachmentId: number;
}

export interface AttachmentDownloadResponse {
  attachment: WorkItemAttachmentIpc;
  cacheHit: boolean;
  repairedCorrupt: boolean;
  bytesDownloaded: number;
  textContent?: string;
  textTruncated: boolean;
}

export interface AttachmentDeleteRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
  attachmentId: number;
}

export interface PullRequestsListRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  state?: string;
}

export interface PullRequestsListResponse {
  pullRequests: WorkItemIpc[];
  total: number;
  limit: number;
  offset: number;
}

export interface PullRequestCreateRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  title: string;
  sourceBranch: string;
  targetBranch: string;
  body?: string;
  labels?: string[];
}

export interface PullRequestDiffRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
  path?: string;
  limit?: number;
  offset?: number;
}

export interface PullRequestFileDiffIpc {
  path: string;
  changeType: string;
  binary: boolean;
  oldSha256?: string;
  oldSizeBytes: number;
  newSha256?: string;
  newSizeBytes: number;
  diff: string;
  binarySummary: string;
  truncated: boolean;
}

export interface PullRequestDiffResponse {
  repoId: number;
  baseSha: string;
  commitSha: string;
  files: PullRequestFileDiffIpc[];
  total: number;
  limit: number;
  offset: number;
}

export interface PullRequestDetailRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
}

export interface PullRequestDetailResponse {
  pullRequest: WorkItemIpc;
  reviews: WorkItemReviewIpc[];
}

export interface PullRequestRequestReviewRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
}

export interface PullRequestReviewRequestResultIpc {
  id: number;
  repoId: number;
  workItemId: number;
  pullRequestNumber: number;
  requestedBy: number;
  requestedByUsername?: string;
  sourceHead: string;
  dismissedReviewIds: number[];
  dismissedCount: number;
  remainingCurrentHeadReviewIds: number[];
  createdAt: string;
}

export interface PullRequestReviewRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
  status: string;
  body?: string;
  commitSha?: string;
}

export interface PullRequestReleaseRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  number: number;
  resolution?: string;
}

export async function workItemsList(
  request: WorkItemsListRequest,
): Promise<WorkItemsListResponse> {
  return invoke<WorkItemsListResponse>("work_items_list", { request });
}

export async function workItemDetail(
  request: WorkItemDetailRequest,
): Promise<WorkItemDetailResponse> {
  return invoke<WorkItemDetailResponse>("work_item_detail", { request });
}

export async function workItemCreate(
  request: WorkItemCreateRequest,
): Promise<WorkItemIpc> {
  return invoke<WorkItemIpc>("work_item_create", { request });
}

export async function workItemPatch(
  request: WorkItemPatchRequest,
): Promise<WorkItemIpc> {
  return invoke<WorkItemIpc>("work_item_patch", { request });
}

export async function workItemCommentAdd(
  request: WorkItemCommentAddRequest,
): Promise<WorkItemCommentIpc> {
  return invoke<WorkItemCommentIpc>("work_item_comment_add", { request });
}

export async function workItemRelationAdd(
  request: WorkItemRelationAddRequest,
): Promise<WorkItemRelationIpc> {
  return invoke<WorkItemRelationIpc>("work_item_relation_add", { request });
}

export async function workItemRelationRemove(
  request: WorkItemRelationRemoveRequest,
): Promise<{ removed: boolean }> {
  return invoke<{ removed: boolean }>("work_item_relation_remove", { request });
}

export async function workItemLinkedPathsSet(
  request: WorkItemLinkedPathsSetRequest,
): Promise<WorkItemLinkedPathsResponse> {
  return invoke<WorkItemLinkedPathsResponse>("work_item_linked_paths_set", { request });
}

export async function attachmentsList(
  request: AttachmentsListRequest,
): Promise<AttachmentsListResponse> {
  return invoke<AttachmentsListResponse>("attachments_list", { request });
}

export async function attachmentUpload(
  request: AttachmentUploadRequest,
): Promise<AttachmentUploadResponse> {
  return invoke<AttachmentUploadResponse>("attachment_upload", { request });
}

export async function attachmentDownload(
  request: AttachmentDownloadRequest,
): Promise<AttachmentDownloadResponse> {
  return invoke<AttachmentDownloadResponse>("attachment_download", { request });
}

export async function attachmentDelete(
  request: AttachmentDeleteRequest,
): Promise<WorkItemAttachmentIpc> {
  return invoke<WorkItemAttachmentIpc>("attachment_delete", { request });
}

export async function pullRequestsList(
  request: PullRequestsListRequest,
): Promise<PullRequestsListResponse> {
  return invoke<PullRequestsListResponse>("pull_requests_list", { request });
}

export async function pullRequestCreate(
  request: PullRequestCreateRequest,
): Promise<WorkItemIpc> {
  return invoke<WorkItemIpc>("pull_request_create", { request });
}

export async function pullRequestDetail(
  request: PullRequestDetailRequest,
): Promise<PullRequestDetailResponse> {
  return invoke<PullRequestDetailResponse>("pull_request_detail", { request });
}

export async function pullRequestDiff(
  request: PullRequestDiffRequest,
): Promise<PullRequestDiffResponse> {
  return invoke<PullRequestDiffResponse>("pull_request_diff", { request });
}

export async function pullRequestRequestReview(
  request: PullRequestRequestReviewRequest,
): Promise<PullRequestReviewRequestResultIpc> {
  return invoke<PullRequestReviewRequestResultIpc>("pull_request_request_review", { request });
}

export async function pullRequestReviewAdd(
  request: PullRequestReviewRequest,
): Promise<WorkItemReviewIpc> {
  return invoke<WorkItemReviewIpc>("pull_request_review_add", { request });
}

export async function pullRequestRelease(
  request: PullRequestReleaseRequest,
): Promise<WorkItemIpc> {
  return invoke<WorkItemIpc>("pull_request_release", { request });
}
