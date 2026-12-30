# Release Packaging and Artifact Guide

This guide covers building, staging, smoke-checking, and releasing Parametron Studio
desktop artifacts. The release policy/update boundary is recorded in
[ADR 0011](../decisions/0011-desktop-packaging-release-artifacts-and-update-boundary.md).

## Versioning

`0.1.0` is the current version and must match in all three manifests before a
release build:

- `Cargo.toml` `[workspace.package].version`
- `apps/desktop/web/package.json` `version`
- `apps/desktop/src-tauri/tauri.conf.json` `version`

Release tags use `v<version>` (for example `v0.1.0`). `scripts/build_release.py`
refuses mismatched manifests and, when `--verify-version <version>` (leading `v`
accepted) is passed, refuses a tag/input mismatch.

## Supported targets and prerequisites

| Target | Host / runner | Tauri bundles | Prerequisites | Status |
| --- | --- | --- | --- | --- |
| Linux (primary) | Ubuntu + Nix devShell | `deb` (default); `rpm`/`appimage` optional | Nix devShell (`webkit2gtk-4.1`, gtk3, libsoup3, librsvg, openssl, dbus, xz for Tauri CLI), `dpkg-deb` | Built and smoke-verified locally + CI |
| macOS | `macos-latest` native runner | `dmg`, `app` | Xcode CLT, Rust stable, Node 24, pnpm 12.9, WebKit | Temporarily suspended in release matrix (hosted runner capacity/prioritization); build support and `icon.icns` remain in `build_release.py` |
| Windows | `windows-latest` native runner | `nsis`, `msi` | Rust MSVC stable, Node 24, pnpm 12.9, WebView2 (Tauri bundler handles NSIS/WiX tooling) | Active in release matrix; unsigned |

Linux local setup:

```bash
nix develop --command pnpm --dir apps/desktop/web install --frozen-lockfile
nix develop --command pnpm --dir apps/desktop/web exec tauri info
```

`tauri.conf.json` declares `targets: "all"`; host-inapplicable targets are ignored
and the release workflow passes explicit host bundles. `createUpdaterArtifacts` is
false. Note: on non-Nix hosts using the prebuilt Tauri CLI, ensure the host has
`liblzma` available (the Nix devShell exports `LD_LIBRARY_PATH` for `pkgs.xz`).

## Local/CI build commands

Run the full verification suite + Linux primary bundle build:

```bash
nix develop --command pnpm --dir apps/desktop/web install --frozen-lockfile
nix develop --command python3 scripts/build_release.py \
  --bundles deb --verify-version 0.1.0
```

Fast local bundle-only build (skips Rust/frontend verification, still validates
version/icons and runs artifact smoke checks):

```bash
nix develop --command python3 scripts/build_release.py \
  --bundles deb --skip-tests --verify-version 0.1.0
```

Dry-run/plan and tests-only modes used by CI:

```bash
nix develop --command python3 scripts/build_release.py --plan --bundles deb
nix develop --command python3 scripts/build_release.py --tests-only --verify-version 0.1.0
```

Packaged artifact smoke check standalone:

```bash
nix develop --command python3 scripts/smoke_release_artifact.py \
  --artifact dist/release/parametron-studio-0.1.0-linux-x86_64-deb.deb \
  --expected-version 0.1.0
```

The script invokes `tauri build --ci --no-sign --bundles <targets>` from
`apps/desktop`, stages artifacts into `dist/release/`, writes `SHA256SUMS` and
`release-manifest.json`, and runs smoke checks unless `--skip-smoke` is passed.
On Windows, tool lookup prefers `<name>.exe`, `<name>.cmd`, then `<name>`, and
the Tauri CLI lookup in `apps/desktop/web/node_modules/.bin/` prefers
`tauri.exe`, `tauri.cmd`, then `tauri` so extensionless POSIX shims are not
executed as Win32 binaries; POSIX hosts keep their existing lookup order.

## Artifact naming and staging

Normalized names under `dist/release/`:

```text
parametron-studio-<version>-<platform>-<arch>-<bundle>.<ext>
```

Examples:

- `parametron-studio-0.1.0-linux-x86_64-deb.deb`
- `parametron-studio-0.1.0-linux-x86_64-appimage.AppImage`
- `parametron-studio-0.1.0-macos-aarch64-dmg.dmg`
- `parametron-studio-0.1.0-macos-aarch64-app.app.zip`
- `parametron-studio-0.1.0-windows-x86_64-nsis.exe`
- `parametron-studio-0.1.0-windows-x86_64-msi.msi`

`SHA256SUMS` lists sorted `<sha256>  <filename>` lines. `release-manifest.json`
(schema 1, sorted keys) records product/version/commit/`source_date_epoch`
(when available), platform/arch, bundles, `signing.status: "unsigned"` with notes,
`updater.enabled: false`, and per-artifact file/bundle/kind/size/sha256.
`SOURCE_DATE_EPOCH` is propagated from the commit timestamp when set/derivable.

Determinism scope: manifests/lockfile/commands/naming/inventory/checksum ordering
are deterministic. Bit-for-bit reproducible OS packages are **not** claimed
(toolchain and OS bundler metadata timestamps may vary).

## Packaged artifact smoke checks

`smoke_release_artifact.py`:

- Linux `.deb`: verifies `dpkg-deb` Package/Version/Architecture against expected
  version and host arch, desktop entry under `usr/share/applications`, installed
  PNG icon under `usr/share/icons`, a mode-executable `usr/bin/*` ELF payload
  (`\x7fELF`), and rejects secret-like files (`.env`, `id_rsa`, `id_ed25519`,
  `.pem`, `.key`, `credentials`).
- `.AppImage`/`.exe`/`.msi`/`.rpm`/`.zip`: structural magic/size checks.
- `.dmg` and OS installation/GUI launch checks are not runnable in headless Linux
  CI; macOS/Windows install/launch smoke remains a manual/platform-runner step and
  is an explicit non-claim of this task.

Local verification recorded for 0.1.0 on Linux (2026-12-26): staged
`parametron-studio-0.1.0-linux-x86_64-deb.deb` (~6.27 MiB), smoke passed
(`package=parametron-studio version=0.1.0 arch=amd64 binary=usr/bin/studio-desktop`).
Artifact hashes are build-specific; use the generated `SHA256SUMS`/manifest.

## Release workflow (`.github/workflows/release.yml`)

Triggers: manual `workflow_dispatch` (optional expected version) and pushed `v*`
tags. Default PR CI stays on `test-suite.yml`.

- `verify` job (Ubuntu/Nix): installs frontend deps frozen, runs
  `check_repository.py`, `check_accessibility.py`, and
  `build_release.py --tests-only --verify-version <version>` (frontend lint/
  typecheck/test/build + Rust fmt/clippy/test/build).
- `bundles` matrix (`needs: verify`): Linux (`ubuntu-latest` + Nix, `--bundles
  deb`) and Windows (`windows-latest`, setup Node 24/pnpm 12.9/Rust stable,
  `--bundles nsis,msi`) are active. The macOS (`macos-latest`, `dmg,app`) matrix
  entry is temporarily suspended pending hosted runner capacity/prioritization;
  macOS build logic and `icon.icns` remain in `build_release.py` so re-enabling
  is a workflow-only change.
  Each runs `build_release.py --skip-tests ...` and uploads `dist/release/**` with
  `actions/upload-artifact@v4` (artifact name
  `parametron-studio-<platform>-<version>`, retention 14 days,
  `if-no-files-found: error`).
- `publish-release` job (`needs: bundles`, `if: github.event_name == 'push' &&
  startsWith(github.ref, 'refs/tags/v')`, `permissions: contents: write` only
  on this job while top-level permissions stay `contents: read`): downloads the
  Linux and Windows artifacts from the current tag run and stages them with
  `scripts/stage_release_assets.py`. Installer files (`.deb`, `.exe`, `.msi`)
  plus collision-free metadata (`SHA256SUMS-linux.txt`,
  `SHA256SUMS-windows.txt`, combined `SHA256SUMS.txt`,
  `release-manifest-linux.json`, `release-manifest-windows.json`) are attached
  to the GitHub Release for `github.ref_name`. If the Release already exists,
  assets are uploaded with `gh release upload --clobber`; otherwise the Release
  is created with `gh release create --generate-notes` and then assets are
  uploaded. Manual `workflow_dispatch` runs do not run `publish-release`, so
  they remain workflow-artifact-only and never create or modify a GitHub
  Release.
- No custom secrets, signing certificates, or notarization credentials are
  referenced; `publish-release` uses the built-in `GITHUB_TOKEN` with
  `contents: write` scoped only to that tag-only job, and artifacts are
  unsigned. Workflow artifacts remain governed per repository artifact
  permissions (`contents: read`).

Manual dry run: dispatch the workflow with the configured version (for example
`0.1.0`) to run verify + bundles and upload workflow artifacts only (no GitHub
Release changes). Tag run: push `v0.1.0` and verify the workflow run artifact
sets plus the GitHub Release assets.

## Install and update expectations

- Users install the OS-appropriate unsigned package/artifact manually (Linux deb
  via `sudo apt install ./parametron-studio-...deb`; macOS app/dmg after
  Gatekeeper approval; Windows nsis/msi installer after SmartScreen approval).
- Updating means installing a newer versioned package; there is no automatic
  updater in this task. `createUpdaterArtifacts` is false and manifests record
  `updater.enabled: false`. A future auto-updater requires an explicit ADR plus
  signing-key custody, update-server distribution, and rollback design.
- Hosted update server, app-store distribution, and paid code-signing/notarization
  setup are out of scope.

## Signing/notarization requirements and integration points

- **Current local/CI builds:** unsigned (`--no-sign`); non-claims: not
  notarized/stapled, no Authenticode signature, no package-repository GPG
  signature. Verify checksums from `SHA256SUMS`/manifest before installing.
- **macOS:** Developer ID Application certificate (`codesign` with hardened
  runtime) + `notarytool` notarization/stapling; certificates must come from the
  release environment's secret store and are never committed.
- **Windows:** Authenticode code-signing certificate + timestamp; supply to
  Tauri Windows signing configuration via release-environment secrets.
- **Linux:** optional `.deb` package/repository signing (GPG) integration point;
  not required for local CI artifact smoke.
- **Tauri updater (future):** requires updater signing keypair, static JSON
  manifest hosting, and an ADR; currently disabled.

## Verification

```bash
nix develop --command python3 -m unittest
nix develop --command python3 scripts/check_repository.py
nix develop --command python3 scripts/check_accessibility.py
nix develop --command python3 scripts/build_release.py --plan --bundles deb --verify-version 0.1.0
nix develop --command python3 scripts/build_release.py --bundles deb --skip-tests --verify-version 0.1.0
nix develop --command python3 scripts/smoke_release_artifact.py \
  --artifact dist/release/parametron-studio-0.1.0-linux-x86_64-deb.deb --expected-version 0.1.0
nix develop --command cargo test --workspace
nix develop --command pnpm --dir apps/desktop/web test
```
