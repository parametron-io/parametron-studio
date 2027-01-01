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
  | { name: "settings" }
  | { name: "users" }
  | { name: "user"; userId: number; username: string }
  /** Of the server. `settings` are those of this Studio. */
  | { name: "server_settings" }
  | { name: "runners" }
  | { name: "runner_add" }
  | { name: "runner"; runnerId: number; runnerName: string }
  | { name: "server" };

export type RunnerRoute = Extract<AppRoute, { name: "runners" | "runner_add" | "runner" }>;

export function isRunnerRoute(route: AppRoute): route is RunnerRoute {
  return route.name === "runners" || route.name === "runner_add" || route.name === "runner";
}

export type UserRoute = Extract<AppRoute, { name: "users" | "user" }>;

export function isUserRoute(route: AppRoute): route is UserRoute {
  return route.name === "users" || route.name === "user";
}

/** The pages behind "Admin". */
export type AdminRoute =
  | UserRoute
  | RunnerRoute
  | Extract<AppRoute, { name: "server_settings" | "server" }>;

export function isAdminRoute(route: AppRoute): route is AdminRoute {
  return (
    isUserRoute(route) ||
    isRunnerRoute(route) ||
    route.name === "server_settings" ||
    route.name === "server"
  );
}

const PLAIN_ROUTES = [
  "projects",
  "notifications",
  "settings",
  "users",
  "server_settings",
  "runners",
  "runner_add",
  "server",
] as const;

export function parseRoute(value: unknown): AppRoute {
  if (typeof value !== "object" || value === null) {
    return { name: "projects" };
  }
  const candidate = value as Partial<AppRoute> & Record<string, unknown>;
  const plain = PLAIN_ROUTES.find((name) => name === candidate.name);
  if (plain) {
    return { name: plain };
  }
  if (
    candidate.name === "user" &&
    typeof candidate.userId === "number" &&
    typeof candidate.username === "string"
  ) {
    return { name: "user", userId: candidate.userId, username: candidate.username };
  }
  if (
    candidate.name === "runner" &&
    typeof candidate.runnerId === "number" &&
    typeof candidate.runnerName === "string"
  ) {
    return { name: "runner", runnerId: candidate.runnerId, runnerName: candidate.runnerName };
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
