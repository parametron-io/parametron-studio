import { invoke } from "./invoke";

import type { AuthConnectionRequest } from "./ipc";

export interface WorkspaceCheckoutRequest {
  connection: AuthConnectionRequest;
  workspaceRoot: string;
  repoId: number;
  projectSlug?: string;
  repoSlug?: string;
  scope?: string;
  branch?: string;
  paths: string[];
  partial: boolean;
  createBranch?: boolean;
}

export interface WorkspaceRepositoryCheckoutRequest {
  connection: AuthConnectionRequest;
  workspaceFolder: string;
  projectSlug: string;
  repoSlug: string;
  repoId: number;
  branch: string;
  createBranch: boolean;
}

export interface WorkspaceLockHolderIpc {
  id: number;
  username: string;
}

export interface WorkspaceRepositoryLockIpc {
  id: number;
  lockGroupId: string;
  scope: string;
  path?: string;
  holder: WorkspaceLockHolderIpc;
  createdAt: string;
  expiresAt?: string;
}

export interface WorkspaceLocksRequest {
  connection: AuthConnectionRequest;
  repoId: number;
}

export interface WorkspaceLocksResponse {
  locks: WorkspaceRepositoryLockIpc[];
}

export interface WorkspaceAppendRequest {
  connection: AuthConnectionRequest;
  workspaceRoot: string;
  paths?: string[];
  partial?: boolean;
}

export interface WorkspaceCheckinRequest {
  connection: AuthConnectionRequest;
  workspaceRoot: string;
  idempotencyKey?: string;
  message?: string;
}

export interface WorkspaceHeartbeatRequest {
  connection: AuthConnectionRequest;
  workspaceRoot: string;
}

export interface WorkspaceTransferLockRequest {
  connection: AuthConnectionRequest;
  workspaceRoot: string;
  lockId: number;
  userId?: number;
  username?: string;
}

export interface WorkspaceReleaseLocksRequest {
  connection: AuthConnectionRequest;
  workspaceRoot: string;
}

export interface WorkspaceLoadRequest {
  workspaceRoot: string;
  /** Answer at once, without looking at the working files. */
  metadataOnly?: boolean;
}

export interface WorkspaceCleanupRequest {
  workspaceRoot: string;
}

export interface WorkspaceLockConflictIpc {
  path: string;
  ownerId: number;
  lockGroupId: string;
  expiresAt?: string;
}

export interface WorkspaceFileIpc {
  path: string;
  sha256: string;
  sizeBytes: number;
  baseCommitSha: string;
  locked: boolean;
  writable: boolean;
  lockId?: number;
  lockGroupId: string;
}

export interface WorkspaceMetadataIpc {
  version: number;
  projectId: number;
  repoId: number;
  projectSlug?: string;
  repoSlug?: string;
  branch: string;
  baseCommitSha: string;
  lockScope: string;
  lockGroupId: string;
  partial: boolean;
  lockExpiresAt?: string;
  conflicts: WorkspaceLockConflictIpc[];
  excludedPaths: string[];
  files: WorkspaceFileIpc[];
  hasPendingCheckin: boolean;
}

export interface WorkspaceChangeIpc {
  action: string;
  path: string;
  sha256?: string;
  sizeBytes: number;
  writable: boolean;
}

export interface WorkspaceLockStateIpc {
  hasLockGroup: boolean;
  lockGroupId: string;
  expiresAt?: string;
  expired: boolean;
}

export interface WorkspaceMaterializedFileIpc {
  path: string;
  sha256: string;
  sizeBytes: number;
  locked: boolean;
  writable: boolean;
  lockId?: number;
  status: string;
  cacheHit: boolean;
  repairedCorrupt: boolean;
  bytesDownloaded: number;
}

export interface WorkspaceCheckoutResponse {
  metadata: WorkspaceMetadataIpc;
  files: WorkspaceMaterializedFileIpc[];
  localConflicts: string[];
  workspacePath?: string;
}

export interface WorkspaceCheckinResultIpc {
  repoId: number;
  branch: string;
  baseCommitSha: string;
  commitSha: string;
  requestHash: string;
  idempotencyKey: string;
  changedPaths: string[];
}

export interface WorkspaceCheckinResponse {
  metadata: WorkspaceMetadataIpc;
  result: WorkspaceCheckinResultIpc;
  uploadedObjects: number;
  skippedPresentObjects: number;
}

export interface WorkspaceHeartbeatResultIpc {
  repoId: number;
  lockGroupId: string;
  extendedPaths: string[];
  expiresAt?: string;
}

export interface WorkspaceHeartbeatResponse {
  metadata: WorkspaceMetadataIpc;
  result: WorkspaceHeartbeatResultIpc;
}

export interface WorkspaceFileLockIpc {
  id: number;
  repoId: number;
  ownerId: number;
  lockGroupId: string;
  scope: string;
  path: string;
  expiresAt?: string;
  createdAt: string;
}

export interface WorkspaceTransferResponse {
  metadata: WorkspaceMetadataIpc;
  lock: WorkspaceFileLockIpc;
}

export interface WorkspaceLockReleaseResultIpc {
  repoId: number;
  lockGroupId: string;
  releasedPaths: string[];
}

export interface WorkspaceReleaseResponse {
  metadata: WorkspaceMetadataIpc;
  result: WorkspaceLockReleaseResultIpc;
}

export interface WorkspaceLoadResponse {
  exists: boolean;
  metadata?: WorkspaceMetadataIpc;
  /** Missing when the working files were not checked. */
  changes?: WorkspaceChangeIpc[] | null;
  lockState?: WorkspaceLockStateIpc;
}

export interface WorkspaceCleanupResponse {
  removed: boolean;
}

export async function workspaceCheckout(
  request: WorkspaceCheckoutRequest,
): Promise<WorkspaceCheckoutResponse> {
  return invoke<WorkspaceCheckoutResponse>("workspace_checkout", { request });
}

export async function workspaceCheckoutRepository(
  request: WorkspaceRepositoryCheckoutRequest,
): Promise<WorkspaceCheckoutResponse> {
  return invoke<WorkspaceCheckoutResponse>("workspace_checkout_repository", { request });
}

export async function workspaceLocks(
  request: WorkspaceLocksRequest,
): Promise<WorkspaceLocksResponse> {
  return invoke<WorkspaceLocksResponse>("workspace_locks", { request });
}

export async function workspaceAppend(
  request: WorkspaceAppendRequest,
): Promise<WorkspaceCheckoutResponse> {
  return invoke<WorkspaceCheckoutResponse>("workspace_append", { request });
}

export async function workspaceCheckin(
  request: WorkspaceCheckinRequest,
): Promise<WorkspaceCheckinResponse> {
  return invoke<WorkspaceCheckinResponse>("workspace_checkin", { request });
}

export async function workspaceHeartbeat(
  request: WorkspaceHeartbeatRequest,
): Promise<WorkspaceHeartbeatResponse> {
  return invoke<WorkspaceHeartbeatResponse>("workspace_heartbeat", { request });
}

export async function workspaceTransferLock(
  request: WorkspaceTransferLockRequest,
): Promise<WorkspaceTransferResponse> {
  return invoke<WorkspaceTransferResponse>("workspace_transfer_lock", { request });
}

export async function workspaceReleaseLocks(
  request: WorkspaceReleaseLocksRequest,
): Promise<WorkspaceReleaseResponse> {
  return invoke<WorkspaceReleaseResponse>("workspace_release_locks", { request });
}

export async function workspaceLoad(
  request: WorkspaceLoadRequest,
): Promise<WorkspaceLoadResponse> {
  return invoke<WorkspaceLoadResponse>("workspace_load", { request });
}

export async function workspaceCleanupMetadata(
  request: WorkspaceCleanupRequest,
): Promise<WorkspaceCleanupResponse> {
  return invoke<WorkspaceCleanupResponse>("workspace_cleanup_metadata", { request });
}
