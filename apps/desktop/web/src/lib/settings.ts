import type { ThemePreference } from "../theme/theme";
import { invoke } from "./invoke";

export const LEGACY_CONNECTION_STORAGE_KEY = "parametron-studio:connection";
export const LEGACY_WORKSPACE_ROOT_STORAGE_KEY = "parametron-studio:workspace-root";

/** A missing value has not been chosen yet. */
export interface StudioSettingsIpc {
  serverUrl?: string;
  allowInsecureHttp: boolean;
  workspaceFolder?: string;
  theme?: ThemePreference;
}

export interface SettingsLoadResponse {
  settings: StudioSettingsIpc;
  path: string;
  /** The settings file is read-only, so Studio cannot save settings. */
  managed: boolean;
  damaged: boolean;
  backupPath?: string;
  warning?: string;
}

/** Values to change; a missing value stays as it is. */
export interface SettingsSaveRequest {
  serverUrl?: string;
  allowInsecureHttp?: boolean;
  workspaceFolder?: string;
  theme?: ThemePreference;
  freecadPath?: string;
}

export interface SettingsMigrateLegacyRequest {
  serverUrl?: string;
  allowInsecureHttp: boolean;
  workspaceFolder?: string;
}

export interface SettingsMigrateLegacyResponse {
  settings: StudioSettingsIpc;
  migrated: boolean;
}

export interface FreecadDiscoverResponse {
  path?: string;
}

export interface LegacyLocalStorageSettings {
  serverUrl?: string;
  allowInsecureHttp: boolean;
  workspaceFolder?: string;
}

export function isSetUp(settings: StudioSettingsIpc | null): boolean {
  return Boolean(settings?.serverUrl && settings.workspaceFolder);
}

export async function settingsLoad(): Promise<SettingsLoadResponse> {
  return invoke<SettingsLoadResponse>("settings_load");
}

export async function settingsSave(request: SettingsSaveRequest): Promise<StudioSettingsIpc> {
  return invoke<StudioSettingsIpc>("settings_save", { request });
}

export async function settingsMigrateLegacy(
  request: SettingsMigrateLegacyRequest,
): Promise<SettingsMigrateLegacyResponse> {
  return invoke<SettingsMigrateLegacyResponse>("settings_migrate_legacy", { request });
}

/** Create and check a work folder without saving it, for a read-only settings file. */
export async function settingsPrepareWorkspaceFolder(folder: string): Promise<void> {
  return invoke<void>("settings_prepare_workspace_folder", { folder });
}

export async function settingsDiscoverFreecad(): Promise<FreecadDiscoverResponse> {
  return invoke<FreecadDiscoverResponse>("settings_discover_freecad");
}

function singleDialogPath(result: unknown): string | null {
  if (typeof result === "string" && result.trim()) {
    return result;
  }
  if (Array.isArray(result)) {
    const first = result.find((entry) => typeof entry === "string" && entry.trim());
    return typeof first === "string" ? first : null;
  }
  return null;
}

export async function pickDirectory(title?: string): Promise<string | null> {
  const result = await invoke<unknown>("plugin:dialog|open", {
    options: { directory: true, multiple: false, title },
  });
  return singleDialogPath(result);
}

export async function pickFile(title?: string): Promise<string | null> {
  const result = await invoke<unknown>("plugin:dialog|open", {
    options: { directory: false, multiple: false, title },
  });
  return singleDialogPath(result);
}

export function readLegacyLocalStorageSettings(): LegacyLocalStorageSettings | null {
  try {
    const rawConnection = window.localStorage.getItem(LEGACY_CONNECTION_STORAGE_KEY);
    const workspaceFolder = window.localStorage.getItem(LEGACY_WORKSPACE_ROOT_STORAGE_KEY) ?? undefined;
    let serverUrl: string | undefined;
    let allowInsecureHttp = false;
    if (rawConnection) {
      const parsed = JSON.parse(rawConnection) as { baseUrl?: unknown; allowInsecureHttp?: unknown };
      if (typeof parsed.baseUrl === "string" && parsed.baseUrl.trim()) {
        serverUrl = parsed.baseUrl.trim();
      }
      allowInsecureHttp = Boolean(parsed.allowInsecureHttp);
    }
    if (!serverUrl && !workspaceFolder) {
      return null;
    }
    return { serverUrl, allowInsecureHttp, workspaceFolder };
  } catch {
    return null;
  }
}

export function clearLegacyLocalStorageSettings(): void {
  try {
    window.localStorage.removeItem(LEGACY_CONNECTION_STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_WORKSPACE_ROOT_STORAGE_KEY);
  } catch {
    // Legacy cleanup is best-effort.
  }
}
