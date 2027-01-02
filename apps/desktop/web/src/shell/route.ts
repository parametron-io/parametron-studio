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
      /** The pull request that is open first in the work items. */
      pullRequest?: number;
    }
  | { name: "notifications" }
  | { name: "settings" }
  /** The first page of the admin area. */
  | { name: "overview" }
  | { name: "users" }
  | { name: "user"; userId: number; username: string }
  /** For administrators. `projects` are those of the signed-in person. */
  | { name: "admin_projects" }
  | { name: "admin_project"; projectSlug: string; projectName: string }
  /** Of the server. `settings` are those of this Studio. */
  | { name: "server_settings" }
  | { name: "runners" }
  /** The second tab of the runners page. */
  | { name: "jobs" }
  | { name: "runner_add" }
  | { name: "runner"; runnerId: number; runnerName: string }
  | { name: "webhooks" }
  | { name: "tasks" }
  | { name: "activity" }
  | { name: "server" };

export type RunnerRoute = Extract<
  AppRoute,
  { name: "runners" | "jobs" | "runner_add" | "runner" }
>;

export function isRunnerRoute(route: AppRoute): route is RunnerRoute {
  return (
    route.name === "runners" ||
    route.name === "jobs" ||
    route.name === "runner_add" ||
    route.name === "runner"
  );
}

export type UserRoute = Extract<AppRoute, { name: "users" | "user" }>;

export function isUserRoute(route: AppRoute): route is UserRoute {
  return route.name === "users" || route.name === "user";
}

export type AdminProjectRoute = Extract<AppRoute, { name: "admin_projects" | "admin_project" }>;

export function isAdminProjectRoute(route: AppRoute): route is AdminProjectRoute {
  return route.name === "admin_projects" || route.name === "admin_project";
}

/** The pages behind "Admin". */
export type AdminRoute =
  | UserRoute
  | AdminProjectRoute
  | RunnerRoute
  | Extract<AppRoute, { name: "overview" | "server_settings" | "webhooks" | "tasks" | "activity" | "server" }>;

export function isAdminRoute(route: AppRoute): route is AdminRoute {
  return (
    isUserRoute(route) ||
    isAdminProjectRoute(route) ||
    isRunnerRoute(route) ||
    route.name === "overview" ||
    route.name === "server_settings" ||
    route.name === "webhooks" ||
    route.name === "tasks" ||
    route.name === "activity" ||
    route.name === "server"
  );
}

const PLAIN_ROUTES = [
  "projects",
  "notifications",
  "settings",
  "overview",
  "users",
  "admin_projects",
  "server_settings",
  "runners",
  "jobs",
  "runner_add",
  "webhooks",
  "tasks",
  "activity",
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
    candidate.name === "admin_project" &&
    typeof candidate.projectSlug === "string" &&
    typeof candidate.projectName === "string"
  ) {
    return {
      name: "admin_project",
      projectSlug: candidate.projectSlug,
      projectName: candidate.projectName,
    };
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
      ...(typeof candidate.pullRequest === "number" ? { pullRequest: candidate.pullRequest } : {}),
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
