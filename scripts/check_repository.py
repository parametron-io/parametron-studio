#!/usr/bin/env python3
"""Hermetic bootstrap repository checks for Parametron Studio.

Validates required bootstrap files, Markdown local links/fences, and that
documentation map links resolve. Application build/test checks are added by
the first Phase task when Rust/frontend crates exist.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

REQUIRED_FILES = (
    "AGENTS.md",
    "README.md",
    "LICENSE",
    "flake.nix",
    "flake.lock",
    ".gitignore",
    ".gitattributes",
    "docs/development/docs-map.md",
    "docs/development/architecture.md",
    "docs/development/local-development.md",
    "docs/development/testing-strategy.md",
    "docs/decisions/0001-tauri-v2-rust-react-web-frontend.md",
    ".github/workflows/test-suite.yml",
    "scripts/check_repository.py",
)

LINK_PATTERN = re.compile(r"\[[^\]]*\]\(([^)]+)\)")
FENCE_PATTERN = re.compile(r"^```", re.MULTILINE)


def main() -> int:
    errors: list[str] = []
    for relative in REQUIRED_FILES:
        if not (ROOT / relative).is_file():
            errors.append(f"missing required bootstrap file: {relative}")

    markdown_files = sorted(ROOT.rglob("*.md"))
    if not markdown_files:
        errors.append("no Markdown files found")

    for path in markdown_files:
        if ".git" in path.parts:
            continue
        text = path.read_text(encoding="utf-8")
        if len(FENCE_PATTERN.findall(text)) % 2 != 0:
            errors.append(f"unbalanced code fences: {path.relative_to(ROOT)}")
        for match in LINK_PATTERN.finditer(text):
            target = match.group(1).strip().split()[0]
            if target.startswith(("http://", "https://", "#", "mailto:")):
                continue
            relative_target = target.split("#", 1)[0]
            if not relative_target:
                continue
            resolved = (path.parent / relative_target).resolve()
            if not resolved.exists():
                errors.append(
                    f"broken local link in {path.relative_to(ROOT)}: {target}"
                )

    if errors:
        for error in errors:
            print(f"repository check failed: {error}", file=sys.stderr)
        return 1
    print(
        f"repository checks passed ({len(markdown_files)} Markdown files, "
        f"{len(REQUIRED_FILES)} required bootstrap files)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
