import type { AdminRoute } from "../../shell/route";
import { catalogue } from "../../ui";

export type AdminPageName = "runners";

export interface AdminMenuEntry {
  page: AdminPageName;
  title: string;
  /** Where the entry leads. */
  route: AdminRoute;
}

/**
 * The menu of the admin area. Only pages that exist are in it. The order is
 * Overview, Users, Projects, Settings | Runners, Webhooks, Tasks | Activity, Server.
 */
export const ADMIN_MENU: AdminMenuEntry[][] = [
  [],
  [{ page: "runners", title: catalogue.runners.title, route: { name: "runners" } }],
  [],
];

export const FIRST_ADMIN_ROUTE: AdminRoute = ADMIN_MENU.flat()[0].route;

const PAGES: Record<AdminRoute["name"], AdminPageName> = {
  runners: "runners",
  runner_add: "runners",
  runner: "runners",
};

/** The entry of the menu that a page belongs to. */
export function adminPageOf(route: AdminRoute): AdminPageName {
  return PAGES[route.name];
}
