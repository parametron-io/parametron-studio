# ADR 0011: Desktop Packaging, Release Artifacts, and Update-Distribution Boundary

- Status: Accepted
- Date: 2026-12-26

## Context

Studio must produce buildable, installable desktop artifacts for supported targets
(Linux, macOS, Windows) with reproducible release automation and explicit
signing/update boundaries. Local and CI builds must remain unsigned and secret-free.
The primary Linux bundle must be verifiably buildable; target-specific host
prerequisites and signing requirements must be documented, not assumed. Automatic
updater implementation, hosted update servers, paid code-signing certificates,
notarization secrets, and app-store distribution are out of scope unless explicitly
decided by an ADR and release task.

## Decision

- **Bundle configuration and icons (`apps/desktop/src-tauri/tauri.conf.json`,
  `icons/`):**
  - Tauri bundle metadata is complete: publisher `Parametron`, copyright,
    `DeveloperTool` category, short/long descriptions, homepage, AGPL-3.0-or-later
    license, `targets: "all"` host-applicable, `createUpdaterArtifacts: false`, and
    complete icon set including `icon.ico` (Windows) and `icon.icns` (macOS)
    alongside PNGs generated from the existing 512×512 Studio icon.
  - Linux primary bundle (`deb`) is built and verified locally and in CI. macOS
    (`app`, `dmg`) and Windows (`nsis`, `msi`) targets are configured in the
    cross-platform release workflow matrix; they run on native hosted runners with
    standard toolchains (unsigned) and are documented as not locally verifiable in
    this Linux environment.
  - `flake.nix` adds `xz` and exports its library path so Tauri CLI's native
    binding works inside the Nix devShell; `dpkg-deb` (host) is the Linux primary
    bundling prerequisite.
- **Deterministic release build/staging commands (`scripts/build_release.py`,
  `scripts/smoke_release_artifact.py`):**
  - `build_release.py` validates identical versions across `Cargo.toml`
    workspace, `apps/desktop/web/package.json`, and `tauri.conf.json`, validates
    optional `--verify-version`/tag equality and required icons, optionally runs
    the canonical Rust/frontend verification suite (`--tests-only` for the release
    workflow verify job), then runs Tauri CLI directly from `apps/desktop`:
    `tauri build --ci --no-sign --bundles <targets>`.
  - It stages artifacts into `dist/release/` with deterministic names
    `parametron-studio-<version>-<platform>-<arch>-<bundle>.<ext>` (macOS `.app`
    directories are zipped deterministically with fixed timestamps), computes
    `SHA256SUMS`, and writes a sorted `release-manifest.json` containing version,
    commit, optional `SOURCE_DATE_EPOCH` (from commit timestamp), platform/arch,
    bundles, signing status (`unsigned`), updater status (`enabled: false`), and
    per-artifact size/sha256. `--plan` is a non-building dry run.
  - `smoke_release_artifact.py` performs packaged smoke checks where feasible:
    Linux `.deb` verifies `dpkg-deb` Package/Version/Architecture metadata against
    the expected version/host arch, desktop entry, installed PNG icon, executable
    ELF payload signature, and absence of secret-like files; other OS artifacts get
    structural magic/size checks. OS-specific installation and GUI launch smoke on
    macOS/Windows remain documented manual/platform-runner steps.
  - Determinism claim: inputs, lockfile (`--frozen-lockfile`), toolchain versions,
    command sequence, staging/naming/SHA256SUMS/manifest sorting, and
    `SOURCE_DATE_EPOCH` propagation are deterministic. Bit-for-bit reproducible OS
    packages are not claimed (toolchain/OS bundler metadata and timestamp variance
    remain); this is an explicit non-claim.
- **Release CI (`.github/workflows/release.yml`):**
  - Triggers only on manual `workflow_dispatch` (optional expected version) and
    `v*` tags; default PR CI (`test-suite.yml`) stays fast/hermetic and unchanged
    in scope.
  - `verify` job (Ubuntu/Nix) runs repository/accessibility checks and
    `build_release.py --tests-only --verify-version <version>` (frontend
    lint/typecheck/test/build + Rust fmt/clippy/test/build).
  - `bundles` matrix runs Linux (Nix, `deb`), macOS (host Node/pnpm/Rust,
    `dmg,app`), and Windows (host Node/pnpm/Rust, `nsis,msi`) with
    `--skip-tests` (tests already passed in verify), then uploads
    `dist/release/**` with `actions/upload-artifact@v4` (`if-no-files-found:
    error`, retention 14 days). No signing secrets/certificates are required or
    referenced; artifacts are unsigned.
- **Update distribution decision:**
  - Studio does **not** implement automatic updates in this task. Distribution is
    manual: users download the OS-appropriate package/artifact from CI artifacts or
    a future signing-backed release channel and install/update through the OS.
    `createUpdaterArtifacts` stays false and the release manifest records
    `updater.enabled: false`.
  - Hosted update server, Tauri updater signing keys, paid macOS Developer ID +
    notarization and Windows Authenticode certificates, Linux package signing, and
    app-store distribution are explicitly out of scope and documented integration
    points only. Any automatic updater requires a future ADR plus signing-key
    custody and rollback/verification design.
- **Documentation/tests:** Added ADR 0011, [Release Packaging Guide](../development/release-packaging.md),
  updated README/docs-map/architecture/local-development/testing-strategy/
  performance-benchmarks, and repository/CI checks. Local verification built and
  smoke-checked the Linux `.deb` artifact (`parametron-studio-0.1.0-linux-x86_64-deb.deb`,
  ~6.27 MiB) via the canonical script; packaged GUI startup/memory measurement
  remains the documented headless deviation with platform-runner follow-up.

## Consequences and boundaries

Unsigned local/CI artifacts do not bypass OS trust prompts: macOS Gatekeeper requires
Developer ID signing + notarization; Windows SmartScreen/enterprise policy requires
Authenticode; Linux repositories may require package signatures. Artifact names and
checksums are documented; CI artifacts are build outputs, not a promise of hosted
update delivery. No PDM/Engine features, viewers, or signing secrets are introduced.

## Related architecture

- [Architecture and Invariants](../development/architecture.md)
- [Release Packaging Guide](../development/release-packaging.md)
- [Performance Benchmarks](../development/performance-benchmarks.md)
- [Local Development](../development/local-development.md)
