import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/adminServer", () => ({ adminServerGet: vi.fn() }));
vi.mock("../../lib/adminSettings", () => ({ adminSettingsGet: vi.fn() }));
vi.mock("../../lib/adminWebhooks", () => ({ adminWebhooksList: vi.fn() }));
vi.mock("../../lib/runners", () => ({ runnersList: vi.fn() }));
vi.mock("../../lib/adminTasks", () => ({
  adminTasksList: vi.fn(),
  adminTaskRun: vi.fn(),
  adminTaskSchedule: vi.fn(),
}));
vi.mock("../../lib/adminProjects", () => ({
  adminProjectsList: vi.fn(),
  adminProjectGet: vi.fn(),
  adminProjectCreate: vi.fn(),
}));
vi.mock("../../lib/adminUsers", () => ({
  adminUsersList: vi.fn(),
  adminUserOptions: vi.fn(),
  adminUserCreate: vi.fn(),
  adminPasswordNew: vi.fn(),
  adminUserAddToTeam: vi.fn(),
}));
vi.mock("../../lib/browse", () => ({ browseProjects: vi.fn() }));
vi.mock("../../lib/projectSettings", () => ({ listProjectTeams: vi.fn() }));
vi.mock("../../lib/diagnostics", () => ({ reportFrontendError: vi.fn() }));

import { ToastHost } from "../../components/ToastHost";
import {
  adminProjectCreate,
  adminProjectGet,
  adminProjectsList,
  type AdminProject,
  type AdminProjectDetail,
  type RepositoryHolder,
} from "../../lib/adminProjects";
import { adminServerGet, type AdminServer } from "../../lib/adminServer";
import { adminSettingsGet } from "../../lib/adminSettings";
import {
  adminTaskRun,
  adminTaskSchedule,
  adminTasksList,
  type AdminTask,
  type TaskRun,
} from "../../lib/adminTasks";
import {
  adminPasswordNew,
  adminUserCreate,
  adminUserOptions,
  adminUsersList,
  type AdminUser,
} from "../../lib/adminUsers";
import { adminWebhooksList, type AdminWebhook } from "../../lib/adminWebhooks";
import { browseProjects } from "../../lib/browse";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { runnersList, type Runner, type RunnersListResponse } from "../../lib/runners";
import { resetStudioState } from "../../lib/studioState";
import { catalogue } from "../../ui";
import { OverviewPage } from "./OverviewPage";
import { usageText } from "./overviewText";

const text = catalogue.overview;
const connection: AuthConnectionRequest = { baseUrl: "https://pdm.acme.example" };
const GB = 1024 ** 3;
/** Times of this computer, which is where the page shows them. */
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();

const person = (id: number, username: string, more: Partial<AdminUser> = {}): AdminUser => ({
  id,
  username,
  email: `${username}@acme.example`,
  role: "member",
  ownProjectLimit: false,
  projectsOwned: 0,
  projectsCount: 0,
  createdAt: at(1, 9),
  disabled: false,
  sessions: 1,
  serverAccount: false,
  ...more,
});
const elif = person(1, "elif.kaya", { role: "admin" });
const can = person(5, "can.yilmaz", { disabled: true });
const account = person(9, "admin", { role: "admin", serverAccount: true });

const project = (id: number, name: string, more: Partial<AdminProject> = {}): AdminProject => ({
  id,
  slug: name.toLowerCase().replace(" ", "-"),
  name,
  owner: { id: 1, username: "elif.kaya" },
  visibility: "private",
  archived: false,
  repositories: 1,
  storageUsedBytes: GB,
  storageLimitBytes: 20 * GB,
  blockedRepositories: 0,
  ...more,
});
const conveyor = (more: Partial<AdminProject> = {}) => project(1, "Conveyor line", more);
const detailOf = (of: AdminProject, checkedOut: RepositoryHolder[]): AdminProjectDetail => ({
  project: of,
  approvals: 1,
  askAgain: true,
  repositories: [
    {
      id: 31,
      slug: "support-legs",
      name: "support-legs",
      sizeBytes: 1,
      visibility: "private",
      visibilityFollowsProject: true,
      deleteMergedBranch: true,
      archived: false,
      checkedOut,
    },
  ],
});

const runner = (id: number, name: string, more: Partial<Runner> = {}): Runner => ({
  id,
  name,
  phase: "ready",
  os: "linux",
  version: "0.2.0",
  cadVersion: "1.0",
  allowsCommands: false,
  lastHeartbeatAt: at(31, 13, 59),
  createdAt: at(1, 9),
  ...more,
});
const webhook = (more: Partial<AdminWebhook> = {}): AdminWebhook => ({
  id: 4,
  name: "ERP sync",
  url: "https://erp.acme.example",
  events: ["pr.merged"],
  enabled: true,
  hasSecret: false,
  lastDelivery: { at: at(30, 17, 21), status: "delivered" },
  ...more,
});
const ran = (more: Partial<TaskRun> = {}): TaskRun => ({
  startedAt: at(31, 2, 30),
  finishedAt: at(31, 2, 36),
  result: "ok",
  ...more,
});
const backup = (more: Partial<AdminTask> = {}): AdminTask => ({
  id: "backup",
  schedule: { every: "day", at: "02:30", keep: 7 },
  running: false,
  lastRun: ran({ sizeBytes: 34 * GB }),
  nextRunAt: new Date(2027, 0, 1, 2, 30).toISOString(),
  ...more,
});
const check = (more: Partial<TaskRun> = {}): AdminTask => ({
  id: "check_files",
  schedule: { every: "sunday", at: "03:00" },
  running: false,
  lastRun: ran({ startedAt: at(27, 3), files: 18204, damaged: 0, ...more }),
});
const healthy = (more: Partial<AdminServer> = {}): AdminServer => ({
  version: "0.2.0",
  disk: { usedBytes: 286 * GB, totalBytes: 500 * GB },
  memory: { usedBytes: 1.2 * GB, totalBytes: 8 * GB },
  database: { status: "working", kind: "sqlite", sizeBytes: 48 * 1024 ** 2 },
  storage: { status: "working", kind: "s3", usedBytes: 31 * GB },
  email: { status: "working", host: "smtp.acme.example" },
  ...more,
});

/** What the server answers. A part can be an error. */
interface Answers {
  server: AdminServer;
  users: AdminUser[];
  projects: AdminProject[];
  holders: RepositoryHolder[];
  runners: Runner[];
  webhooks: AdminWebhook[];
  tasks: AdminTask[];
}
type PartName = keyof Answers;
let answers: Answers;
let errors: Partial<Record<PartName, unknown>>;
const error = (code: string, message = "the server said no") => ({ code, message });
const TOO_OLD = error("server_too_old", "This server is too old for this. Update it first.");

const requests = {
  server: vi.mocked(adminServerGet),
  users: vi.mocked(adminUsersList),
  projects: vi.mocked(adminProjectsList),
  holders: vi.mocked(adminProjectGet),
  runners: vi.mocked(runnersList),
  webhooks: vi.mocked(adminWebhooksList),
  tasks: vi.mocked(adminTasksList),
};
async function answer<K extends PartName>(part: K): Promise<Answers[K]> {
  if (errors[part]) {
    throw errors[part];
  }
  return answers[part];
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const onNavigate = vi.fn();
const onForbidden = vi.fn();
const onAnswer = vi.fn();
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const MINUTE = 60_000;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = async (name: string | RegExp) => {
  button(name).focus();
  fireEvent.click(button(name));
  await pass();
};
const box = (name: string | RegExp) => within(screen.getByRole("region", { name }));
/** Title, text and button of each row. */
const rows = (name: RegExp = /^Needs attention/) =>
  box(name)
    .queryAllByRole("listitem")
    .map((row) => [
      within(row).getByRole("heading").textContent,
      row.querySelector(".overview-small")?.firstChild?.parentElement?.textContent,
      row.lastElementChild?.textContent,
    ]);
const titles = () => rows().map(([title]) => title);
const dialog = () => within(screen.getByRole("dialog"));
let hidden = false;

function Page({
  to = connection,
  offline = false,
}: {
  to?: AuthConnectionRequest;
  offline?: boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  return (
    <main>
      <OverviewPage
        key={to.baseUrl}
        connection={to}
        authenticated
        isInstanceAdmin
        offline={offline}
        currentUserId={1}
        headingRef={headingRef}
        onNavigate={onNavigate}
        onAnswer={onAnswer}
        onForbidden={onForbidden}
      />
      <ToastHost />
    </main>
  );
}

async function open() {
  const view = render(<Page />);
  await pass();
  return view;
}
/** The next refresh, which comes after a minute. */
const refresh = () => pass(MINUTE);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 31, 14, 0) });
  vi.resetAllMocks();
  resetStudioState();
  hidden = false;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
    hidden ? "hidden" : "visible",
  );
  errors = {};
  answers = {
    server: healthy(),
    users: [account, elif, can],
    projects: [conveyor(), project(2, "Gearbox")],
    holders: [],
    runners: [runner(1, "office-pc-1")],
    webhooks: [webhook()],
    tasks: [backup(), check()],
  };
  requests.server.mockImplementation(() => answer("server"));
  requests.users.mockImplementation(() => answer("users"));
  requests.projects.mockImplementation(() => answer("projects"));
  requests.runners.mockImplementation(async () => ({
    runners: await answer("runners"),
    runnerImage: "example/runner:0.2.0",
  }));
  requests.webhooks.mockImplementation(() => answer("webhooks"));
  requests.tasks.mockImplementation(async () => ({
    tasks: await answer("tasks"),
    timeZone: "Europe/Istanbul",
  }));
  requests.holders.mockImplementation(async ({ project: slug }) =>
    detailOf(
      answers.projects.find((item) => item.slug === slug) as AdminProject,
      await answer("holders"),
    ),
  );
  vi.mocked(adminSettingsGet).mockResolvedValue({
    settings: {
      version: 1,
      company: null,
      defaults: {
        project: { visibility: "private", approvals: 1, ask_again: true, storage_limit_gb: 20 },
        repository: { visibility: "project", max_file_mb: 500, delete_merged_branch: true },
        user: {},
      },
    },
    hasLogo: false,
    text: "",
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("when nothing needs an admin", () => {
  it("shows how the server is, the last backup and what is on the server", async () => {
    await open();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Server overview");
    const tiles = box(text.healthLabel).getAllByRole("button");
    expect(tiles.map((tile) => tile.textContent)).toEqual([
      "Server Running Version 0.2.0",
      "Database Working SQLite, 48 MB",
      "File storage Working S3, 31 GB used",
      "Email Working smtp.acme.example",
    ]);
    for (const tile of tiles) {
      fireEvent.click(tile);
      expect(onNavigate).toHaveBeenLastCalledWith({ name: "server" });
    }
    expect(onNavigate).toHaveBeenCalledTimes(4);
    expect(box("Needs attention").getByText("Nothing needs you")).toBeVisible();
    expect(rows()).toEqual([]);
    expect(screen.getByRole("region", { name: "Last backup" })).toHaveTextContent(
      "Last backupToday 02:30OK, 34 GB in 6 min. Next: tomorrow 02:30.Back up now",
    );
    const facts = box("On this server").getAllByRole("button");
    // The account of the server itself is not a person.
    expect(facts.map((fact) => fact.textContent)).toEqual([
      "Users 2",
      "Projects 2",
      "Runners online 1 of 1",
      "Disk 286 of 500 GB",
      "Memory 1.2 of 8 GB",
    ]);
    onNavigate.mockClear();
    facts.forEach((fact) => fireEvent.click(fact));
    expect(onNavigate.mock.calls.map(([route]) => route.name)).toEqual([
      "users",
      "admin_projects",
      "runners",
      "server",
      "server",
    ]);
    // Only the dialog of a new server needs the settings.
    expect(adminSettingsGet).not.toHaveBeenCalled();
    expect(requests.holders).not.toHaveBeenCalled();
  });

  it("says what is not set up, and what the server cannot read", async () => {
    answers.server = healthy({
      version: undefined,
      disk: undefined,
      database: { status: "unknown" },
      storage: { status: "not_checked", kind: "local", usedBytes: 0 },
      email: { status: "not_set_up" },
    });
    await open();
    expect(
      box(text.healthLabel)
        .getAllByRole("button")
        .map((tile) => tile.textContent?.trim()),
    ).toEqual([
      "Server Running",
      "Database Unknown",
      "File storage Not checked yet Folder on the server, empty",
      "Email Not set up Optional",
    ]);
    expect(button("Disk Unknown")).toBeVisible();
    expect(screen.getByText("Nothing needs you")).toBeVisible();
  });

  it("makes the bar of the disk orange above 90 %, and says it in words", async () => {
    const bar = () => button(/^Disk/).querySelector(".overview-bar-warn");
    answers.server = healthy({ disk: { usedBytes: 90, totalBytes: 100 } });
    await open();
    expect(bar()).toBeNull();
    answers.server = healthy({ disk: { usedBytes: 91, totalBytes: 100 } });
    await refresh();
    expect(bar()).not.toBeNull();
    expect(button(/^Disk/)).toHaveAccessibleName("Disk 91 of 100 B, almost full");
  });

  it("writes the unit twice only when there are two", () => {
    expect(usageText({ usedBytes: 900 * 1024 ** 2, totalBytes: 8 * GB })).toBe("900 MB of 8 GB");
  });
});

describe("each row of what needs attention", () => {
  const SERVER = { name: "server" };
  const TASKS = { name: "tasks" };
  const CONVEYOR = {
    name: "admin_project",
    projectSlug: "conveyor-line",
    projectName: "Conveyor line",
  };
  const RUNNERS = { name: "runners" };
  const runnerPage = { name: "runner", runnerId: 2, runnerName: "workshop-pc" };
  const workshop = (more: Partial<Runner>) => ({
    runners: [runner(1, "office-pc-1"), runner(2, "workshop-pc", more)],
  });
  const disabledHolder = { userId: 5, username: "can.yilmaz", since: at(4, 14), disabled: true };

  it.each<
    [string, () => Partial<Answers>, [string, string, string], object, string?, [string, object]?]
  >([
    [
      "file storage",
      () => ({
        server: healthy({
          storage: { status: "not_working", kind: "s3", errorCode: "storage_full" },
        }),
      }),
      ["File storage does not work", "The file storage is full.Detailsstorage_full", "Open server"],
      SERVER,
    ],
    [
      "email",
      () => ({
        server: healthy({
          email: { status: "not_working", host: "smtp", errorCode: "smtp_connection_failed" },
        }),
      }),
      [
        "Email does not work",
        "The mail server cannot be reached.Detailssmtp_connection_failed",
        "Open server",
      ],
      SERVER,
    ],
    [
      "a failed backup",
      () => ({
        tasks: [backup({ lastRun: ran({ result: "failed", error: "not_enough_space" }) }), check()],
      }),
      [
        "The last backup failed",
        "Not enough space. Nothing was deleted. Last try: today 02:30.",
        "Open tasks",
      ],
      TASKS,
    ],
    [
      "a failed backup with a code that Studio does not know",
      () => ({
        tasks: [backup({ lastRun: ran({ result: "failed", error: "backup_git_corrupt" }) })],
      }),
      [
        "The last backup failed",
        "Failed. Last try: today 02:30.Detailsbackup_git_corrupt",
        "Open tasks",
      ],
      TASKS,
    ],
    [
      "damaged files",
      () => ({ tasks: [backup(), check({ damaged: 2 })] }),
      ["Stored files are damaged", "2 damaged files. Last check: 27 Dec 2026 03:00.", "Open tasks"],
      TASKS,
    ],
    [
      "backups without a folder",
      () => ({
        tasks: [
          backup({
            schedule: { every: "never", at: "02:30", keep: 7 },
            lastRun: undefined,
            unavailable: "no_backup_folder",
          }),
        ],
      }),
      ["Backups are off", "No backup folder is set up.", "Choose a time"],
      TASKS,
    ],
    [
      "a project above 85 %",
      () => ({ projects: [conveyor({ storageUsedBytes: 18.2 * GB }), project(2, "Gearbox")] }),
      [
        "Conveyor line is almost full",
        "18.2 GB of 20 GB is used. New check-ins stop at the limit.",
        "Open project",
      ],
      CONVEYOR,
      undefined,
      ["Conveyor line", CONVEYOR],
    ],
    [
      "a repository of a deactivated user",
      () => ({ projects: [conveyor({ blockedRepositories: 1 })], holders: [disabledHolder] }),
      [
        "support-legs is checked out by a deactivated user",
        "can.yilmaz has held it for 27 days. Nobody else can work on it.",
        "Open project",
      ],
      CONVEYOR,
      undefined,
      ["can.yilmaz", { name: "user", userId: 5, username: "can.yilmaz" }],
    ],
    [
      "an offline runner",
      () => workshop({ phase: "offline", lastHeartbeatAt: at(30, 18, 4) }),
      [
        "Runner workshop-pc is offline",
        "Last seen yesterday 18:04. Jobs wait for another runner.",
        "Open runners",
      ],
      RUNNERS,
      undefined,
      ["workshop-pc", runnerPage],
    ],
    [
      "an offline runner that was never seen",
      () => workshop({ phase: "offline", lastHeartbeatAt: undefined }),
      ["Runner workshop-pc is offline", "Jobs wait for another runner.", "Open runners"],
      RUNNERS,
    ],
    [
      "a runner without FreeCAD",
      () =>
        workshop({
          phase: "problem",
          check: { status: "failed", code: "freecad_failed", detail: "" },
        }),
      [
        "Runner workshop-pc has a problem",
        "FreeCAD does not work on this runner.",
        "Open runners",
      ],
      RUNNERS,
    ],
    [
      "a runner without the file storage",
      () =>
        workshop({
          phase: "problem",
          check: { status: "failed", code: "storage_unreachable", detail: "" },
        }),
      [
        "Runner workshop-pc has a problem",
        "This runner cannot reach the file storage.",
        "Open runners",
      ],
      RUNNERS,
    ],
    [
      "a runner that is too old",
      () => workshop({ phase: "update_needed" }),
      ["Runner workshop-pc needs an update", "It gets no work until then.", "Open runners"],
      RUNNERS,
    ],
    [
      "a webhook",
      () => ({
        webhooks: [
          webhook({
            lastDelivery: { at: at(30, 17, 21), status: "failed", error: "webhook_timeout: no" },
          }),
        ],
      }),
      [
        "Webhook ERP sync did not deliver",
        "The other side did not answer in time. Last try: yesterday 17:21.Detailswebhook_timeout",
        "Open webhooks",
      ],
      { name: "webhooks" },
    ],
  ])("%s: it appears, leads to the place, and goes away", async (_, broken, row, place, __, link) => {
    const good = { ...answers };
    await open();
    expect(rows()).toEqual([]);
    Object.assign(answers, broken());
    await refresh();
    expect(screen.getByRole("heading", { name: "Needs attention (1)" })).toBeVisible();
    expect(rows()).toEqual([row]);
    fireEvent.click(button(`${row[2]}: ${row[0]}`));
    expect(onNavigate).toHaveBeenLastCalledWith(place);
    if (link) {
      fireEvent.click(button(link[0]));
      expect(onNavigate).toHaveBeenLastCalledWith(link[1]);
    }
    answers = good;
    await refresh();
    expect(rows()).toEqual([]);
    expect(screen.getByText("Nothing needs you")).toBeVisible();
  });

  it("backups that are off: it opens the schedule, and goes away when a time is saved", async () => {
    await open();
    answers.tasks = [backup({ schedule: { every: "never", at: "02:30", keep: 7 } }), check()];
    await refresh();
    expect(rows()).toEqual([["Backups are off", "Off until you choose a time.", "Choose a time"]]);
    await click("Choose a time: Backups are off");
    expect(onNavigate).not.toHaveBeenCalled();
    expect(dialog().getByRole("checkbox", { name: "Run by itself" })).toBeChecked();
    fireEvent.change(dialog().getByLabelText("Time"), { target: { value: "23:15" } });
    const schedule = { every: "day", at: "23:15", keep: 7 } as const;
    vi.mocked(adminTaskSchedule).mockResolvedValue(backup({ schedule }));
    answers.tasks = [backup({ schedule }), check()];
    await click("Save schedule");
    expect(adminTaskSchedule).toHaveBeenCalledExactlyOnceWith({
      connection,
      task: "backup",
      schedule,
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(rows()).toEqual([]);
    // The button is gone, so the keyboard goes on from the title.
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("leaves out what does not need anyone", async () => {
    answers.projects = [
      conveyor({ storageUsedBytes: 17 * GB }),
      project(2, "Old catalogue", { storageUsedBytes: 20 * GB, archived: true }),
      project(3, "Open end", { storageUsedBytes: 900 * GB, storageLimitBytes: undefined }),
      project(4, "Shared", { blockedRepositories: 1 }),
    ];
    answers.holders = [{ userId: 1, username: "elif.kaya", since: at(31, 9), disabled: false }];
    answers.runners = [
      runner(1, "a", { phase: "waiting" }),
      runner(2, "b", { phase: "checking" }),
      runner(3, "c", { phase: "working" }),
      runner(4, "d", { phase: "unknown" }),
    ];
    const lastDelivery = { at: at(31, 9), status: "failed", error: "webhook_timeout: x" } as const;
    answers.webhooks = [
      webhook({ id: 1, enabled: false, lastDelivery }),
      webhook({ id: 2, lastDelivery: { ...lastDelivery, status: "waiting" } }),
      webhook({ id: 3, lastDelivery: undefined }),
    ];
    answers.server = healthy({ email: { status: "not_checked", host: "smtp" } });
    await open();
    expect(rows()).toEqual([]);
    expect(button("Runners online 2 of 4")).toBeVisible();
  });
});

describe("the list", () => {
  const offline = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      runner(index + 1, `pc-${index + 1}`, { phase: "offline" }),
    );

  it("has the order of importance", async () => {
    const lastDelivery = { at: at(31, 9), status: "failed", error: "interrupted" } as const;
    answers = {
      ...answers,
      server: healthy({
        storage: { status: "not_working" },
        email: { status: "not_working" },
      }),
      tasks: [
        backup({
          schedule: { every: "never", at: "02:30" },
          lastRun: ran({ result: "failed", error: "interrupted" }),
        }),
      ],
      projects: [conveyor({ storageUsedBytes: 19 * GB, blockedRepositories: 1 })],
      holders: [{ userId: 5, username: "can.yilmaz", since: at(4, 14), disabled: true }],
      runners: offline(1),
      webhooks: [webhook({ lastDelivery })],
    };
    await open();
    expect(titles()).toEqual([
      "File storage does not work",
      "Email does not work",
      "The last backup failed",
      "Backups are off",
      "Conveyor line is almost full",
      "support-legs is checked out by a deactivated user",
      "Runner pc-1 is offline",
      "Webhook ERP sync did not deliver",
    ]);
    // Eight are not too many.
    expect(screen.queryByRole("button", { name: "Show all" })).not.toBeInTheDocument();
  });

  it("shows eight rows, and the others after Show all", async () => {
    answers.runners = offline(10);
    await open();
    expect(screen.getByRole("heading", { name: "Needs attention (10)" })).toBeVisible();
    expect(titles()).toHaveLength(8);
    await click("Show all");
    expect(titles()).toHaveLength(10);
    expect(screen.queryByRole("button", { name: "Show all" })).not.toBeInTheDocument();
    expect(button("Open runners: Runner pc-9 is offline")).toHaveFocus();
    await refresh();
    expect(titles()).toHaveLength(10);
    expect(button("Open runners: Runner pc-9 is offline")).toHaveFocus();
  });
});

describe("the last backup", () => {
  it("is started here, and shows when it is done", async () => {
    await open();
    vi.mocked(adminTaskRun).mockResolvedValue();
    answers.tasks = [backup({ running: true }), check()];
    await click("Back up now");
    expect(adminTaskRun).toHaveBeenCalledExactlyOnceWith({ connection, task: "backup" });
    expect(box("Last backup").getByText("Running")).toBeVisible();
    expect(button("Back up now")).toHaveAttribute("aria-disabled", "true");
    expect(button("Back up now")).toHaveAccessibleDescription("Back up the server is running.");
    expect(button("Back up now")).toHaveFocus();
    answers.tasks = [backup({ lastRun: ran({ startedAt: at(31, 14), finishedAt: at(31, 14, 5), sizeBytes: GB }) })];
    await pass(3_000);
    expect(box("Last backup").getByText("Just now")).toBeVisible();
    expect(screen.getByText("Back up the server: finished")).toBeVisible();
    expect(button("Back up now")).not.toHaveAttribute("aria-disabled");
  });

  it("counts one that runs already as started", async () => {
    await open();
    vi.mocked(adminTaskRun).mockRejectedValue(error("task_running"));
    answers.tasks = [backup({ running: true })];
    await click("Back up now");
    expect(box("Last backup").getByText("Running")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says that there is no backup folder", async () => {
    await open();
    vi.mocked(adminTaskRun).mockRejectedValue(error("no_backup_folder"));
    await click("Back up now");
    expect(button("Back up now")).toHaveAttribute("aria-disabled", "true");
    expect(button("Back up now")).toHaveAccessibleDescription("No backup folder is set up");
    expect(screen.getByRole("region", { name: "Last backup" })).toHaveTextContent(
      "No backup folder is set up.",
    );
  });

  it.each(["not_found", "storage_failed"])("shows the error %s of a start", async (code) => {
    await open();
    vi.mocked(adminTaskRun).mockRejectedValue(error(code));
    await click("Back up now");
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Could not start: Back up the server");
    expect(within(alert).getByText(new RegExp(code))).not.toBeVisible();
  });

  it("was never made", async () => {
    const schedule = { every: "never", at: "02:30" } as const;
    answers.tasks = [backup({ lastRun: undefined, nextRunAt: undefined, schedule })];
    await open();
    expect(screen.getByRole("region", { name: "Last backup" })).toHaveTextContent(
      /^Last backupNeverBack up now$/,
    );
  });
});

describe("a new server", () => {
  const notSetUp = () =>
    healthy({
      storage: { status: "working", kind: "s3", usedBytes: 0 },
      email: { status: "not_set_up" },
    });
  const off = (more: Partial<AdminTask> = {}) =>
    backup({
      lastRun: undefined,
      nextRunAt: undefined,
      schedule: { every: "never", at: "02:30", keep: 7 },
      ...more,
    });
  beforeEach(() => {
    Object.assign(answers, {
      server: notSetUp(),
      users: [account, elif],
      projects: [],
      runners: [],
      webhooks: [],
      tasks: [off()],
    });
  });
  const states = () =>
    Object.fromEntries(rows(/^First steps/).map(([title, , end]) => [title, end]));

  it("shows the first steps, with a button for each that is not done", async () => {
    await open();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Welcome to your new server",
    );
    expect(screen.getByText(text.newLead)).toBeVisible();
    expect(screen.getByRole("heading", { name: "First steps, 1 of 6 done" })).toBeVisible();
    expect(rows(/^First steps/)).toEqual([
      ["File storage works", "Checked when the server started.", "Done"],
      ["Review the settings", "What every new project and repository starts with.", "Open settings"],
      ["Add the first person", "They get a temporary password.", "New user"],
      ["Create the first project", "It starts with your defaults.", "New project"],
      ["Turn on backups", "Off until you choose a time.", "Choose a time"],
      ["Set up email", "Optional. Without it, you hand out passwords yourself.", "See how"],
    ]);
    expect(screen.queryByText("Needs attention")).not.toBeInTheDocument();
    await click("Open settings");
    expect(onNavigate).toHaveBeenLastCalledWith({ name: "server_settings" });
    await click("See how");
    expect(onNavigate).toHaveBeenLastCalledWith({ name: "server" });
  });

  it("marks each step when it is really done", async () => {
    resetStudioState({ workingOn: [], settingsSeen: [connection.baseUrl] });
    answers.server = healthy({ email: { status: "not_checked", host: "smtp" } });
    answers.users = [account, elif, can];
    answers.tasks = [backup()];
    await open();
    expect(screen.getByRole("heading", { name: "First steps, 5 of 6 done" })).toBeVisible();
    expect(states()["Create the first project"]).toBe("New project");

    answers.server = healthy({
      storage: { status: "not_working" },
      email: { status: "not_working", host: "smtp" },
    });
    await refresh();
    expect(states()["File storage works"]).toBe("Open server");
    expect(states()["Set up email"]).toBe("See how");
    // With the first project it is the page of every day.
    answers.projects = [conveyor()];
    await refresh();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Server overview");
  });

  it("forgets nothing of another server: its settings were not opened", async () => {
    resetStudioState({ workingOn: [], settingsSeen: ["https://other.example"] });
    await open();
    expect(states()["Review the settings"]).toBe("Open settings");
  });

  it("is over with the first project, also for someone who works alone", async () => {
    await open();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(text.newTitle);
    const lastRun = ran({ result: "failed", error: "not_enough_space" });
    answers.projects = [conveyor()];
    answers.tasks = [backup({ lastRun })];
    await refresh();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Server overview");
    expect(button("Users 1")).toBeVisible();
    expect(titles()).toEqual(["The last backup failed"]);
  });

  it("stays with more people while there is no project", async () => {
    answers.users = [account, elif, can];
    await open();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(text.newTitle);
  });

  it("adds the first person, and keeps the password in view while the page changes", async () => {
    vi.mocked(adminUserOptions).mockResolvedValue({
      role: "member",
      minPasswordLength: 8,
      changeTemporaryPassword: true,
      email: "not_set_up",
    });
    vi.mocked(browseProjects).mockResolvedValue({ projects: [] });
    vi.mocked(adminPasswordNew).mockResolvedValue("correct-horse-7");
    vi.mocked(adminUserCreate).mockImplementation(async () => {
      answers.users = [account, elif, can];
      // Someone else creates the first project at the same time.
      answers.projects = [conveyor()];
      return { id: 5, email: "not_requested" };
    });
    await open();
    await click("New user");
    fireEvent.change(dialog().getByLabelText("Username"), { target: { value: "can.yilmaz" } });
    fireEvent.change(dialog().getByLabelText("Email"), { target: { value: "can@acme.example" } });
    // A refresh takes nothing away from who types.
    dialog().getByLabelText("Email").focus();
    await refresh();
    expect(dialog().getByLabelText("Username")).toHaveValue("can.yilmaz");
    expect(dialog().getByLabelText("Email")).toHaveFocus();
    fireEvent.submit(dialog().getByLabelText("Email").closest("form") as HTMLFormElement);
    await pass();
    expect(adminUserCreate).toHaveBeenCalledOnce();
    await refresh();
    expect(screen.getByRole("heading", { level: 1, hidden: true })).toHaveTextContent(
      "Server overview",
    );
    expect(dialog().getByText("correct-horse-7")).toBeInTheDocument();
    await click("Done");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("correct-horse-7");
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("creates the first project and opens it", async () => {
    await open();
    await click("New project");
    fireEvent.change(dialog().getByLabelText("Name"), { target: { value: "Gearbox" } });
    vi.mocked(adminProjectCreate).mockResolvedValue({ slug: "gearbox", name: "Gearbox" });
    await click("Create project");
    expect(adminProjectCreate).toHaveBeenCalledExactlyOnceWith({
      connection,
      slug: "gearbox",
      name: "Gearbox",
      ownerId: 1,
    });
    expect(onNavigate).toHaveBeenLastCalledWith({
      name: "admin_project",
      projectSlug: "gearbox",
      projectName: "Gearbox",
    });
  });

  it("says why a project cannot be created yet", async () => {
    vi.mocked(adminSettingsGet).mockRejectedValue(error("storage_failed"));
    await open();
    expect(button("New project")).toHaveAttribute("aria-disabled", "true");
    expect(button("New project")).toHaveAccessibleDescription("The settings could not be loaded");
    await click("New project");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("chooses the time of the backup here, or leads to the missing folder", async () => {
    await open();
    await click("Choose a time");
    expect(dialog().getByLabelText("Time")).toHaveValue("02:30");
    await click("Cancel");
    answers.tasks = [off({ unavailable: "no_backup_folder" })];
    await refresh();
    await click("Choose a time");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onNavigate).toHaveBeenLastCalledWith({ name: "tasks" });
  });

  it("does not claim a step that it could not check", async () => {
    errors = { tasks: error("storage_failed"), users: error("storage_failed") };
    await open();
    expect(states()).toMatchObject({
      "Add the first person": "Not loaded",
      "Turn on backups": "Not loaded",
      "Create the first project": "New project",
    });
    expect(rows(/^First steps/)[4][1]).toBe("The tasks could not be loaded.");
    errors = {};
    await refresh();
    expect(states()["Turn on backups"]).toBe("Choose a time");
  });
});

describe("parts that cannot be loaded", () => {
  it.each<[PartName, string, string, string[]]>([
    ["server", "The state of the server could not be loaded", "", ["Disk", "Memory"]],
    ["tasks", "The tasks could not be loaded", "", []],
    ["projects", "The projects could not be loaded", "", ["Projects"]],
    ["runners", "The runners could not be loaded", "", ["Runners online"]],
    ["webhooks", "The webhooks could not be loaded", "", []],
    ["users", "The users could not be loaded", "", ["Users"]],
  ])("%s: it says so, the rest stays, and Try again loads it", async (part, title, _, facts) => {
    errors = { [part]: error("storage_failed") };
    answers.runners = [runner(1, "pc", { phase: part === "runners" ? "ready" : "offline" })];
    await open();
    const again = button(`Try again: ${title}`);
    const row = again.closest("li") as HTMLElement;
    expect(row).toHaveTextContent("The server answered with an error.");
    expect(within(row).getByText("storage_failed")).not.toBeVisible();
    expect(screen.queryByText("Nothing needs you")).not.toBeInTheDocument();
    for (const fact of ["Users", "Projects", "Runners online", "Disk", "Memory"]) {
      const lost = new RegExp(`^${fact} Not loaded$`);
      expect(screen.queryAllByRole("button", { name: lost })).toHaveLength(
        facts.includes(fact) ? 1 : 0,
      );
    }
    if (part !== "runners") {
      expect(titles()).toContain("Runner pc is offline");
    }
    if (part === "tasks") {
      expect(box("Last backup").getByText(title)).toBeVisible();
      expect(screen.queryByRole("button", { name: "Back up now" })).not.toBeInTheDocument();
    }
    const before = requests.server.mock.calls.length;
    errors = {};
    await click(`Try again: ${title}`);
    expect(screen.queryByText(title)).not.toBeInTheDocument();
    if (part !== "server") {
      // Only this part is loaded again.
      expect(requests.server).toHaveBeenCalledTimes(before);
    }
  });

  it("keeps what it knew when a later request fails, and says that it is old", async () => {
    answers.runners = [runner(1, "pc", { phase: "offline" })];
    await open();
    errors = { runners: error("storage_failed"), server: error("storage_failed") };
    await refresh();
    expect(titles()).toEqual([
      "Runner pc is offline",
      "The state of the server could not be loaded",
      "The runners could not be loaded",
    ]);
    // Only problems are counted.
    expect(screen.getByRole("heading", { name: "Needs attention (1)" })).toBeVisible();
    expect(button("Database Working SQLite, 48 MB")).toBeVisible();
  });

  it("says when the server is too old for one part", async () => {
    errors = { tasks: TOO_OLD };
    await open();
    expect(rows()).toEqual([
      [
        "The tasks could not be loaded",
        "This server is too old for this. Update it first.Detailsserver_too_old",
        "Try again",
      ],
    ]);
  });

  it("says when it is not known who has a repository checked out", async () => {
    answers.projects = [conveyor({ blockedRepositories: 1 }), project(2, "Gearbox")];
    errors = { holders: error("storage_failed") };
    await open();
    expect(titles()).toEqual(["The projects could not be loaded"]);
    expect(button("Projects 2")).toBeVisible();
    // A project that was deleted in between is no error.
    errors = { holders: error("not_found") };
    await refresh();
    expect(rows()).toEqual([]);
  });

  it("does not wait for a slow part", async () => {
    const slow = deferred<RunnersListResponse>();
    requests.runners.mockReturnValueOnce(slow.promise);
    await open();
    expect(button("Runners online Loading")).toBeVisible();
    expect(button("Database Working SQLite, 48 MB")).toBeVisible();
    // It is not known yet that nothing needs anyone.
    expect(screen.queryByText("Nothing needs you")).not.toBeInTheDocument();
    slow.resolve({ runners: [], runnerImage: "" });
    await pass();
    expect(screen.getByText("Nothing needs you")).toBeVisible();
  });

  it.each([
    ["storage_failed", text.errorText, error("storage_failed")],
    ["server_too_old", TOO_OLD.message, TOO_OLD],
  ])("is one message when nothing can be loaded: %s", async (_, message, problem) => {
    for (const part of Object.keys(requests) as PartName[]) errors[part] = problem;
    await open();
    expect(screen.getByRole("heading", { name: text.errorTitle })).toBeVisible();
    expect(screen.getByText(message)).toBeVisible();
    errors = {};
    await click("Try again");
    expect(screen.getByText("Nothing needs you")).toBeVisible();
  });
});

describe("refreshing", () => {
  it("asks every minute, and not while the window is hidden", async () => {
    await open();
    const counts = () =>
      [requests.server, requests.users, requests.projects, requests.runners, requests.webhooks, requests.tasks].map(
        (request) => request.mock.calls.length,
      );
    expect(counts()).toEqual([1, 1, 1, 1, 1, 1]);
    await pass(MINUTE - 1);
    expect(counts()).toEqual([1, 1, 1, 1, 1, 1]);
    await pass(1);
    expect(counts()).toEqual([2, 2, 2, 2, 2, 2]);
    hidden = true;
    fireEvent(document, new Event("visibilitychange"));
    await pass(5 * MINUTE);
    expect(counts()).toEqual([2, 2, 2, 2, 2, 2]);
    hidden = false;
    fireEvent(document, new Event("visibilitychange"));
    await pass();
    expect(counts()).toEqual([3, 3, 3, 3, 3, 3]);
  });

  it("does not touch the schedule dialog, the typed time or the focus", async () => {
    answers.tasks = [backup({ schedule: { every: "never", at: "02:30", keep: 7 } })];
    await open();
    await click("Choose a time: Backups are off");
    const time = dialog().getByLabelText("Time");
    time.focus();
    fireEvent.change(time, { target: { value: "23:15" } });
    // Someone else turned it on, so the row behind the dialog goes away.
    answers.tasks = [backup()];
    await refresh();
    expect(time).toHaveValue("23:15");
    expect(time).toHaveFocus();
  });

  it("drops an answer from before a newer one, and one of another server", async () => {
    const view = await open();
    const late = deferred<AdminServer>();
    requests.server.mockReturnValueOnce(late.promise);
    await refresh();
    // The window comes back, which asks again before the old answer is there.
    fireEvent(document, new Event("visibilitychange"));
    await pass();
    late.resolve(healthy({ version: "0.0.1" }));
    await pass();
    expect(button(/^Server Running/)).toHaveTextContent("Version 0.2.0");

    const old = deferred<AdminServer>();
    requests.server.mockReturnValueOnce(old.promise);
    await refresh();
    answers.server = healthy({ version: "0.3.0" });
    view.rerender(<Page to={{ baseUrl: "https://other.example" }} />);
    await pass();
    old.resolve(healthy({ version: "0.0.1" }));
    await pass();
    expect(button(/^Server Running/)).toHaveTextContent("Version 0.3.0");
  });

  it("keeps everything without a connection, pauses what changes something, and still leads on", async () => {
    answers.tasks = [backup({ schedule: { every: "day", at: "02:30" } }), check({ damaged: 1 })];
    await open();
    for (const part of Object.keys(requests) as PartName[]) errors[part] = error("connect_failed");
    await refresh();
    expect(screen.getByText(/^No connection to the server\./)).toBeVisible();
    expect(titles()).toEqual(["Stored files are damaged"]);
    expect(button("Back up now")).toHaveAttribute("aria-disabled", "true");
    expect(button("Back up now")).toHaveAccessibleDescription(/^No connection to the server\./);
    await click("Open tasks: Stored files are damaged");
    expect(onNavigate).toHaveBeenLastCalledWith({ name: "tasks" });
    onAnswer.mockClear();
    errors = {};
    await click("Try again");
    expect(onAnswer).toHaveBeenCalled();
    expect(screen.queryByText(/^No connection to the server\./)).not.toBeInTheDocument();
  });

  it("tells the app when the person is no longer an admin, and closes the dialog", async () => {
    answers.tasks = [backup({ schedule: { every: "never", at: "02:30" } })];
    await open();
    await click("Choose a time: Backups are off");
    errors = { webhooks: error("forbidden") };
    await refresh();
    expect(onForbidden).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
