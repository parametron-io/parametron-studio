#!/usr/bin/env python3
"""Smoke-check a staged Parametron Studio release artifact.

For Linux .deb packages this verifies control metadata/version/architecture,
desktop entry, icon content, and an executable ELF payload inside the package
without extracting to the host. Other platform artifacts get structural
magic/size checks; OS-specific installation smoke on macOS/Windows is
documented as a manual/platform-runner step.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import platform
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def normalize_arch(machine: str) -> str:
    machine = machine.lower()
    if machine in ("x86_64", "amd64"):
        return "x86_64"
    if machine in ("aarch64", "arm64"):
        return "aarch64"
    return machine


def smoke_deb(path: Path, expected_version: str | None) -> None:
    dpkg = shutil.which("dpkg-deb")
    if not dpkg:
        raise SystemExit("artifact smoke failed: dpkg-deb is required for .deb smoke checks")
    fields = subprocess.run(
        [dpkg, "--field", str(path), "Package", "Version", "Architecture"],
        text=True,
        stdout=subprocess.PIPE,
        check=True,
    ).stdout
    metadata: dict[str, str] = {}
    for line in fields.splitlines():
        if ":" in line:
            key, value = line.split(":", 1)
            metadata[key.strip()] = value.strip()
    if not metadata.get("Package"):
        raise SystemExit("artifact smoke failed: .deb Package field is empty")
    if expected_version and metadata.get("Version") != expected_version:
        raise SystemExit(
            f"artifact smoke failed: package version {metadata.get('Version')} != expected {expected_version}"
        )
    arch = metadata.get("Architecture", "")
    expected_arch = normalize_arch(platform.machine())
    equivalent = {
        "x86_64": {"amd64", "x86_64"},
        "aarch64": {"arm64", "aarch64"},
    }.get(expected_arch, {expected_arch})
    if arch not in equivalent:
        raise SystemExit(
            f"artifact smoke failed: package architecture {arch} != host {expected_arch}"
        )

    contents = subprocess.run(
        [dpkg, "--contents", str(path)],
        text=True,
        stdout=subprocess.PIPE,
        check=True,
    ).stdout
    if not any(".desktop" in line and "usr/share/applications" in line for line in contents.splitlines()):
        raise SystemExit("artifact smoke failed: .deb is missing a desktop entry")
    if not any("usr/share/icons" in line and line.rstrip().endswith(".png") for line in contents.splitlines()):
        raise SystemExit("artifact smoke failed: .deb is missing installed icons")
    executable_lines = [
        line
        for line in contents.splitlines()
        if "usr/bin/" in line and line.lstrip().startswith("-rwx")
    ]
    if not executable_lines:
        raise SystemExit("artifact smoke failed: .deb has no executable under usr/bin")

    archive_bytes = subprocess.run(
        [dpkg, "--fsys-tarfile", str(path)],
        stdout=subprocess.PIPE,
        check=True,
    ).stdout
    with tarfile.open(fileobj=io.BytesIO(archive_bytes), mode="r:") as archive:
        names = archive.getnames()
        for forbidden in (".env", "id_rsa", "id_ed25519", ".pem", ".key", "credentials"):
            if any(Path(name).name == forbidden for name in names):
                raise SystemExit(
                    f"artifact smoke failed: package contains forbidden secret-like file {forbidden}"
                )
        binary_members = [
            member
            for member in archive.getmembers()
            if member.isfile()
            and "/usr/bin/" in f"/{member.name.lstrip('./')}"
            and member.mode & 0o111
        ]
        if not binary_members:
            raise SystemExit("artifact smoke failed: .deb tar has no executable payload")
        payload = archive.extractfile(binary_members[0])
        if payload is None or payload.read(4) != b"\x7fELF":
            raise SystemExit("artifact smoke failed: packaged executable is not an ELF binary")
    print(
        f"artifact smoke: passed (.deb package={metadata.get('Package')} "
        f"version={metadata.get('Version')} arch={arch} binary={binary_members[0].name})"
    )


def smoke_other(path: Path) -> None:
    if path.stat().st_size == 0:
        raise SystemExit("artifact smoke failed: artifact is empty")
    header = path.read_bytes()[:8]
    suffix = path.suffix.lower()
    if suffix == ".appimage":
        if header[:4] != b"\x7fELF":
            raise SystemExit("artifact smoke failed: AppImage is not an ELF executable")
        print("artifact smoke: passed (.AppImage ELF header)")
    elif suffix == ".exe":
        if not header.startswith(b"MZ"):
            raise SystemExit("artifact smoke failed: .exe missing MZ header")
        print("artifact smoke: passed (.exe MZ header; OS install smoke manual)")
    elif suffix == ".msi":
        if not header.startswith(b"\xd0\xcf\x11\xe0"):
            raise SystemExit("artifact smoke failed: .msi missing OLE header")
        print("artifact smoke: passed (.msi OLE header; OS install smoke manual)")
    elif suffix == ".dmg":
        print("artifact smoke: passed (.dmg basic file check; OS install smoke manual)")
    elif suffix == ".zip":
        if not header.startswith(b"PK"):
            raise SystemExit("artifact smoke failed: .zip missing ZIP header")
        print("artifact smoke: passed (.app.zip ZIP header; OS launch smoke manual)")
    elif suffix == ".rpm":
        if not header.startswith(b"\xed\xab\xee\xdb"):
            raise SystemExit("artifact smoke failed: .rpm missing RPM header")
        print("artifact smoke: passed (.rpm header)")
    else:
        print(f"artifact smoke: passed (basic file check for {path.suffix})")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--artifact", required=True, type=Path)
    parser.add_argument("--expected-version")
    args = parser.parse_args()
    path = args.artifact
    if not path.is_file():
        raise SystemExit(f"artifact smoke failed: artifact not found: {path}")
    digest = sha256_file(path)
    if path.suffix == ".deb":
        smoke_deb(path, args.expected_version)
    else:
        smoke_other(path)
    print(f"artifact smoke metadata: file={path.name} size={path.stat().st_size} sha256={digest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
