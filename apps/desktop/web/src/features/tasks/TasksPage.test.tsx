import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../lib/adminTasks", () => ({
  adminTasksList: vi.fn(),
  adminTaskRun: vi.fn(),
  adminTaskSchedule: vi.fn(),
}));
vi.mock("../../lib/diagnostics", () => ({ reportFrontendError: vi.fn() }));

import { ToastHost } from "../../components/ToastHost";
import {
  adminTaskRun,
  adminTaskSchedule,
  adminTasksList,
  type AdminTask,
  type AdminTasks,
  type TaskRun,
} from "../../lib/adminTasks";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { catalogue } from "../../ui";
import { TasksPage } from "./TasksPage";
import { BACKUP_LINES, isOtherClock, lastBackupText, resultOf, timeOf } from "./taskText";

const text = catalogue.tasks;
const connection: AuthConnectionRequest = { baseUrl: "https://pdm.acme.example" };
const GB = 1024 ** 3;
/** Times of this computer, which is where the page shows them. */
const at = (day: number, hour: number, minute = 0, second = 0) =>
  new Date(2026, 11, day, hour, minute, second).toISOString();
const ok = (more: Partial<TaskRun>): TaskRun => ({
  startedAt: at(31, 2, 30),
  finishedAt: at(31, 2, 36),
  result: "ok",
  ...more,
});
const failed = (error: string) => ok({ result: "failed", error });

type Changes = { [id: string]: Partial<AdminTask> };
function list(changes: Changes = {}, timeZone = "Europe/Istanbul"): AdminTasks {
  const tasks: AdminTask[] = [
    {
      id: "backup",
      schedule: { every: "day", at: "02:30", keep: 7 },
      running: false,
      lastRun: ok({ sizeBytes: 34 * GB }),
      nextRunAt: new Date(2027, 0, 1, 2, 30).toISOString(),
    },
    { id: "recovery", running: false, lastRun: ok({}), nextRunAt: at(31, 14, 1) },
    { id: "notifications", running: false, lastRun: ok({}), nextRunAt: at(31, 14, 0, 5) },
    {
      id: "check_files",
      schedule: { every: "sunday", at: "03:00" },
      running: false,
      lastRun: ok({ startedAt: at(27, 3), finishedAt: at(27, 3, 20), files: 18204, damaged: 0 }),
      nextRunAt: new Date(2027, 0, 3, 3, 0).toISOString(),
    },
    {
      id: "clear_notifications",
      schedule: { every: "never", at: "04:00" },
      running: false,
    },
  ];
  return { tasks: tasks.map((task) => ({ ...task, ...changes[task.id] })), timeZone };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const get = vi.mocked(adminTasksList);
const run = vi.mocked(adminTaskRun);
const save = vi.mocked(adminTaskSchedule);
const onForbidden = vi.fn();
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: string) => screen.getByRole("button", { name });
const runButton = (task: string) => button(`Run now: ${task}`);
const click = async (name: string) => {
  button(name).focus();
  fireEvent.click(button(name));
  await pass();
};
const cells = (task: string) => {
  const row = screen.getByText(task, { selector: "b" }).closest("tr") as HTMLElement;
  return within(row)
    .getAllByRole("cell")
    .slice(1, 4)
    .map((cell) => cell.textContent);
};
const dialog = () => within(screen.getByRole("dialog"));
const writeText = vi.fn<(text: string) => Promise<void>>();
let hidden = false;

function Page({ at: server = connection, offline = false }: { at?: AuthConnectionRequest; offline?: boolean }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  return (
    <main>
      <TasksPage
        key={server.baseUrl}
        connection={server}
        authenticated
        isInstanceAdmin
        offline={offline}
        headingRef={headingRef}
        onAnswer={() => undefined}
        onForbidden={onForbidden}
      />
      <ToastHost />
    </main>
  );
}

async function open(answer = list()) {
  get.mockResolvedValue(answer);
  const view = render(<Page />);
  await pass();
  return view;
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 31, 14, 0) });
  vi.resetAllMocks();
  hidden = false;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
    hidden ? "hidden" : "visible",
  );
  writeText.mockResolvedValue();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("shows what each task does, when it runs, what came out and when it runs next", async () => {
  await open(list({}, new Intl.DateTimeFormat().resolvedOptions().timeZone));
  expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
    "Task",
    "Runs",
    "Last run",
    "Next",
    text.action,
  ]);
  expect(cells("Back up the server")).toEqual([
    "Every day at 02:30",
    "Today 02:30OK, 34 GB in 6 min",
    "Tomorrow 02:30",
  ]);
  expect(cells("Finish interrupted work")).toEqual([
    "Every minuteAlways on",
    "Today 02:30OK",
    "In 1 minute",
  ]);
  expect(cells("Send notifications")).toEqual([
    "Every 5 secondsAlways on",
    "Today 02:30OK",
    "In 5 seconds",
  ]);
  expect(cells("Check stored files")).toEqual([
    "Every Sunday at 03:00",
    "27 Dec 2026 03:00OK, 18,204 files",
    "3 Jan 2027 03:00",
  ]);
  expect(cells("Clear old notifications")).toEqual(["Off", "Never", ""]);
  for (const description of Object.values(text.descriptions)) {
    expect(screen.getByText(description)).toBeVisible();
  }
  // Five can be run and three can be changed. There is nothing else, such as "Add".
  expect(screen.getAllByRole("button").map((item) => item.textContent)).toEqual([
    "Run now",
    "Schedule",
    "Run now",
    "Run now",
    "Run now",
    "Schedule",
    "Run now",
    "Schedule",
  ]);
});

it("names the clock of the schedules when this computer has another one", async () => {
  const now = new Date();
  const here = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  expect(isOtherClock(here, now)).toBe(false);
  // 5:45 hours are in no other zone.
  const other = isOtherClock("Asia/Kathmandu", now) ? "Asia/Kathmandu" : "UTC";
  expect(isOtherClock("Not/AZone", now)).toBe(true);
  await open(list({}, other));
  expect(cells("Back up the server")[0]).toBe(`Every day at 02:30${other} time`);
  expect(cells("Clear old notifications")[0]).toBe("Off");
});

it("puts every result into words", () => {
  const sentence = (value: TaskRun) => resultOf(value).text;
  const lasting = (seconds: number) =>
    sentence(ok({ sizeBytes: GB, finishedAt: at(31, 2, 30 + Math.floor(seconds / 60), seconds % 60) }));
  expect(lasting(0)).toBe("OK, 1 GB in less than a second");
  expect(lasting(12)).toBe("OK, 1 GB in 12 s");
  expect(lasting(3600)).toBe("OK, 1 GB in 1 h");
  expect(lasting(4800)).toBe("OK, 1 GB in 1 h 20 min");
  expect(sentence(ok({ files: 1, damaged: 0 }))).toBe("OK, 1 file");
  expect(sentence(ok({ deleted: 1200 }))).toBe("OK, 1,200 deleted");
  expect(resultOf(ok({ files: 9, damaged: 2 }))).toEqual({ text: "2 damaged files", bad: true });
  expect(sentence(ok({ files: 9, damaged: 1 }))).toBe("1 damaged file");
  expect(sentence(failed("not_enough_space"))).toBe("Not enough space. Nothing was deleted.");
  expect(sentence(failed("interrupted"))).toBe("Interrupted when the server stopped");
  expect(sentence(failed("no_backup_folder"))).toBe("The server could not use the backup folder");
  for (const code of ["backup_object_missing", "backup_object_corrupt"]) {
    expect(sentence(failed(code))).toBe("A stored file could not be read. Run Check stored files.");
  }
  expect(resultOf(failed("storage_failed"))).toEqual({
    text: "Failed",
    bad: true,
    code: "storage_failed",
  });
  expect(lastBackupText([], new Date())).toBe("Unknown");
});

it("keeps the code of an unknown error under Details", async () => {
  await open(list({ backup: { lastRun: failed("backup_git_corrupt") } }));
  expect(cells("Back up the server")[1]).toBe("Today 02:30FailedDetailsbackup_git_corrupt");
  expect(screen.getByText("backup_git_corrupt")).not.toBeVisible();
});

it("shows Running until the server says that it is done", async () => {
  await open();
  const requests = get.mock.calls.length;
  run.mockResolvedValue();
  get.mockResolvedValue(list({ backup: { running: true } }));
  await click("Run now: Back up the server");
  expect(run).toHaveBeenCalledExactlyOnceWith({ connection, task: "backup" });
  const running = button("Running: Back up the server");
  expect(running).toHaveTextContent("Running");
  expect(running).toHaveAttribute("aria-disabled", "true");
  expect(running).toHaveAccessibleDescription("Back up the server is running.");
  expect(running).toHaveFocus();
  expect(cells("Back up the server")[1]).toMatch(/^Running/);
  fireEvent.click(running);
  await pass(6_000);
  expect(run).toHaveBeenCalledOnce();
  // While it runs the page asks more often.
  expect(get.mock.calls.length).toBeGreaterThanOrEqual(requests + 3);
  // The schedule can be changed meanwhile, and the other tasks can run.
  expect(button("Schedule: Back up the server")).not.toHaveAttribute("aria-disabled");
  expect(runButton("Check stored files")).not.toHaveAttribute("aria-disabled");

  get.mockResolvedValue(
    list({ backup: { lastRun: ok({ startedAt: at(31, 14), finishedAt: at(31, 14, 0, 4), sizeBytes: GB }) } }),
  );
  await pass(3_000);
  expect(runButton("Back up the server")).toHaveFocus();
  expect(cells("Back up the server")[1]).toBe("Just nowOK, 1 GB in 4 s");
  expect(screen.getByText("Back up the server: finished")).toBeVisible();
  const quiet = get.mock.calls.length;
  await pass(14_000);
  expect(get.mock.calls.length).toBeLessThanOrEqual(quiet + 1);
});

it("still shows Running after leaving and coming back", async () => {
  const view = await open(list({ check_files: { running: true } }));
  view.unmount();
  await open(list({ check_files: { running: true } }));
  expect(button("Running: Check stored files")).toHaveAttribute("aria-disabled", "true");
  get.mockResolvedValue(list());
  await pass(3_000);
  expect(runButton("Check stored files")).not.toHaveAttribute("aria-disabled");
  // It was not started here.
  expect(screen.queryByText(/: finished$/)).not.toBeInTheDocument();
});

it("says when a task that was started here failed", async () => {
  await open();
  run.mockResolvedValue();
  get.mockResolvedValue(list({ backup: { lastRun: failed("not_enough_space") } }));
  await click("Run now: Back up the server");
  expect(screen.getByText("Back up the server: failed")).toBeVisible();
  expect(cells("Back up the server")[1]).toBe("Today 02:30Not enough space. Nothing was deleted.");
});

it("counts a task that runs already as started", async () => {
  await open();
  run.mockRejectedValue({ code: "task_running", message: "task is already running" });
  get.mockResolvedValue(list({ backup: { running: true } }));
  await click("Run now: Back up the server");
  expect(button("Running: Back up the server")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("shows a missing backup folder at once, also while the list does not know it yet", async () => {
  await open();
  run.mockRejectedValue({ code: "no_backup_folder", message: "backup folder is not available" });
  await click("Run now: Back up the server");
  const shown = () => {
    expect(screen.getByText("No backup folder is set up", { selector: "b" })).toBeVisible();
    for (const name of ["Run now: Back up the server", "Schedule: Back up the server"]) {
      expect(button(name)).toHaveAttribute("aria-disabled", "true");
      expect(button(name)).toHaveAccessibleDescription("No backup folder is set up");
    }
  };
  shown();
  expect(runButton("Back up the server")).toHaveFocus();
  // For 30 seconds the list can say that there is a folder.
  await pass(15_000);
  shown();
  // After that the list is right.
  await pass(15_000);
  expect(screen.queryByText("No backup folder is set up")).not.toBeInTheDocument();
  expect(button("Schedule: Back up the server")).not.toHaveAttribute("aria-disabled");
});

it("gives the lines for compose.yaml when there is no backup folder", async () => {
  await open(list({ backup: { unavailable: "no_backup_folder" } }));
  fireEvent.click(runButton("Back up the server"));
  fireEvent.click(button("Schedule: Back up the server"));
  await pass();
  expect(run).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("group", { name: text.noFolderLines }).textContent).toBe(BACKUP_LINES);
  await click("Copy the lines to add");
  expect(writeText).toHaveBeenCalledWith(BACKUP_LINES);
  // The others do not need the folder.
  expect(runButton("Check stored files")).not.toHaveAttribute("aria-disabled");
});

it("does not know why a newer server cannot run a task, but says that it cannot", async () => {
  await open(list({ backup: { unavailable: "something_new" } }));
  expect(runButton("Back up the server")).toHaveAccessibleDescription(text.unavailable);
  expect(screen.queryByText("No backup folder is set up")).not.toBeInTheDocument();
});

it.each([
  ["not_found", "This server does not have this task."],
  ["storage_failed", "The server said no"],
])("shows the error %s of a start with its code under Details", async (code, message) => {
  await open();
  run.mockRejectedValue({ code, message: "the server said no" });
  await click("Run now: Send notifications");
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent("Could not start: Send notifications");
  expect(alert).toHaveTextContent(message);
  expect(within(alert).getByText(new RegExp(code))).not.toBeVisible();
  expect(runButton("Send notifications")).not.toHaveAttribute("aria-disabled");
});

it("starts only one task at a time and says which", async () => {
  await open();
  const answer = deferred<void>();
  run.mockReturnValue(answer.promise);
  await click("Run now: Back up the server");
  expect(runButton("Check stored files")).toHaveAccessibleDescription("Starting: Back up the server");
  await click("Run now: Check stored files");
  expect(run).toHaveBeenCalledOnce();
});

it("saves a schedule with the days, the time and the number of backups", async () => {
  await open();
  await click("Schedule: Back up the server");
  expect(dialog().getByText("Europe/Istanbul time. Pick a quiet hour.")).toBeVisible();
  expect(
    dialog().getByText("Older ones are deleted. Each backup is a full copy: about 34 GB now."),
  ).toBeVisible();
  const keep = dialog().getByLabelText("Keep");
  expect(within(keep).getAllByRole("option").map((option) => option.textContent)).toEqual([
    "Last 3 backups",
    "Last 7 backups",
    "Last 14 backups",
  ]);
  fireEvent.change(dialog().getByLabelText("How often"), { target: { value: "sunday" } });
  fireEvent.change(dialog().getByLabelText("Time"), { target: { value: "23:15" } });
  fireEvent.change(keep, { target: { value: "14" } });
  const schedule = { every: "sunday", at: "23:15", keep: 14 } as const;
  const saved = list({ backup: { schedule } });
  save.mockResolvedValue(saved.tasks[0]);
  get.mockResolvedValue(saved);
  await click("Save schedule");
  expect(save).toHaveBeenCalledExactlyOnceWith({ connection, task: "backup", schedule });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByText("Schedule saved")).toBeVisible();
  expect(cells("Back up the server")[0]).toMatch(/^Every Sunday at 23:15/);
  expect(button("Schedule: Back up the server")).toHaveFocus();
});

it("turns a task off and keeps its time", async () => {
  await open();
  await click("Schedule: Check stored files");
  expect(dialog().queryByLabelText("Keep")).not.toBeInTheDocument();
  fireEvent.click(dialog().getByRole("checkbox", { name: "Run by itself" }));
  expect(dialog().getByText("It then runs only when you press Run now.")).toBeVisible();
  expect(dialog().queryByLabelText("Time")).not.toBeInTheDocument();
  save.mockResolvedValue(list().tasks[3]);
  await click("Save schedule");
  // No "keep": the server refuses it here.
  expect(save).toHaveBeenCalledExactlyOnceWith({
    connection,
    task: "check_files",
    schedule: { every: "never", at: "03:00" },
  });
});

it("offers a number of backups that is not in the list", async () => {
  const backup = { schedule: { every: "never" as const, at: "02:30", keep: 1 }, lastRun: undefined };
  await open(list({ backup }));
  await click("Schedule: Back up the server");
  // Who opens it while it is off wants to turn it on.
  expect(dialog().getByRole("checkbox", { name: "Run by itself" })).toBeChecked();
  const keep = dialog().getByLabelText("Keep");
  expect(keep).toHaveValue("1");
  expect(within(keep).getAllByRole("option").map((option) => option.textContent)).toEqual([
    "Last backup",
    "Last 3 backups",
    "Last 7 backups",
    "Last 14 backups",
  ]);
  expect(dialog().getByText("Older ones are deleted. Each backup is a full copy.")).toBeVisible();
  fireEvent.change(keep, { target: { value: "3" } });
  expect(within(keep).getAllByRole("option")).toHaveLength(4);
});

it("asks for a time", async () => {
  await open();
  await click("Schedule: Clear old notifications");
  const time = dialog().getByLabelText("Time");
  fireEvent.change(time, { target: { value: "" } });
  await click("Save schedule");
  expect(time).toHaveAccessibleDescription(/^Enter a time, such as 02:30\./);
  expect(time).toHaveFocus();
  expect(save).not.toHaveBeenCalled();
  // A web view without a field for times has a plain one.
  expect(["2:30", " 23:59 ", "24:00", "3", "12:60"].map(timeOf)).toEqual([
    "02:30",
    "23:59",
    null,
    null,
    null,
  ]);
});

it.each([
  ["task_fixed", text.problems.task_fixed],
  ["invalid_request", text.problems.invalid_request],
  ["settings_busy", text.problems.settings_busy],
  ["not_found", text.problems.not_found],
])("keeps the dialog open when the server answers %s", async (code, message) => {
  await open();
  await click("Schedule: Back up the server");
  fireEvent.change(dialog().getByLabelText("Time"), { target: { value: "05:05" } });
  save.mockRejectedValue({ code, message: "the server said no" });
  await click("Save schedule");
  expect(dialog().getByRole("alert")).toHaveTextContent(text.saveFailed);
  expect(dialog().getByRole("alert")).toHaveTextContent(message);
  expect(dialog().getByLabelText("Time")).toHaveValue("05:05");
  // The error is gone when the dialog opens again.
  await click("Cancel");
  await click("Schedule: Back up the server");
  expect(dialog().queryByRole("alert")).not.toBeInTheDocument();
});

it("refreshes without touching the dialog, the typed time or the focus", async () => {
  await open();
  await click("Schedule: Back up the server");
  const time = dialog().getByLabelText("Time");
  time.focus();
  fireEvent.change(time, { target: { value: "23:15" } });
  const requests = get.mock.calls.length;
  get.mockResolvedValue(
    list({
      backup: { schedule: { every: "sunday", at: "01:00", keep: 3 }, unavailable: "no_backup_folder" },
    }),
  );
  await pass(15_000);
  expect(get).toHaveBeenCalledTimes(requests + 1);
  expect(cells("Back up the server")[0]).toMatch(/^Every Sunday at 01:00/);
  expect(time).toHaveValue("23:15");
  expect(time).toHaveFocus();
  expect(dialog().getByLabelText("How often")).toHaveValue("day");
});

it("drops an answer from before a change, and one of another server", async () => {
  const view = await open();
  const late = deferred<AdminTasks>();
  get.mockReturnValueOnce(late.promise);
  await pass(15_000);
  run.mockResolvedValue();
  get.mockResolvedValue(list({ backup: { running: true } }));
  await click("Run now: Back up the server");
  late.resolve(list());
  await pass();
  expect(button("Running: Back up the server")).toBeVisible();

  const old = deferred<AdminTasks>();
  get.mockReturnValueOnce(old.promise);
  await pass(3_000);
  get.mockResolvedValue(list({ backup: { lastRun: undefined } }));
  view.rerender(<Page at={{ baseUrl: "https://other.example" }} />);
  await pass();
  old.resolve(list({ backup: { running: true } }));
  await pass();
  expect(cells("Back up the server")[1]).toBe("Never");
  expect(runButton("Back up the server")).toBeVisible();
});

it("does not ask while the window is hidden", async () => {
  await open();
  const requests = get.mock.calls.length;
  hidden = true;
  fireEvent(document, new Event("visibilitychange"));
  await pass(60_000);
  expect(get).toHaveBeenCalledTimes(requests);
  hidden = false;
  fireEvent(document, new Event("visibilitychange"));
  await pass();
  expect(get).toHaveBeenCalledTimes(requests + 1);
});

it("keeps what was loaded without a connection, and pauses the buttons", async () => {
  await open();
  get.mockRejectedValue({ code: "connect_failed", message: "no" });
  await pass(15_000);
  expect(cells("Back up the server")[1]).toBe("Today 02:30OK, 34 GB in 6 min");
  for (const name of ["Run now: Back up the server", "Schedule: Back up the server"]) {
    expect(button(name)).toHaveAttribute("aria-disabled", "true");
    expect(button(name)).toHaveAccessibleDescription(/^No connection to the server\./);
  }
});

it.each([
  ["server_too_old", "This server is too old for this. Update it first."],
  ["storage_failed", text.errorText],
])("says what is wrong when nothing can be loaded: %s", async (code, message) => {
  get.mockRejectedValue({ code, message: "This server is too old for this. Update it first." });
  render(<Page />);
  await pass();
  expect(screen.getByText(message)).toBeVisible();
  get.mockResolvedValue(list());
  await click("Try again");
  expect(cells("Back up the server")[1]).toMatch(/^Today/);
});

it("tells the app when the person is no longer an admin", async () => {
  await open();
  run.mockRejectedValue({ code: "forbidden", message: "no" });
  get.mockRejectedValue({ code: "forbidden", message: "no" });
  await click("Run now: Back up the server");
  expect(onForbidden).toHaveBeenCalled();
});
