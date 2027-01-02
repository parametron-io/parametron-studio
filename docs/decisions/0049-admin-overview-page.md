# ADR 0049: Overview Page for Administrators

## Status

Accepted

## Context

An admin wants to see on one page whether something needs them, and on a new server
what to do first. Everything on the page is already known to another admin page, and
the server has no request for a summary.

## Decision

- The page asks six lists at once: server, users, projects, runners, webhooks and
  tasks. Each loads, fails and refreshes on its own, every 60 seconds. A part that
  fails has a row with "Try again", and "Nothing needs you" appears only when every
  part is known.
- The list of projects says how many repositories are checked out by a deactivated
  user. Only those projects are asked for who it is.
- The rows are made in `features/overview/overviewText.ts`. What the Tasks page does
  with its tasks is in `features/tasks/useTasks.ts`, and both pages use it. While a
  backup runs, the tasks are asked every three seconds, as on the Tasks page.
- A runner that needs an update gets no work, so it counts as a runner with a
  problem. An archived project takes no check-ins, so a full one is left out. So is a
  webhook that is off.
- The first steps are shown as long as there is no project. With the first project the
  normal page comes, also when the admin is the only user: one person can use a server
  alone and has to see a failed backup. "Backups are off" is a row there.
- "Add the first person" is done with a second person. The account of the server itself
  is not one. Email is done when it is set up, also before
  the first message was sent.
- "Review the settings" is done when the Settings page of this server has loaded once.
  `state.json` keeps the address of the server in `settingsSeen`.
- "New user", "New project" and "Choose a time" open the dialogs of the other pages
  here. Without a backup folder "Choose a time" opens the Tasks page, which says what
  is missing.
- The page is the first one of the menu, so "Admin" opens it. After that ADR 0038
  stays valid: "Admin" goes back to the page that was open last.

## Consequences

- A server that is too old for one part still shows the others.
- On another computer "Review the settings" is open again until the page was opened
  there.
