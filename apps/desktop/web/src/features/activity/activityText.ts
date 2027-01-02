/**
 * Every action of the server as a sentence. The actions and the keys of their
 * details are in `audit/catalog.go` of parametron-pdm.
 */
import type { ActivityEvent } from "../../lib/adminActivity";
import type { SettingValue } from "../../lib/adminSettings";
import { sizeText } from "../../lib/limits";
import { catalogue } from "../../ui";
import { recoveryReason } from "../runners/jobText";
import { SETTING_KEYS, valueText } from "../serverSettings/settingsText";
import { damagedText, isKnownTask } from "../tasks/taskText";

/** A name that opens the page of a person or runner. */
export interface NamePart {
  kind: "user" | "runner";
  id: number;
  name: string;
}
export type Part = string | NamePart;

export interface Names {
  users: ReadonlyMap<number, string>;
  runners: ReadonlyMap<number, string>;
}

export interface Description {
  parts: Part[];
  /** What Studio has no text for. It belongs under "Details". */
  unknown: string;
}

type Value = Part | Part[];

/** A sentence with names in it. */
function say(strings: TemplateStringsArray, ...values: Value[]): Part[] {
  return strings.flatMap((string, index) => [string, ...[values[index] ?? []].flat()]);
}

/** "a, b and c" */
function listed(items: Part[][]): Part[] {
  return items.flatMap((item, index) => [
    ...(index === 0 ? [] : [index === items.length - 1 ? " and " : ", "]),
    ...item,
  ]);
}

/** The server writes "*" for the whole repository. */
const pathText = (path: string) => (path === "*" ? "the whole repository" : path);

/** Reads the details, which can miss anything when the server is newer or older. */
class Facts {
  unknown: string[] = [];

  constructor(
    private details: Record<string, unknown>,
    private names: Names,
  ) {}

  is = (key: string) => this.details[key] === true;
  has = (key: string) => key in this.details;
  value = (key: string) => this.details[key];
  text = (key: string, missing = "") => {
    const value = this.details[key];
    return typeof value === "string" && value ? value : missing;
  };
  number = (key: string) => {
    const value = this.details[key];
    return typeof value === "number" ? value : undefined;
  };
  list = (key: string): unknown[] => {
    const value = this.details[key];
    return Array.isArray(value) ? value : [];
  };

  person = (id: unknown, name = ""): Part => {
    const known = typeof id === "number" ? this.names.users.get(id) : undefined;
    return known === undefined || typeof id !== "number"
      ? name || "someone"
      : { kind: "user", id, name: name || known };
  };
  people = (ids: unknown[]) => listed(ids.map((id) => [this.person(id)]));
  user = () => this.person(this.value("userId"), this.text("username"));
  runner = (): Part => {
    const id = this.number("runnerId");
    const known = id === undefined ? undefined : this.names.runners.get(id);
    const name = this.text("name") || known;
    return id !== undefined && known !== undefined
      ? { kind: "runner", id, name: name ?? known }
      : (name ?? "a runner");
  };
  job = () => `job #${this.number("jobId") ?? "?"}`;
  item = (kind: string) => {
    const number = this.number("number");
    return number === undefined ? kind : `${kind} #${number}`;
  };
  named = (key: string) => {
    const name = this.text(key);
    return name && ` “${name}”`;
  };
  path = () => pathText(this.text("path", "a file"));

  files = (key = "paths") => {
    const paths = this.list(key);
    return this.text("scope") === "repo"
      ? "the whole repository"
      : paths.length === 0
        ? "files"
        : paths.length === 1
          ? pathText(String(paths[0]))
          : `${paths.length} files`;
  };
  because = () => {
    const reason = recoveryReason(this.text("reason"));
    return reason ? `. ${reason}` : "";
  };
}

type Clause = (before: unknown, after: unknown, facts: Facts) => Part[];

const from = (name: string, show: (value: unknown) => string): Clause =>
  (before, after) =>
    before === null || before === undefined || before === ""
      ? say`Set ${name} to ${show(after)}`
      : say`Changed ${name} from ${show(before)} to ${show(after)}`;
/** Here nothing means no limit. */
const limit = (name: string, show: (value: number) => string): Clause => {
  const text = (value: unknown) => (typeof value === "number" ? show(value) : "no limit");
  return (before, after) => say`Changed ${name} from ${text(before)} to ${text(after)}`;
};
const turned = (name: string): Clause => (_before, after) =>
  after === true ? say`Turned on ${name}` : say`Turned off ${name}`;
const only = (sentence: string): Clause => () => [sentence];

const visibility = from("the visibility", String);
const PLACE_CHANGES: Record<string, Clause> = {
  name: from("the name", String),
  slug: from("the short name", String),
  description: only("Changed the description"),
  visibility,
  ownerId: (_before, after, facts) => say`Made ${facts.person(after)} the owner`,
  storage_limit_bytes: limit("the storage limit", sizeText),
  max_repositories: limit("the number of repositories", String),
  visibility_follows_project: (_before, after) => [
    after === true
      ? "Made the repository as visible as the project"
      : "Gave the repository its own visibility",
  ],
  max_file_bytes: limit("the largest file", sizeText),
  delete_merged_branch: turned("deleting branches after a merge"),
};

/** A value of a setting as it stands inside a sentence. */
function settingValue(key: string, value: unknown): string {
  const known = SETTING_KEYS.find((item) => item === key);
  if (!known || key === "defaults.project.approvals") {
    return String(value);
  }
  const shown = valueText(known, (value ?? null) as SettingValue);
  return typeof value === "string" && shown === value
    ? shown
    : shown.charAt(0).toLowerCase() + shown.slice(1);
}
const setting = (key: string, name: string): Clause => {
  const show = (value: unknown) => settingValue(key, value);
  return (before, after) =>
    key.startsWith("company.")
      ? from(name, show)(before, after, new Facts({}, NOBODY))
      : say`Changed ${name} from ${show(before)} to ${show(after)}`;
};
const NOBODY: Names = { users: new Map(), runners: new Map() };
const SETTING_CHANGES: Record<string, Clause> = {
  "company.logo": only("Changed the logo"),
  "company.name": setting("company.name", "the company name"),
  "company.time_zone": setting("company.time_zone", "the time zone"),
  "defaults.project.visibility": setting(
    "defaults.project.visibility",
    "the visibility of new projects",
  ),
  "defaults.project.approvals": setting(
    "defaults.project.approvals",
    "the approvals that new projects need",
  ),
  "defaults.project.ask_again": turned("new approvals after a new check-in for new projects"),
  "defaults.project.storage_limit_gb": setting(
    "defaults.project.storage_limit_gb",
    "the storage limit of new projects",
  ),
  "defaults.project.max_repositories": setting(
    "defaults.project.max_repositories",
    "the number of repositories in new projects",
  ),
  "defaults.repository.visibility": setting(
    "defaults.repository.visibility",
    "the visibility of new repositories",
  ),
  "defaults.repository.main_branch": setting(
    "defaults.repository.main_branch",
    "the main branch name of new repositories",
  ),
  "defaults.repository.max_file_mb": setting(
    "defaults.repository.max_file_mb",
    "the largest file of new repositories",
  ),
  "defaults.repository.delete_merged_branch": turned(
    "deleting branches after a merge for new repositories",
  ),
  "defaults.user.role": setting("defaults.user.role", "the role of new users"),
  "defaults.user.max_projects": setting(
    "defaults.user.max_projects",
    "the number of projects per manager",
  ),
  "defaults.user.change_temporary_password": turned("changing temporary passwords"),
  "defaults.user.min_password_length": setting(
    "defaults.user.min_password_length",
    "the shortest password",
  ),
  "defaults.user.session_hours": setting(
    "defaults.user.session_hours",
    "how long people stay signed in",
  ),
};

/** "Changed the name from A to B and turned on C". */
function joined(clauses: Part[][]): Part[] {
  return listed(
    clauses.map((clause, index) => {
      const [first, ...rest] = clause;
      return index === 0 || typeof first !== "string"
        ? clause
        : [first.charAt(0).toLowerCase() + first.slice(1), ...rest];
    }),
  );
}

/** One clause for each change in `changes`. */
function changed(facts: Facts, clauses: Record<string, Clause>, nothing: string): Part[] {
  const changes = facts.value("changes");
  if (typeof changes !== "object" || changes === null) {
    return [nothing];
  }
  const entries = Object.entries(changes as Record<string, { old?: unknown; new?: unknown }>);
  const known = entries.filter(([key]) => Object.hasOwn(clauses, key));
  facts.unknown.push(
    ...entries.filter(([key]) => !Object.hasOwn(clauses, key)).map(([key]) => key),
  );
  return known.length === 0
    ? [nothing]
    : joined(known.map(([key, change]) => clauses[key](change?.old, change?.new, facts)));
}

/** One schedule is saved on its own, also when its time and its days change together. */
function scheduleChanged(facts: Facts): Part[] | null {
  const [, id = ""] = /^tasks\.(\w+)\./.exec(Object.keys(facts.value("changes") ?? {})[0]) ?? [];
  return isKnownTask(id) ? [`Changed the schedule: ${catalogue.tasks.names[id]}`] : null;
}

function userUpdated(facts: Facts): Part[] {
  const user = facts.user();
  const clauses: Part[][] = [];
  const [oldRole, role] = [facts.text("oldRole"), facts.text("role")];
  const [oldName, name] = [facts.text("oldUsername"), facts.text("changedUsername")];
  if (name) clauses.push(say`Renamed ${oldName || "a user"} to ${user}`);
  if (role && role !== oldRole) {
    clauses.push(
      oldRole
        ? say`Changed the role of ${user} from ${oldRole} to ${role}`
        : say`Changed the role of ${user} to ${role}`,
    );
  }
  if (facts.text("changedEmail")) clauses.push(say`Changed the email of ${user}`);
  if (facts.has("projectLimitOwn")) {
    const projects = facts.number("projectLimit");
    clauses.push(
      !facts.is("projectLimitOwn")
        ? say`Gave ${user} the project limit of the server`
        : projects === undefined
          ? say`Removed the project limit of ${user}`
          : say`Set the project limit of ${user} to ${String(projects)}`,
    );
  }
  return clauses.length === 0 ? say`Changed the account of ${user}` : joined(clauses);
}

const REFUSED: Record<string, string> = {
  unknown_user: ", there is no such user",
  disabled: ", the account is deactivated",
  invalid_password: ", the password was wrong",
};

function teamChanged(facts: Facts): Part[] {
  const [added, removed] = [facts.list("added"), facts.list("removed")];
  const team = facts.text("teamSlug", "a team");
  const clauses: Part[][] = [];
  if (added.length > 0) clauses.push(say`Added ${facts.people(added)} to the team ${team}`);
  if (removed.length > 0)
    clauses.push(say`Removed ${facts.people(removed)} from the team ${team}`);
  return clauses.length === 0 ? say`Changed the team ${team}` : joined(clauses);
}

/** What issues and pull requests have in common. */
function items(prefix: string, kind: string): Record<string, (facts: Facts) => Part[]> {
  const item = (facts: Facts) => facts.item(kind);
  return {
    [`${prefix}.opened`]: (facts) => say`Opened ${item(facts)}${facts.named("title")}`,
    [`${prefix}.title_changed`]: (facts) =>
      say`Renamed ${item(facts)}${facts.text("newTitle") && ` to${facts.named("newTitle")}`}`,
    [`${prefix}.body_edited`]: (facts) => say`Changed the text of ${item(facts)}`,
    [`${prefix}.checklist_toggled`]: (facts) => say`Changed the checklist of ${item(facts)}`,
    [`${prefix}.field_changed`]: (facts) => {
      const fields = facts.list("changedFields").map((field) => [String(field)]);
      return fields.length === 0
        ? say`Changed ${item(facts)}`
        : say`Changed ${listed(fields)} of ${item(facts)}`;
    },
    [`${prefix}.closed`]: (facts) => say`Closed ${item(facts)}`,
    [`${prefix}.reopened`]: (facts) => say`Opened ${item(facts)} again`,
    [`${prefix}.reviewer_assigned`]: (facts) =>
      say`Asked ${facts.text("reviewerUsername", "someone")} to review ${item(facts)}`,
  };
}

const related = (facts: Facts) => {
  const [first, second] = [facts.number("srcNumber"), facts.number("dstNumber")];
  return first === undefined || second === undefined ? "two issues" : `#${first} and #${second}`;
};
const tested = (facts: Facts) => (facts.value("ok") === false ? ", it does not work" : "");
const bytes = (value: unknown) => (typeof value === "number" ? sizeText(value) : "no limit");
const branchOf = (facts: Facts) => facts.named("branch");

const webhookMessage = (facts: Facts) =>
  facts.text("eventType") === "test" ? "a test" : "a message";

const ACTIONS: Record<string, (facts: Facts) => Part[]> = {
  "auth.api_token_created": (facts) => say`Made the access token${facts.named("name")}`,
  "auth.api_token_revoked": (facts) =>
    facts.text("via") === "logout"
      ? ["Signed out"]
      : say`Removed the access token${facts.named("name")}`,
  "auth.bootstrap_disabled": () => ["Turned off the bootstrap token"],
  "auth.bootstrap_initialized": () => ["Turned on the bootstrap token"],
  "auth.bootstrap_rotated": () => ["Replaced the bootstrap token"],
  "auth.login_failed": (facts) =>
    say`Refused a sign-in as ${facts.user()}${REFUSED[facts.text("reason")] ?? ""}`,
  "auth.login_succeeded": () => ["Signed in"],
  "auth.logout": () => ["Signed out"],
  "auth.password_changed": () => ["Changed their own password"],
  "auth.user_created": (facts) => say`Added user ${facts.user()}`,
  "auth.user_disabled": (facts) => say`Deactivated ${facts.user()}`,
  "auth.user_enabled": (facts) => say`Reactivated ${facts.user()}`,
  "auth.user_password_reset": (facts) => say`Set a temporary password for ${facts.user()}`,
  "auth.user_signed_out": (facts) => say`Signed ${facts.user()} out everywhere`,
  "auth.user_updated": userUpdated,

  "project.archived": () => ["Archived the project"],
  "project.created": () => ["Created the project"],
  "project.deleted": () => ["Deleted the project"],
  "project.quota_rejected": () => ["Refused new files, the project is full"],
  "project.quota_updated": (facts) =>
    say`Changed the storage limit from ${bytes(facts.value("oldStorageQuotaBytes"))} to ${bytes(
      facts.value("newStorageQuotaBytes"),
    )}`,
  "project.team_members_updated": teamChanged,
  "project.unarchived": () => ["Unarchived the project"],
  "project.updated": (facts) => changed(facts, PLACE_CHANGES, "Changed the project"),
  policy_compiled: () => ["Applied the rules of the project"],
  policy_compile_failed: () => ["Could not apply the rules of the project, they have mistakes"],

  "repo.archived": () => ["Archived the repository"],
  "repo.branch_created": (facts) => say`Created the branch${branchOf(facts)}`,
  "repo.branch_deleted": (facts) => say`Deleted the branch${branchOf(facts)}`,
  "repo.checkin": (facts) => say`Checked in ${facts.files()}`,
  "repo.created": () => ["Created the repository"],
  "repo.deleted": () => ["Deleted the repository"],
  "repo.dependency_graph_updated": () => ["Updated which files use each other"],
  "repo.first_checkin": () => ["Checked in for the first time"],
  "repo.forked": (facts) =>
    facts.text("forkedFromLabel")
      ? say`Made this repository as a copy of ${facts.text("forkedFromLabel")}`
      : ["Made this repository as a copy"],
  "repo.lock_acquired": (facts) => say`Checked out ${facts.files()}`,
  "repo.lock_expired": (facts) =>
    say`The lock of ${facts.person(facts.value("ownerId"))} on ${facts.path()} ran out`,
  "repo.lock_force_unlocked": (facts) =>
    facts.list("ownerIds").length === 0
      ? say`Released ${facts.files()}`
      : say`Released the lock of ${facts.people(facts.list("ownerIds"))}`,
  "repo.lock_released": (facts) =>
    facts.is("releasedByAdmin")
      ? say`Released the lock of ${facts.person(facts.value("targetUserId"))}`
      : say`Released ${facts.files()}`,
  "repo.lock_transferred": (facts) =>
    say`Gave the lock of ${facts.person(facts.value("fromUserId"))} on ${facts.path()} to ${facts.person(facts.value("toUserId"))}`,
  "repo.metadata_changed": (facts) =>
    facts.is("removed")
      ? say`Removed the field${facts.named("fieldKey")}`
      : say`Changed the field${facts.named("fieldKey")}`,
  "repo.sync_conflict": () => ["Found conflicts with the repository this is a copy of"],
  "repo.synced": () => ["Brought in the changes of the repository this is a copy of"],
  "repo.sync_stale": () => [
    "Stopped bringing in changes, one of the two repositories changed in the meantime",
  ],
  "repo.unarchived": () => ["Unarchived the repository"],
  "repo.updated": (facts) => changed(facts, PLACE_CHANGES, "Changed the repository"),

  "job.canceled": (facts) => say`Cancelled ${facts.job()}`,
  "job.completed": (facts) =>
    facts.text("status") === "failed"
      ? say`Finished ${facts.job()}, it failed`
      : say`Finished ${facts.job()}`,
  "job.failed": (facts) => say`Gave up ${facts.job()}${facts.because()}`,
  "job.picked": (facts) => say`Started ${facts.job()} on ${facts.runner()}`,
  "job.queued": (facts) => say`Added ${facts.job()}`,
  "job.requeued": (facts) =>
    facts.is("recovered")
      ? say`Put ${facts.job()} back in the list${facts.because()}`
      : say`Tried ${facts.job()} again`,

  ...items("issue", "issue"),
  "issue.comment_added": (facts) => say`Commented on ${facts.item("issue")}`,
  "issue.relation_added": (facts) => say`Linked ${related(facts)}`,
  "issue.relation_removed": (facts) => say`Removed the link between ${related(facts)}`,
  "issue.linked_paths_updated": (facts) => say`Changed the files of ${facts.item("issue")}`,
  "issue.attachment_added": (facts) =>
    say`Attached ${facts.path()} to ${facts.item("issue")}`,
  "issue.attachment_deleted": (facts) =>
    say`Removed ${facts.path()} from ${facts.item("issue")}`,
  "issue.sub_issues_completed": () => ["Finished every part of an issue"],

  ...items("pr", "pull request"),
  "pr.review_requested": (facts) => say`Asked for a review of ${facts.item("pull request")}`,
  "pr.review_submitted": (facts) => say`Reviewed ${facts.item("pull request")}`,
  "pr.approved": (facts) => say`Approved ${facts.item("pull request")}`,
  "pr.changes_requested": (facts) => say`Asked for changes to ${facts.item("pull request")}`,
  "pr.merged": (facts) => say`Merged ${facts.item("pull request")}`,
  "pr.ci_completed": () => ["Finished the checks of a pull request"],

  "workflow.guard_failed": (facts) =>
    say`Was stopped by the project rule${facts.named("rule") || facts.named("workflow")}`,
  "workflow.rule_applied": (facts) => say`Set off the project rule${facts.named("rule")}`,
  "record_package.ingested": (facts) => say`Saved the results of ${facts.job()}`,
  "record_package.rejected": (facts) => say`Refused the results of ${facts.job()}`,
  "webhook_endpoint.created": (facts) => say`Added the webhook${facts.named("slug")}`,
  "webhook_endpoint.updated": (facts) => say`Changed the webhook${facts.named("slug")}`,
  "webhook_endpoint.deleted": (facts) => say`Removed the webhook${facts.named("slug")}`,
  "notification.delivery_failed": () => ["Could not deliver a notification"],
  "notification.dispatched": () => ["Sent a notification"],
  "notification.email_delivered": () => ["Delivered an email"],
  "notification.email_failed": () => ["Could not deliver an email"],
  "notification.failed": () => ["Could not send a notification"],
  "notification.webhook_delivered": () => ["Delivered a webhook"],
  "notification.webhook_failed": () => ["Could not deliver a webhook"],

  "runner.check_requested": (facts) => say`Asked ${facts.runner()} to test FreeCAD`,
  "runner.credential_issued": (facts) => say`Gave ${facts.runner()} its key`,
  "runner.credential_revoked": (facts) => say`Took the key from ${facts.runner()}`,
  "runner.credential_rotated": (facts) => say`Made a new key for ${facts.runner()}`,
  "runner.joined": (facts) => say`Connected ${facts.runner()}`,
  "runner.join_key_created": (facts) => say`Made a command to connect ${facts.runner()}`,
  "runner.offline": (facts) => say`Lost the connection to ${facts.runner()}`,
  "runner.online": (facts) => say`Reached ${facts.runner()} again`,
  "runner.registered": (facts) => say`Added runner ${facts.runner()}`,
  "runner.revoked": (facts) => say`Removed runner ${facts.runner()}`,
  "runner.stale": (facts) => say`Has not heard from ${facts.runner()} for a while`,
  "runner.updated": (facts) => say`Changed runner ${facts.runner()}`,
  "server.email_tested": (facts) => say`Tested sending email${tested(facts)}`,
  "server.logo_deleted": () => ["Removed the logo"],
  "server.logo_updated": () => ["Changed the logo"],
  "server.settings_updated": (facts) =>
    scheduleChanged(facts) ?? changed(facts, SETTING_CHANGES, "Changed the settings"),
  "server.storage_tested": (facts) => say`Tested the file storage${tested(facts)}`,
  "server.webhook_created": (facts) => say`Added the webhook${facts.named("name")}`,
  "server.webhook_deleted": (facts) => say`Removed the webhook${facts.named("name")}`,
  "server.webhook_delivered": (facts) =>
    say`Delivered ${webhookMessage(facts)} to the webhook${facts.named("name")}`,
  "server.webhook_failed": (facts) =>
    say`Could not deliver ${webhookMessage(facts)} to the webhook${facts.named("name")}`,
  "server.webhook_updated": (facts) => {
    const changes = facts.list("changedFields");
    const verb =
      changes.length !== 1 || changes[0] !== "enabled"
        ? "Changed"
        : facts.is("enabled")
          ? "Turned on"
          : "Turned off";
    return say`${verb} the webhook${facts.named("name")}`;
  },
  "setup.completed": (facts) =>
    facts.text("company")
      ? say`Set up the server for ${facts.text("company")}`
      : ["Set up the server"],
  "backup.created": () => ["Backup finished"],
  "backup.failed": () => ["Backup failed"],
  "check_files.damaged": (facts) => {
    const damaged = facts.number("damaged");
    return [damaged === undefined ? "Found damaged files" : `Found ${damagedText(damaged)}`];
  },
  "restore.completed": () => ["Restored the server from a backup"],
  "restore.failed": () => ["Could not restore the server from a backup"],
};

export const UNKNOWN_ACTION = "Did something this Studio does not know";

export function describeActivity(
  { action, details }: Pick<ActivityEvent, "action" | "details">,
  names: Names,
): Description {
  if (!Object.hasOwn(ACTIONS, action)) {
    return { parts: [UNKNOWN_ACTION], unknown: action };
  }
  const facts = new Facts(details, names);
  const parts = ACTIONS[action](facts).reduce<Part[]>((merged, part) => {
    const last = merged.at(-1);
    return typeof part === "string" && typeof last === "string"
      ? [...merged.slice(0, -1), last + part]
      : [...merged, part];
  }, []);
  return {
    parts: parts.filter((part) => part !== ""),
    unknown: [...(facts.unknown.length > 0 ? [action] : []), ...facts.unknown].join(", "),
  };
}
