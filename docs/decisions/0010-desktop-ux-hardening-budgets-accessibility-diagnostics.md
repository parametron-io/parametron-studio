# ADR 0010: Desktop UX Hardening, Performance Budgets, Accessibility, and Redacted Diagnostics

- Status: Accepted
- Date: 2026-12-26

## Context

The Studio foundation now includes browsing, workspace checkout/check-in, notifications,
WorkItems/PR workflows, and CAD launching. Task #11 hardens the desktop experience:
consistent navigation/focus/keyboard behavior, loading/empty/error/offline states,
status/toast feedback, theme/accessibility quality, large-data responsiveness,
documented and enforced performance budgets, and local redacted diagnostics without
leaking tokens, secrets, presigned URLs, or raw user content.

## Decision

- **Desktop UX shell (`apps/desktop/web`):**
  - `App` adds a skip link to `#studio-main`, `aria-keyshortcuts` hints and
    `Alt+1..4` shortcuts (browser/workspace/notifications/WorkItems; ignored while
    typing in inputs/textareas/selects), focus movement to the main heading on view
    change (`tabIndex={-1}`), an online/offline banner using `online`/`offline`
    events, and an Export diagnostics action.
  - `ToastHost` (`lib/toast.ts` + `components/ToastHost.tsx`) renders a bounded
    (`<=5`) `aria-live="polite"` status region with success/error/info toasts,
    manual dismiss, and auto-dismiss; connection/auth actions and live notification
    receipts use it while feature panels keep inline status/error regions.
  - CSS adds skip-link styling, unified `:focus-visible` outlines, toast/offline/
    shortcut-hint styles, and `prefers-reduced-motion` handling. Documented dark
    theme contrast pairs are verified at WCAG AA >= 4.5 by
    `scripts/check_accessibility.py` alongside static ARIA/skip-link/focus marker
    checks.
- **Responsiveness and budgets:**
  - Tree/commit/WorkItem/PR lists use `VirtualList`, now memoized (`React.memo`);
    notification filtering is memoized (`useMemo`) and live/deduped state remains
    bounded by paging and the SSE seen-id window; toasts and diagnostics ring buffers
    are bounded; cache downloads already stream with fsync+atomic writes.
  - `crates/studio-core/examples/ux_benchmarks.rs` measures headless core startup,
    8 MiB cache put+read integrity I/O, 10k notification parsing, 10k diagnostics
    insert+redacted export, 1,000-file workspace change detection, 1,000 WorkItem
    roundtrips, and Linux RSS delta with explicit budgets and non-zero exit on
    violation.
  - `apps/desktop/web/src/test/performance.test.tsx` measures 10k-item virtual list
    rendering and a 200-toast burst DOM bound with explicit budgets.
  - `scripts/run_benchmarks.py` runs both suites and fails on budget violations.
    Measured baseline results, host/build commands, budgets, and the explicit
    headless/webview deviation are recorded in
    [Performance Benchmarks](../development/performance-benchmarks.md).
- **Redacted diagnostics (`crates/studio-core/src/diagnostics.rs`, Tauri IPC, frontend):**
  - Bounded 500-entry ring buffer stores classified `sequence`, timestamp,
    `level`, `component`, `code`, optional sanitized `message`, and optional PDM
    `request_id`. Sanitization removes bearer/`pdp_*` tokens, URL query/signature/
    password/token/secret/authorization patterns, control characters, and truncates
    fields; panic records capture location only and intentionally omit raw panic
    payloads.
  - `DiagnosticsLog::export` writes redacted JSONL atomically (temp+fsync+rename,
    0600 on Unix), re-sanitizing entries at export time. Tauri commands
    `diagnostics_record`, `diagnostics_entries`, and `diagnostics_export` use a
    managed `DiagnosticsState`; `run()` installs a panic hook capturing location
    only; `IpcError` now carries optional `request_id` correlation from PDM errors
    across browse/workspace/notification/workflow mappings.
  - Frontend `lib/diagnostics.ts` reports only classified metadata (`component`,
    `code`, `request_id`) without free-form messages; feature error mappers report
    errors best-effort. The App connection card exposes **Export diagnostics**
    with toast feedback; output contains no tokens, secrets, presigned URLs, or raw
    user content.
- **Tests/CI:** Added ToastHost toast-burst/dismiss/auto-dismiss tests; App shortcut/
  focus/offline/diagnostics/toast tests; diagnostics wrapper redaction tests; Rust
  core sanitization/ring-buffer/export tests; desktop record/export/request-correlation
  tests; IPC requestId/diagnostics serialization tests; frontend performance tests
  run in Vitest. CI's bootstrap validation step runs `scripts/check_accessibility.py`
  in addition to repository checks.

## Consequences and boundaries

Budgets are headless/hermetic and measured on the documented Linux host; full
Tauri window/webview startup and package-size memory benchmarks are not available in
headless CI and are explicitly deferred to the packaging/platform-validation task
(#12) with a documented deviation. Diagnostics capture classified error metadata and
Rust panic locations only—never request/response bodies, raw user content, tokens,
secrets, presigned URLs, or environment variables. No new PDM/Engine features or
in-app viewers are introduced.

## Related architecture

- [Architecture and Invariants](../development/architecture.md)
- [Performance Benchmarks](../development/performance-benchmarks.md)
- [Testing Strategy](../development/testing-strategy.md)
- [Local Development](../development/local-development.md)
