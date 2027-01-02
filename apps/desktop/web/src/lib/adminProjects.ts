import type { SettingsPerson } from "./adminSettings";
import { invoke } from "./invoke";
import type { AuthConnectionRequest } from "./ipc";

/** Missing limits mean no limit. */
export interface AdminProject {
  id: number;
  slug: string;
  name: string;
  owner: SettingsPerson;
  visibility: string;
  archived: boolean;
  repositories: number;
  maxRepositories?: number;
  storageUsedBytes: number;
  storageLimitBytes?: number;
  lastChangeAt?: string;
  /** Repositories that a deactivated user has checked out. */
  blockedRepositories: number;
}

export interface RepositoryHolder {
  userId: number;
  username: string;
  since: string;
  /** The user is deactivated. */
  disabled: boolean;
}

export interface AdminRepository {
  id: number;
  slug: string;
  name: string;
  /** With its history and the files it shares with others. */
  sizeBytes: number;
  visibility: string;
  visibilityFollowsProject: boolean;
  /** Missing means no limit. */
  maxFileBytes?: number;
  deleteMergedBranch: boolean;
  archived: boolean;
  lastChangeAt?: string;
  checkedOut: RepositoryHolder[];
}

export interface AdminProjectDetail {
  project: AdminProject;
  approvals: number;
  askAgain: boolean;
  repositories: AdminRepository[];
  /** Number of the open pull request with a change of the approvals. */
  approvalsPullRequest?: number;
}

/** `project` and `repository` are slugs. */
interface InProject {
  connection: AuthConnectionRequest;
  project: string;
}

interface InRepository extends InProject {
  repository: string;
}

/** Only what is there is changed. `null` is no limit. */
export interface ProjectChanges {
  name?: string;
  visibility?: string;
  ownerId?: number;
  storageLimitBytes?: number | null;
  maxRepositories?: number | null;
}

/** Only what is there is changed. `null` is no limit. */
export interface RepositoryChanges {
  /** `project` follows the project. */
  visibility?: string;
  maxFileBytes?: number | null;
  deleteMergedBranch?: boolean;
}

/** Rejects with `server_too_old` when the server does not know this. */
export async function adminProjectsList(
  connection: AuthConnectionRequest,
): Promise<AdminProject[]> {
  const { projects } = await invoke<{ projects: AdminProject[] }>("admin_projects_list", {
    request: connection,
  });
  return projects;
}

export async function adminProjectGet(request: InProject): Promise<AdminProjectDetail> {
  return invoke<AdminProjectDetail>("admin_project_get", { request });
}

/** The server uses its defaults for the rest. */
export async function adminProjectCreate(request: {
  connection: AuthConnectionRequest;
  slug: string;
  name: string;
  ownerId: number;
}): Promise<{ slug: string; name: string }> {
  return invoke("admin_project_create", { request });
}

export async function adminProjectUpdate(request: InProject & ProjectChanges): Promise<void> {
  await invoke("admin_project_update", { request });
}

/** Opens or updates a pull request, and returns its number. */
export async function adminProjectApprovals(
  request: InProject & { approvals: number; askAgain: boolean },
): Promise<number> {
  const { pullRequest } = await invoke<{ pullRequest: number }>("admin_project_approvals", {
    request,
  });
  return pullRequest;
}

/** Without `repository` the whole project. */
export async function adminProjectArchive(
  request: InProject & { repository?: string; archived: boolean },
): Promise<void> {
  await invoke("admin_project_archive", { request });
}

export async function adminProjectDelete(request: InProject): Promise<void> {
  await invoke("admin_project_delete", { request });
}

export async function adminRepositoryUpdate(
  request: InRepository & RepositoryChanges,
): Promise<void> {
  await invoke("admin_repository_update", { request });
}

/** Rejects with `not_checked_out` when the person has nothing any more. */
export async function adminRepositoryRelease(
  request: InRepository & { userId: number },
): Promise<void> {
  await invoke("admin_repository_release", { request });
}
