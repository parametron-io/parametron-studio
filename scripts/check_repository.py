#!/usr/bin/env python3
"""Hermetic bootstrap repository checks for Parametron Studio.

Validates required bootstrap files, Markdown local links/fences, and that
documentation map links resolve. Application build/test checks are added by
the first Phase task when Rust/frontend crates exist.
"""

from __future__ import annotations

import os
import re
import sys
import tomllib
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
    "Cargo.toml",
    "Cargo.lock",
    "crates/studio-core/Cargo.toml",
    "crates/studio-core/src/lib.rs",
    "crates/studio-core/src/config.rs",
    "crates/studio-core/src/error.rs",
    "crates/studio-core/src/auth.rs",
    "crates/studio-core/src/browse.rs",
    "crates/studio-core/src/cache.rs",
    "crates/studio-core/src/cad_launch.rs",
    "crates/studio-core/src/freecad_discovery.rs",
    "crates/studio-core/src/settings.rs",
    "crates/studio-core/src/setup.rs",
    "crates/studio-core/src/state.rs",
    "crates/studio-core/src/diagnostics.rs",
    "crates/studio-core/src/notifications.rs",
    "crates/studio-core/src/workflow.rs",
    "crates/studio-core/src/workspace.rs",
    "crates/studio-core/src/credentials.rs",
    "crates/studio-core/src/session.rs",
    "crates/studio-core/src/pdm/mod.rs",
    "crates/studio-core/src/pdm/client.rs",
    "crates/studio-core/src/pdm/model.rs",
    "crates/studio-ipc/Cargo.toml",
    "crates/studio-ipc/src/lib.rs",
    "apps/desktop/src-tauri/Cargo.toml",
    "apps/desktop/src-tauri/build.rs",
    "apps/desktop/src-tauri/tauri.conf.json",
    "apps/desktop/src-tauri/icons/icon.ico",
    "apps/desktop/src-tauri/icons/icon.icns",
    "apps/desktop/src-tauri/capabilities/default.json",
    "apps/desktop/src-tauri/src/main.rs",
    "apps/desktop/src-tauri/src/lib.rs",
    "apps/desktop/web/package.json",
    "apps/desktop/web/pnpm-lock.yaml",
    "apps/desktop/web/tsconfig.json",
    "apps/desktop/web/vite.config.ts",
    "apps/desktop/web/index.html",
    "apps/desktop/web/src/main.tsx",
    "apps/desktop/web/src/App.tsx",
    "apps/desktop/web/public/theme-init.js",
    "apps/desktop/web/src/styles/tokens.css",
    "apps/desktop/web/src/styles/fonts.css",
    "apps/desktop/web/src/assets/fonts/licenses/SpaceGrotesk-OFL.txt",
    "apps/desktop/web/src/assets/fonts/licenses/SpaceMono-OFL.txt",
    "apps/desktop/web/src/assets/fonts/SpaceMono-latin-ext.woff2",
    "apps/desktop/web/src/ui/catalogue.ts",
    "apps/desktop/web/src/ui/Button.tsx",
    "apps/desktop/web/src/ui/Input.tsx",
    "apps/desktop/web/src/ui/Dialog.tsx",
    "apps/desktop/web/src/ui/EmptyState.tsx",
    "apps/desktop/web/src/ui/ErrorMessage.tsx",
    "apps/desktop/web/src/theme/theme.ts",
    "apps/desktop/web/src/lib/settings.ts",
    "apps/desktop/web/src/lib/errors.ts",
    "apps/desktop/web/src/lib/invoke.ts",
    "apps/desktop/web/src/lib/projects.ts",
    "apps/desktop/web/src/lib/projectIdentifier.ts",
    "apps/desktop/web/src/lib/repositories.ts",
    "apps/desktop/web/src/lib/studioState.ts",
    "apps/desktop/web/src/lib/workingOn.ts",
    "apps/desktop/web/src/lib/checkinMessage.ts",
    "apps/desktop/web/src/lib/requestStatus.ts",
    "apps/desktop/web/src/lib/notificationErrors.ts",
    "apps/desktop/web/src/shell/route.ts",
    "apps/desktop/web/src/shell/TopBar.tsx",
    "apps/desktop/web/src/shell/ProjectsPage.tsx",
    "apps/desktop/web/src/shell/ProjectPage.tsx",
    "apps/desktop/web/src/shell/RepositoryPage.tsx",
    "apps/desktop/web/src/shell/SettingsView.tsx",
    "apps/desktop/web/src/shell/ThisComputerScreen.tsx",
    "apps/desktop/web/src/shell/SignInScreen.tsx",
    "apps/desktop/web/src/shell/ConnectScreen.tsx",
    "apps/desktop/web/src/shell/AuthCard.tsx",
    "docs/design/first-setup/mockup.html",
    "docs/design/admin/mockup.html",
    "apps/desktop/web/src/shell/ProjectsPage.tsx",
    "apps/desktop/web/src/shell/NewProjectDialog.tsx",
    "apps/desktop/web/src/shell/NewRepositoryDialog.tsx",
    "apps/desktop/web/src/shell/RepoCheckoutDialog.tsx",
    "apps/desktop/web/src/shell/CheckinDialog.tsx",
    "apps/desktop/web/src/features/workflow/PullRequestsTab.tsx",
    "apps/desktop/web/src/features/project/ProjectWorkflowsPage.tsx",
    "apps/desktop/web/src/features/project/ProjectTeamsPage.tsx",
    "apps/desktop/web/src/features/project/project-workflows.css",
    "apps/desktop/web/src/lib/projectSettings.ts",
    "apps/desktop/web/src/lib/setup.ts",
    "apps/desktop/web/src/lib/versions.ts",
    "apps/desktop/web/src/ui/Select.tsx",
    "apps/desktop/web/src/shell/ProfileDialog.tsx",
    "apps/desktop/web/src/components/ToastHost.tsx",
    "apps/desktop/web/src/components/VirtualList.tsx",
    "apps/desktop/web/src/features/browser/BrowserWorkspace.tsx",
    "apps/desktop/web/src/features/notifications/NotificationInbox.tsx",
    "apps/desktop/web/src/features/workflow/WorkItemsWorkspace.tsx",
    "apps/desktop/web/src/features/workspace/WorkspacePanel.tsx",
    "apps/desktop/web/src/lib/browse.ts",
    "apps/desktop/web/src/lib/diagnostics.ts",
    "apps/desktop/web/src/lib/toast.ts",
    "apps/desktop/web/src/lib/cad.ts",
    "apps/desktop/web/src/lib/notifications.ts",
    "apps/desktop/web/src/lib/workflow.ts",
    "apps/desktop/web/src/lib/workspace.ts",
    "apps/desktop/web/src/lib/ipc.ts",
    "docs/development/docs-map.md",
    "docs/development/architecture.md",
    "docs/development/local-development.md",
    "docs/development/testing-strategy.md",
    "docs/decisions/0001-tauri-v2-rust-react-web-frontend.md",
    "docs/decisions/0002-pdm-api-client-boundary.md",
    "docs/decisions/0003-authentication-session-and-credential-boundary.md",
    "docs/decisions/0004-local-content-cache-integrity-and-gc.md",
    "docs/decisions/0005-read-only-repository-browsing-ui.md",
    "docs/decisions/0006-workspace-checkout-checkin-and-locks.md",
    "docs/decisions/0007-notification-sse-inbox-and-read-state.md",
    "docs/decisions/0008-workitem-attachment-pr-workflow-foundations.md",
    "docs/decisions/0009-safe-local-cad-application-opening.md",
    "docs/decisions/0010-desktop-ux-hardening-budgets-accessibility-diagnostics.md",
    "docs/decisions/0011-desktop-packaging-release-artifacts-and-update-boundary.md",
    "docs/decisions/0012-typed-tauri-ipc-and-event-transport.md",
    "docs/decisions/0015-first-run-setup-settings-and-sign-in.md",
    "docs/decisions/0016-projects-page-and-project-creation.md",
    "docs/decisions/0017-repositories-page-and-repository-creation.md",
    "docs/decisions/0018-repository-checkout-workspace-and-lock-state.md",
    "docs/decisions/0019-workspace-changes-checkin-message-and-recovery.md",
    "docs/decisions/0020-open-in-freecad-and-automatic-change-refresh.md",
    "docs/decisions/0021-pull-request-creation-mergeability-and-diff.md",
    "docs/decisions/0022-pr-review-actions-comments-and-conflict-resolution.md",
    "docs/decisions/0023-project-workflows-approval-settings-page.md",
    "docs/decisions/0024-project-teams-management-and-pr-notification-presentation.md",
    "docs/decisions/0025-brand-kit-icons-and-version-mismatch-warning.md",
    "docs/decisions/0029-connect-to-a-server-and-company-sign-in.md",
    "docs/decisions/0030-first-server-setup-screens.md",
    "docs/decisions/0031-set-up-this-computer.md",
    "docs/decisions/0032-uploads-and-downloads-with-signed-urls.md",
    "docs/decisions/0033-check-working-files-in-the-background.md",
    "docs/decisions/0034-long-check-ins-and-checkouts.md",
    "docs/decisions/0035-certificate-authorities-of-the-computer.md",
    "docs/decisions/0036-runner-requests.md",
    "docs/decisions/0037-runner-screens.md",
    "docs/development/cad-application-launch.md",
    "docs/development/notifications.md",
    "docs/development/future-viewers-and-approvals.md",
    "docs/development/performance-benchmarks.md",
    "docs/development/phase-closure-audit.md",
    "docs/development/release-packaging.md",
    "docs/development/work-items-and-pull-requests.md",
    "docs/development/workspace-flows.md",
    ".github/workflows/release.yml",
    ".github/workflows/test-suite.yml",
    "scripts/build_release.py",
    "scripts/check_accessibility.py",
    "scripts/check_repository.py",
    "scripts/run_benchmarks.py",
    "scripts/smoke_release_artifact.py",
    "scripts/stage_release_assets.py",
    "scripts/test_build_release.py",
    "scripts/test_check_repository.py",
    "scripts/test_stage_release_assets.py",
    "scripts/__init__.py",
)

LINK_PATTERN = re.compile(r"\[[^\]]*\]\(([^)]+)\)")
FENCE_PATTERN = re.compile(r"^```", re.MULTILINE)
RELEASE_FILES = (
    ".github/workflows/release.yml",
    "apps/desktop/src-tauri/tauri.conf.json",
    "scripts/build_release.py",
)
TEST_BUILD_PATTERN = re.compile(r"test-build|--(all-)?features|[\"']-f[\"']|\"features\"")

MODULE_SUFFIXES = (".ts", ".tsx", ".js", ".jsx")


def name_clashes(files: list[str]) -> list[str]:
    """Files that are one file, or one module, where upper and lower case are the same."""
    errors: list[str] = []
    paths: dict[str, str] = {}
    modules: dict[str, str] = {}
    for file in sorted(files):
        same = paths.setdefault(file.lower(), file)
        if same != file:
            errors.append(f"{same} and {file} differ only in upper and lower case")
            continue
        stem, suffix = os.path.splitext(file.lower())
        if suffix in MODULE_SUFFIXES:
            same = modules.setdefault(stem, file)
            if same != file:
                errors.append(f"{same} and {file} are the same module on Windows")
    return errors


def main() -> int:
    errors: list[str] = []
    for relative in REQUIRED_FILES:
        if not (ROOT / relative).is_file():
            errors.append(f"missing required bootstrap file: {relative}")

    markdown_files: list[Path] = []
    files: list[str] = []
    ignored_directories = {
        ".git",
        ".direnv",
        "node_modules",
        "target",
        "dist",
        "gen",
    }
    for directory, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = sorted(name for name in dirnames if name not in ignored_directories)
        for filename in sorted(filenames):
            files.append((Path(directory) / filename).relative_to(ROOT).as_posix())
            if filename.endswith(".md"):
                markdown_files.append(Path(directory) / filename)
    if not markdown_files:
        errors.append("no Markdown files found")
    errors.extend(name_clashes(files))

    for path in markdown_files:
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

    # A release never has the browser functions of a test build.
    for relative in RELEASE_FILES:
        path = ROOT / relative
        if path.is_file() and TEST_BUILD_PATTERN.search(path.read_text(encoding="utf-8")):
            errors.append(f"{relative} must not turn on cargo features such as test-build")
    manifest = tomllib.loads(
        (ROOT / "apps/desktop/src-tauri/Cargo.toml").read_text(encoding="utf-8")
    )
    if manifest["features"].get("default"):
        errors.append("apps/desktop/src-tauri/Cargo.toml must not have default features")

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
