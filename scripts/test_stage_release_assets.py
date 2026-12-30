"""Focused tests for staging Linux/Windows GitHub Release assets."""

from __future__ import annotations

import hashlib
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import stage_release_assets  # noqa: E402


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class StageReleaseAssetsTests(unittest.TestCase):
    def _platform_dirs(self, root: Path) -> tuple[Path, Path]:
        linux = root / "linux"
        windows = root / "windows"
        linux.mkdir(parents=True)
        windows.mkdir(parents=True)
        (linux / "parametron-studio-0.1.0-linux-x86_64-deb.deb").write_bytes(b"linux-deb")
        (linux / "SHA256SUMS").write_text("linux-sums\n", encoding="utf-8")
        (linux / "release-manifest.json").write_text("{\"platform\":\"linux\"}\n", encoding="utf-8")
        (windows / "parametron-studio-0.1.0-windows-x86_64-nsis.exe").write_bytes(b"windows-exe")
        (windows / "parametron-studio-0.1.0-windows-x86_64-msi.msi").write_bytes(b"windows-msi")
        (windows / "SHA256SUMS").write_text("windows-sums\n", encoding="utf-8")
        (windows / "release-manifest.json").write_text(
            "{\"platform\":\"windows\"}\n", encoding="utf-8"
        )
        return linux, windows

    def test_stages_renamed_metadata_installers_and_combined_checksums(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            linux, windows = self._platform_dirs(root)
            output = root / "release-assets"
            staged = stage_release_assets.stage_release_assets(linux, windows, output)
            self.assertEqual(
                staged,
                [
                    "SHA256SUMS-linux.txt",
                    "SHA256SUMS-windows.txt",
                    "SHA256SUMS.txt",
                    "parametron-studio-0.1.0-linux-x86_64-deb.deb",
                    "parametron-studio-0.1.0-windows-x86_64-msi.msi",
                    "parametron-studio-0.1.0-windows-x86_64-nsis.exe",
                    "release-manifest-linux.json",
                    "release-manifest-windows.json",
                ],
            )
            self.assertFalse((output / "SHA256SUMS").exists())
            self.assertFalse((output / "release-manifest.json").exists())
            self.assertEqual(
                (output / "SHA256SUMS-linux.txt").read_text(encoding="utf-8"),
                "linux-sums\n",
            )
            self.assertEqual(
                (output / "SHA256SUMS-windows.txt").read_text(encoding="utf-8"),
                "windows-sums\n",
            )
            self.assertEqual(
                (output / "release-manifest-linux.json").read_text(encoding="utf-8"),
                "{\"platform\":\"linux\"}\n",
            )
            self.assertEqual(
                (output / "release-manifest-windows.json").read_text(encoding="utf-8"),
                "{\"platform\":\"windows\"}\n",
            )
            combined = (output / "SHA256SUMS.txt").read_text(encoding="utf-8").splitlines()
            self.assertEqual(
                combined,
                [
                    f"{_sha256(b'linux-deb')}  parametron-studio-0.1.0-linux-x86_64-deb.deb",
                    f"{_sha256(b'windows-msi')}  parametron-studio-0.1.0-windows-x86_64-msi.msi",
                    f"{_sha256(b'windows-exe')}  parametron-studio-0.1.0-windows-x86_64-nsis.exe",
                ],
            )

    def test_rejects_duplicate_installer_basenames_across_platforms(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            linux, windows = self._platform_dirs(root)
            duplicate = "parametron-studio-0.1.0-shared.bin"
            (linux / duplicate).write_bytes(b"linux")
            (windows / duplicate).write_bytes(b"windows")
            with self.assertRaises(stage_release_assets.ReleaseAssetError) as raised:
                stage_release_assets.stage_release_assets(
                    linux, windows, root / "release-assets"
                )
            self.assertIn("duplicate release asset filename", str(raised.exception))

    def test_rejects_missing_metadata_or_installers(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            linux, windows = self._platform_dirs(root)
            (windows / "release-manifest.json").unlink()
            with self.assertRaises(stage_release_assets.ReleaseAssetError) as raised:
                stage_release_assets.stage_release_assets(
                    linux, windows, root / "release-assets"
                )
            self.assertIn("missing windows release metadata", str(raised.exception))

            linux2, windows2 = self._platform_dirs(root / "missing-installer")
            (linux2 / "parametron-studio-0.1.0-linux-x86_64-deb.deb").unlink()
            with self.assertRaises(stage_release_assets.ReleaseAssetError) as raised:
                stage_release_assets.stage_release_assets(
                    linux2, windows2, root / "release-assets-2"
                )
            self.assertIn("no .deb installer", str(raised.exception))


if __name__ == "__main__":
    unittest.main()
