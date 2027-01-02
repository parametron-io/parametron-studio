import { reportFrontendError } from "./diagnostics";
import { invoke } from "./invoke";

/** Studio 0.1.0 kept these values in localStorage. */
export const LEGACY_WORKING_ON_STORAGE_KEY = "parametron-studio:working-on";
export const LEGACY_BROWSER_SELECTION_STORAGE_KEY = "parametron-studio:browser-selection";

export interface WorkingOnEntry {
  connectionKey: string;
  projectSlug: string;
  repoSlug: string;
  repoId: number;
  projectName?: string;
  repoName?: string;
  branch: string;
  workspacePath: string;
  lockGroupId?: string;
  lockExpiresAt?: string;
  checkedOutAt: string;
}

export type BrowserMode = "files" | "history";

export interface BrowserSelection {
  projectSlug?: string;
  repoSlug?: string;
  branch?: string;
  mode: BrowserMode;
  treePath: string;
  selectedFile: string;
  commitSha?: string;
}

/** The newest selection, valid only for the server and user in the key. */
export interface SavedBrowserSelection extends BrowserSelection {
  connectionKey: string;
}

/** What Studio remembers by itself. The file is `state.json`. */
export interface StudioState {
  workingOn: WorkingOnEntry[];
  browserSelection?: SavedBrowserSelection;
  /** Addresses of the servers whose settings page was opened here. */
  settingsSeen?: string[];
}

export interface StateLoadResponse {
  /** Missing when there is no readable file. */
  state?: StudioState;
}

const EMPTY_STATE: StudioState = { workingOn: [] };

let current: StudioState = EMPTY_STATE;
let loading: Promise<void> | null = null;
let writing = false;
let changed = false;

export function connectionKey(serverUrl: string, username?: string): string {
  return `${serverUrl}|${username ?? ""}`;
}

async function stateLoad(): Promise<StateLoadResponse> {
  return invoke<StateLoadResponse>("state_load");
}

async function stateSave(state: StudioState): Promise<void> {
  await invoke<null>("state_save", { request: { state } });
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** The old list, or null when there is none. Unusable entries are left out. */
function readLegacyWorkingOn(): WorkingOnEntry[] | null {
  try {
    const raw = window.localStorage.getItem(LEGACY_WORKING_ON_STORAGE_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.flatMap((value: unknown): WorkingOnEntry[] => {
      if (typeof value !== "object" || value === null) return [];
      const entry = value as Partial<Record<keyof WorkingOnEntry, unknown>>;
      const { connectionKey: key, projectSlug, repoSlug, repoId, branch, workspacePath } = entry;
      if (
        typeof key !== "string" ||
        typeof projectSlug !== "string" ||
        typeof repoSlug !== "string" ||
        typeof repoId !== "number" ||
        !Number.isSafeInteger(repoId) ||
        typeof branch !== "string" ||
        typeof workspacePath !== "string"
      ) {
        return [];
      }
      return [
        {
          connectionKey: key,
          projectSlug,
          repoSlug,
          repoId,
          projectName: optionalText(entry.projectName),
          repoName: optionalText(entry.repoName),
          branch,
          workspacePath,
          lockGroupId: optionalText(entry.lockGroupId),
          lockExpiresAt: optionalText(entry.lockExpiresAt),
          checkedOutAt: optionalText(entry.checkedOutAt) ?? "",
        },
      ];
    });
  } catch {
    return null;
  }
}

function removeLegacy(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Cleanup of old values is best-effort.
  }
}

/** One write at a time; changes made meanwhile are written together after it. */
async function writeThrough(): Promise<void> {
  if (writing) {
    return;
  }
  writing = true;
  while (changed) {
    changed = false;
    try {
      await stateSave(current);
      // The file now holds everything, so the old list is not needed any more.
      removeLegacy(LEGACY_WORKING_ON_STORAGE_KEY);
    } catch (error: unknown) {
      reportFrontendError("state-save", error);
    }
  }
  writing = false;
}

async function load(): Promise<void> {
  let stored: StudioState | undefined;
  try {
    stored = (await stateLoad()).state;
  } catch (error: unknown) {
    reportFrontendError("state-load", error);
  }
  // The old selection does not say which server it belongs to.
  removeLegacy(LEGACY_BROWSER_SELECTION_STORAGE_KEY);
  if (stored) {
    current = stored;
    removeLegacy(LEGACY_WORKING_ON_STORAGE_KEY);
    return;
  }
  const legacy = readLegacyWorkingOn();
  if (legacy) {
    updateStudioState({ workingOn: legacy });
  }
}

/** Read the file once, before the first screen that needs it. Never fails. */
export function loadStudioState(): Promise<void> {
  loading ??= load();
  return loading;
}

export function studioState(): StudioState {
  return current;
}

/** Change the state in memory and write it to the file in the background. */
export function updateStudioState(change: Partial<StudioState>): void {
  current = { ...current, ...change };
  changed = true;
  void writeThrough();
}

/** The settings page of this server was opened on this computer. */
export function wereSettingsSeen(serverUrl: string): boolean {
  return current.settingsSeen?.includes(serverUrl) ?? false;
}

export function rememberSettingsSeen(serverUrl: string): void {
  if (!wereSettingsSeen(serverUrl)) {
    updateStudioState({ settingsSeen: [...(current.settingsSeen ?? []), serverUrl] });
  }
}

/** Start again from nothing, as after closing Studio. For tests. */
export function resetStudioState(state: StudioState = EMPTY_STATE): void {
  current = state;
  loading = null;
  writing = false;
  changed = false;
}
