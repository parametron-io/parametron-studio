import type { AdminRoute } from "../../shell/route";
import { catalogue } from "../../ui";

export type AdminPageName =
  | "overview"
  | "users"
  | "projects"
  | "settings"
  | "runners"
  | "webhooks"
  | "tasks"
  | "activity"
  | "server";

export interface AdminMenuEntry {
  page: AdminPageName;
  title: string;
  /** Where the entry leads. */
  route: AdminRoute;
}

/**
 * The menu of the admin area. The first page is the one that "Admin" opens.
 */
export const ADMIN_MENU: AdminMenuEntry[][] = [
  [
    { page: "overview", title: catalogue.overview.menu, route: { name: "overview" } },
    { page: "users", title: catalogue.users.title, route: { name: "users" } },
    {
      page: "projects",
      title: catalogue.adminProjects.title,
      route: { name: "admin_projects" },
    },
    {
      page: "settings",
      title: catalogue.serverSettings.title,
      route: { name: "server_settings" },
    },
  ],
  [
    { page: "runners", title: catalogue.runners.title, route: { name: "runners" } },
    { page: "webhooks", title: catalogue.webhooks.title, route: { name: "webhooks" } },
    { page: "tasks", title: catalogue.tasks.title, route: { name: "tasks" } },
  ],
  [
    { page: "activity", title: catalogue.activity.title, route: { name: "activity" } },
    { page: "server", title: catalogue.adminServer.title, route: { name: "server" } },
  ],
];

export const FIRST_ADMIN_ROUTE: AdminRoute = ADMIN_MENU.flat()[0].route;

const PAGES: Record<AdminRoute["name"], AdminPageName> = {
  overview: "overview",
  users: "users",
  user: "users",
  admin_projects: "projects",
  admin_project: "projects",
  server_settings: "settings",
  runners: "runners",
  jobs: "runners",
  runner_add: "runners",
  runner: "runners",
  webhooks: "webhooks",
  tasks: "tasks",
  activity: "activity",
  server: "server",
};

/** The entry of the menu that a page belongs to. */
export function adminPageOf(route: AdminRoute): AdminPageName {
  return PAGES[route.name];
}
