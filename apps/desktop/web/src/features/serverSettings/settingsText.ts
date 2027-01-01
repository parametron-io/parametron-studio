import type { SettingsTree, SettingValue } from "../../lib/adminSettings";
import { detailsOf, errorCodeOf } from "../../lib/requestStatus";
import { catalogue } from "../../ui";
import { fill } from "../admin/adminText";

const text = catalogue.serverSettings;

/** The path of a setting, as the server names it in `field`. */
export type SettingKey = keyof typeof text.labels;
export type Drafts = Partial<Record<SettingKey, SettingValue>>;
export type FieldErrors = Partial<Record<SettingKey, string>>;

export const SETTING_KEYS = Object.keys(text.labels) as SettingKey[];

export const BOXES = [
  [
    "project",
    [
      "defaults.project.visibility",
      "defaults.project.approvals",
      "defaults.project.ask_again",
      "defaults.project.storage_limit_gb",
      "defaults.project.max_repositories",
    ],
  ],
  [
    "repository",
    [
      "defaults.repository.visibility",
      "defaults.repository.main_branch",
      "defaults.repository.max_file_mb",
      "defaults.repository.delete_merged_branch",
    ],
  ],
  [
    "user",
    [
      "defaults.user.role",
      "defaults.user.max_projects",
      "defaults.user.change_temporary_password",
      "defaults.user.min_password_length",
      "defaults.user.session_hours",
    ],
  ],
] as const satisfies ReadonlyArray<readonly [keyof typeof text.boxes, readonly SettingKey[]]>;

/** Id of the control of a setting. */
export const controlId = (key: SettingKey) => `settings-${key}`;

const plain = (zone: string) => zone.toLowerCase().replace(/[_\s]+/g, " ");

export function matchingZones(zones: string[], search: string): string[] {
  const wanted = plain(search.trim());
  return zones.filter((zone) => plain(zone).includes(wanted));
}

const count = (template: string, value: SettingValue) => fill(template, { count: String(value) });

export const fileSize = (megabytes: number): string =>
  megabytes % 1024 === 0
    ? count(text.gigabytes, megabytes / 1024)
    : count(text.megabytes, megabytes);

const gigabytes = (value: number) => count(text.gigabytes, value);

/** The values to choose from, and how every value is written. */
const LISTS: Partial<
  Record<SettingKey, { values: SettingValue[]; label: (value: never) => string }>
> = {
  "defaults.project.visibility": {
    values: ["private", "internal"],
    label: (value: string) => ({ private: text.private, internal: text.internal })[value] ?? value,
  },
  "defaults.project.approvals": {
    values: [0, 1, 2, 3],
    label: (value: number) =>
      value === 0 ? text.noApproval : value === 1 ? text.onePerson : count(text.people, value),
  },
  "defaults.project.storage_limit_gb": { values: [5, 20, 50, 200, null], label: gigabytes },
  "defaults.project.max_repositories": { values: [10, 50, 200, null], label: String },
  "defaults.repository.visibility": {
    values: ["project", "private"],
    label: (value: string) =>
      ({ project: text.sameAsProject, private: text.private })[value] ?? value,
  },
  "defaults.repository.max_file_mb": { values: [100, 500, 2048, null], label: fileSize },
  "defaults.user.role": {
    values: ["member", "manager"],
    label: (value: string) => ({ member: text.member, manager: text.manager })[value] ?? value,
  },
  "defaults.user.max_projects": { values: [1, 3, 5, 10, 25, null], label: String },
  "defaults.user.min_password_length": {
    values: [8, 12, 16],
    label: (value: number) => count(text.characters, value),
  },
  "defaults.user.session_hours": {
    values: [12, 168, 720],
    label: (value: number) =>
      value > 24 && value % 24 === 0 ? count(text.days, value / 24) : count(text.hours, value),
  },
};

/** A value as the page shows it. */
export function valueText(key: SettingKey, value: SettingValue): string {
  if (value === null) return text.noLimit;
  if (typeof value === "boolean") return value ? text.on : text.off;
  return LISTS[key]?.label(value as never) ?? String(value);
}

const order = (value: SettingValue) => (typeof value === "number" ? value : Infinity);

/** What can be chosen, with the `present` values that are not in the list. */
export function choicesOf(
  key: SettingKey,
  present: SettingValue[],
): Array<{ value: string; label: string; setting: SettingValue }> | null {
  const list = LISTS[key];
  if (!list) return null;
  const more = [...new Set(present)].filter((value) => !list.values.includes(value));
  return [...list.values, ...more]
    .sort((a, b) => (order(a) === order(b) ? 0 : order(a) - order(b)))
    .map((setting) => ({
      value: String(setting),
      label: valueText(key, setting),
      setting,
    }));
}

function valueAt(settings: SettingsTree, key: SettingKey): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (at, name) =>
        typeof at === "object" && at !== null ? (at as SettingsTree)[name] : undefined,
      settings,
    );
}

/** Without a company its name and time zone are empty. */
export function settingOf(settings: SettingsTree, key: SettingKey): SettingValue {
  return (valueAt(settings, key) ?? (key.startsWith("company.") ? "" : null)) as SettingValue;
}

/** As it is saved: the server cuts spaces around the name. */
const saved = (key: SettingKey, value: SettingValue) =>
  key === "company.name" ? String(value).trim() : value;

/** The drafts that are different from the saved settings. */
export function changedKeys(settings: SettingsTree, drafts: Drafts): SettingKey[] {
  return SETTING_KEYS.filter((key) => {
    const draft = drafts[key];
    return draft !== undefined && saved(key, draft) !== settingOf(settings, key);
  });
}

/** All settings of the server, also those Studio does not know, with the drafts in them. */
export function withDrafts(settings: SettingsTree, drafts: Drafts): SettingsTree {
  const result = structuredClone(settings);
  for (const key of changedKeys(settings, drafts)) {
    const names = key.split(".");
    const last = names.pop() as string;
    let at = result;
    for (const name of names) {
      // Only a server that was never set up has no company.
      at = (at[name] ??= { name: "", time_zone: "" }) as SettingsTree;
    }
    at[last] = saved(key, drafts[key] as SettingValue);
  }
  return result;
}

/** What the server would refuse. */
export function settingErrors(settings: SettingsTree, changed: SettingKey[]): FieldErrors {
  const errors: FieldErrors = {};
  if (settings.company) {
    if (!settingOf(settings, "company.name")) errors["company.name"] = text.nameMissing;
    if (!settingOf(settings, "company.time_zone")) errors["company.time_zone"] = text.zoneMissing;
  }
  const branch = "defaults.repository.main_branch";
  if (
    changed.includes(branch) &&
    !/^[A-Za-z0-9][\w./-]*$/.test(String(settingOf(settings, branch)))
  ) {
    errors[branch] = text.branchMissing;
  }
  return errors;
}

/** The setting that the server refused, in the words of the page. */
export function refusedSetting(error: unknown): FieldErrors | null {
  const { field } = detailsOf(error);
  const key = SETTING_KEYS.find((known) => known === field);
  if (errorCodeOf(error) !== "invalid_settings" || !key) return null;
  const messages: FieldErrors = {
    "company.name": text.nameRefused,
    "company.time_zone": catalogue.serverSetup.timeZoneUnknown,
    "defaults.repository.main_branch": text.branchRefused,
  };
  return { [key]: messages[key] ?? text.valueRefused };
}

/** Text for an error code that the person can do something about. */
export function problemText(code: string): string | null {
  return code === "settings_busy"
    ? text.busy
    : code === "settings_changed"
      ? text.logoChanged
      : code === "invalid_settings"
        ? text.refused
        : null;
}
