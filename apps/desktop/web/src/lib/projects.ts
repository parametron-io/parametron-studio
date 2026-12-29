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

export async function createProject(request: CreateProjectRequest): Promise<BrowseProject> {
  return invoke<BrowseProject>("create_project", { request });
}
