import type { AdminProject, RepositoryHolder } from "../../lib/adminProjects";
import type { AdminServer, AdminServerState, AdminServerUsage } from "../../lib/adminServer";
import type { AdminTask } from "../../lib/adminTasks";
import type { AdminUser } from "../../lib/adminUsers";
import type { AdminWebhook } from "../../lib/adminWebhooks";
import { sentence } from "../../lib/errors";
import { sizeText } from "../../lib/limits";
import { momentText, runnerStatus } from "../../lib/runnerView";
import type { Runner, RunnerPhase } from "../../lib/runners";
import type { AdminRoute } from "../../shell/route";
import { catalogue } from "../../ui";
import { fill, inSentence } from "../admin/adminText";
import { emailProblem, kind, runningFor, storageProblem } from "../admin/serverText";
import { isAlmostFull } from "../adminProjects/projectText";
import { lastSeen } from "../runners/runnerText";
import { NO_FOLDER, resultOf } from "../tasks/taskText";
import { deliveryFailure } from "../webhooks/webhookText";

const text = catalogue.overview;
const taskText = catalogue.tasks;

/** Above this part the bar of the disk changes its colour. */
const DISK_ALMOST_FULL = 0.9;
/** More rows than this are shown only after "Show all". */
export const SHOWN_ROWS = 8;

/** A repository that a deactivated user has checked out. */
export interface Blocked {
  project: AdminProject;
  repository: { id: number; name: string };
  holder: RepositoryHolder;
}

/** What is loaded. A part that is missing says nothing about problems. */
export interface Known {
  server?: AdminServer | null;
  tasks?: AdminTask[];
  projects?: AdminProject[];
  blocked?: Blocked[];
  runners?: Runner[];
  webhooks?: AdminWebhook[];
}

/** A name that opens its page. */
export interface NameLink {
  name: string;
  route: AdminRoute;
}
export type Part = string | NameLink;

export interface AttentionRow {
  key: string;
  level: "bad" | "warn";
  title: Part[];
  text: Part[];
  /** Code of an error, for "Details". */
  details?: string;
  button: string;
  /** `schedule` opens the schedule of the backup. */
  action: AdminRoute | "schedule";
}

/** The text with a link in place of each name in braces. */
function linked(template: string, values: Record<string, Part>): Part[] {
  return template
    .split(/(\{\w+\})/)
    .map((piece) => values[piece.slice(1, -1)] ?? piece)
    .filter((piece) => piece !== "");
}

export const projectRoute = ({ slug, name }: { slug: string; name: string }): AdminRoute => ({
  name: "admin_project",
  projectSlug: slug,
  projectName: name,
});

function serverRows({ storage, email }: AdminServer): AttentionRow[] {
  const row = (key: string, title: string, problem: string, details?: string): AttentionRow => ({
    key,
    level: "bad",
    title: [title],
    text: [problem],
    details,
    button: text.openServer,
    action: { name: "server" },
  });
  return [
    ...(storage.status === "not_working"
      ? [row("storage", text.storageTitle, storageProblem(storage.errorCode).what, storage.errorCode)]
      : []),
    ...(email.status === "not_working"
      ? [row("email", text.emailTitle, emailProblem(email.errorCode).what, email.errorCode)]
      : []),
  ];
}

const taskOf = (tasks: AdminTask[], id: string) => tasks.find((task) => task.id === id);

function taskRows(tasks: AdminTask[], now: Date): AttentionRow[] {
  const backup = taskOf(tasks, "backup");
  const check = taskOf(tasks, "check_files");
  const row = (key: string, title: string, when: string, task?: AdminTask): AttentionRow[] => {
    if (!task?.lastRun) {
      return [];
    }
    const result = resultOf(task.lastRun);
    return [
      {
        key,
        level: "bad",
        title: [title],
        text: [
          fill(when, {
            reason: sentence(result.text),
            time: inSentence(momentText(new Date(task.lastRun.startedAt), now)),
          }),
        ],
        details: result.code,
        button: text.openTasks,
        action: { name: "tasks" },
      },
    ];
  };
  return [
    ...(backup?.lastRun?.result === "failed"
      ? row("backup", text.backupFailed, text.lastTry, backup)
      : []),
    ...(check?.lastRun?.damaged ? row("damaged", text.damaged, text.lastCheck, check) : []),
  ];
}

export const isOff = (backup: AdminTask | undefined) => backup?.schedule?.every === "never";

function offRow(tasks: AdminTask[]): AttentionRow[] {
  const backup = taskOf(tasks, "backup");
  return isOff(backup)
    ? [
        {
          key: "off",
          level: "warn",
          title: [text.backupsOff],
          text: [
            backup?.unavailable === NO_FOLDER ? `${taskText.noFolder}.` : text.backupsOffText,
          ],
          button: text.chooseTime,
          action: "schedule",
        },
      ]
    : [];
}

function projectRows(projects: AdminProject[]): AttentionRow[] {
  return projects.flatMap((project): AttentionRow[] => {
    const { storageUsedBytes: used, storageLimitBytes: limit } = project;
    return project.archived || limit === undefined || !isAlmostFull(used, limit)
      ? []
      : [
          {
            key: `project:${project.id}`,
            level: "warn",
            title: linked(text.projectFull, {
              project: { name: project.name, route: projectRoute(project) },
            }),
            text: [
              fill(text.projectFullText, { used: sizeText(used), limit: sizeText(limit) }),
            ],
            button: text.openProject,
            action: projectRoute(project),
          },
        ];
  });
}

const lower = (time: string) => time.charAt(0).toLowerCase() + time.slice(1);

function blockedRow({ project, repository, holder }: Blocked, now: Date): AttentionRow {
  return {
    key: `repository:${repository.id}:${holder.userId}`,
    level: "warn",
    title: [fill(text.checkedOut, { repository: repository.name })],
    text: linked(text.checkedOutText, {
      user: {
        name: holder.username,
        route: { name: "user", userId: holder.userId, username: holder.username },
      },
      time: lower(runningFor(holder.since, now)),
    }),
    button: text.openProject,
    action: projectRoute(project),
  };
}

function runnerRows(runners: Runner[], now: Date): AttentionRow[] {
  return runners.flatMap((runner) => {
    const row = (title: string, problem: string): AttentionRow[] => [
      {
        key: `runner:${runner.id}`,
        level: "warn",
        title: linked(title, {
          runner: {
            name: runner.name,
            route: { name: "runner", runnerId: runner.id, runnerName: runner.name },
          },
        }),
        text: [problem],
        button: text.openRunners,
        action: { name: "runners" },
      },
    ];
    switch (runner.phase) {
      case "offline":
        return row(
          text.runnerOffline,
          runner.lastHeartbeatAt
            ? fill(text.runnerOfflineText, { time: inSentence(lastSeen(runner, now)) })
            : text.runnerOfflineNever,
        );
      case "update_needed":
        return row(text.runnerUpdate, text.runnerUpdateText);
      case "problem": {
        const status = runnerStatus(runner);
        return row(
          text.runnerProblem,
          status === "freecad_problem"
            ? catalogue.runners.freecadTitle
            : status === "storage_problem"
              ? catalogue.runners.storageTitle
              : catalogue.runners.freecadText,
        );
      }
      default:
        return [];
    }
  });
}

function webhookRows(webhooks: AdminWebhook[], now: Date): AttentionRow[] {
  return webhooks.flatMap(({ id, name, enabled, lastDelivery }): AttentionRow[] => {
    if (!enabled || lastDelivery?.status !== "failed") {
      return [];
    }
    const failure = deliveryFailure(lastDelivery);
    return [
      {
        key: `webhook:${id}`,
        level: "warn",
        title: [fill(text.webhookFailed, { name })],
        text: [
          fill(text.lastTry, {
            reason: failure?.text ?? "",
            time: inSentence(momentText(new Date(lastDelivery.at), now)),
          }).trim(),
        ],
        details: failure?.details,
        button: text.openWebhooks,
        action: { name: "webhooks" },
      },
    ];
  });
}

/** Everything that needs an admin, the most important first. */
export function attentionRows(known: Known, now: Date): AttentionRow[] {
  const tasks = known.tasks ?? [];
  return [
    ...(known.server ? serverRows(known.server) : []),
    ...taskRows(tasks, now),
    ...offRow(tasks),
    ...projectRows(known.projects ?? []),
    ...(known.blocked ?? []).map((blocked) => blockedRow(blocked, now)),
    ...runnerRows(known.runners ?? [], now),
    ...webhookRows(known.webhooks ?? [], now),
  ];
}

export interface HealthTile {
  key: keyof typeof text.health;
  state: string;
  status: AdminServerState;
  detail: string;
}

const serverText = catalogue.adminServer;

export function healthTiles({ version, database, storage, email }: AdminServer): HealthTile[] {
  const of = (name: string | undefined, size: string | undefined) =>
    [name && kind(name), size].filter(Boolean).join(", ");
  const storageKind = kind(storage.kind);
  return [
    {
      key: "server",
      state: text.running,
      status: "working",
      detail: version ? fill(text.version, { version }) : "",
    },
    {
      key: "database",
      state: serverText.status[database.status],
      status: database.status,
      detail: of(database.kind, database.sizeBytes ? sizeText(database.sizeBytes) : undefined),
    },
    {
      key: "storage",
      state: serverText.status[storage.status],
      status: storage.status,
      detail:
        storage.usedBytes === undefined
          ? of(storage.kind, undefined)
          : storage.usedBytes === 0
            ? fill(text.storageEmpty, { kind: storageKind })
            : fill(text.storageUsed, { kind: storageKind, size: sizeText(storage.usedBytes) }),
    },
    {
      key: "email",
      state: serverText.status[email.status],
      status: email.status,
      detail: email.status === "not_set_up" ? text.optional : (email.host ?? ""),
    },
  ];
}

/** "286 of 500 GB", or "900 MB of 8 GB" */
export function usageText({ usedBytes, totalBytes }: AdminServerUsage): string {
  const total = sizeText(totalBytes);
  const used = sizeText(usedBytes);
  const unit = total.slice(total.indexOf(" "));
  return fill(text.countOf, { count: used.endsWith(unit) ? used.slice(0, -unit.length) : used, total });
}

export function isDiskAlmostFull({ usedBytes, totalBytes }: AdminServerUsage): boolean {
  return usedBytes > totalBytes * DISK_ALMOST_FULL;
}

/** The server itself has an account too, which nobody uses. */
export const peopleOf = (users: AdminUser[]) => users.filter((user) => !user.serverAccount);

const NOT_CONNECTED = new Set<RunnerPhase>(["waiting", "join_expired", "offline", "unknown"]);

export function onlineText(runners: Runner[]): string {
  return fill(text.countOf, {
    count: String(runners.filter(({ phase }) => !NOT_CONNECTED.has(phase)).length),
    total: String(runners.length),
  });
}

export type StepKey = keyof typeof text.step;

export interface Step {
  key: StepKey;
  /** Undefined while it is not known. */
  done?: boolean;
}

/** `undefined` for a part that is not loaded. */
export function firstSteps({
  server,
  settingsSeen,
  people,
  projects,
  backup,
}: {
  server?: AdminServer;
  settingsSeen: boolean;
  people?: number;
  projects?: number;
  backup?: AdminTask;
}): Step[] {
  return [
    { key: "storage", done: server && server.storage.status === "working" },
    { key: "settings", done: settingsSeen },
    { key: "person", done: people === undefined ? undefined : people > 1 },
    { key: "project", done: projects === undefined ? undefined : projects > 0 },
    { key: "backup", done: backup && !isOff(backup) },
    {
      key: "email",
      // The server tries the mail server only when there is something to send.
      done: server && ["working", "not_checked"].includes(server.email.status),
    },
  ];
}
