# Studio Foundation Phase Closure Audit Checklist

Phase: **Deliver the Parametron Studio desktop client foundation** (#1)
Prepared by Task #13 on main at `8b55f52` (Task #12 merged); this checklist maps
every Phase task and exit criterion to implementation, tests, documentation, and
validation evidence.

## Task-to-evidence map

| Task | Issue | PR / commit | Implementation evidence | Test evidence | Docs/ADR evidence |
| --- | --- | --- | --- | --- | --- |
| T2 Scaffold Tauri v2/Rust/React/Vite + CI | #2 | PR #14 / `6e4bc33` | Workspace `Cargo.toml`, `crates/studio-core`, `crates/studio-ipc`, `apps/desktop/src-tauri`, `apps/desktop/web`, `.github/workflows/test-suite.yml`, `scripts/check_repository.py` | Desktop/ipc/frontend smoke tests; CI `Studio test suite` | ADR 0001; README; architecture; local-development; testing-strategy |
| T3 Typed PDM API client/config/errors | #3 | PR #15 / `c626651` | `crates/studio-core/src/{config,error,auth,credentials}.rs`, `pdm/{client,model,mod}.rs` | 29+ core fake-server tests (config/error/auth headers/retries/redaction/endpoints) | ADR 0002; architecture; local-development |
| T4 Auth/session/API tokens + OS secure store | #4 | PR #16 / `3849346` | `crates/studio-core/src/{session,credentials}.rs`, desktop `auth_*` commands/events, `src/lib/ipc.ts` | Session/credential/command tests + frontend auth wrapper/App tests | ADR 0003; architecture; local-development |
| T5 Local content-addressed cache + integrity/GC | #5 | PR #17 / `fe00f8b` | `crates/studio-core/src/cache.rs`; `PdmClient::presigned_get_stream` | Cache tests: atomic put/read, mismatch/corruption/repair, concurrent writers, streaming, GC/pins, 2 MiB sanity | ADR 0004; architecture; local-development; testing-strategy |
| T6 Repository browser UI/cache preview | #6 | PR #18 / `8b14852` | `crates/studio-core/src/browse.rs`; IPC browse DTOs/commands; `BrowseService`; `features/browser/BrowserWorkspace.tsx`, `components/VirtualList.tsx`, `lib/browse.ts` | Rust fake-PDM browse tests (pagination/errors/binary/truncation/cache); desktop/IPC mapping; frontend browser/VirtualList tests | ADR 0005; architecture; local-development; testing-strategy |
| T7 Checkout/check-in/`--append`/locks | #7 | PR #19 / `2bf3674` | `crates/studio-core/src/workspace.rs`; workspace IPC/commands; `features/workspace/WorkspacePanel.tsx`, `lib/workspace.ts` | Fake-PDM workspace tests: checkout cache materialization, partial read-only, preserved local edits, append, uploads/check-in retry idempotency, stale-base/lock conflicts, lock lifecycle/cleanup, cache separation; opt-in ignored real PDM smoke; frontend flows | ADR 0006; Workspace Flows guide; architecture; local-development; testing-strategy |
| T8 SSE notifications + inbox/read state | #8 | PR #20 / `18635a4` | `crates/studio-core/src/notifications.rs`; `PdmClient` SSE stream; notification IPC/commands/events; `NotificationState`; `features/notifications/NotificationInbox.tsx`, `lib/notifications.ts` | Fake HTTP/SSE tests: handshake/order/heartbeat/reconnect/dedupe/401/no-token/non-SSE; list/unread/mark-read; desktop/IPC/frontend inbox/live/filters/pagination tests | ADR 0007; Notifications guide; architecture; local-development; testing-strategy |
| T9 WorkItem/attachment/PR foundations | #9 | PR #21 / `fc9191f` | `crates/studio-core/src/workflow.rs`; workflow IPC/commands/events; `features/workflow/WorkItemsWorkspace.tsx`, `lib/workflow.ts`; `IpcError.details` | Fake-PDM tests: WorkItem filters/detail/comments/relations/links/field diagnostics; attachment validation/upload/download cache/delete/quota/RBAC/URL stripping; PR reviews/release merge-conflict resolution/policy errors; desktop/IPC/frontend tests | ADR 0008; Work Items and Pull Requests guide; architecture; local-development; testing-strategy |
| T10 Safe local CAD application opening | #10 | PR #22 / `66b80f8` | `crates/studio-core/src/cad_launch.rs`; CAD IPC/commands; `features/workspace/WorkspacePanel.tsx` Open in CAD + CAD settings; `lib/cad.ts` | Fake-script tests: argument safety/no shell injection, env minimization/no credentials, detached launch, missing file/binary/config/extension/platform errors; desktop/IPC/frontend tests | ADR 0009; CAD Application Launch guide; architecture; local-development; testing-strategy |
| T11 UX quality/performance/accessibility/diagnostics | #11 | PR #23 / `3bfc471` | `App.tsx` shortcuts/focus/offline/skip link/toasts/export diagnostics; `ToastHost`/`toast.ts`; `VirtualList` memo/notification useMemo; `diagnostics.rs`; diagnostics IPC/commands/panic hook; `lib/diagnostics.ts`; benchmarks `examples/ux_benchmarks.rs`, `src/test/performance.test.tsx`, `scripts/{run_benchmarks.py,check_accessibility.py}` | Rust diagnostics redaction/ring/export tests; desktop diagnostics/request correlation; IPC requestId/DTO; frontend ToastHost/App/diagnostics/perf tests; accessibility checks | ADR 0010; Performance Benchmarks; architecture; local-development; testing-strategy |
| T12 Cross-platform packaging/release CI | #12 | PR #24 / `8b55f52` | Tauri bundle metadata/icons (`icon.ico`/`icon.icns`), `scripts/build_release.py`, `scripts/smoke_release_artifact.py`, `.github/workflows/release.yml`, flake xz LD path | Local Linux `.deb` build + smoke passed (see validation); release script plan/tests-only/mismatch; YAML parses; repository checks | ADR 0011; Release Packaging guide; architecture; local-development; testing-strategy; performance deviation update |
| T13 Docs/ADR sync + Phase validation | #13 | PR #25 / this change | This checklist; ADR 0012 typed IPC/event transport; final docs sync (README, docs-map, architecture, local-development, testing-strategy, benchmarks); future extension boundaries guide | Full validation suite re-run (below) | ADR 0012; Phase closure audit; Future viewers/approvals boundary |

## ADR coverage check

Settled Phase decisions are covered and linked from `docs-map.md`:

- ADR 0001 desktop stack (Tauri v2/Rust/React/Vite)
- ADR 0002 PDM API client/config/error/retry/presigned/redaction boundary
- ADR 0003 auth/session/API-token + OS-secure credential boundary
- ADR 0004 local content cache integrity/concurrency/pin-aware GC/retention
- ADR 0005 read-only browsing UI, virtualization, cached preview
- ADR 0006 workspace checkout/check-in/append/locks safety
- ADR 0007 notification SSE/inbox/read-state boundary
- ADR 0008 WorkItem/attachment/PR workflow foundations + sanitized details
- ADR 0009 safe CAD launch (no shell, env allowlist, detached)
- ADR 0010 UX hardening/budgets/accessibility/redacted diagnostics
- ADR 0011 packaging/release artifacts + manual update/signing boundary
- ADR 0012 typed Tauri IPC command/event transport contract

Product-level PDM/Engine/Studio contracts remain linked to `parametron-docs`
rather than duplicated. Cross-repository docs check found `parametron-docs` already
registers `parametron-studio`, the Studio foundation Phase (#1), and the PDM
content-cache/checkout contracts; no sibling repository edits were made.

## Validation evidence (Phase validation run, 2026-12-26)

Host/devShell: Debian 13 x86_64, Nix devShell rustc/cargo 1.99.0, Node
v24.21.0, pnpm 12.9.0, Python 3.14.8.

| Check | Command | Result |
| --- | --- | --- |
| Rust format | `nix develop --command cargo fmt --check` | passed (`FMT_OK`) |
| Rust lint | `nix develop --command cargo clippy --workspace --all-targets -- -D warnings` | passed (exit 0) |
| Rust tests | `nix develop --command cargo test --workspace` | passed: 65 core + 1 ignored opt-in real PDM, 11 desktop, 12 ipc (88 passed, 0 failed, 1 ignored) |
| Rust build | `nix develop --command cargo build --workspace` | passed |
| Frontend lint | `nix develop --command pnpm --dir apps/desktop/web lint` | passed |
| Frontend typecheck | `nix develop --command pnpm --dir apps/desktop/web typecheck` | passed |
| Frontend tests | `nix develop --command pnpm --dir apps/desktop/web test` | passed: 15 files, 48 tests |
| Frontend build | `nix develop --command pnpm --dir apps/desktop/web build` | passed (Vite build; `dist` 302.66 kB JS / 23.42 kB CSS) |
| Repository checks | `nix develop --command python3 scripts/check_repository.py` | passed (26 Markdown files, 88 required files final) |
| Accessibility checks | `nix develop --command python3 scripts/check_accessibility.py` | passed (contrast 6.93–15.57 ≥4.5 + required markers) |
| Performance benchmarks | `nix develop --command python3 scripts/run_benchmarks.py` | `status: passed` — 0.05 ms core startup; 98.05 ms cache 8MiB put/read; 6.65 ms 10k notification parse; 25.12 ms diagnostics insert/export; 11.02 ms 1k workspace detect; 1.66 ms 1k WorkItem roundtrip; 17,796 KiB headless RSS delta; 41.2 ms 10k VirtualList render; 9.94 ms 200-toast burst (all budgets) |
| Packaging plan | `nix develop --command python3 scripts/build_release.py --plan --bundles deb --verify-version 0.1.0` | passed (version/config/icons) |
| Packaged artifact smoke | `nix develop --command python3 scripts/smoke_release_artifact.py --artifact <staged 0.1.0 linux x86_64 deb> --expected-version 0.1.0` | passed (`package=parametron-studio version=0.1.0 arch=amd64 binary=usr/bin/studio-desktop`; 6,576,562 bytes). Full local build/smoke also recorded in Task #12 validation. |
| Release workflow YAML | Go yaml parser on `.github/workflows/{release,test-suite}.yml` | parsed (`YAML_OK`) |
| Git whitespace | `git diff --check` | clean |
| Documentation links/fences | `scripts/check_repository.py` Markdown scan | clean |

### Opt-in real PDM integration boundary

The documented opt-in real PDM smoke requires a live PDM instance and
credentials (`PARAMETRON_STUDIO_REAL_PDM_URL`, `PARAMETRON_STUDIO_REAL_PDM_TOKEN`,
`PARAMETRON_STUDIO_REAL_PDM_REPO_ID`, `PARAMETRON_STUDIO_REAL_PDM_PATH`; optional
`PARAMETRON_STUDIO_REAL_PDM_ALLOW_INSECURE_HTTP=1`). It was **not executed** in
this validation environment because those variables/live instance are absent
(checked `REAL_PDM_ENV_PRESENT=no`). This is an explicit non-blocking boundary:
the default suite remains hermetic and the documented command is in
[Workspace Flows](workspace-flows.md). Run it against a reachable PDM test
instance before a production release if contract-level live verification is
required.

## Phase (#1) exit-criteria status

| Exit criterion | Status | Evidence |
| --- | --- | --- |
| Tauri v2 desktop app builds/runs with Rust backend, React/TS/Vite frontend, hermetic tests in CI | Met (headless build + CI) | T2 scaffold; `cargo build --workspace`; frontend build; `Studio test suite` CI green; packaged Linux `.deb` built/smoke-checked. Display GUI launch is manual/platform step (documented non-claim). |
| Auth/session/API-token lifecycle with OS-secure store, no secret leakage | Met | ADR 0003; session/credential tests; fail-closed keychain; raw tokens never cross IPC; diagnostics redaction tests. |
| Local cache `~/.parametron/cache/<sha256>` atomic/verified/concurrency-safe/pin-aware GC + performance evidence | Met | ADR 0004; cache tests; benchmark 8 MiB put/read budget; streaming/preview bounds. |
| Browse repos/history/diffs; checkout/check-in/`--append`/locks; notifications/inbox/read; WorkItems/attachments/PR review foundations | Met (fake PDM) | ADRs 0005–0008; corresponding Rust/desktop/frontend tests; opt-in live PDM smoke available but not run here (no instance). |
| CAD launch safe (no shell injection/credentials in child env) + future viewer/approval boundary | Met | ADR 0009; fake-script env/argument tests; [Future Viewer and Approval Extension Boundaries](future-viewers-and-approvals.md). |
| UX/accessibility/performance budgets, redacted diagnostics, packaging/release CI, docs/ADRs complete | Met | ADR 0010/0011/0012; ToastHost/App/diagnostics/perf tests; accessibility/benchmark scripts; local `.deb` smoke; release workflow; docs sync; this audit. |
| Required `Studio test suite` CI green; default tests hermetic; real PDM explicit opt-in | Met | PR CI runs green through #24; default suite fake servers/temp dirs; ignored real PDM test documented above. |

## Non-blocking boundaries / follow-ups (explicit)

1. **Opt-in live PDM smoke not run in this environment** (no live PDM test
   instance/credentials); documented command/prerequisites remain; hermetic
   coverage is complete. No PDM contract mismatch found in implemented calls.
2. **Packaged GUI startup/memory benchmark deviation**: packaged Linux `.deb`
   artifact smoke is implemented/verified, but launching the GUI under a
   display/Xvfb for startup/RSS numbers is not measured headlessly; follow-up
   requires a platform-runner/Xvfb GUI smoke job. Headless core+frontend budgets
   pass (see Performance Benchmarks).
3. **macOS/Windows bundles and OS signing/install smoke**: release workflow
   matrix is configured for native unsigned runners; local verification in this
   Linux environment covers Linux only. Developer ID/notarization, Authenticode,
   and Linux package signing certificates are external integration points
   (ADR 0011). No auto-updater is enabled.
4. **Sibling repositories:** no edits were made. `parametron-docs` already
   registers `parametron-studio`/Phase #1 and Studio contracts; `parametron-pdm`
   has no open issues at audit time. Future contract changes (e.g., richer PR
   review APIs) should be coordinated in the owning repository first.
5. **Future viewer/approval phases** are boundary-only; no 3D/Office/PDF viewer
   or advanced approval UX is implemented (see
   [Future Viewer and Approval Extension Boundaries](future-viewers-and-approvals.md)).

## Closure recommendation

All Phase tasks #2–#13 have implementation, test, documentation/ADR, and
validation evidence; all Phase #1 exit criteria are met subject only to the
explicit non-blocking boundaries above (opt-in live PDM run absent instance,
headless GUI benchmark deviation, external signing/OS smoke). Ready for Phase
#1 closure audit/closure once this documentation task PR merges.
