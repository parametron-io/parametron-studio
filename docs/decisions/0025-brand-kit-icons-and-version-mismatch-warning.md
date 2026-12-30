# ADR 0025: Brand Kit Application Icons and PDM Version Mismatch Warning

## Status

Accepted

## Context

Studio shipped with blue-purple gradient placeholder application icons and did
not surface its own version or the connected PDM server version. PDM #115/#116
made `/healthz` version injectable at build time; Studio already had
`PdmClient::health()` returning `HealthStatus { status, service, version }`.

## Decision

- **Application icons:** Generated all six bundle icons listed in
  `apps/desktop/src-tauri/tauri.conf.json` (`icons/32x32.png`,
  `icons/128x128.png`, `icons/128x128@2x.png`, `icons/icon.png`,
  `icons/icon.ico`, `icons/icon.icns`) from the existing repository asset
  `apps/desktop/web/src/assets/brand/parametron-mark-on-dark.svg` composited
  on a dark Brand Guide background (`#07100D` with subtle border/rounded
  corners). The SVG brand assets were not modified. ICO contains
  16/32/48/64/128/256 sizes; ICNS contains 16/32/64/128/256/512/1024 PNG
  chunks.
- **Typed version/health layer:** Existing `PdmClient::health()` is reused
  unchanged. Added IPC DTOs/commands `studio_version` (Studio version from
  `foundation_version()` / synced manifests) and `pdm_health`
  (`GET /healthz` public, no auth required) plus typed frontend wrappers
  `studioVersion()` and `pdmHealth()` in `lib/versions.ts`.
- **Conservative comparison:** `normalizeVersion` trims whitespace and one
  leading `v`/`V`; `versionsMismatch` warns only when both normalized values
  are non-empty and differ (e.g. `0.1.0` vs `dev` or `0.2.0`). Matching
  versions (`v0.1.0` == `0.1.0`), empty versions, unreachable/offline health,
  and errors never produce a mismatch warning. Comparison is non-blocking: it
  does not affect sign-in, workspace, or other operations.
- **Version surfacing:** Connected Studio fetches health when settings+auth are
  ready, on server/connection changes, on online transitions, and on
  sign-in/session identity changes. A non-blocking warning banner displays
  Studio and PDM versions on mismatch. Settings gains a **Versions** card
  showing `Studio version` and `PDM version` (or `Unknown` / `Offline`).
- **Stale-response guard:** Health requests use a monotonically increasing
  request id with cleanup invalidation, and the effect depends on server URL,
  insecure flag, online state, and authenticated user identity, so late
  responses after session drop, user switch, or server switch are ignored.
- **Packaging:** `Cargo.toml`, `apps/desktop/web/package.json`, and
  `apps/desktop/src-tauri/tauri.conf.json` remain synced at `0.1.0`;
  `scripts/build_release.py --tests-only --verify-version` validates versions
  and required icon files. `.github/workflows/release.yml` (including
  `macos-latest`) is unchanged.
- **Out of scope:** Auto-updater, code signing, login/workspace blocking on
  mismatch, PDM `/healthz` schema changes.

## Consequences

- Installed applications use the brand mark at every bundle icon size.
- Users can see both versions and receive an informative, non-blocking mismatch
  warning; offline/error/empty states remain accurate.

## Verification

- Frontend unit tests cover version normalization/comparison, Unknown/Offline
  display, typed IPC wrappers, mismatch banner with both versions, matching
  `v`-prefixed versions/empty/error/offline no-warning cases, Settings Versions
  card, and stale health responses after session drop/server switch.
- Desktop test covers `studio_version` and `pdm_health` command mapping.
- `scripts/build_release.py --tests-only --verify-version 0.1.0` validates
  synced versions and all six icons; release workflow remains intact.
