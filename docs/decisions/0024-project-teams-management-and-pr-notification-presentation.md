# ADR 0024: Project Teams Management and PR Notification Presentation

## Status

Accepted. The form for a new user and `user_create` were replaced by
[ADR 0043](0043-admin-users-page.md).

## Context

PDM #112/#114 added dynamic PR notification recipient roles and actor
exclusion; PDM exposes users, project users, and team membership endpoints.
Studio #48 adds simple project team management and readable presentation for
the four Step 5 PR notification events.

## Decision

- **Typed PDM/IPC/Tauri layer (PDM contracts verified):**
  - Reused existing Rust PDM client methods `create_user` (`POST /api/v1/users`)
    and `list_users` (`GET /api/v1/users`) without rewriting them.
  - Added `PdmClient::list_project_users`,
    `PdmClient::list_team_members` (`GET /projects/{project}/teams/{team}/members`),
    and `PdmClient::replace_team_members` (`PUT` same path with `user_ids`).
  - Added IPC/Tauri commands `user_create`, `users_list`, `project_users`,
    `project_team_members_list`, and `project_team_members_replace`, mapping
    safe user fields (id, username, email, isInstanceAdmin, disabled, createdAt)
    and team member fields; create-user requests keep passwords only in the
    request path and never return/log them. Existing `GET /teams` client method
    (`list_project_teams`) is untouched.
- **Teams tab:** Project view adds a `Teams` tab. It lists existing project
  teams (select) and their members, supports removing members, adding an
  existing available user (from project users and optionally instance-admin
  user list) via full-set `PUT` replacement, and creating a user via a minimal
  Username/Email/Password dialog that then assigns the created user to the
  selected team. No new-team creation, team deletion, custom RBAC editing, SMTP,
  password reset, or TOTP UI is added.
- **PDM source of truth/refusals:** Membership and user creation calls go
  directly to PDM; Studio displays PDM refusals clearly (`forbidden` for team
  membership vs instance-admin-only user creation, `user_exists`, invalid
  username/email/password messages, `user_not_found`, `team_not_found`,
  `self_lockout`, archived project, session/network errors) and preserves
  pending form/selection values.
- **Guards:** Loading/empty/error+Retry/forbidden states; offline preserves
  loaded teams/members/users and disables all mutations/requests with an
  offline notice; all mutations (add/remove/create) share one synchronous
  single-flight guard plus disabled controls; form Enter and double-click send
  one request; effects clean up stale loads; mutations capture mounted/auth/
  connection/server+username identity and ignore late responses after session
  expiry or user/server change.
- **Notification presentation:** NotificationInbox presents
  `pr.review_requested`, `pr.changes_requested`, `pr.approved`, and `pr.merged`
  with human labels (Review requested / Changes requested / Approved / Merged),
  a `Pull request #N` target line, and human summaries derived from the PR
  target/payload number; the raw technical project/repo/actor ID meta stack and
  raw event-type badge are not shown for these four events. Other event types
  keep existing presentation. Live toast summaries use the same readable text.
- **Out of scope:** Creating/deleting teams, custom RBAC role editing, SMTP
  configuration, password reset, TOTP.

## Consequences

- Project admins/instance admins can manage users and existing team membership
  from Studio while PDM remains the enforcement source.
- PR review notifications are readable without exposing raw identifiers.

## Verification

- Core/desktop tests cover typed project users/team member endpoints/body
  mapping and Tauri commands (including create-user password redaction).
- Frontend tests cover Teams loading/empty/error/forbidden/offline states,
  adding existing users and removing members with PDM refusal mapping,
  create-user validation/double-click/Enter guard and instance-admin refusal,
  team selector/member fetch, stale-response guards after session/server change,
  typed IPC wrappers, project-page Teams tab, and readable rendering of all four
  PR notification event types with no raw ID meta stack.
- Screenshots: Teams page, Create user dialog, and four PR notifications in
  dark/light 960×640 (`docs/screenshots/0024-*.png`).
