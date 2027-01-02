#!/usr/bin/env python3
"""Hermetic accessibility/contrast and UX shell checks for Studio frontend."""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB_SRC = ROOT / "apps/desktop/web/src"
TOKENS_CSS = WEB_SRC / "styles/tokens.css"

TEXT_TOKENS = ("ink", "muted", "mine", "mint", "warn", "bad", "info")
SURFACE_TOKENS = ("void", "deep", "surface", "panel")
MIN_CONTRAST = 4.5
ALLOWED_FONT_VALUES = {"var(--font-sans)", "var(--font-mono)"}
FONT_FAMILY_CSS = re.compile(r"font-family\s*:\s*([^;}\n]+)")
FONT_FAMILY_INLINE = re.compile(r"fontFamily\s*:\s*([^,}\n]+)")

REQUIRED_MARKERS = [
    (
        "apps/desktop/web/src/App.css",
        [
            ".studio-skip-link",
            ":focus-visible",
            "prefers-reduced-motion",
            "var(--void)",
            "var(--ink)",
            "var(--font-sans)",
        ],
    ),
    (
        "apps/desktop/web/src/App.tsx",
        [
            "catalogue.nav.skipToMain",
            "tabIndex={-1}",
            "studio-offline-banner",
            "ToastHost",
            "TopBar",
            "RepositoryPage",
            "catalogue",
            "STUDIO_SESSION_ERROR_EVENT",
            "suspendedShellKey",
            "styles/fonts.css",
            "styles/tokens.css",
        ],
    ),
    ("apps/desktop/web/src/components/ToastHost.tsx", ['aria-live="polite"', 'role="status"']),
    ("apps/desktop/web/src/components/VirtualList.tsx", ['role="listbox"', 'aria-selected']),
    (
        "apps/desktop/web/src/ui/Dialog.tsx",
        ["role=\"dialog\"", "aria-modal=\"true\"", 'event.key === "Escape"', 'event.key !== "Tab"', "openerRef"],
    ),
    ("apps/desktop/web/src/ui/Button.tsx", ["ui-button-${variant}", "ui-button"]),
    ("apps/desktop/web/src/ui/Input.tsx", ["aria-invalid", "aria-describedby"]),
    ("apps/desktop/web/src/ui/EmptyState.tsx", ['role="status"']),
    ("apps/desktop/web/src/ui/ErrorMessage.tsx", ['role="alert"']),
    (
        "apps/desktop/web/src/ui/ThemeSwitcher.tsx",
        ["catalogue.theme.system", "catalogue.theme.dark", "catalogue.theme.light"],
    ),
    ("apps/desktop/web/src/ui/catalogue.ts", ["export const catalogue", "as const"]),
    ("apps/desktop/web/src/styles/fonts.css", ["Space Grotesk", "Space Mono", "woff2"]),
    (
        "apps/desktop/web/src/App.css",
        [
            ".studio-skip-link",
            ":focus-visible",
            "prefers-reduced-motion",
            "var(--void)",
            "var(--ink)",
            "var(--font-sans)",
            ".studio-button-secondary:hover:not(:disabled)",
        ],
    ),
    (
        "apps/desktop/web/src/features/workspace/workspace.css",
        [".workspace-button-secondary:hover:not(:disabled)", "background: var(--surface)"],
    ),
    (
        "apps/desktop/web/src/features/notifications/notifications.css",
        [".notifications-button-secondary:hover:not(:disabled)", "background: var(--surface)"],
    ),
    (
        "apps/desktop/web/src/features/workflow/work-items.css",
        [".workflow-button-secondary:hover:not(:disabled)", "background: var(--surface)"],
    ),
    (
        "apps/desktop/web/public/theme-init.js",
        ["parametron-studio:theme", "prefers-color-scheme: light", "dataset.theme", "colorScheme"],
    ),
    ("apps/desktop/web/src/shell/SettingsView.tsx", ["catalogue.settings", "catalogue.settings.saveSettings", "catalogue.settings.workspaceFolder", "catalogue.settings.freecadLocation"]),
    ("apps/desktop/web/src/shell/ThisComputerScreen.tsx", ["catalogue.thisComputer", "settingsDiscoverFreecad", "pickDirectory", "pickFile", "aria-labelledby", "role=\"alert\"", "focus()"]),
    ("apps/desktop/web/src/shell/SignInScreen.tsx", ["catalogue.signIn", "credentialStoreUnavailable", "useAnotherServer", "focus()"]),
    ("apps/desktop/web/src/shell/ConnectScreen.tsx", ["catalogue.connect", "setupStatus", "errorMessageOf", "role=\"alert\"", "focus()"]),
    ("apps/desktop/web/src/shell/SetupScreen.tsx", ["catalogue.serverSetup", "aria-current", "aria-labelledby", "role=\"alert\"", "focus()"]),
    ("apps/desktop/web/src/features/users/UsersPages.tsx", ["catalogue.users", "headingRef", "AdminPage", "scope=\"col\"", "aria-pressed"]),
    ("apps/desktop/web/src/features/users/UserDetails.tsx", ["reason=", "disabled="]),
    ("apps/desktop/web/src/features/serverSettings/ServerSettingsPage.tsx", ["catalogue.serverSettings", "headingRef", "AdminPage"]),
    ("apps/desktop/web/src/features/serverSettings/SettingsParts.tsx", ["aria-checked", "aria-describedby"]),
    ("apps/desktop/web/src/features/serverSettings/TimeZonePicker.tsx", ["combobox", "listbox", "aria-activedescendant"]),
    ("apps/desktop/web/src/features/adminProjects/ProjectsPages.tsx", ["catalogue.adminProjects", "headingRef", "AdminPage", "aria-pressed"]),
    ("apps/desktop/web/src/features/adminProjects/ProjectDetails.tsx", ["aria-checked", "aria-describedby", "admin-hidden"]),
    ("apps/desktop/web/src/features/adminProjects/ProjectDialogs.tsx", ["data-dialog-focus", "ErrorNote"]),
    ("apps/desktop/web/src/features/runners/RunnersPages.tsx", ["catalogue.runners", "headingRef", "AdminPage", "scope=\"col\""]),
    ("apps/desktop/web/src/features/runners/JobsList.tsx", ["aria-expanded", "aria-label", "role=\"status\"", "scope=\"col\""]),
    ("apps/desktop/web/src/features/activity/ActivityPage.tsx", ["catalogue.activity", "headingRef", "aria-pressed", "scope=\"col\""]),
    ("apps/desktop/web/src/features/tasks/TasksPage.tsx", ["catalogue.tasks", "headingRef", "aria-label", "role=\"status\"", "scope=\"col\""]),
    ("apps/desktop/web/src/features/overview/OverviewPage.tsx", ["catalogue.overview", "headingRef", "role=\"status\""]),
    ("apps/desktop/web/src/features/overview/OverviewParts.tsx", ["aria-label", "aria-busy", "aria-hidden"]),
    ("apps/desktop/web/src/features/tasks/ScheduleDialog.tsx", ["ErrorNote", "timeRef.current?.focus()"]),
    ("apps/desktop/web/src/features/webhooks/WebhooksPage.tsx", ["catalogue.webhooks", "headingRef", "aria-label", "role=\"switch\"", "scope=\"col\""]),
    ("apps/desktop/web/src/features/webhooks/WebhookDialog.tsx", ["ErrorNote", "<fieldset", "<legend", "first?.focus()"]),
    ("apps/desktop/web/src/features/admin/ListParts.tsx", ["aria-busy", "role=\"status\""]),
    ("apps/desktop/web/src/features/runners/RunnerConnect.tsx", ["aria-live=\"polite\"", "role=\"status\""]),
    ("apps/desktop/web/src/features/runners/RunnerParts.tsx", ["aria-disabled", "aria-describedby"]),
    ("apps/desktop/web/src/shell/NewPasswordScreen.tsx", ["aria-label", "autoFocus", "tabIndex={-1}"]),
    ("apps/desktop/web/src/features/admin/AdminMenu.tsx", ["aria-label", "aria-current"]),
    ("apps/desktop/web/src/features/admin/AdminPage.tsx", ["headingRef", "role=\"status\"", "aria-busy", "PAUSED_ID"]),
    ("apps/desktop/web/src/features/admin/ServerPage.tsx", ["role=\"status\"", "headingRef", "aria-hidden"]),
    ("apps/desktop/web/src/features/admin/AdminParts.tsx", ["aria-disabled", "aria-describedby", "PAUSED_ID"]),
    ("apps/desktop/web/src/shell/ProjectsPage.tsx", ["catalogue.projects", "NewProjectDialog", "includeArchived: false"]),
    ("apps/desktop/web/src/shell/ProjectPage.tsx", ["catalogue.project", "NewRepositoryDialog", "isConfigRepo", "includeArchived: false"]),
    ("apps/desktop/web/src/shell/NewRepositoryDialog.tsx", ["catalogue.project", "createRepository", "refreshRepositories", "visibility_exceeds_project"]),
    ("apps/desktop/web/src/shell/NewProjectDialog.tsx", ["catalogue.projects", "suggestProjectIdentifier", "createProject", "refreshProjects"]),
    ("apps/desktop/web/src/lib/repositories.ts", ["create_repository", "CreateRepositoryRequest"]),
    ("apps/desktop/web/src/shell/RepoCheckoutDialog.tsx", ["catalogue.workspace", "workspaceCheckoutRepository", "catalogue.workspace.existingBranch"]),
    ("apps/desktop/web/src/features/workspace/WorkspacePanel.tsx", ["catalogue.workspace.workingOnTitle", "catalogue.workspace.offlineNotice", "workspaceLocks", "workspace-lock-banner", "catalogue.workspace.openInFreecad", "WORKSPACE_REFRESH_INTERVAL_MS"]),
    ("apps/desktop/web/src/lib/workingOn.ts", ["addWorkingOn", "connectionKey", "removeWorkingOn"]),
    ("apps/desktop/web/src/lib/studioState.ts", ["state_load", "state_save", "connectionKey"]),
    ("apps/desktop/web/src/shell/CheckinDialog.tsx", ["catalogue.workspace.checkinMessageLabel", "ErrorNote", "textarea"]),
    ("apps/desktop/web/src/lib/checkinMessage.ts", ["4096", "CHECKIN_MESSAGE_TAB_SPACES"]),
    ("apps/desktop/web/src/features/workflow/PullRequestsTab.tsx", ["Before it can be merged", "Mergeability checklist", "New pull request", "Open in FreeCAD", "Ask to review again", "Keep source version", "Keep target version"]),
    ("apps/desktop/web/src/features/project/ProjectWorkflowsPage.tsx", ["catalogue.project.whoReviews", "catalogue.project.approvalsNeeded", "catalogue.project.askAgain", "Error", "aria-label"]),
    ("apps/desktop/web/src/features/project/ProjectTeamsPage.tsx", ["catalogue.project.teamMembersTitle", "catalogue.project.addExistingUserLabel", "catalogue.users.add", "aria-label"]),
    ("apps/desktop/web/src/shell/SettingsView.tsx", ["catalogue.settings.versionsTitle", "catalogue.settings.studioVersionLabel", "catalogue.settings.pdmVersionLabel"]),
    ("apps/desktop/web/src/lib/versions.ts", ["versionsMismatch", "normalizeVersion", "pdmVersionDisplay"]),
    ("apps/desktop/web/src/features/browser/BrowserWorkspace.tsx", ["EmptyState", "catalogue.project.noCommitsTitle", "isEmptyRepository"]),
    ("apps/desktop/web/src/ui/Select.tsx", ["ui-select", "ui-field-label", "aria-invalid"]),
    ("apps/desktop/web/src/lib/projectIdentifier.ts", ["TURKISH_ASCII_MAP", "PROJECT_IDENTIFIER_MAX_LENGTH"]),
    ("apps/desktop/web/src/lib/projects.ts", ["create_project", "ProjectVisibility"]),
    ("apps/desktop/web/src/lib/errors.ts", ["errorMessageOf"]),
    ("apps/desktop/web/src/lib/invoke.ts", ["reportSessionError", "@tauri-apps/api/core"]),
    ("apps/desktop/web/src/lib/settings.ts", ["settings_load", "settings_save", "settings_migrate_legacy", "settings_prepare_workspace_folder", "settings_discover_freecad"]),
    ("apps/desktop/src-tauri/capabilities/default.json", ["dialog:allow-open"]),
    ("apps/desktop/web/index.html", ["<script src=\"/theme-init.js\"></script>", "/src/main.tsx"]),
]

REQUIRED_FILES = (
    "apps/desktop/web/src/assets/fonts/SpaceGrotesk-latin.woff2",
    "apps/desktop/web/src/assets/fonts/SpaceGrotesk-latin-ext.woff2",
    "apps/desktop/web/src/assets/fonts/SpaceMono-latin.woff2",
    "apps/desktop/web/src/assets/fonts/SpaceMono-latin-ext.woff2",
    "apps/desktop/web/src/assets/fonts/licenses/SpaceGrotesk-OFL.txt",
    "apps/desktop/web/src/assets/fonts/licenses/SpaceMono-OFL.txt",
    "apps/desktop/web/src/assets/brand/parametron-mark-on-dark.svg",
    "apps/desktop/web/src/assets/brand/parametron-mark-on-light.svg",
)


def parse_theme_tokens(css: str) -> tuple[dict[str, str], dict[str, str]]:
    dark_match = re.search(r"(?m)^:root\s*\{(.*?)^\}", css, flags=re.S)
    light_match = re.search(r'(?m)^:root\[data-theme="light"\]\s*\{(.*?)^\}', css, flags=re.S)
    if not dark_match or not light_match:
        raise ValueError("tokens.css must define :root and :root[data-theme=\"light\"] blocks")

    def variables(block: str) -> dict[str, str]:
        return {
            name: value
            for name, value in re.findall(
                r"--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;", block
            )
        }

    return variables(dark_match.group(1)), variables(light_match.group(1))


def luminance(color: str) -> float:
    value = color.lstrip("#")
    channels = [int(value[i : i + 2], 16) / 255 for i in (0, 2, 4)]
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
    if not TOKENS_CSS.is_file():
        print(f"ACCESSIBILITY_ERROR: missing token file {TOKENS_CSS.relative_to(ROOT)}", file=sys.stderr)
        return 1
    try:
        dark_tokens, light_tokens = parse_theme_tokens(TOKENS_CSS.read_text(encoding="utf-8"))
    except ValueError as exc:
        print(f"ACCESSIBILITY_ERROR: {exc}", file=sys.stderr)
        return 1

    for theme, tokens in (("dark", dark_tokens), ("light", light_tokens)):
        missing = [
            name
            for name in (*SURFACE_TOKENS, *TEXT_TOKENS, "acid", "acid-ink")
            if name not in tokens
        ]
        if missing:
            errors.append(f"{theme} theme missing tokens: {', '.join(missing)}")
            continue
        for background in SURFACE_TOKENS:
            for foreground in TEXT_TOKENS:
                ratio = contrast_ratio(tokens[foreground], tokens[background])
                label = f"{theme} {foreground}/{background}"
                if ratio < MIN_CONTRAST:
                    errors.append(
                        f"contrast {label} {tokens[foreground]}/{tokens[background]} = {ratio:.2f} < {MIN_CONTRAST}"
                    )
                else:
                    print(f"contrast {label}: {ratio:.2f} OK")
        ratio = contrast_ratio(tokens["acid-ink"], tokens["acid"])
        if ratio < MIN_CONTRAST:
            errors.append(
                f"contrast {theme} acid-ink/acid {tokens['acid-ink']}/{tokens['acid']} = {ratio:.2f} < {MIN_CONTRAST}"
            )
        else:
            print(f"contrast {theme} acid-ink/acid: {ratio:.2f} OK")

    for relative in REQUIRED_FILES:
        if not (ROOT / relative).is_file():
            errors.append(f"missing required file {relative}")

    fonts_css_path = ROOT / "apps/desktop/web/src/styles/fonts.css"
    if fonts_css_path.is_file():
        fonts_css = fonts_css_path.read_text(encoding="utf-8")
        if re.search(r"https?://", fonts_css):
            errors.append("fonts.css must not load remote fonts")
        if fonts_css.count("@font-face") < 2:
            errors.append("fonts.css must bundle Space Grotesk and Space Mono faces")
        if "data:font" in fonts_css:
            errors.append("fonts.css must reference bundled woff2 files, not data URIs")
    else:
        errors.append("missing apps/desktop/web/src/styles/fonts.css")

    for relative, markers in REQUIRED_MARKERS:
        path = ROOT / relative
        if not path.is_file():
            errors.append(f"missing file {relative}")
            continue
        content = path.read_text(encoding="utf-8")
        for marker in markers:
            if marker not in content:
                errors.append(f"{relative} missing required marker: {marker}")

    main_tsx = ROOT / "apps/desktop/web/src/main.tsx"
    if main_tsx.is_file():
        content = main_tsx.read_text(encoding="utf-8")
        if "createRoot(" not in content:
            errors.append("main.tsx must render React via createRoot")

    index_html = ROOT / "apps/desktop/web/index.html"
    if index_html.is_file():
        content = index_html.read_text(encoding="utf-8")
        theme_script_index = content.find('src="/theme-init.js"')
        module_script_index = content.find('type="module"')
        head_close_index = content.find("</head>")
        if theme_script_index < 0:
            errors.append("index.html must load /theme-init.js in <head> before CSS/module scripts")
        elif module_script_index < 0 or theme_script_index > module_script_index:
            errors.append("index.html theme-init.js must load before module scripts")
        elif head_close_index < 0 or theme_script_index > head_close_index:
            errors.append("index.html theme-init.js must live in <head> before CSS")
        if "<script type=\"module\" src=\"/theme-init.js\"" in content:
            errors.append("theme-init.js must be a normal non-module script")
    else:
        errors.append("missing apps/desktop/web/index.html")

    # tokens.css and fonts.css are the only allowed manual font-family owners;
    # all other frontend files must consume the tokenized font variables.
    for path in sorted(WEB_SRC.rglob("*")):
        if path.suffix not in {".css", ".ts", ".tsx"} or not path.is_file():
            continue
        relative = path.relative_to(WEB_SRC).as_posix()
        if relative in {"styles/tokens.css", "styles/fonts.css"}:
            continue
        content = path.read_text(encoding="utf-8")
        for pattern in (FONT_FAMILY_CSS, FONT_FAMILY_INLINE):
            for match in pattern.finditer(content):
                value = match.group(1).strip().strip("'\"").rstrip(";").strip()
                if value not in ALLOWED_FONT_VALUES:
                    line = content[: match.start()].count("\n") + 1
                    errors.append(
                        f"{path.relative_to(ROOT)}:{line} manual font-family {value!r}; use var(--font-sans) or var(--font-mono)"
                    )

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
