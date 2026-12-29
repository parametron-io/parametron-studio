# ADR 0023: Minimal Project Workflows Approval Settings Page

## Status

Accepted

## Context

PDM #111/#113 exposed project team listing plus read/update approval settings
that open or update a `.parametron` settings pull request. Studio #47 exposes a
minimal project **Workflows** page without letting Studio read/write YAML or
compute policy rules.

## Decision

- **Typed PDM/IPC/Tauri layer:** Added `PdmClient` models/methods for
  `GET /api/v1/projects/{project}/teams` (`list_project_teams`),
  `GET /api/v1/projects/{project}/settings/approval`
  (`get_project_approval_settings`, resolving `team`, `needed`, `ask_again`,
  `defaulted`, `reason`), and `PUT /api/v1/projects/{project}/settings/approval`
  (`update_project_approval_settings`, mapping the PDM update result summary and
  nested PR summary). IPC/Tauri commands `project_teams`,
  `project_approval_settings_get`, and `project_approval_settings_update`
  expose the contract to Studio's typed frontend wrappers
  (`listProjectTeams`, `getApprovalSettings`, `updateApprovalSettings`).
- **Project page navigation:** The project view has `Repositories` and
  `Workflows` tabs. The Workflows page contains only the three requested fields:
  1. **Who reviews** — select populated from existing project teams (slug value,
     team name label);
  2. **Approvals needed** — select with `0`, `1`, `2`, `3`;
  3. **Ask again after a new check-in** — checkbox toggle.
  No YAML editor, workflow diagram editor, team creation, repo override, or
  arbitrary policy text editing is added.
- **Save behavior:** Saving submits the typed PUT request with the selected
  team/needed/ask_again values. Studio never writes YAML locally or recomputes
  policy; PDM validates and opens/updates the config PR. The page shows an
  explicit success summary: whether PDM **opened** or **updated** a
  `.parametron` settings pull request, with PR number, state, branch, target
  branch, and title. Form values persist after save/error/offline.
- **Loading/error/forbidden/offline:** Initial load shows a loading status and
  loads teams + approval settings together. Forbidden load shows a permission
  empty state; other load errors show error + Retry. Save refusals map to clear
  messages (`invalid_team`, `invalid_needed`, `invalid_policy`, `forbidden`,
  archived/missing project, session/network) while preserving field values.
  Offline skips fetching/saving, preserves loaded values, shows an offline
  notice, and disables fields/save.
- **Guards:** Save uses a synchronous single-flight ref + disabled button so
  double click/Enter sends one PUT. Effects clean up stale load responses on
  unmount/session/repository/connection change; save captures mounted,
  authenticated, online, connection base URL, and server+username identity and
  ignores late responses after session expiry or user/server change.

## Consequences

- Project admins can change approval settings from Studio without touching YAML
  or a terminal; PDM remains the sole validator and PR opener.
- The UI is intentionally limited to three fields and reflects the config PR
  status returned by PDM.

## Verification

- Core/desktop tests cover typed PDM team/approval request/response contracts
  and Tauri command mappings.
- Frontend tests cover loading, three-field rendering, saving needed `0` and
  `2`/ask-again updates with opened/updated `.parametron` PR summaries,
  double-click/Enter single-flight, invalid/refused/forbidden responses with
  preserved values, forbidden load state, offline preservation/no calls,
  session-expiry and server/user stale-response guards, typed IPC wrappers, and
  project-page Workflows tab navigation.
- Screenshots: Workflows form, saved `.parametron` PR summary, and offline state
  in dark/light 960×640 (`docs/screenshots/0023-*.png`).
