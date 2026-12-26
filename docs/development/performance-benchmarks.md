# Desktop UX Quality, Performance Benchmarks, and Redacted Diagnostics

This document records the repeatable Studio baseline benchmarks, explicit budgets,
measured results, and the hardened UX/accessibility/diagnostics behavior.

## Running benchmarks

```bash
nix develop --command python3 scripts/run_benchmarks.py \
  --output /tmp/studio-benchmarks.json
nix develop --command python3 scripts/check_accessibility.py
```

- Rust headless core benchmark (release build):
  `nix develop --command cargo run --release --quiet -p studio-core --example ux_benchmarks`
- Frontend interaction benchmark:
  `nix develop --command pnpm --dir apps/desktop/web exec vitest run src/test/performance.test.tsx --disableConsoleIntercept`
- Both emit `BENCHMARK_JSON:` lines and fail non-zero when any recorded budget is
  exceeded. `scripts/run_benchmarks.py` aggregates them into a JSON report.

## Recorded baseline (Phase validation rerun, 2026-12-26)

Environment: Linux 6.12.122 x86_64, Nix devShell rustc/cargo 1.99.0, Node
v24.21.0, pnpm 12.9.0, release build for Rust core benchmarks, jsdom Vitest for
frontend interaction benchmarks. Absolute timings vary by host; budgets are set
generously above this baseline and are verified on every run.

| Metric | Budget | Measured (2026-12-26) | Status |
| --- | ---: | ---: | --- |
| Headless core startup (config + cache open + diagnostics) | ≤ 100 ms | 0.05 ms | PASS |
| Cache 8 MiB atomic put + verified read | ≤ 2000 ms and ≥ 10 MiB/s | 98.05 ms / 163.1 MiB/s | PASS |
| Notification typed JSON parse × 10,000 | ≤ 1500 ms | 6.65 ms | PASS |
| Diagnostics 10k record + bounded redacted export | ≤ 1000 ms | 25.12 ms | PASS |
| Workspace change detection over 1,000 tracked files | ≤ 2000 ms | 11.02 ms | PASS |
| WorkItem JSON roundtrip × 1,000 | ≤ 1000 ms | 1.66 ms | PASS |
| Headless Rust core RSS delta (Linux VmRSS) | ≤ 131072 KiB (128 MiB) | 17796 KiB (~17.4 MiB) | PASS |
| Frontend VirtualList render with 10,000 items (jsdom) | ≤ 1500 ms, ≤ 40 rendered rows | 41.2 ms | PASS |
| Frontend toast burst of 200 (bounded DOM ≤ 5) | ≤ 500 ms | 9.94 ms | PASS |

The diagnostics benchmark also asserts exported entry count is bounded at 500 and
that token/URL/signature markers are absent from exported JSONL.

### Explicit deviation and follow-up decision

Full Tauri desktop window/webview startup time and process working-set memory cannot
be measured reproducibly in headless CI (no display server / webview process). This
task establishes and measures the headless Rust core startup/memory boundaries plus
frontend interaction render budgets. Packaging task #12 added real Linux `.deb`
artifact building and packaged smoke checks (`scripts/smoke_release_artifact.py`,
verified locally/CI), but launching the packaged GUI under a display/Xvfb for
startup/memory numbers remains an explicit deviation; follow-up is a platform-runner
GUI smoke/benchmark job (macOS/Windows runners and/or Xvfb) rather than a headless
claim. No measured budget is currently failing or waived.

## Responsiveness and large-data work

- `VirtualList` is memoized and fixed-row windowed; it renders only the visible
  window plus overscan for repository trees/commits, WorkItem lists, and PR lists.
- Notification filtering uses `useMemo`; live notifications are deduplicated and
  paged (50/page), SSE seen ids are bounded (2,048), and toast visible state is
  bounded (5). Diagnostics keep a 500-entry ring buffer.
- Cache materialization streams chunks with SHA-256 verification and atomic writes;
  file previews are bounded to 256 KiB text.
- Repository/workflow file previews and attachment downloads remain cache-backed
  rather than unbounded memory buffers.

## UX shell, keyboard, focus, and accessibility

- Navigation uses semantic `<nav>` buttons with `aria-current`, `aria-keyshortcuts`,
  and `Alt+1..4` shortcuts (disabled while typing in form controls).
- Skip link targets `#studio-main`; view changes move focus to the main heading
  (`tabIndex={-1}`); all interactive controls use `:focus-visible` outlines.
- Online/offline events show a status banner; feature views render deterministic
  loading/empty/error/offline states with `role="status"`/`role="alert"`.
- `ToastHost` provides a bounded `aria-live="polite"` status region with dismiss and
  auto-dismiss; connection/auth actions and live notification receipts announce via
  toasts.
- `scripts/check_accessibility.py` verifies documented dark-theme text/background
  contrast pairs meet WCAG AA (all ≥ 4.5; measured 6.93–15.57), required skip-link/
  focus-visible/reduced-motion/ARIA markers, and button accessible names. Vitest
  tests cover keyboard shortcuts, focus, offline banner, ToastHost, notifications,
  browser, workspace, and workflow interactions; Rust tests cover diagnostics
  redaction/export and panic location capture.

## Redacted diagnostics

- Core sanitizer removes tokens (`pdp_sess_*`, `pdp_api_*`, `pdp_boot_*`, bearer),
  URLs/presigned query strings (`signature=`, `token=`, `password=`, `secret=`,
  `authorization=`), control characters, and truncates bounded fields.
- Log records carry classified `component`/`code`, optional sanitized message, and
  PDM `request_id` correlation (propagated into `IpcError.requestId`); frontend
  reporting sends only component/code/request id, never free-form messages or raw
  user content.
- Export writes redacted JSONL atomically (0600 Unix) to
  `~/.parametron/studio/diagnostics-export.log` or an explicit absolute/`~/` path
  via the **Export diagnostics** action; exported files contain no tokens, secrets,
  presigned URLs, or raw user content.
- `run()` installs a Rust panic hook that records only the panic location (no raw
  payload) into the diagnostics ring buffer before forwarding to the previous hook.

## Verification

```bash
nix develop --command cargo test --workspace
nix develop --command cargo clippy --workspace --all-targets -- -D warnings
nix develop --command cargo fmt --check
nix develop --command pnpm --dir apps/desktop/web lint
nix develop --command pnpm --dir apps/desktop/web typecheck
nix develop --command pnpm --dir apps/desktop/web test
nix develop --command pnpm --dir apps/desktop/web build
nix develop --command python3 scripts/check_accessibility.py
nix develop --command python3 scripts/run_benchmarks.py
nix develop --command python3 scripts/check_repository.py
```
