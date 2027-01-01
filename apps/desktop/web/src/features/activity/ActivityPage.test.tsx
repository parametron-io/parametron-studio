import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../lib/adminActivity", () => ({ adminActivityList: vi.fn() }));
vi.mock("../../lib/adminUsers", () => ({ adminUsersList: vi.fn() }));
vi.mock("../../lib/runners", () => ({ runnersList: vi.fn() }));
vi.mock("../../lib/browse", () => ({ browseProjects: vi.fn(), browseRepositories: vi.fn() }));
vi.mock("../../lib/diagnostics", () => ({ reportFrontendError: vi.fn() }));

import { adminActivityList, type ActivityEvent } from "../../lib/adminActivity";
import { adminUsersList, type AdminUser } from "../../lib/adminUsers";
import { browseProjects, browseRepositories } from "../../lib/browse";
import type { AuthConnectionRequest } from "../../lib/ipc";
import { runnersList } from "../../lib/runners";
import { ActivityPage } from "./ActivityPage";

const connection: AuthConnectionRequest = {
  baseUrl: "https://pdm.acme.example",
  allowInsecureHttp: false,
  requestTimeoutMs: 15000,
};
const place = (id: number, name: string, deleted = false) => ({
  id,
  slug: name.toLowerCase(),
  name,
  deleted,
});

function event(id: number, more: Partial<ActivityEvent> = {}): ActivityEvent {
  return {
    id,
    at: "2026-12-31T11:02:00Z",
    action: "repo.checkin",
    group: "projects",
    actor: { id: 2, username: "mert.demir" },
    project: place(1, "Gearbox"),
    repository: place(5, "housing"),
    details: { paths: [`part-${id}.FCStd`] },
    ...more,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

const list = vi.mocked(adminActivityList);
const answer = (items: ActivityEvent[], more = false) => list.mockResolvedValue({ items, more });
const onNavigate = vi.fn();
const onForbidden = vi.fn();
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const search = () => screen.getByRole("searchbox", { name: "Find activity" });
const type = (value: string) => fireEvent.change(search(), { target: { value } });
const sentences = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[2].textContent);
/** What the last request asked for. */
const asked = () => {
  const { connection: server, ...rest } = list.mock.lastCall?.[0] ?? { connection };
  expect(server).toBe(connection);
  return rest;
};

function Page({ offline = false }: { offline?: boolean }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  return (
    <main>
      <ActivityPage
        connection={connection}
        authenticated
        isInstanceAdmin
        offline={offline}
        headingRef={headingRef}
        onNavigate={onNavigate}
        onAnswer={() => undefined}
        onForbidden={onForbidden}
      />
    </main>
  );
}

async function open() {
  const view = render(<Page />);
  await pass();
  return view;
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-31T14:00:00Z") });
  vi.clearAllMocks();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.mocked(adminUsersList).mockResolvedValue([
    { id: 2, username: "mert.demir" },
    { id: 3, username: "selin.oz" },
  ] as AdminUser[]);
  vi.mocked(runnersList).mockResolvedValue({
    runners: [{ id: 7, name: "lab-runner" }],
    runnerImage: "",
  } as never);
  answer([event(1)]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("says when, who, what and where, and every name opens its page", async () => {
  answer([
    event(4),
    event(3, {
      action: "runner.offline",
      group: "server",
      actor: undefined,
      project: undefined,
      repository: undefined,
      details: { runnerId: 7, name: "lab-runner" },
    }),
    event(2, {
      action: "auth.user_disabled",
      group: "users",
      project: undefined,
      repository: undefined,
      details: { userId: 3, username: "selin.oz" },
    }),
  ]);
  await open();
  expect(screen.getByText(/Entries cannot be edited or deleted\.$/)).toBeInTheDocument();
  const rows = screen.getAllByRole("row").slice(1);
  const cells = rows.map((row) =>
    within(row)
      .getAllByRole("cell")
      .slice(1)
      .map((cell) => cell.textContent),
  );
  expect(cells).toEqual([
    ["mert.demir", "Checked in part-4.FCStd", "Gearbox / housing"],
    ["Server", "Lost the connection to lab-runner", "Server"],
    ["mert.demir", "Deactivated selin.oz", "Users"],
  ]);
  expect(within(rows[0]).getAllByRole("cell")[0]).toHaveTextContent(/^Today \d\d:\d\d$/);
  fireEvent.click(within(rows[0]).getByRole("button", { name: "mert.demir" }));
  expect(onNavigate).toHaveBeenLastCalledWith({
    name: "user",
    userId: 2,
    username: "mert.demir",
  });
  click("Gearbox");
  expect(onNavigate).toHaveBeenLastCalledWith({
    name: "admin_project",
    projectSlug: "gearbox",
    projectName: "Gearbox",
  });
  click("lab-runner");
  expect(onNavigate).toHaveBeenLastCalledWith({
    name: "runner",
    runnerId: 7,
    runnerName: "lab-runner",
  });
  click("selin.oz");
  expect(onNavigate).toHaveBeenLastCalledWith({ name: "user", userId: 3, username: "selin.oz" });
  const project = { slug: "gearbox" };
  const repository = { slug: "housing" };
  vi.mocked(browseProjects).mockResolvedValue({ projects: [project] } as never);
  vi.mocked(browseRepositories).mockResolvedValue({ repositories: [repository] } as never);
  click("housing");
  await pass();
  expect(onNavigate).toHaveBeenLastCalledWith({
    name: "repository",
    project,
    repository,
    section: "files",
  });
});

it("shows the name of what is deleted, but it leads nowhere", async () => {
  answer([
    event(3, { repository: place(5, "housing", true) }),
    event(2, { project: place(8, "Old", true), repository: place(9, "cover") }),
  ]);
  await open();
  const [first, second] = screen.getAllByRole("row").slice(1);
  expect(first).toHaveTextContent("Gearbox / housing");
  expect(within(first).getByRole("button", { name: "Gearbox" })).toBeInTheDocument();
  expect(within(first).queryByRole("button", { name: "housing" })).toBeNull();
  expect(second).toHaveTextContent("Old / cover");
  expect(within(second).getAllByRole("button")).toHaveLength(1);
});

it("has the code of an action it does not know under the details", async () => {
  answer([event(1, { action: "moon.landed" })]);
  await open();
  expect(screen.getByText("Did something this Studio does not know")).toBeInTheDocument();
  expect(screen.getByText("Details").closest("details")).not.toHaveAttribute("open");
  expect(screen.getByText("moon.landed").closest("details")).not.toBeNull();
});

it("asks the server for a filter and for what was typed", async () => {
  await open();
  expect(asked()).toEqual({ group: "", search: "" });
  for (const [name, group] of [
    ["Users", "users"],
    ["Projects", "projects"],
    ["Server", "server"],
    ["Everything", ""],
  ]) {
    click(name);
    await pass();
    expect(asked()).toEqual({ group, search: "" });
    expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
  }
  const before = list.mock.calls.length;
  type(" me");
  await pass(200);
  type(" mert ");
  await pass(299);
  expect(list).toHaveBeenCalledTimes(before);
  await pass(1);
  expect(list).toHaveBeenCalledTimes(before + 1);
  expect(asked()).toEqual({ group: "", search: "mert" });
  // The server counts bytes.
  type("ş".repeat(150));
  expect(search()).toHaveValue("ş".repeat(100));
});

it("clears a search that found nothing", async () => {
  await open();
  answer([]);
  click("Users");
  type("zzz");
  await pass(300);
  expect(screen.getByRole("heading", { name: "Nothing found" })).toBeInTheDocument();
  answer([event(1)]);
  click("Clear");
  expect(search()).toHaveFocus();
  expect(search()).toHaveValue("");
  await pass();
  expect(asked()).toEqual({ group: "", search: "" });
  expect(sentences()).toHaveLength(1);
});

it("drops a late answer to an older search", async () => {
  await open();
  const late = deferred<{ items: ActivityEvent[]; more: boolean }>();
  list.mockReturnValueOnce(late.promise);
  click("Users");
  await pass();
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getByRole("group", { name: "Loading" })).toBeInTheDocument();
  answer([event(8)]);
  click("Projects");
  await pass();
  late.resolve({ items: [event(9)], more: true });
  await pass();
  expect(sentences()).toEqual(["Checked in part-8.FCStd"]);
});

it("keeps what was typed and the focus while it loads again", async () => {
  await open();
  search().focus();
  const box = search();
  answer([event(2), event(1)]);
  await pass(14_800);
  type("mer");
  await pass(200);
  expect(sentences()).toEqual(["Checked in part-2.FCStd", "Checked in part-1.FCStd"]);
  expect(asked()).toEqual({ group: "", search: "", downTo: 1 });
  expect(search()).toBe(box);
  expect(box).toHaveFocus();
  expect(box).toHaveValue("mer");
});

it("shows older entries and keeps them", async () => {
  answer([event(5), event(4)], true);
  await open();
  answer([event(3), event(2)], true);
  click("Show older");
  await pass();
  expect(asked()).toEqual({ group: "", search: "", before: 4 });
  expect(sentences()).toHaveLength(4);
  // Loading again asks for everything that is shown.
  answer([event(6), event(5), event(4), event(3), event(2)], true);
  await pass(15_000);
  expect(asked()).toEqual({ group: "", search: "", downTo: 2 });
  expect(sentences()).toHaveLength(5);
  answer([event(1)]);
  click("Show older");
  await pass();
  expect(sentences()).toHaveLength(6);
  expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
});

it("drops older entries of another filter, and says when they do not come", async () => {
  answer([event(5)], true);
  await open();
  list.mockRejectedValueOnce({ code: "storage_failed", message: "no" });
  click("Show older");
  await pass();
  expect(screen.getByRole("alert")).toHaveTextContent("Older entries could not be loaded");
  const older = deferred<{ items: ActivityEvent[]; more: boolean }>();
  list.mockReturnValueOnce(older.promise);
  click("Show older");
  const next = deferred<{ items: ActivityEvent[]; more: boolean }>();
  list.mockReturnValueOnce(next.promise);
  click("Server");
  await pass();
  older.resolve({ items: [event(4)], more: false });
  await pass();
  next.resolve({ items: [event(7)], more: false });
  await pass();
  expect(sentences()).toEqual(["Checked in part-7.FCStd"]);
});

it("does not move the row that someone reads", async () => {
  answer([event(3), event(2), event(1)]);
  await open();
  const main = screen.getByRole("main");
  main.scrollTop = 60;
  // Every row is 40 high, and the page is scrolled.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const rows = [...document.querySelectorAll("tbody tr")];
    const top = this === main ? 0 : 40 * rows.indexOf(this) - main.scrollTop;
    return { top, bottom: top + 40 } as DOMRect;
  });
  answer([event(5), event(4), event(3), event(2), event(1)]);
  await pass(15_000);
  expect(sentences()).toHaveLength(5);
  expect(main.scrollTop).toBe(140);
  // At the top new entries are seen at once.
  main.scrollTop = 0;
  answer([event(6), event(5), event(4), event(3), event(2), event(1)]);
  await pass(15_000);
  expect(main.scrollTop).toBe(0);
});

it("says when a server is too old, has an error or does not answer", async () => {
  const code = (name: string) => ({
    code: name,
    message: "This server is too old for this. Update it first.",
  });
  list.mockRejectedValue(code("server_too_old"));
  const view = await open();
  expect(
    screen.getByText("This server is too old for this. Update it first."),
  ).toBeInTheDocument();
  list.mockRejectedValue(code("storage_failed"));
  click("Try again");
  await pass();
  expect(screen.getByText(/^The server answered with an error/)).toBeInTheDocument();
  answer([event(1)]);
  click("Try again");
  await pass();
  expect(sentences()).toHaveLength(1);

  list.mockRejectedValue({ code: "connect_failed", message: "" });
  await pass(15_000);
  expect(screen.getByText(/^No connection to the server\./)).toBeInTheDocument();
  expect(sentences()).toHaveLength(1);
  view.rerender(<Page offline />);
  list.mockRejectedValue(code("forbidden"));
  await pass(15_000);
  expect(onForbidden).toHaveBeenCalled();
});
