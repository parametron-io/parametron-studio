import type {
  AdminProject,
  AdminProjectDetail,
  AdminRepository,
  ProjectChanges,
  RepositoryChanges,
} from "../../lib/adminProjects";
import type { SettingsTree, SettingValue } from "../../lib/adminSettings";
import type { AdminUser } from "../../lib/adminUsers";
import { sizeText } from "../../lib/limits";
import { detailsOf } from "../../lib/requestStatus";
import { catalogue } from "../../ui";
import { fill } from "../admin/adminText";
import { settingOf, valueText, type SettingKey } from "../serverSettings/settingsText";
import { roleName } from "../users/userText";

const text = catalogue.adminProjects;

const MB = 1024 ** 2;
const GB = 1024 ** 3;
/** Above this part of the limit the bar changes its colour. */
const ALMOST_FULL = 0.85;

export type ProjectFilter = keyof typeof text.filters;

const FILTERS: Record<ProjectFilter, (project: AdminProject) => boolean> = {
  all: () => true,
  active: (project) => !project.archived,
  archived: (project) => project.archived,
};
export const PROJECT_FILTERS = Object.keys(FILTERS) as ProjectFilter[];

export function countOf(projects: AdminProject[], filter: ProjectFilter): number {
  return projects.filter(FILTERS[filter]).length;
}

export function matchingProjects(
  projects: AdminProject[],
  filter: ProjectFilter,
  search: string,
): AdminProject[] {
  const wanted = search.trim().toLowerCase();
  return projects.filter(
    (project) =>
      FILTERS[filter](project) &&
      (project.name.toLowerCase().includes(wanted) ||
        project.owner.username.toLowerCase().includes(wanted)),
  );
}

export interface ProjectDefaults {
  visibility: string;
  approvals: number;
  askAgain: boolean;
  storageLimitBytes: number | null;
  maxRepositories: number | null;
  repository: RepositoryForm;
}

/** What can be changed in a project. `null` is no limit. */
export interface ProjectForm {
  name: string;
  ownerId: number;
  visibility: string;
  approvals: number;
  askAgain: boolean;
  storageLimitBytes: number | null;
  maxRepositories: number | null;
}

export interface RepositoryForm {
  /** `project` follows the project. */
  visibility: string;
  maxFileBytes: number | null;
  deleteMergedBranch: boolean;
}

export type DefaultKey = Exclude<keyof ProjectDefaults, "repository">;
export const DEFAULT_KEYS: DefaultKey[] = [
  "visibility",
  "approvals",
  "askAgain",
  "storageLimitBytes",
  "maxRepositories",
];

export function defaultsOf(settings: SettingsTree): ProjectDefaults {
  const at = <T extends SettingValue>(key: SettingKey) => settingOf(settings, key) as T;
  const bytes = (key: SettingKey, unit: number) => {
    const value = at<number | null>(key);
    return value === null ? null : value * unit;
  };
  return {
    visibility: at("defaults.project.visibility"),
    approvals: at("defaults.project.approvals"),
    askAgain: at("defaults.project.ask_again"),
    storageLimitBytes: bytes("defaults.project.storage_limit_gb", GB),
    maxRepositories: at("defaults.project.max_repositories"),
    repository: {
      visibility: at("defaults.repository.visibility"),
      maxFileBytes: bytes("defaults.repository.max_file_mb", MB),
      deleteMergedBranch: at("defaults.repository.delete_merged_branch"),
    },
  };
}

export function projectFormOf({ project, approvals, askAgain }: AdminProjectDetail): ProjectForm {
  return {
    name: project.name,
    ownerId: project.owner.id,
    visibility: project.visibility,
    approvals,
    askAgain,
    storageLimitBytes: project.storageLimitBytes ?? null,
    maxRepositories: project.maxRepositories ?? null,
  };
}

export function repositoryFormOf(repository: AdminRepository): RepositoryForm {
  return {
    visibility: repository.visibilityFollowsProject ? "project" : repository.visibility,
    maxFileBytes: repository.maxFileBytes ?? null,
    deleteMergedBranch: repository.deleteMergedBranch,
  };
}

/** The drafts that are different from what is saved. */
export function changesOf<T extends object>(saved: T, drafts: Partial<T>): Partial<T> {
  const clean = (value: unknown) => (typeof value === "string" ? value.trim() : value);
  return Object.fromEntries(
    Object.entries(drafts)
      .filter(
        ([key, value]) => value !== undefined && clean(value) !== saved[key as keyof T],
      )
      .map(([key, value]) => [key, clean(value)]),
  ) as Partial<T>;
}

/** Approvals go into a pull request, everything else is saved at once. */
export function partsOf(changes: Partial<ProjectForm>): {
  settings?: ProjectChanges;
  approvals: boolean;
} {
  const { approvals, askAgain, ...settings } = changes;
  return {
    settings: Object.keys(settings).length > 0 ? settings : undefined,
    approvals: approvals !== undefined || askAgain !== undefined,
  };
}

export function hasOwnSettings(repository: AdminRepository, defaults: RepositoryForm): boolean {
  return Object.keys(changesOf(defaults, repositoryFormOf(repository))).length > 0;
}

/** As it is after the change. */
export function withRepositoryChanges(
  repository: AdminRepository,
  { visibility, maxFileBytes, deleteMergedBranch }: RepositoryChanges,
  projectVisibility: string,
): AdminRepository {
  const follows = visibility === "project";
  return {
    ...repository,
    ...(visibility === undefined
      ? {}
      : {
          visibility: follows ? projectVisibility : visibility,
          visibilityFollowsProject: follows,
        }),
    ...(maxFileBytes === undefined ? {} : { maxFileBytes: maxFileBytes ?? undefined }),
    ...(deleteMergedBranch === undefined ? {} : { deleteMergedBranch }),
  };
}

export interface Choice<T> {
  /** As an option of the list. */
  key: string;
  value: T;
  label: string;
}

/** The fixed values, and the ones that are set now. No limit comes last. */
function choices<T extends SettingValue>(
  values: T[],
  present: T[],
  label: (value: T) => string,
): Choice<T>[] {
  const order = (value: T) => (typeof value === "number" ? value : Infinity);
  return [...new Set([...values, ...present])]
    .sort((left, right) => (order(left) === order(right) ? 0 : order(left) - order(right)))
    .map((value) => ({ key: String(value), value, label: label(value) }));
}

const limitLabel = (label: (value: number) => string) => (value: number | null) =>
  value === null ? text.noLimit : label(value);

export function visibilityText(visibility: string): string {
  return Object.hasOwn(text.visibilities, visibility)
    ? text.visibilities[visibility as keyof typeof text.visibilities]
    : visibility;
}

export const visibilityChoices = (...present: string[]) =>
  choices(["private", "internal"], present, visibilityText);
export const repositoryVisibilityChoices = (...present: string[]) =>
  choices(["project", "private"], present, visibilityText);
export const approvalChoices = (...present: number[]) =>
  choices([0, 1, 2, 3], present, (value) => valueText("defaults.project.approvals", value));
export const storageChoices = (...present: (number | null)[]) =>
  choices<number | null>([5 * GB, 20 * GB, 50 * GB, 200 * GB, null], present, fileSizeText);
export const repositoriesChoices = (...present: (number | null)[]) =>
  choices<number | null>([10, 50, 200, null], present, limitLabel(String));
export const fileChoices = (...present: (number | null)[]) =>
  choices<number | null>([100 * MB, 500 * MB, 2 * GB, null], present, fileSizeText);

/** "20 GB" or "No limit". */
export function fileSizeText(bytes: number | null): string {
  return limitLabel(sizeText)(bytes);
}

/** Who can own a project. `current` and `chosen` stay in the list when they no longer can. */
export function ownerChoices(
  users: AdminUser[],
  current?: { id: number; username: string },
  chosen?: number,
): { id: number; username: string; label: string }[] {
  const able = users.filter(
    (user) =>
      !user.serverAccount &&
      (!user.disabled || user.id === current?.id || user.id === chosen),
  );
  return [
    ...(current && !able.some(({ id }) => id === current.id)
      ? [{ ...current, label: current.username }]
      : []),
    ...able.map(({ id, username, role }) => ({
      id,
      username,
      label: fill(text.ownerChoice, { name: username, role: roleName(role) }),
    })),
  ];
}

/** What the admin should know before this person owns a new project. */
export function ownerNote(user: AdminUser | undefined): string | undefined {
  if (user?.role === "member") {
    return fill(text.memberOwns, { name: user.username });
  }
  return user?.role === "manager" &&
    user.projectLimit !== undefined &&
    user.projectsOwned >= user.projectLimit
    ? fill(text.managerFull, {
        name: user.username,
        owned: String(user.projectsOwned),
        limit: String(user.projectLimit),
      })
    : undefined;
}

export function startsWithText(defaults: ProjectDefaults): string {
  return fill(text.startsWith, {
    visibility: visibilityText(defaults.visibility).toLowerCase(),
    approvals: String(defaults.approvals),
    storage: lowerLimit(defaults.storageLimitBytes),
  });
}

const lowerLimit = (bytes: number | null) => (bytes === null ? text.noLimitInside : sizeText(bytes));

/** "18.2 GB of 20 GB". */
export function storageOfText(used: number, limit: number | null): string {
  return fill(text.storageOf, { used: sizeText(used), limit: lowerLimit(limit) });
}

export function isAlmostFull(used: number, limit: number): boolean {
  return used > limit * ALMOST_FULL;
}

/** The sizes together are more than what the project uses. */
export function countsTwice({ project, repositories }: AdminProjectDetail): boolean {
  const sum = repositories.reduce((total, { sizeBytes }) => total + sizeBytes, 0);
  return sum > project.storageUsedBytes;
}

export function problemText(code: string, error?: unknown): string | null {
  if (code === "visibility_exceeds_project") {
    const { repositories } = detailsOf(error);
    if (Array.isArray(repositories) && repositories.length > 0) {
      return fill(text.visibilityTooNarrow, { names: repositories.join(", ") });
    }
  }
  return Object.hasOwn(text.problems, code)
    ? text.problems[code as keyof typeof text.problems]
    : null;
}
