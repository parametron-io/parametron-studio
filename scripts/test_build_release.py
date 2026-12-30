"""Focused unit tests for release tool/CLI resolution ordering."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import build_release  # noqa: E402


class ToolResolutionTests(unittest.TestCase):
    def test_tool_candidate_order_windows_and_posix(self) -> None:
        self.assertEqual(
            build_release.resolve_tool_candidates("pnpm", os_name="nt"),
            ["pnpm.exe", "pnpm.cmd", "pnpm"],
        )
        self.assertEqual(
            build_release.resolve_tool_candidates("pnpm", os_name="posix"),
            ["pnpm"],
        )

    def test_tauri_cli_candidate_order_windows_and_posix(self) -> None:
        self.assertEqual(
            build_release.tauri_cli_candidates(os_name="nt"),
            ("tauri.exe", "tauri.cmd", "tauri"),
        )
        self.assertEqual(
            build_release.tauri_cli_candidates(os_name="posix"),
            ("tauri", "tauri.cmd", "tauri.exe"),
        )

    def test_resolve_tool_uses_windows_exe_cmd_then_bare_order(self) -> None:
        calls: list[str] = []

        def fake_which(candidate: str) -> str | None:
            calls.append(candidate)
            if candidate == "pnpm.cmd":
                return "/fake/pnpm.cmd"
            return None

        with mock.patch.object(build_release.os, "name", "nt"), mock.patch.object(
            build_release.shutil, "which", side_effect=fake_which
        ):
            self.assertEqual(build_release.resolve_tool("pnpm"), "/fake/pnpm.cmd")
        self.assertEqual(calls, ["pnpm.exe", "pnpm.cmd"])

    def test_resolve_tool_keeps_posix_bare_name_lookup(self) -> None:
        calls: list[str] = []

        def fake_which(candidate: str) -> str | None:
            calls.append(candidate)
            return "/fake/pnpm" if candidate == "pnpm" else None

        with mock.patch.object(build_release.os, "name", "posix"), mock.patch.object(
            build_release.shutil, "which", side_effect=fake_which
        ):
            self.assertEqual(build_release.resolve_tool("pnpm"), "/fake/pnpm")
        self.assertEqual(calls, ["pnpm"])

    def test_find_tauri_cli_prefers_windows_cmd_over_shim_and_exe_over_cmd(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            web_dir = Path(tmp)
            bin_dir = web_dir / "node_modules" / ".bin"
            bin_dir.mkdir(parents=True)
            shim = bin_dir / "tauri"
            cmd = bin_dir / "tauri.cmd"
            exe = bin_dir / "tauri.exe"
            shim.write_text("#!/bin/sh\n", encoding="utf-8")
            cmd.write_text("@echo off\n", encoding="utf-8")

            # On Windows the .cmd shim must win over the extensionless POSIX shim.
            self.assertEqual(
                build_release.find_tauri_cli(web_dir, os_name="nt"),
                str(cmd),
            )
            # POSIX keeps picking the extensionless shim first.
            self.assertEqual(
                build_release.find_tauri_cli(web_dir, os_name="posix"),
                str(shim),
            )
            exe.write_text("MZ\n", encoding="utf-8")
            self.assertEqual(
                build_release.find_tauri_cli(web_dir, os_name="nt"),
                str(exe),
            )

    def test_resolve_tauri_cli_falls_back_with_os_specific_which_order(self) -> None:
        calls: list[str] = []

        def fake_which(candidate: str) -> str | None:
            calls.append(candidate)
            if candidate == "tauri.cmd":
                return "/fake/tauri.cmd"
            return None

        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(
            build_release.shutil, "which", side_effect=fake_which
        ):
            self.assertEqual(
                build_release.resolve_tauri_cli(Path(tmp), os_name="nt"),
                "/fake/tauri.cmd",
            )
        self.assertEqual(calls, ["tauri.exe", "tauri.cmd"])

        posix_calls: list[str] = []

        def fake_posix_which(candidate: str) -> str | None:
            posix_calls.append(candidate)
            return "/fake/tauri" if candidate == "tauri" else None

        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(
            build_release.shutil, "which", side_effect=fake_posix_which
        ):
            self.assertEqual(
                build_release.resolve_tauri_cli(Path(tmp), os_name="posix"),
                "/fake/tauri",
            )
        self.assertEqual(posix_calls, ["tauri"])


if __name__ == "__main__":
    unittest.main()
