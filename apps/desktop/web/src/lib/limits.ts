import { catalogue } from "../ui/catalogue";
import type { AuthUserSummary } from "./ipc";
import { detailsOf, errorCodeOf } from "./requestStatus";

const text = catalogue.limits;

/** What a person may do about new projects. */
export type ProjectCreation =
  /** No limit, or a server that does not tell one. */
  | { kind: "open" }
  | { kind: "forbidden" }
  /** The next project is number `next` of `limit`. */
  | { kind: "limited"; next: number; limit: number }
  | { kind: "full"; owned: number; limit: number };

export function projectCreationOf(user: AuthUserSummary | undefined): ProjectCreation {
  // A server without roles lets everyone create projects.
  if (!user?.role || user.role === "admin") {
    return { kind: "open" };
  }
  if (!(user.canCreateProjects ?? user.role !== "member")) {
    return { kind: "forbidden" };
  }
  const { projectsOwned: owned, projectLimit: limit } = user;
  if (owned === undefined || limit === undefined) {
    return { kind: "open" };
  }
  return owned >= limit
    ? { kind: "full", owned, limit }
    : { kind: "limited", next: owned + 1, limit };
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match));
}

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** "18.2 GB", with 1 KB = 1024 bytes. */
export function sizeText(bytes: number, round: (value: number) => number = Math.round): string {
  let value = bytes;
  let unit = 0;
  while (round(value * 10) / 10 >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${round(value * 10) / 10} ${UNITS[unit]}`;
}

export function projectsFullText(owned: number, limit: number): string {
  return fill(text.projectsFull, { owned, limit });
}

export function projectNumberText(next: number, limit: number): string {
  return fill(text.projectNumber, { next, limit });
}

/** The server tells only the limit. `listed` is larger when the limit was lowered later. */
export function repositoriesFullText(limit: number, listed: number): string {
  return fill(text.repositoriesFull, { count: Math.max(limit, listed), limit });
}

export function storageText(usedBytes: number, limitBytes: number | undefined): string {
  return limitBytes === undefined
    ? fill(text.storageUsed, { used: sizeText(usedBytes) })
    : fill(text.storageUsedOf, { used: sizeText(usedBytes), limit: sizeText(limitBytes) });
}

/** `limit` of an answer with `repository_limit_reached`. */
export function repositoryLimitOf(error: unknown): number | null {
  const { limit } = detailsOf(error);
  return errorCodeOf(error) === "repository_limit_reached" && typeof limit === "number"
    ? limit
    : null;
}

/** A title in place of the error code, or null. */
export function limitTitleOf(code: string): string | null {
  switch (code) {
    case "quota_exceeded":
      return text.storageFullTitle;
    case "file_too_large":
      return text.fileTooLargeTitle;
    default:
      return null;
  }
}

/**
 * The message for an answer that refuses because of a role or a limit, or null.
 * `listedRepositories` is the number of repositories that the project shows.
 */
export function limitMessageOf(error: unknown, listedRepositories = 0): string | null {
  const details = detailsOf(error);
  const number = (key: string): number | null => {
    const value = details[key];
    return typeof value === "number" ? value : null;
  };
  switch (errorCodeOf(error)) {
    case "project_create_forbidden":
      return text.projectForbidden;
    case "project_limit_reached": {
      const owned = number("owned");
      const limit = number("limit");
      return owned === null || limit === null ? text.projectsFullPlain : projectsFullText(owned, limit);
    }
    case "repository_limit_reached": {
      const limit = number("limit");
      return limit === null ? text.repositoriesFullPlain : repositoriesFullText(limit, listedRepositories);
    }
    case "quota_exceeded": {
      const used = number("used_bytes");
      const limit = number("limit_bytes");
      const needed = number("additional_bytes");
      return used === null || limit === null || needed === null
        ? text.storageFullPlain
        : fill(text.storageFull, {
            used: sizeText(used + (number("reserved_bytes") ?? 0)),
            limit: sizeText(limit),
            needed: sizeText(needed, Math.ceil),
          });
    }
    case "file_too_large": {
      const size = number("size_bytes");
      const limit = number("limit_bytes");
      return typeof details.path !== "string" || size === null || limit === null
        ? text.fileTooLargePlain
        : fill(text.fileTooLarge, {
            path: details.path,
            // Rounded up, so that it never looks equal to the limit.
            size: sizeText(size, Math.ceil),
            limit: sizeText(limit),
          });
    }
    default:
      return null;
  }
}
