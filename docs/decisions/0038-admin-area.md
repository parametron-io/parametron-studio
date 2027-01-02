# ADR 0038: Admin Area

## Status

Accepted. The runner screens of [ADR 0037](0037-runner-screens.md) are its first page.

## Context

Everything that an administrator does on a server gets a page in Studio. The pages
need one menu and should look and behave alike. The design is
[mockup.html](../design/admin/mockup.html). Its runner page is only a sketch: the
design of the runner pages stays in [docs/design/runners](../design/runners/mockup.html).

## Decision

- **The menu has only pages that exist** (`features/admin/adminPages.ts`). A new page
  adds its entry there. The order is Overview, Users, Projects, Settings | Runners,
  Webhooks, Tasks | Activity, Server. A group without entries has no line.
- **"Admin" opens the first page,** and later the page that was open last on the same
  server. This is in memory only.
- **One frame for all pages:** `AdminPage` shows title, text, buttons, loading, errors
  and a lost connection. `useAdminData` loads the data again while the window is
  visible and drops late answers.
- **The page scrolls, the menu stays.** Below 760 px the menu is a row above the page.
- **When the admin role is lost** while the area is open, it says so and offers the way
  to the projects. Studio notices it when the server answers `forbidden`, or when it
  checks the session. Who is not an administrator when a page of the area is opened,
  for example through the history, is led to the projects.

## Consequences

- The smallest window is 960 px wide, so the row is seen only when the page is zoomed.
- The runner pages are 204 px narrower in the same window. "Add a runner" has one
  column up to a window of 1064 px instead of 860 px.

## Verification

Frontend tests cover the menu, the last page, the lost role and the history. The
pictures in [screenshots](../design/admin/screenshots) show the mockup next to the web
frontend, which ran in Chromium with sample answers.
