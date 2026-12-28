import type { BrowseProject, BrowseRepository } from "../lib/browse";

export type RepositorySection = "files" | "workspace" | "work_items";

export type AppRoute =
  | { name: "projects" }
  | { name: "project"; project: BrowseProject }
  | {
      name: "repository";
      project: BrowseProject;
      repository: BrowseRepository;
      section: RepositorySection;
    }
  | { name: "notifications" }
  | { name: "settings" };

export function parseRoute(value: unknown): AppRoute {
  if (typeof value !== "object" || value === null) {
    return { name: "projects" };
  }
  const candidate = value as Partial<AppRoute> & Record<string, unknown>;
  if (candidate.name === "projects" || candidate.name === "notifications" || candidate.name === "settings") {
    return { name: candidate.name };
  }
  if (candidate.name === "project" && typeof candidate.project === "object" && candidate.project !== null) {
    return { name: "project", project: candidate.project as BrowseProject };
  }
  if (
    candidate.name === "repository" &&
    typeof candidate.project === "object" &&
    candidate.project !== null &&
    typeof candidate.repository === "object" &&
    candidate.repository !== null
  ) {
    const section = candidate.section === "workspace" || candidate.section === "work_items" ? candidate.section : "files";
    return {
      name: "repository",
      project: candidate.project as BrowseProject,
      repository: candidate.repository as BrowseRepository,
      section,
    };
  }
  return { name: "projects" };
}

export function routeFromHistoryState(state: unknown): AppRoute {
  if (typeof state === "object" && state !== null && "studioRoute" in state) {
    return parseRoute((state as { studioRoute?: unknown }).studioRoute);
  }
  return { name: "projects" };
}
