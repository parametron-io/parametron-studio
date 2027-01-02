# Documentation Map

Documentation follows one ownership rule:

> one fact -> one canonical documentation owner -> references elsewhere

## Canonical product documentation (`parametron-docs`)

Product-level architecture, ownership boundaries, PDM contracts, and the PDM
design manifest live in `parametron-docs`:

| Topic | Canonical location |
| --- | --- |
| Product system flow and component ownership | [System Overview](https://github.com/parametron-io/parametron-docs/blob/main/docs/architecture/system-overview.md) |
| Repository ownership boundaries | [Repository Boundaries](https://github.com/parametron-io/parametron-docs/blob/main/docs/architecture/repo-boundaries.md) |
| PDM architecture, data model, API surface, phases, and Studio/content-cache contracts | [PDM Design Manifest](https://github.com/parametron-io/parametron-docs/blob/main/docs/pdm/manifest.md) |
| Engine CLI, adapter, and record contracts | [Engine Documentation](https://github.com/parametron-io/parametron-docs/blob/main/docs/engine/README.md) |

## Repository-local documentation (`parametron-studio`)

| Topic | File |
| --- | --- |
| Repository architecture, boundaries, and invariants | [Architecture and Invariants](architecture.md) |
| Local build, toolchain, and bootstrap validation | [Local Development](local-development.md) |
| Test layers, hermetic/opt-in policy, and verification commands | [Testing Strategy](testing-strategy.md) |
| Desktop stack decision (Tauri v2, Rust, React/TypeScript/Vite) | [ADR 0001](../decisions/0001-tauri-v2-rust-react-web-frontend.md) |
| PDM API client, configuration, error, auth token, and retry boundaries | [ADR 0002](../decisions/0002-pdm-api-client-boundary.md) |
| Authentication session, 401/expiry invalidation, and OS-secure credential store | [ADR 0003](../decisions/0003-authentication-session-and-credential-boundary.md) |
| Local content-addressed cache, integrity, concurrency, pins, and bounded GC | [ADR 0004](../decisions/0004-local-content-cache-integrity-and-gc.md) |
| Read-only repository browsing UI, virtualization, and cached file preview | [ADR 0005](../decisions/0005-read-only-repository-browsing-ui.md) |
| Workspace checkout, check-in, and lock workflows | [ADR 0006](../decisions/0006-workspace-checkout-checkin-and-locks.md) |
| Workspace checkout/append/check-in/lock guide and opt-in real PDM test | [Workspace Flows](workspace-flows.md) |
| Notification SSE stream, in-app inbox, filters, and read-state UX | [ADR 0007](../decisions/0007-notification-sse-inbox-and-read-state.md) |
| Notifications integration guide and verification | [Notifications Guide](notifications.md) |
| WorkItem/attachment/pull-request workflow ADR | [ADR 0008](../decisions/0008-workitem-attachment-pr-workflow-foundations.md) |
| WorkItem, attachment, and pull-request workflow guide | [Work Items and Pull Requests Guide](work-items-and-pull-requests.md) |
| Safe local CAD application launch ADR | [ADR 0009](../decisions/0009-safe-local-cad-application-opening.md) |
| Local CAD application launch configuration and safety guide | [CAD Application Launch Guide](cad-application-launch.md) |
| Desktop UX hardening, performance budgets, accessibility, diagnostics ADR | [ADR 0010](../decisions/0010-desktop-ux-hardening-budgets-accessibility-diagnostics.md) |
| Measured performance benchmarks, budgets, and diagnostics guide | [Performance Benchmarks](performance-benchmarks.md) |
| Desktop packaging, release artifacts, signing/update boundary ADR | [ADR 0011](../decisions/0011-desktop-packaging-release-artifacts-and-update-boundary.md) |
| Packaging, artifact naming, smoke checks, and release workflow guide | [Release Packaging Guide](release-packaging.md) |
| Typed Tauri IPC command/event transport contract | [ADR 0012](../decisions/0012-typed-tauri-ipc-and-event-transport.md) |
| Brand theme tokens, bundled fonts, UI catalogue and shared components | [ADR 0013](../decisions/0013-brand-theme-bundled-fonts-and-shared-ui-foundation.md) |
| Top bar, project/repository navigation, scoped existing features, settings/profile | [ADR 0014](../decisions/0014-top-bar-and-project-repository-navigation-shell.md) |
| First-run setup, saved settings, dedicated sign-in, session-return behavior | [ADR 0015](../decisions/0015-first-run-setup-settings-and-sign-in.md) |
| Projects page states/filter and project creation workflow | [ADR 0016](../decisions/0016-projects-page-and-project-creation.md) |
| Repositories list, repository creation, and empty repository state | [ADR 0017](../decisions/0017-repositories-page-and-repository-creation.md) |
| Repository-scope checkout workspace, Working on list, lock holder state | [ADR 0018](../decisions/0018-repository-checkout-workspace-and-lock-state.md) |
| Workspace changes ignore helper, check-in message, failed-intent recovery | [ADR 0019](../decisions/0019-workspace-changes-checkin-message-and-recovery.md) |
| Open in FreeCAD fallback and automatic local change refresh | [ADR 0020](../decisions/0020-open-in-freecad-and-automatic-change-refresh.md) |
| Pull request creation, PDM mergeability checklist, and changed files diff | [ADR 0021](../decisions/0021-pull-request-creation-mergeability-and-diff.md) |
| PR review actions, comments, request-review, and conflict resolution | [ADR 0022](../decisions/0022-pr-review-actions-comments-and-conflict-resolution.md) |
| Minimal project Workflows approval settings page | [ADR 0023](../decisions/0023-project-workflows-approval-settings-page.md) |
| Project Teams management and PR notification presentation | [ADR 0024](../decisions/0024-project-teams-management-and-pr-notification-presentation.md) |
| Brand Kit app icons, Studio/PDM versions, mismatch warning | [ADR 0025](../decisions/0025-brand-kit-icons-and-version-mismatch-warning.md) |
| Local settings file, moving over from 0.1.0 | [ADR 0026](../decisions/0026-local-settings-in-settings-toml.md) |
| Remembered state: Working on, last browser selection | [ADR 0027](../decisions/0027-remembered-state-in-state-json.md) |
| Requests for the first setup of a server | [ADR 0028](../decisions/0028-first-server-setup-requests.md) |
| Connect to a server, company on sign-in | [ADR 0029](../decisions/0029-connect-to-a-server-and-company-sign-in.md) |
| Set up a new server | [ADR 0030](../decisions/0030-first-server-setup-screens.md) |
| Work folder and CAD on a new computer | [ADR 0031](../decisions/0031-set-up-this-computer.md) |
| Time limits and streaming of uploads and downloads | [ADR 0032](../decisions/0032-uploads-and-downloads-with-signed-urls.md) |
| Checking large working files without freezing the window | [ADR 0033](../decisions/0033-check-working-files-in-the-background.md) |
| Long check-ins and merges, and download URLs that are too old | [ADR 0034](../decisions/0034-long-check-ins-and-checkouts.md) |
| Servers with a certificate from the company's own authority | [ADR 0035](../decisions/0035-certificate-authorities-of-the-computer.md) |
| Requests and start commands for runners | [ADR 0036](../decisions/0036-runner-requests.md) |
| Screens for runners | [ADR 0037](../decisions/0037-runner-screens.md) |
| Admin area: menu, page frame, access | [ADR 0038](../decisions/0038-admin-area.md) |
| What a role and a limit allow: projects, repositories, storage, file size | [ADR 0039](../decisions/0039-roles-and-limits.md) |
| How an error is shown: title, sentence, closed "Details" | [ADR 0040](../decisions/0040-errors-in-words.md) |
| Admin server page: status, tests, "Copy details" | [ADR 0041](../decisions/0041-admin-server-page.md) |
| New password at the first sign-in | [ADR 0042](../decisions/0042-first-password.md) |
| Admin users page: list, one user, new user, temporary passwords | [ADR 0043](../decisions/0043-admin-users-page.md) |
| Admin settings page: company, defaults, changes by someone else | [ADR 0044](../decisions/0044-admin-settings-page.md) |
| Admin projects page: limits, owner, approvals as a pull request, release | [ADR 0045](../decisions/0045-admin-projects-page.md) |
| Admin jobs and activity: long lists, sentences, cancel and try again | [ADR 0046](../decisions/0046-admin-jobs-activity.md) |
| Admin tasks: what the server does by itself, run now and schedules | [ADR 0047](../decisions/0047-admin-tasks-page.md) |
| Admin webhooks: list, new and edit, secret, test, on and off | [ADR 0048](../decisions/0048-admin-webhooks-page.md) |
| Admin overview: health, needs attention, last backup, first steps | [ADR 0049](../decisions/0049-admin-overview-page.md) |
| Phase closure audit checklist and validation evidence | [Phase Closure Audit](phase-closure-audit.md) |
| Future 3D/Office/PDF viewer and PR approval extension boundaries | [Future Viewer and Approval Boundaries](future-viewers-and-approvals.md) |

## Ownership notes

- PDM API contracts, authentication/RBAC/visibility rules, local cache contract
  (`~/.parametron/cache/<sha256>`), checkout/check-in/`checkout --append`
  semantics, notification stream, attachment/quota rules, and lifecycle
  behavior are owned by `parametron-pdm` and `parametron-docs`; Studio links to
  them instead of duplicating contract prose.
- Studio-local desktop UX, Tauri IPC boundary, local cache implementation,
  process launching, packaging, and viewer extension boundaries are owned here.
- Keep ADRs in `docs/decisions/` and add a row to this map whenever a new
  decision or guide is added.
