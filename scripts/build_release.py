#!/usr/bin/env python3
"""Build, stage, checksum, and smoke-check Parametron Studio desktop artifacts.

Canonical release command (Linux primary bundle):
  nix develop --command python3 scripts/build_release.py \
    --bundles deb --verify-version "$VERSION"

The script validates version consistency across Cargo workspace/package.json/
tauri.conf.json, optionally runs the Rust/frontend verification suite, invokes
`tauri build --ci --no-sign`, stages deterministically named artifacts plus
SHA256SUMS/release-manifest.json under `dist/release/`, and runs artifact smoke
checks. Signing/notarization is intentionally out of scope and represented as
an unsigned manifest status.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
TAURI_CONF = ROOT / "apps/desktop/src-tauri/tauri.conf.json"
CARGO_TOML = ROOT / "Cargo.toml"
WEB_PACKAGE = ROOT / "apps/desktop/web/package.json"
DEFAULT_OUTPUT = ROOT / "dist/release"
REQUIRED_ICONS = (
    "32x32.png",
    "128x128.png",
    "128x128@2x.png",
    "icon.icns",
    "icon.ico",
    "icon.png",
)
BUNDLE_EXTENSIONS = {
    "deb": ".deb",
    "rpm": ".rpm",
    "appimage": ".AppImage",
    "dmg": ".dmg",
    "app": ".app",
    "nsis": ".exe",
    "msi": ".msi",
}


def run(command: list[str], cwd: Path = ROOT, env: dict[str, str] | None = None) -> None:
    printable = " ".join(str(part) for part in command)
    print(f"+ {printable}", flush=True)
    completed = subprocess.run(command, cwd=cwd, env=env)
    if completed.returncode != 0:
        raise SystemExit(f"command failed ({completed.returncode}): {printable}")


def resolve_tool_candidates(name: str, *, os_name: str | None = None) -> list[str]:
    current_os = os.name if os_name is None else os_name
    if current_os == "nt":
        return [f"{name}.exe", f"{name}.cmd", name]
    return [name]


def resolve_tool(name: str) -> str:
    for candidate in resolve_tool_candidates(name):
        found = shutil.which(candidate)
        if found:
            return found
    return name


def tauri_cli_candidates(*, os_name: str | None = None) -> tuple[str, ...]:
    current_os = os.name if os_name is None else os_name
    if current_os == "nt":
        return ("tauri.exe", "tauri.cmd", "tauri")
    return ("tauri", "tauri.cmd", "tauri.exe")


def find_tauri_cli(
    web_dir: Path = ROOT / "apps/desktop/web", *, os_name: str | None = None
) -> str | None:
    tauri_bin_dir = os.path.join(os.fspath(web_dir), "node_modules", ".bin")
    for candidate in tauri_cli_candidates(os_name=os_name):
        path = os.path.join(tauri_bin_dir, candidate)
        if os.path.isfile(path):
            return path
    return None


def resolve_tauri_cli(
    web_dir: Path = ROOT / "apps/desktop/web", *, os_name: str | None = None
) -> str | None:
    local = find_tauri_cli(web_dir, os_name=os_name)
    if local is not None:
        return local
    for candidate in resolve_tool_candidates("tauri", os_name=os_name):
        found = shutil.which(candidate)
        if found:
            return found
    return None


def platform_name() -> str:
    if sys.platform.startswith("linux"):
        return "linux"
    if sys.platform == "darwin":
        return "macos"
    if sys.platform in ("win32", "cygwin"):
        return "windows"
    return platform.system().lower()


def platform_arch() -> str:
    machine = platform.machine().lower()
    if machine in ("x86_64", "amd64"):
        return "x86_64"
    if machine in ("aarch64", "arm64"):
        return "aarch64"
    return re.sub(r"[^a-z0-9_]", "_", machine or "unknown")


def default_bundles() -> list[str]:
    current = platform_name()
    if current == "linux":
        return ["deb"]
    if current == "macos":
        return ["dmg", "app"]
    if current == "windows":
        return ["nsis", "msi"]
    return []


def configured_versions() -> dict[str, str]:
    cargo_text = CARGO_TOML.read_text(encoding="utf-8")
    match = re.search(
        r"\[workspace\.package\][^\[]*?\nversion\s*=\s*\"([^\"]+)\"",
        cargo_text,
        flags=re.S,
    )
    if not match:
        raise SystemExit("could not read workspace package version from Cargo.toml")
    tauri = json.loads(TAURI_CONF.read_text(encoding="utf-8"))
    web = json.loads(WEB_PACKAGE.read_text(encoding="utf-8"))
    return {
        "cargo": match.group(1),
        "tauri": str(tauri.get("version", "")),
        "web": str(web.get("version", "")),
    }


def validate_version(expected: str | None) -> dict[str, str]:
    versions = configured_versions()
    if len(set(versions.values())) != 1 or "" in versions.values():
        raise SystemExit(f"version mismatch across manifests: {versions}")
    version = versions["tauri"]
    if expected:
        normalized = expected[1:] if expected.startswith("v") else expected
        if normalized != version:
            raise SystemExit(
                f"release version mismatch: expected {normalized}, configured {version}"
            )
    tauri = json.loads(TAURI_CONF.read_text(encoding="utf-8"))
    icons = tauri.get("bundle", {}).get("icon", [])
    icons_dir = TAURI_CONF.parent
    for icon in REQUIRED_ICONS:
        if f"icons/{icon}" not in icons or not (icons_dir / "icons" / icon).is_file():
            raise SystemExit(f"missing required bundle icon: icons/{icon}")
    return versions


def source_date_epoch() -> str | None:
    existing = os.environ.get("SOURCE_DATE_EPOCH")
    if existing:
        return existing
    try:
        result = subprocess.run(
            ["git", "log", "-1", "--format=%ct"],
            cwd=ROOT,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )
        if result.returncode == 0 and result.stdout.strip():
            return result.stdout.strip()
    except OSError:
        pass
    return None


def run_tests() -> None:
    pnpm = resolve_tool("pnpm")
    run([pnpm, "--dir", "apps/desktop/web", "lint"])
    run([pnpm, "--dir", "apps/desktop/web", "typecheck"])
    run([pnpm, "--dir", "apps/desktop/web", "test"])
    run([pnpm, "--dir", "apps/desktop/web", "build"])
    run([resolve_tool("cargo"), "fmt", "--check"])
    run(
        [
            resolve_tool("cargo"),
            "clippy",
            "--workspace",
            "--all-targets",
            "--",
            "-D",
            "warnings",
        ]
    )
    run([resolve_tool("cargo"), "test", "--workspace"])
    run([resolve_tool("cargo"), "build", "--workspace"])


def build_bundles(bundles: list[str], env: dict[str, str]) -> None:
    tauri_bin = resolve_tauri_cli()
    if tauri_bin is None:
        raise SystemExit(
            "tauri CLI not found; run `pnpm --dir apps/desktop/web install --frozen-lockfile` first"
        )
    # Run from apps/desktop so the CLI discovers src-tauri/tauri.conf.json while
    # the configured beforeBuildCommand resolves ../web relative to src-tauri.
    run(
        [
            tauri_bin,
            "build",
            "--ci",
            "--no-sign",
            "--bundles",
            ",".join(bundles),
        ],
        cwd=ROOT / "apps/desktop",
        env=env,
    )


def find_bundle_artifacts(bundles: list[str]) -> list[tuple[str, Path]]:
    bundle_root = ROOT / "target/release/bundle"
    found: list[tuple[str, Path]] = []
    for bundle in bundles:
        suffix = BUNDLE_EXTENSIONS[bundle]
        matches: list[Path] = []
        if bundle == "app":
            matches = sorted(path for path in bundle_root.rglob("*.app") if path.is_dir())
        else:
            matches = sorted(path for path in bundle_root.rglob(f"*{suffix}") if path.is_file())
        if not matches:
            raise SystemExit(f"no {bundle} bundle artifact found under {bundle_root}")
        for match in matches:
            found.append((bundle, match))
    return found


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def zip_app_bundle(app_dir: Path, destination: Path) -> None:
    with zipfile.ZipFile(destination, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for entry in sorted(app_dir.rglob("*")):
            relative = entry.relative_to(app_dir.parent)
            info = zipfile.ZipInfo(str(relative), date_time=(1980, 1, 1, 0, 0, 0))
            info.external_attr = 0o755 << 16 if entry.is_dir() else 0o644 << 16
            if entry.is_dir():
                archive.writestr(info, b"")
            else:
                archive.writestr(info, entry.read_bytes())


def artifact_filename(
    version: str, platform_id: str, arch: str, bundle: str, source: Path
) -> str:
    if bundle == "app":
        return f"parametron-studio-{version}-{platform_id}-{arch}-app.app.zip"
    suffix = source.suffix
    if bundle == "appimage":
        suffix = ".AppImage"
    return f"parametron-studio-{version}-{platform_id}-{arch}-{bundle}{suffix}"


def stage_artifacts(
    bundles: list[str], version: str, output_dir: Path
) -> tuple[list[dict[str, Any]], Path, Path]:
    platform_id = platform_name()
    arch = platform_arch()
    artifacts = find_bundle_artifacts(bundles)
    output_dir.mkdir(parents=True, exist_ok=True)
    for stale in list(output_dir.glob("parametron-studio-*")) + [
        output_dir / "SHA256SUMS",
        output_dir / "release-manifest.json",
    ]:
        if stale.is_file() or stale.is_symlink():
            stale.unlink()
    staged: list[dict[str, Any]] = []
    for bundle, source in artifacts:
        filename = artifact_filename(version, platform_id, arch, bundle, source)
        target = output_dir / filename
        if bundle == "app":
            zip_app_bundle(source, target)
        else:
            shutil.copy2(source, target)
        staged.append(
            {
                "file": filename,
                "bundle": bundle,
                "kind": "app_bundle_zip" if bundle == "app" else bundle,
                "platform": platform_id,
                "arch": arch,
                "size_bytes": target.stat().st_size,
                "sha256": sha256_file(target),
            }
        )
    staged.sort(key=lambda item: item["file"])
    sha_lines = [f"{item['sha256']}  {item['file']}" for item in staged]
    (output_dir / "SHA256SUMS").write_text("\n".join(sha_lines) + "\n", encoding="utf-8")
    commit = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=ROOT,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    commit_sha = commit.stdout.strip() if commit.returncode == 0 else "unknown"
    epoch = source_date_epoch()
    manifest = {
        "schema": 1,
        "product": "parametron-studio",
        "version": version,
        "commit": commit_sha,
        "source_date_epoch": int(epoch) if epoch and epoch.isdigit() else None,
        "platform": platform_id,
        "arch": arch,
        "bundles": sorted(set(bundles)),
        "signing": {
            "status": "unsigned",
            "notes": "Local/CI artifacts are unsigned; macOS Developer ID/notarization and Windows Authenticode require external certificates and are out of scope for this build.",
        },
        "updater": {"enabled": False},
        "artifacts": staged,
    }
    manifest_path = output_dir / "release-manifest.json"
    manifest_path.write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return staged, manifest_path, output_dir / "SHA256SUMS"


def run_smoke_checks(
    artifacts: list[dict[str, Any]], version: str, output_dir: Path
) -> None:
    smoke_script = ROOT / "scripts/smoke_release_artifact.py"
    for item in artifacts:
        run(
            [
                sys.executable,
                str(smoke_script),
                "--artifact",
                str(output_dir / item["file"]),
                "--expected-version",
                version,
            ]
        )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--bundles",
        help="Comma-separated Tauri bundle targets (default: platform primary bundle)",
    )
    parser.add_argument("--verify-version", default=None)
    parser.add_argument("--skip-tests", action="store_true")
    parser.add_argument("--tests-only", action="store_true")
    parser.add_argument("--skip-smoke", action="store_true")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--plan", action="store_true", help="Print release plan without building")
    args = parser.parse_args()

    versions = validate_version(args.verify_version)
    version = versions["tauri"]
    bundles = (
        [bundle.strip().lower() for bundle in args.bundles.split(",") if bundle.strip()]
        if args.bundles
        else default_bundles()
    )
    for bundle in bundles:
        if bundle not in BUNDLE_EXTENSIONS:
            raise SystemExit(f"unsupported bundle target: {bundle}")
    if not bundles:
        raise SystemExit("no bundle targets selected for this platform")

    plan = {
        "product": "parametron-studio",
        "version": version,
        "platform": platform_name(),
        "arch": platform_arch(),
        "bundles": bundles,
        "output_dir": str(args.output_dir),
        "signing": "unsigned",
        "updater_enabled": False,
    }
    if args.plan:
        print(json.dumps(plan, indent=2, sort_keys=True))
        return 0

    if args.tests_only:
        run_tests()
        print("release tests status: passed")
        return 0

    if not args.skip_tests:
        run_tests()

    env = os.environ.copy()
    epoch = source_date_epoch()
    if epoch:
        env["SOURCE_DATE_EPOCH"] = epoch
    build_bundles(bundles, env)
    staged, manifest_path, sums_path = stage_artifacts(bundles, version, args.output_dir)
    if not args.skip_smoke:
        run_smoke_checks(staged, version, args.output_dir)
    print(
        json.dumps(
            {
                "status": "passed",
                "version": version,
                "manifest": str(manifest_path),
                "checksums": str(sums_path),
                "artifacts": staged,
            },
            indent=2,
            sort_keys=True,
        )
    )
    print("release build status: passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
