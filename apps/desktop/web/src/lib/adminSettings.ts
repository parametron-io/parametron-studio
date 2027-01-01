import { invoke } from "./invoke";
import type { AuthConnectionRequest } from "./ipc";

/** `null` is no limit. */
export type SettingValue = string | number | boolean | null;

/** Settings with the names of the server, also those that Studio does not know. */
export interface SettingsTree {
  [name: string]: unknown;
}

export interface AdminSettings {
  /** Absent until the settings are saved for the first time. */
  revision?: string;
  settings: SettingsTree;
  hasLogo: boolean;
  /** `server.yaml` as it is saved. */
  text: string;
}

export interface SettingsPerson {
  id: number;
  username: string;
}

interface Save {
  connection: AuthConnectionRequest;
  /** The revision that the changes were made on. */
  revision?: string;
}

/** Rejects with `server_too_old` when the server does not know this. */
export async function adminSettingsGet(connection: AuthConnectionRequest): Promise<AdminSettings> {
  return invoke<AdminSettings>("admin_settings_get", { request: connection });
}

/** Everything in one save. Rejects with `settings_changed` when `revision` is not the newest. */
export async function adminSettingsSave(
  request: Save & { settings: SettingsTree },
): Promise<AdminSettings> {
  return invoke<AdminSettings>("admin_settings_save", { request });
}

/** Without `logoBase64` the logo is removed. */
export async function adminSettingsLogo(
  request: Save & { logoBase64?: string },
): Promise<AdminSettings> {
  return invoke<AdminSettings>("admin_settings_logo", { request });
}

/** Who changed the settings last, when the server tells it. */
export async function adminSettingsChangedBy(
  connection: AuthConnectionRequest,
): Promise<SettingsPerson | undefined> {
  const { user } = await invoke<{ user?: SettingsPerson }>("admin_settings_changed_by", {
    request: connection,
  });
  return user;
}
