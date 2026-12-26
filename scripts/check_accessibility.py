#!/usr/bin/env python3
"""Hermetic accessibility/contrast and UX shell checks for Studio frontend."""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB_SRC = ROOT / "apps/desktop/web/src"

# Documented dark-theme text/background pairs and WCAG AA thresholds.
CONTRAST_PAIRS = [
    ("primary text", "#e7ecf3", "#0d141e", 4.5),
    ("muted text", "#8fa1b6", "#0e151f", 4.5),
    ("secondary text", "#91a4ba", "#0e151f", 4.5),
    ("body text", "#e4eef9", "#0e151f", 4.5),
    ("error text", "#fecaca", "#7f1d1d", 4.5),
    ("warning text", "#f5d681", "#4c390f", 4.5),
    ("badge text", "#9ad8ff", "#0b121b", 4.5),
    ("primary button", "#eff7ff", "#17304a", 4.5),
]

REQUIRED_MARKERS = [
    ("apps/desktop/web/src/App.css", [".studio-skip-link", ":focus-visible", "prefers-reduced-motion"]),
    ("apps/desktop/web/src/App.tsx", [
        "Skip to main content",
        "aria-keyshortcuts",
        "tabIndex={-1}",
        "studio-offline-banner",
        "ToastHost",
    ]),
    ("apps/desktop/web/src/components/ToastHost.tsx", ['aria-live="polite"', 'role="status"']),
    ("apps/desktop/web/src/components/VirtualList.tsx", ['role="listbox"', 'aria-selected']),
]


def luminance(color: str) -> float:
    value = color.lstrip("#")
    channels = [int(value[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    linear = [
        channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4
        for channel in channels
    ]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def contrast_ratio(foreground: str, background: str) -> float:
    lighter, darker = sorted([luminance(foreground), luminance(background)], reverse=True)
    return (lighter + 0.05) / (darker + 0.05)


def main() -> int:
    errors: list[str] = []
    for label, foreground, background, minimum in CONTRAST_PAIRS:
        ratio = contrast_ratio(foreground, background)
        if ratio < minimum:
            errors.append(
                f"contrast {label} {foreground}/{background} = {ratio:.2f} < {minimum}"
            )
        else:
            print(f"contrast {label}: {ratio:.2f} OK")

    for relative, markers in REQUIRED_MARKERS:
        path = ROOT / relative
        if not path.is_file():
            errors.append(f"missing file {relative}")
            continue
        content = path.read_text(encoding="utf-8")
        for marker in markers:
            if marker not in content:
                errors.append(f"{relative} missing required accessibility marker: {marker}")

    # Ensure interactive controls have accessible names (basic static check on key forms).
    for tsx in sorted(WEB_SRC.rglob("*.tsx")):
        if tsx.name.endswith(".test.tsx"):
            continue
        content = tsx.read_text(encoding="utf-8")
        if re.search(r"<button(?![^>]*(aria-label|>[^<]))", content, flags=re.S):
            # Buttons with inline text are fine; only flag buttons with no label/text.
            for match in re.finditer(r"<button\b([^>]*)>(.*?)</button>", content, flags=re.S):
                attrs, body = match.group(1), match.group(2)
                if "aria-label" in attrs or "aria-labelledby" in attrs:
                    continue
                text = re.sub(r"<[^>]+>|\{[^}]+\}", "", body).strip()
                if not text and "{" not in body:
                    line = content[:match.start()].count("\n") + 1
                    errors.append(f"{tsx.relative_to(ROOT)}:{line} button has no accessible name")

    if errors:
        for error in errors:
            print(f"ACCESSIBILITY_ERROR: {error}", file=sys.stderr)
        return 1
    print("accessibility checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
