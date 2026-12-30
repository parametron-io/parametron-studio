#!/usr/bin/env python3
"""Stage Linux and Windows Studio release artifacts for GitHub Releases.

Downloads from the release workflow contain per-platform files named
``SHA256SUMS`` and ``release-manifest.json``. This helper:

* copies installer artifacts from both platform directories and rejects
  duplicate basenames (no silent overwrite);
* renames per-platform metadata to collision-free names:
  ``SHA256SUMS-linux.txt``, ``SHA256SUMS-windows.txt``,
  ``release-manifest-linux.json``, ``release-manifest-windows.json``;
* writes a deterministic combined ``SHA256SUMS.txt`` covering the staged
  installer artifacts.
"""

from __future__ import annotations

import argparse
import hashlib
import shutil
from pathlib import Path

METADATA_FILES = {
    "SHA256SUMS": "SHA256SUMS-{platform}.txt",
    "release-manifest.json": "release-manifest-{platform}.json",
}
REQUIRED_PLATFORMS = ("linux", "windows")


class ReleaseAssetError(Exception):
    """Raised when release artifacts cannot be safely staged."""


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def stage_release_assets(
    linux_dir: Path, windows_dir: Path, output_dir: Path
) -> list[str]:
    """Stage platform artifacts in ``output_dir`` and return staged filenames."""
    sources = {"linux": Path(linux_dir), "windows": Path(windows_dir)}
    for platform in REQUIRED_PLATFORMS:
        source = sources[platform]
        if not source.is_dir():
            raise ReleaseAssetError(f"missing {platform} artifact directory: {source}")
        for required in METADATA_FILES:
            if not (source / required).is_file():
                raise ReleaseAssetError(f"missing {platform} release metadata: {source / required}")

    output = Path(output_dir)
    if output.exists() and any(output.iterdir()):
        raise ReleaseAssetError(f"output directory must be empty: {output}")
    output.mkdir(parents=True, exist_ok=True)

    staged_installers: list[str] = []
    for platform in REQUIRED_PLATFORMS:
        source = sources[platform]
        installers: list[Path] = []
        for entry in sorted(source.iterdir(), key=lambda item: item.name):
            if not entry.is_file() or entry.name in METADATA_FILES:
                continue
            installers.append(entry)
        names = [entry.name for entry in installers]
        if platform == "linux" and not any(name.endswith(".deb") for name in names):
            raise ReleaseAssetError("linux artifact directory has no .deb installer")
        if platform == "windows" and not any(
            name.endswith((".exe", ".msi")) for name in names
        ):
            raise ReleaseAssetError("windows artifact directory has no .exe/.msi installer")
        for entry in installers:
            target = output / entry.name
            if target.exists():
                raise ReleaseAssetError(f"duplicate release asset filename: {entry.name}")
            shutil.copy2(entry, target)
            staged_installers.append(entry.name)

    metadata_names: list[str] = []
    for platform in REQUIRED_PLATFORMS:
        source = sources[platform]
        for source_name, template in METADATA_FILES.items():
            target_name = template.format(platform=platform)
            target = output / target_name
            if target.exists():
                raise ReleaseAssetError(f"duplicate release asset filename: {target_name}")
            shutil.copy2(source / source_name, target)
            metadata_names.append(target_name)

    combined_lines = []
    for name in sorted(staged_installers):
        combined_lines.append(f"{_sha256_file(output / name)}  {name}")
    (output / "SHA256SUMS.txt").write_text("\n".join(combined_lines) + "\n", encoding="utf-8")

    return sorted(staged_installers + metadata_names + ["SHA256SUMS.txt"])


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--linux-dir", required=True, type=Path)
    parser.add_argument("--windows-dir", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    args = parser.parse_args()
    try:
        staged = stage_release_assets(args.linux_dir, args.windows_dir, args.output_dir)
    except ReleaseAssetError as error:
        raise SystemExit(str(error)) from error
    for name in staged:
        print(name)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
