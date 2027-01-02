"""Focused tests for the file names that Windows cannot tell apart."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from check_repository import name_clashes  # noqa: E402


class NameClashTests(unittest.TestCase):
    def test_names_both_modules(self) -> None:
        self.assertEqual(
            name_clashes(["src/adminMenu.ts", "src/AdminMenu.tsx"]),
            ["src/AdminMenu.tsx and src/adminMenu.ts are the same module on Windows"],
        )
        for other in ("src/menu.tsx", "src/Menu.js", "src/menu.jsx"):
            self.assertEqual(len(name_clashes(["src/menu.ts", other])), 1, other)

    def test_names_both_files_of_any_kind(self) -> None:
        for pair in (["docs/A.md", "docs/a.md"], ["Docs/a.md", "docs/a.md"], ["a.ts", "A.ts"]):
            self.assertEqual(
                name_clashes(pair),
                [f"{min(pair)} and {max(pair)} differ only in upper and lower case"],
            )

    def test_leaves_other_names_alone(self) -> None:
        files = [
            "src/AdminMenu.tsx",
            "src/AdminMenu.test.tsx",
            "src/AdminMenu.css",
            "src/adminPages.ts",
            "src/other/adminMenu.ts",
            "Cargo.toml",
            "Cargo.lock",
        ]
        self.assertEqual(name_clashes(files), [])


if __name__ == "__main__":
    unittest.main()
