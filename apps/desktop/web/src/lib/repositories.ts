import { invoke } from "./invoke";

import type { BrowseRepository } from "./browse";
import type { AuthConnectionRequest } from "./ipc";
import type { ProjectVisibility } from "./projects";

export interface CreateRepositoryRequest {
  connection: AuthConnectionRequest;
  project: string;
  slug: string;
  visibility?: ProjectVisibility;
}

export async function createRepository(
  request: CreateRepositoryRequest,
): Promise<BrowseRepository> {
  return invoke<BrowseRepository>("create_repository", { request });
}
