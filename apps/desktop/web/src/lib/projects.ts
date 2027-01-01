import { invoke } from "./invoke";

import type { BrowseProject } from "./browse";
import type { AuthConnectionRequest } from "./ipc";

export type ProjectVisibility = "private" | "internal" | "public";

export interface CreateProjectRequest {
  connection: AuthConnectionRequest;
  name: string;
  slug: string;
  visibility?: ProjectVisibility;
}

export interface ProjectStorageResponse {
  usedBytes: number;
  /** Missing means no limit. */
  limitBytes?: number;
}

export async function projectStorage(request: {
  connection: AuthConnectionRequest;
  project: string;
}): Promise<ProjectStorageResponse> {
  return invoke<ProjectStorageResponse>("project_storage", { request });
}

export async function createProject(request: CreateProjectRequest): Promise<BrowseProject> {
  return invoke<BrowseProject>("create_project", { request });
}
