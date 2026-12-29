export const WORKING_ON_STORAGE_KEY = "parametron-studio:working-on";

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

function readAll(): WorkingOnEntry[] {
  try {
    const raw = window.localStorage.getItem(WORKING_ON_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is WorkingOnEntry =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as WorkingOnEntry).connectionKey === "string" &&
        typeof (entry as WorkingOnEntry).projectSlug === "string" &&
        typeof (entry as WorkingOnEntry).repoSlug === "string" &&
        typeof (entry as WorkingOnEntry).repoId === "number" &&
        typeof (entry as WorkingOnEntry).branch === "string" &&
        typeof (entry as WorkingOnEntry).workspacePath === "string",
    );
  } catch {
    return [];
  }
}

function writeAll(entries: WorkingOnEntry[]): void {
  try {
    window.localStorage.setItem(WORKING_ON_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Local working list persistence is best-effort.
  }
}

export function connectionKey(serverUrl: string, username?: string): string {
  return `${serverUrl}|${username ?? ""}`;
}

export function loadWorkingOn(serverUrl: string, username?: string): WorkingOnEntry[] {
  const key = connectionKey(serverUrl, username);
  return readAll()
    .filter((entry) => entry.connectionKey === key)
    .sort(
      (left, right) =>
        left.projectSlug.localeCompare(right.projectSlug) ||
        left.repoSlug.localeCompare(right.repoSlug) ||
        left.repoId - right.repoId,
    );
}

export function addWorkingOn(entry: WorkingOnEntry): WorkingOnEntry[] {
  const remaining = readAll().filter(
    (existing) =>
      !(
        existing.connectionKey === entry.connectionKey &&
        existing.repoId === entry.repoId
      ),
  );
  const next = [...remaining, entry].sort(
    (left, right) =>
      left.connectionKey.localeCompare(right.connectionKey) ||
      left.projectSlug.localeCompare(right.projectSlug) ||
      left.repoSlug.localeCompare(right.repoSlug) ||
      left.repoId - right.repoId,
  );
  writeAll(next);
  return loadWorkingOn(
    entry.connectionKey.slice(0, entry.connectionKey.lastIndexOf("|")),
    entry.connectionKey.slice(entry.connectionKey.lastIndexOf("|") + 1),
  );
}

export function removeWorkingOn(
  serverUrl: string,
  username: string | undefined,
  repoId: number,
): WorkingOnEntry[] {
  const key = connectionKey(serverUrl, username);
  const next = readAll().filter(
    (existing) => !(existing.connectionKey === key && existing.repoId === repoId),
  );
  writeAll(next);
  return loadWorkingOn(serverUrl, username);
}
