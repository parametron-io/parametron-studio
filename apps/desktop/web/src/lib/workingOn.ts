import { connectionKey, studioState, updateStudioState, type WorkingOnEntry } from "./studioState";

export function loadWorkingOn(serverUrl: string, username?: string): WorkingOnEntry[] {
  const key = connectionKey(serverUrl, username);
  return studioState()
    .workingOn.filter((entry) => entry.connectionKey === key)
    .sort(
      (left, right) =>
        left.projectSlug.localeCompare(right.projectSlug) ||
        left.repoSlug.localeCompare(right.repoSlug) ||
        left.repoId - right.repoId,
    );
}

export function addWorkingOn(entry: WorkingOnEntry): WorkingOnEntry[] {
  const remaining = studioState().workingOn.filter(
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
  updateStudioState({ workingOn: next });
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
  const next = studioState().workingOn.filter(
    (existing) => !(existing.connectionKey === key && existing.repoId === repoId),
  );
  updateStudioState({ workingOn: next });
  return loadWorkingOn(serverUrl, username);
}
