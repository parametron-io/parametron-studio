import { invoke } from "./invoke";

import type { AuthConnectionRequest } from "./ipc";

export interface BrowseProjectsRequest {
  connection: AuthConnectionRequest;
  includeArchived?: boolean;
}

export interface BrowseProject {
  id: number;
  slug: string;
  name: string;
  description: string;
  ownerId: number;
  visibility: string;
  configRepoId?: number;
  degradedPolicy: boolean;
  storageQuotaBytes?: number;
  archivedAt?: string;
  deletedAt?: string;
  createdAt: string;
}

export interface BrowseProjectsResponse {
  projects: BrowseProject[];
}

export interface BrowseRepositoriesRequest {
  connection: AuthConnectionRequest;
  project: string;
  includeArchived?: boolean;
}

export interface BrowseRepository {
  id: number;
  projectId: number;
  slug: string;
  name: string;
  description: string;
  defaultBranch: string;
  visibility: string;
  isConfigRepo: boolean;
  forkedFromRepoId?: number;
  forkedFromLabel: string;
  forkedFromSha: string;
  archivedAt?: string;
  createdAt: string;
}

export interface BrowseRepositoriesResponse {
  repositories: BrowseRepository[];
}

export interface BrowseBranchesRequest {
  connection: AuthConnectionRequest;
  repoId: number;
}

export interface BrowseBranch {
  name: string;
  headCommitSha: string;
  default: boolean;
}

export interface BrowseBranchesResponse {
  repoId: number;
  branches: BrowseBranch[];
}

export interface BrowseTreeRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  branch?: string;
  commit?: string;
  path?: string;
  recursive?: boolean;
  limit?: number;
  offset?: number;
}

export interface BrowseTreeEntry {
  path: string;
  name: string;
  entryType: string;
  sha256?: string;
  sizeBytes?: number;
}

export interface BrowseTreeResponse {
  repoId: number;
  branch?: string;
  commitSha: string;
  path: string;
  recursive: boolean;
  entries: BrowseTreeEntry[];
  total: number;
  limit: number;
  offset: number;
}

export interface BrowseFileRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  path: string;
  branch?: string;
  commit?: string;
}

export interface BrowseFileMetadata {
  repoId: number;
  branch?: string;
  commitSha: string;
  path: string;
  sha256: string;
  sizeBytes: number;
  binary: boolean;
}

export interface BrowseFileContentResponse extends BrowseFileMetadata {
  cacheHit: boolean;
  repairedCorrupt: boolean;
  bytesDownloaded: number;
  textContent?: string;
  textTruncated: boolean;
}

export interface BrowseCommitsRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  branch?: string;
  commit?: string;
  limit?: number;
  offset?: number;
}

export interface BrowseCommit {
  sha: string;
  treeSha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authoredAt: string;
  committerName: string;
  committerEmail: string;
  committedAt: string;
  subject: string;
  message: string;
}

export interface BrowseCommitListResponse {
  repoId: number;
  branch?: string;
  startCommitSha: string;
  commits: BrowseCommit[];
  total: number;
  limit: number;
  offset: number;
}

export interface BrowseCommitRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  commitSha: string;
}

export interface BrowseCommitChangesRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  commitSha: string;
  base?: string;
  path?: string;
  limit?: number;
  offset?: number;
}

export interface BrowseChangedPath {
  path: string;
  changeType: string;
  binary: boolean;
  oldSha256?: string;
  oldSizeBytes: number;
  newSha256?: string;
  newSizeBytes: number;
}

export interface BrowseCommitChangesResponse {
  repoId: number;
  commitSha: string;
  baseSha: string;
  changes: BrowseChangedPath[];
  total: number;
  limit: number;
  offset: number;
}

export interface BrowseCommitDiffRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  commitSha: string;
  base?: string;
  path?: string;
  limit?: number;
  offset?: number;
}

export interface BrowseCompareRequest {
  connection: AuthConnectionRequest;
  repoId: number;
  base: string;
  head: string;
  path?: string;
  limit?: number;
  offset?: number;
}

export interface BrowseFileDiff {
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

export interface BrowseDiffResponse {
  repoId: number;
  baseSha: string;
  commitSha: string;
  files: BrowseFileDiff[];
  total: number;
  limit: number;
  offset: number;
}

export async function browseProjects(
  request: BrowseProjectsRequest,
): Promise<BrowseProjectsResponse> {
  return invoke<BrowseProjectsResponse>("browse_projects", { request });
}

export async function browseRepositories(
  request: BrowseRepositoriesRequest,
): Promise<BrowseRepositoriesResponse> {
  return invoke<BrowseRepositoriesResponse>("browse_repositories", { request });
}

export async function browseBranches(
  request: BrowseBranchesRequest,
): Promise<BrowseBranchesResponse> {
  return invoke<BrowseBranchesResponse>("browse_branches", { request });
}

export async function browseTree(request: BrowseTreeRequest): Promise<BrowseTreeResponse> {
  return invoke<BrowseTreeResponse>("browse_tree", { request });
}

export async function browseFileMetadata(
  request: BrowseFileRequest,
): Promise<BrowseFileMetadata> {
  return invoke<BrowseFileMetadata>("browse_file_metadata", { request });
}

export async function browseFileContent(
  request: BrowseFileRequest,
): Promise<BrowseFileContentResponse> {
  return invoke<BrowseFileContentResponse>("browse_file_content", { request });
}

export async function browseCommits(
  request: BrowseCommitsRequest,
): Promise<BrowseCommitListResponse> {
  return invoke<BrowseCommitListResponse>("browse_commits", { request });
}

export async function browseCommit(request: BrowseCommitRequest): Promise<BrowseCommit> {
  return invoke<BrowseCommit>("browse_commit", { request });
}

export async function browseCommitChanges(
  request: BrowseCommitChangesRequest,
): Promise<BrowseCommitChangesResponse> {
  return invoke<BrowseCommitChangesResponse>("browse_commit_changes", { request });
}

export async function browseCommitDiff(
  request: BrowseCommitDiffRequest,
): Promise<BrowseDiffResponse> {
  return invoke<BrowseDiffResponse>("browse_commit_diff", { request });
}

export async function browseCompare(
  request: BrowseCompareRequest,
): Promise<BrowseDiffResponse> {
  return invoke<BrowseDiffResponse>("browse_compare", { request });
}
