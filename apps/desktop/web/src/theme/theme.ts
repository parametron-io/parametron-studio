export type ThemePreference = "system" | "dark" | "light";
export type ResolvedTheme = "dark" | "light";

/** Copy of the theme in settings.toml, so that the first paint is right. */
export const THEME_STORAGE_KEY = "parametron-studio:theme-copy";
/** Where Studio 0.1.0 kept the only copy of the theme. */
export const LEGACY_THEME_STORAGE_KEY = "parametron-studio:theme";

function isThemePreference(value: unknown): value is ThemePreference {
  return value === "system" || value === "dark" || value === "light";
}

export function loadThemePreference(storage: Storage | undefined = globalStorage()): ThemePreference {
  try {
    const raw = storage?.getItem(THEME_STORAGE_KEY) ?? storage?.getItem(LEGACY_THEME_STORAGE_KEY);
    return isThemePreference(raw) ? raw : "system";
  } catch {
    return "system";
  }
}

/** The theme chosen in Studio 0.1.0, until it was moved to settings.toml. */
export function loadLegacyTheme(
  storage: Storage | undefined = globalStorage(),
): ThemePreference | null {
  try {
    const raw = storage?.getItem(LEGACY_THEME_STORAGE_KEY);
    return isThemePreference(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function clearLegacyTheme(storage: Storage | undefined = globalStorage()): void {
  try {
    storage?.removeItem(LEGACY_THEME_STORAGE_KEY);
  } catch {
    // Legacy cleanup is best-effort.
  }
}

export function saveThemePreference(
  preference: ThemePreference,
  storage: Storage | undefined = globalStorage(),
): void {
  try {
    storage?.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // The copy is best-effort; settings.toml holds the theme.
  }
}

export function systemPrefersLight(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: light)").matches;
}

export function resolveTheme(
  preference: ThemePreference,
  prefersLight: boolean = systemPrefersLight(),
): ResolvedTheme {
  if (preference === "dark" || preference === "light") {
    return preference;
  }
  return prefersLight ? "light" : "dark";
}

export function applyResolvedTheme(theme: ResolvedTheme): void {
  if (typeof document === "undefined") {
    return;
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

function globalStorage(): Storage | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}
