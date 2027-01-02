import { Fragment } from "react";

import type { AdminRoute } from "../../shell/route";
import { catalogue } from "../../ui";
import { ADMIN_MENU, adminPageOf, type AdminMenuEntry } from "./adminPages";
import "./admin.css";

export function AdminMenu({
  route,
  onNavigate,
  menu = ADMIN_MENU,
}: {
  route: AdminRoute;
  onNavigate: (route: AdminRoute) => void;
  menu?: AdminMenuEntry[][];
}) {
  const current = adminPageOf(route);
  return (
    <nav className="admin-menu" aria-label={catalogue.nav.admin}>
      {menu
        .filter((group) => group.length > 0)
        .map((group, index) => (
          <Fragment key={group[0].page}>
            {index > 0 && <hr />}
            {group.map((entry) => (
              <button
                key={entry.page}
                type="button"
                aria-current={entry.page === current ? "page" : undefined}
                onClick={() => {
                  if (entry.route.name !== route.name) {
                    onNavigate(entry.route);
                  }
                }}
              >
                {entry.title}
              </button>
            ))}
          </Fragment>
        ))}
    </nav>
  );
}
