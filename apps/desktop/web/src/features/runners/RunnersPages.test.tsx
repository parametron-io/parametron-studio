import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/runners", () => ({
  runnersList: vi.fn(),
  runnerCreate: vi.fn(),
  runnerReconnect: vi.fn(),
  runnerCheck: vi.fn(),
  runnerRemove: vi.fn(),
  runnerUpdateCommand: vi.fn(),
}));
vi.mock("../../lib/adminActivity", () => ({
  adminJobsList: vi.fn(),
  adminJobCancel: vi.fn(),
  adminJobRetry: vi.fn(),
}));
vi.mock("../../lib/browse", () => ({ browseProjects: vi.fn(), browseRepositories: vi.fn() }));
vi.mock("../../lib/diagnostics", () => ({ reportFrontendError: vi.fn() }));

import { ToastHost } from "../../components/ToastHost";
import {
  adminJobCancel,
  adminJobRetry,
  adminJobsList,
  type AdminJob,
  type JobsPage,
} from "../../lib/adminActivity";
import { browseProjects, browseRepositories } from "../../lib/browse";
import type { AuthConnectionRequest } from "../../lib/ipc";
import {
  runnerCheck,
  runnerCreate,
  runnerReconnect,
  runnerRemove,
  runnerUpdateCommand,
  runnersList,
  type Runner,
  type RunnerPhase,
  type RunnersListResponse,
} from "../../lib/runners";
import { isRunnerRoute, type AppRoute } from "../../shell/route";
import { RunnersPages } from "./RunnersPages";

const connection: AuthConnectionRequest = {
  baseUrl: "https://pdm.acme.example",
  allowInsecureHttp: false,
  requestTimeoutMs: 15000,
};
const COMMAND = "docker run -e PARAMETRON_JOIN_KEY=join-abcde image";

function runner(phase: RunnerPhase, more: Partial<Runner> = {}): Runner {
  return {
    id: 1,
    name: "lab-runner",
    phase,
    os: "linux",
    version: "0.2.0",
    cadVersion: "1.1.4",
    allowsCommands: false,
    joinedAt: "2026-12-14T12:00:00Z",
    lastHeartbeatAt: "2026-12-14T12:00:00Z",
    createdAt: "2026-12-14T12:00:00Z",
    ...more,
  };
}

/** Made, but never connected. */
const fresh = (phase: RunnerPhase = "waiting") =>
  runner(phase, { version: "", cadVersion: "", joinedAt: undefined, lastHeartbeatAt: undefined });

function list(runners: Runner[], storageOrigin?: string): RunnersListResponse {
  return {
    runners,
    runnerImage: "ghcr.io/parametron-io/parametron-runner:0.2.0",
    storageOrigin,
  };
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

const server = (runners: Runner[], storageOrigin?: string) =>
  vi.mocked(runnersList).mockResolvedValue(list(runners, storageOrigin));

const onRoute = vi.fn<(route: AppRoute) => void>();
const shownRoute = () => onRoute.mock.lastCall?.[0];

function Harness({ start, isInstanceAdmin = true, offline = false, server = connection }: {
  start: AppRoute;
  isInstanceAdmin?: boolean;
  offline?: boolean;
  server?: AuthConnectionRequest;
}) {
  const [route, setRoute] = useState(start);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => onRoute(route), [route]);
  return (
    <>
      {isRunnerRoute(route) && (
        <RunnersPages
          key={server.baseUrl}
          connection={server}
          authenticated
          isInstanceAdmin={isInstanceAdmin}
          offline={offline}
          route={route}
          headingRef={headingRef}
          onNavigate={setRoute}
          onAnswer={() => undefined}
        />
      )}
      <ToastHost />
    </>
  );
}

const RUNNERS: AppRoute = { name: "runners" };
const RUNNER: AppRoute = { name: "runner", runnerId: 1, runnerName: "lab-runner" };
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** Lets answers arrive and timers run. */
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

async function open(start: AppRoute) {
  const view = render(<Harness start={start} />);
  await pass();
  return view;
}

let hidden = false;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-31T14:00:00Z") });
  vi.clearAllMocks();
  hidden = false;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
    hidden ? "hidden" : "visible",
  );
  vi.mocked(browseProjects).mockResolvedValue({ projects: [] });
  vi.mocked(adminJobsList).mockResolvedValue({ items: [], more: false, open: 0 });
  vi.mocked(runnerUpdateCommand).mockResolvedValue("docker rm -f parametron-runner");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("list", () => {
  const problem = (code: string) =>
    runner("problem", { check: { status: "failed", code, detail: "" } });

  it.each([
    ["Waiting to connect", "Connect lab-runner", fresh()],
    ["Waiting to connect", "Connect lab-runner", fresh("join_expired")],
    ["Checking", "Connect lab-runner", runner("checking")],
    ["FreeCAD problem", "Connect lab-runner", problem("freecad_failed")],
    ["Storage problem", "Connect lab-runner", problem("storage_unreachable")],
    ["Ready", "lab-runner", runner("ready")],
    ["Working", "lab-runner", runner("working")],
    ["Offline", "lab-runner", runner("offline")],
    ["Update needed", "lab-runner", runner("update_needed")],
    ["Unknown", "lab-runner", runner("unknown")],
  ])("%s opens %s", async (status, title, item) => {
    server([item]);
    await open(RUNNERS);
    expect(screen.getByRole("cell", { name: status })).toBeInTheDocument();
    click("lab-runner");
    await pass();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(new RegExp(`^${title}$`));
    expect(screen.queryAllByText("This command has expired.").length > 0).toBe(
      item.phase === "join_expired",
    );
  });

  it("shows who a runner works for and what it does", async () => {
    server([
      runner("working", {
        project: { id: 3, slug: "gearbox", name: "Gearbox" },
        currentJob: {
          id: 9,
          project: { slug: "gearbox", name: "Gearbox" },
          repo: { slug: "housing", name: "housing" },
        },
      }),
      { ...fresh(), id: 2, name: "new-runner" },
    ]);
    await open(RUNNERS);
    const cells = (name: string) =>
      within(screen.getByRole("row", { name: new RegExp(name) }))
        .getAllByRole("cell")
        .map((cell) => cell.textContent);
    expect(cells("lab-runner")).toEqual([
      "lab-runner",
      "Gearbox",
      "Gearbox / housing",
      "Just now",
      "Working",
    ]);
    expect(cells("new-runner")).toEqual([
      "new-runner",
      "All projects",
      "Nothing",
      "Never",
      "Waiting to connect",
    ]);
  });

  it("invites to add the first runner", async () => {
    server([]);
    await open(RUNNERS);
    expect(screen.getByText("No runners yet")).toBeInTheDocument();
    click("Add runner");
    expect(shownRoute()).toEqual({ name: "runner_add" });
  });
});

describe("loading", () => {
  it("loads again every 15 seconds, but not while the window is hidden", async () => {
    server([runner("ready")]);
    await open(RUNNERS);
    expect(runnersList).toHaveBeenCalledTimes(1);
    await pass(14_900);
    expect(runnersList).toHaveBeenCalledTimes(1);
    await pass(200);
    expect(runnersList).toHaveBeenCalledTimes(2);
    hidden = true;
    fireEvent(document, new Event("visibilitychange"));
    await pass(60_000);
    expect(runnersList).toHaveBeenCalledTimes(2);
    hidden = false;
    fireEvent(document, new Event("visibilitychange"));
    await pass();
    expect(runnersList).toHaveBeenCalledTimes(3);
  });

  it("loads the Connect page every 3 seconds", async () => {
    server([fresh()]);
    await open(RUNNER);
    const calls = vi.mocked(runnersList).mock.calls.length;
    await pass(3_000);
    expect(runnersList).toHaveBeenCalledTimes(calls + 1);
    await pass(3_000);
    expect(runnersList).toHaveBeenCalledTimes(calls + 2);
  });

  it("drops an answer that comes after a newer one", async () => {
    const late = deferred<RunnersListResponse>();
    vi.mocked(runnersList).mockReturnValueOnce(late.promise);
    await open(RUNNERS);
    server([runner("ready")]);
    // Back in the window: a second request starts before the first has an answer.
    fireEvent(document, new Event("visibilitychange"));
    await pass();
    expect(screen.getByText("Ready")).toBeInTheDocument();
    late.resolve(list([runner("offline")]));
    await pass();
    expect(screen.getByText("Ready")).toBeInTheDocument();
  });

  it("drops an answer from before a change made here", async () => {
    const late = deferred<RunnersListResponse>();
    server([runner("problem", { check: { status: "failed", code: "freecad_failed", detail: "" } })]);
    await open(RUNNER);
    vi.mocked(runnersList).mockReturnValueOnce(late.promise);
    await pass(3_000);
    vi.mocked(runnerCheck).mockResolvedValue(runner("checking"));
    click("Test again");
    await pass();
    expect(screen.getByText("Testing FreeCAD")).toBeInTheDocument();
    late.resolve(
      list([runner("problem", { check: { status: "failed", code: "freecad_failed", detail: "" } })]),
    );
    await pass();
    expect(screen.getByText("Testing FreeCAD")).toBeInTheDocument();
  });

  it("does not show the answer of another server", async () => {
    const late = deferred<RunnersListResponse>();
    vi.mocked(runnersList).mockReturnValueOnce(late.promise);
    const view = await open(RUNNERS);
    server([]);
    view.rerender(
      <Harness start={RUNNERS} server={{ ...connection, baseUrl: "https://other.example" }} />,
    );
    await pass();
    late.resolve(list([runner("ready")]));
    await pass();
    expect(screen.getByText("No runners yet")).toBeInTheDocument();
  });

  it("does not open a runner after the page was left", async () => {
    server([]);
    const late = deferred<Awaited<ReturnType<typeof runnerCreate>>>();
    vi.mocked(runnerCreate).mockReturnValue(late.promise);
    await open({ name: "runner_add" });
    type("Name", "lab-runner");
    click("Create command");
    click("Cancel");
    late.resolve({ runner: fresh(), command: COMMAND, expiresAt: "" });
    await pass();
    expect(shownRoute()).toEqual(RUNNERS);
    expect(document.body.innerHTML).not.toContain("join-abcde");
  });
});

describe("states without a list", () => {
  it("waits for the first answer", async () => {
    vi.mocked(runnersList).mockReturnValue(new Promise(() => undefined));
    await open(RUNNERS);
    expect(screen.getByRole("region", { name: "Loading" })).toHaveAttribute("aria-busy", "true");
  });

  it("shows an error of the server and tries again", async () => {
    vi.mocked(runnersList).mockRejectedValueOnce({
      code: "internal_error",
      message: "secret text",
      requestId: "7f3a91",
    });
    await open(RUNNERS);
    expect(screen.getByText("The runners could not be loaded")).toBeInTheDocument();
    expect(screen.getByText("internal_error, request 7f3a91")).toBeInTheDocument();
    server([]);
    click("Try again");
    await pass();
    expect(screen.getByText("No runners yet")).toBeInTheDocument();
  });

  it("keeps the list when a later request fails", async () => {
    server([runner("ready")]);
    await open(RUNNERS);
    vi.mocked(runnersList).mockRejectedValue({ code: "internal_error", message: "" });
    await pass(15_000);
    expect(screen.getByText("The runners could not be loaded")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "lab-runner" })).toBeInTheDocument();
  });

  it("pauses changes without a connection and says why", async () => {
    server([runner("ready")]);
    await open(RUNNERS);
    vi.mocked(runnersList).mockRejectedValue({ code: "connect_failed", message: "" });
    await pass(15_000);
    const add = screen.getByRole("button", { name: "Add runner" });
    expect(add).toHaveAttribute("aria-disabled", "true");
    expect(add).toHaveAccessibleDescription(
      "No connection to the server. You see what was loaded last, and changes are paused.",
    );
    fireEvent.click(add);
    expect(shownRoute()).toEqual(RUNNERS);
    server([runner("ready")]);
    click("Try again");
    await pass();
    expect(screen.queryByText(/No connection/)).not.toBeInTheDocument();
    click("Add runner");
    expect(shownRoute()).toEqual({ name: "runner_add" });
  });

  it("is only for administrators", async () => {
    render(<Harness start={RUNNERS} isInstanceAdmin={false} />);
    await pass();
    expect(screen.getByText("This page is for administrators")).toBeInTheDocument();
    expect(runnersList).not.toHaveBeenCalled();
  });

  it("notices that the user is no longer an administrator", async () => {
    server([runner("ready")]);
    await open(RUNNERS);
    vi.mocked(runnersList).mockRejectedValue({ code: "forbidden", message: "" });
    await pass(15_000);
    expect(screen.getByText("This page is for administrators")).toBeInTheDocument();
    expect(screen.queryByText("lab-runner")).not.toBeInTheDocument();
  });

  it("goes to the list when someone else removed the runner", async () => {
    server([]);
    await open(RUNNER);
    expect(shownRoute()).toEqual(RUNNERS);
    expect(screen.getByText("lab-runner removed")).toBeInTheDocument();
  });
});

describe("add", () => {
  it("starts with the address of Studio, and empty when that is local", async () => {
    server([], "https://files.acme.example");
    const view = await open({ name: "runner_add" });
    expect(screen.getByLabelText("Server address")).toHaveValue("https://pdm.acme.example");
    expect(screen.getByText("The runner's computer must reach it on port 443.")).toBeInTheDocument();
    expect(screen.getByText("files.acme.example")).toBeInTheDocument();
    view.unmount();
    render(
      <Harness
        start={{ name: "runner_add" }}
        server={{ ...connection, baseUrl: "http://localhost:8080" }}
      />,
    );
    await pass();
    expect(screen.getByLabelText("Server address")).toHaveValue("");
    expect(screen.getByText("Enter the address on the left.")).toBeInTheDocument();
  });

  it("shows both field errors at once and asks nothing of the server", async () => {
    server([runner("ready")]);
    await open({ name: "runner_add" });
    type("Server address", "http://localhost");
    click("Create command");
    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription("Enter a name.");
    expect(screen.getByLabelText("Name")).toHaveFocus();
    expect(screen.getByLabelText("Server address")).toHaveAccessibleDescription(
      /^A runner cannot use this address/,
    );
    type("Name", "lab-runner");
    click("Create command");
    expect(screen.getByText("This name is taken.")).toBeInTheDocument();
    expect(runnerCreate).not.toHaveBeenCalled();
  });

  it.each([
    ["runner_exists", "Name", "This name is taken."],
    ["invalid_runner_server_address", "Server address", /starts with https/],
  ])("shows %s next to its field", async (code, label, message) => {
    server([]);
    vi.mocked(runnerCreate).mockRejectedValue({ code, message: "" });
    await open({ name: "runner_add" });
    type("Name", "lab-runner");
    click("Create command");
    await pass();
    expect(screen.getByLabelText(label)).toHaveAccessibleDescription(message);
  });

  it("warns about an address without encryption and about commands", async () => {
    server([]);
    await open({ name: "runner_add" });
    expect(screen.queryByText(/not encrypted/)).not.toBeInTheDocument();
    const box = screen.getByRole("checkbox", { name: /Also run commands/ });
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    type("Server address", "http://192.168.1.20:8080");
    expect(screen.getByText(/This address is not encrypted/)).toBeInTheDocument();
    expect(screen.getByText(/Anyone who can change a repository/)).toBeInTheDocument();
  });

  it("a refresh keeps the focus and what was typed", async () => {
    vi.mocked(browseProjects).mockResolvedValue({
      projects: [
        {
          id: 3,
          slug: "gearbox",
          name: "Gearbox",
          description: "",
          ownerId: 1,
          visibility: "internal",
          degradedPolicy: false,
          createdAt: "",
        },
      ],
    });
    server([]);
    await open({ name: "runner_add" });
    const name = screen.getByLabelText("Name");
    name.focus();
    type("Name", "half a na");
    type("Works for", "3");
    server([runner("ready")]);
    await pass(15_000);
    expect(runnersList).toHaveBeenCalledTimes(2);
    vi.mocked(runnersList).mockRejectedValue({ code: "connect_failed", message: "" });
    await pass(15_000);
    expect(screen.getByText(/No connection/)).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBe(name);
    expect(name).toHaveFocus();
    expect(name).toHaveValue("half a na");
    expect(screen.getByLabelText("Works for")).toHaveValue("3");
    expect(screen.getByText("It takes work from Gearbox only.")).toBeInTheDocument();
  });
});

describe("connect", () => {
  async function create() {
    server([]);
    await open({ name: "runner_add" });
    vi.mocked(runnerCreate).mockResolvedValue({ runner: fresh(), command: COMMAND, expiresAt: "" });
    server([fresh()], "https://files.acme.example:9443");
    type("Name", " lab-runner ");
    click("Create command");
    await pass();
  }

  it("shows the command once and forgets it when the page is left", async () => {
    await create();
    expect(runnerCreate).toHaveBeenCalledWith({
      connection,
      name: "lab-runner",
      projectId: undefined,
      serverAddress: "https://pdm.acme.example",
      allowCommands: false,
    });
    expect(shownRoute()).toEqual(RUNNER);
    expect(screen.getByLabelText("Command")).toHaveTextContent(COMMAND);
    await pass(3_000);
    expect(screen.getByLabelText("Command")).toBeInTheDocument();
    click("All runners");
    click("lab-runner");
    await pass();
    expect(screen.getByText("Waiting for the first connection")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create a new command" })).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("join-abcde");
  });

  it("says after 5 minutes what to look at", async () => {
    await create();
    await pass(4 * 60_000);
    expect(screen.queryByText("docker logs parametron-runner")).not.toBeInTheDocument();
    await pass(60_000);
    expect(screen.getByText("docker logs parametron-runner")).toBeInTheDocument();
    expect(screen.getByText("Cannot reach pdm.acme.example:").parentElement).toHaveTextContent(
      /open port 443/,
    );
    expect(screen.getByText("Cannot reach files.acme.example:").parentElement).toHaveTextContent(
      /port 9443/,
    );
    expect(
      screen.getAllByRole("status").some((item) => item.textContent === "Nothing has arrived yet."),
    ).toBe(true);
  });

  it("follows the runner until it is ready and stays there", async () => {
    await create();
    server([runner("checking")], "https://files.acme.example");
    await pass(3_000);
    expect(screen.getByText("Connected").closest("[aria-live=polite]")).not.toBeNull();
    expect(screen.getByText("Testing FreeCAD")).toBeInTheDocument();
    // Nobody knows yet if the storage can be reached.
    expect(screen.getByText("Reach the file storage")).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("join-abcde");
    server([runner("ready")], "https://files.acme.example");
    await pass(3_000);
    expect(screen.getByRole("heading", { name: "lab-runner is ready" })).toBeInTheDocument();
    expect(screen.getByText("File storage reached")).toBeInTheDocument();
    expect(screen.getByText("Version 1.1.4")).toBeInTheDocument();
    await pass(60_000);
    expect(shownRoute()).toEqual(RUNNER);
    expect(screen.getByRole("heading", { name: "lab-runner is ready" })).toBeInTheDocument();
    click("Open runner");
    expect(screen.getByText("Repository commands")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "lab-runner" })).toHaveFocus();
  });

  it("asks for the address again for a new command", async () => {
    server([fresh("join_expired")]);
    await open(RUNNER);
    click("Create a new command");
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("The command you have now stops working.")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.change(dialog.getByLabelText("Server address"), {
      target: { value: "https://10.0.0.5" },
    });
    await pass(3_000);
    expect(dialog.getByLabelText("Server address")).toHaveValue("https://10.0.0.5");
    vi.mocked(runnerReconnect).mockResolvedValue({
      runner: fresh(),
      command: COMMAND,
      expiresAt: "",
    });
    server([fresh()]);
    fireEvent.submit(dialog.getByLabelText("Server address").closest("form")!);
    await pass();
    expect(runnerReconnect).toHaveBeenCalledWith({
      connection,
      runnerId: 1,
      serverAddress: "https://10.0.0.5",
      allowCommands: false,
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Command")).toHaveTextContent(COMMAND);
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("shows what FreeCAD said and why a test could not start", async () => {
    server([
      runner("problem", {
        check: { status: "failed", code: "freecad_failed", detail: "no answer" },
      }),
    ]);
    await open(RUNNER);
    expect(screen.getByText("no answer")).toBeInTheDocument();
    vi.mocked(runnerCheck).mockRejectedValue({ code: "internal_error", message: "Not now" });
    click("Test again");
    await pass();
    expect(screen.getByRole("alert")).toHaveTextContent("Not now");
  });
});

describe("runner", () => {
  it.each([
    [true, "Allowed", true],
    [false, "Not allowed", false],
  ])("shows allowsCommands %s and starts a new command with it", async (allows, shown, checked) => {
    server([runner("ready", { allowsCommands: allows })]);
    await open(RUNNER);
    expect(screen.getByText("Repository commands").nextSibling).toHaveTextContent(
      new RegExp(`^${shown}$`),
    );
    click("New command");
    const box = screen.getByRole("checkbox", { name: /Also run commands/ });
    expect((box as HTMLInputElement).checked).toBe(checked);
    expect(screen.getByText(/The runner that is connected now stops working/)).toBeInTheDocument();
  });

  it.each([
    ["on to off", true],
    ["off to on", false],
  ])("a second new command keeps the permission changed from %s", async (_name, before) => {
    // The server clears the times for a new command, but not what the runner said before.
    const renewed = runner("waiting", {
      allowsCommands: before,
      joinedAt: undefined,
      lastHeartbeatAt: undefined,
    });
    server([runner("ready", { allowsCommands: before })]);
    vi.mocked(runnerReconnect).mockResolvedValue({
      runner: renewed,
      command: COMMAND,
      expiresAt: "",
    });
    await open(RUNNER);
    click("New command");
    const box = () => screen.getByRole<HTMLInputElement>("checkbox", { name: /Also run commands/ });
    expect(box().checked).toBe(before);
    fireEvent.click(box());
    server([renewed]);
    fireEvent.submit(box().closest("form")!);
    await pass();
    expect(vi.mocked(runnerReconnect).mock.lastCall?.[0].allowCommands).toBe(!before);
    await pass(5 * 60_000);
    click("Create a new command");
    expect(box().checked).toBe(!before);
  });

  it("does not know the permission of a runner that never connected", async () => {
    server([fresh("unknown")]);
    await open(RUNNER);
    expect(screen.getByText("Repository commands").nextSibling).toHaveTextContent("Not known yet");
  });

  it("shows when an offline runner was seen", async () => {
    server([runner("offline", { lastHeartbeatAt: new Date(2026, 11, 30, 18, 4).toISOString() })]);
    vi.setSystemTime(new Date(2026, 11, 31, 14, 0));
    await open(RUNNER);
    expect(screen.getByText(/^Last seen yesterday 18:04\. Its work/)).toBeInTheDocument();
  });

  it("shows the update command", async () => {
    server([runner("update_needed", { version: "0.1.4" })]);
    await open(RUNNER);
    expect(screen.getByText(/runs version 0\.1\.4, the server needs 0\.2\.0/)).toBeInTheDocument();
    expect(screen.getByLabelText("Update command")).toHaveTextContent("docker rm -f");
    expect(runnerUpdateCommand).toHaveBeenCalledWith({ connection, runnerId: 1 });
  });

  it("opens the repository it works on", async () => {
    const project = { id: 3, slug: "gearbox", name: "Gearbox" };
    const repository = { id: 7, slug: "housing", name: "housing" };
    vi.mocked(browseProjects).mockResolvedValue({ projects: [project] as never });
    vi.mocked(browseRepositories).mockResolvedValue({ repositories: [repository] as never });
    server([
      runner("working", {
        project,
        currentJob: { id: 9, project, repo: { slug: "housing", name: "housing" } },
      }),
    ]);
    await open(RUNNER);
    click("Gearbox / housing");
    await pass();
    expect(shownRoute()).toMatchObject({ name: "repository", project, repository });
  });

  it("asks before it removes a runner", async () => {
    server([runner("ready")]);
    await open(RUNNER);
    click("Remove");
    const dialog = within(screen.getByRole("dialog", { name: "Remove lab-runner?" }));
    expect(dialog.getByLabelText("Clean up command")).toHaveTextContent("docker volume rm");
    expect(runnerRemove).not.toHaveBeenCalled();
    await pass(15_000);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    vi.mocked(runnerRemove).mockResolvedValue();
    server([]);
    fireEvent.click(dialog.getByRole("button", { name: "Remove runner" }));
    await pass();
    expect(runnerRemove).toHaveBeenCalledWith({ connection, runnerId: 1 });
    expect(shownRoute()).toEqual(RUNNERS);
    expect(screen.getAllByText("lab-runner removed")).toHaveLength(1);
  });
});

describe("jobs", () => {
  const JOBS: AppRoute = { name: "jobs" };
  const place = (id: number, name: string, deleted = false) => ({
    id,
    slug: name.toLowerCase(),
    name,
    deleted,
  });
  const job = (id: number, status: string, more: Partial<AdminJob> = {}): AdminJob => ({
    id,
    status,
    project: place(1, "Gearbox"),
    repository: place(5, "housing"),
    createdAt: "2026-12-31T13:54:00Z",
    canCancel: status === "queued" || status === "running",
    canRetry: status === "failed" || status === "canceled",
    ...more,
  });
  const lab = { id: 1, name: "lab-runner" };
  const list = vi.mocked(adminJobsList);
  const answer = (items: AdminJob[], more = false) =>
    list.mockResolvedValue({ items, more, open: items.filter((item) => item.canCancel).length });
  const rows = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent));

  beforeEach(() => server([runner("ready")]));

  it("has the status, the time and the button that the server allows", async () => {
    answer([
      job(46, "strange"),
      job(45, "queued"),
      job(44, "running", { runner: lab, startedAt: "2026-12-31T13:58:00Z" }),
      job(43, "passed", { runner: { id: 9, name: "gone" }, finishedAt: "2026-12-31T13:59:30Z" }),
      job(42, "failed", { runner: lab, finishedAt: "2026-12-30T12:00:00Z" }),
      job(41, "canceled", { canRetry: false, repository: place(5, "housing", true) }),
    ]);
    await open(JOBS);
    expect(rows()).toEqual([
      ["#46", "Gearbox / housing", "", expect.stringMatching(/^Today/), "Unknown", ""],
      ["#45", "Gearbox / housing", "None free", "Waiting for 6 min", "Waiting", "Cancel"],
      ["#44", "Gearbox / housing", "lab-runner", "Started 2 min ago", "Running", "Cancel"],
      ["#43", "Gearbox / housing", "gone", "Just now", "Done", ""],
      [
        "#42",
        "Gearbox / housing",
        "lab-runner",
        expect.stringMatching(/^Yesterday \d\d:\d\d$/),
        "Failed",
        "Try again",
      ],
      ["#41", "Gearbox / housing", "", expect.stringMatching(/^Today/), "Cancelled", ""],
    ]);
    // A runner that was removed and a repository that was deleted have no page.
    expect(screen.queryByRole("button", { name: "gone" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "housing" })).toHaveLength(5);
    fireEvent.click(screen.getAllByRole("button", { name: "lab-runner" })[0]);
    expect(shownRoute()).toEqual({ name: "runner", runnerId: 1, runnerName: "lab-runner" });
  });

  it.each([
    ["2026-12-31T13:59:30Z", "Just now"],
    ["2026-12-31T11:00:00Z", "Waiting for 3 h"],
    ["2026-12-30T13:00:00Z", "Waiting for 1 day"],
    ["2026-12-27T13:00:00Z", "Waiting for 4 days"],
  ])("a job from %s says: %s", async (createdAt, text) => {
    answer([job(1, "queued", { createdAt })]);
    await open(JOBS);
    expect(screen.getByRole("cell", { name: text })).toBeInTheDocument();
  });

  it("counts from the last time the job began to wait", async () => {
    const createdAt = "2026-12-28T13:00:00Z";
    answer([
      job(3, "queued", { createdAt, queuedAt: "2026-12-31T13:59:30Z" }),
      job(2, "queued", { createdAt, queuedAt: "2026-12-31T13:53:00Z" }),
      // An older server does not say it.
      job(1, "queued", { createdAt }),
    ]);
    await open(JOBS);
    expect(rows().map((row) => row[3])).toEqual(["Just now", "Waiting for 7 min", "Waiting for 3 days"]);
  });

  it("opens a failed job to the reason", async () => {
    answer([
      job(3, "failed", { failure: { code: "engine_failed", message: "the part has no body" } }),
      job(2, "failed", {
        failure: { code: "runner_offline", message: "job failed during stale recovery: x" },
      }),
      job(1, "failed"),
    ]);
    await open(JOBS);
    const button = (id: number) => screen.getByRole("button", { name: `#${id}: why it failed` });
    expect(screen.queryByText("The part has no body.")).toBeNull();
    for (const id of [1, 2, 3]) fireEvent.click(button(id));
    expect(button(3)).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("The part has no body.")).toBeInTheDocument();
    expect(screen.getByText("engine_failed").closest("details")).not.toBeNull();
    expect(screen.getByText("Its runner went offline.")).toBeInTheDocument();
    expect(screen.queryByText(/stale recovery/)).toBeNull();
    expect(screen.getByText("The server did not say why.")).toBeInTheDocument();
    // It stays open while the list loads again.
    await pass(15_000);
    expect(screen.getByText("The part has no body.")).toBeInTheDocument();
    fireEvent.click(button(3));
    expect(screen.queryByText("The part has no body.")).toBeNull();
  });

  it("counts runners and open jobs, and goes from one list to the other", async () => {
    answer([job(3, "queued"), job(2, "running"), job(1, "passed")]);
    await open(RUNNERS);
    expect(screen.getByRole("button", { name: "Runners 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    click("Jobs 2");
    expect(shownRoute()).toEqual(JOBS);
    await pass();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Runners");
    expect(rows()).toHaveLength(3);
    click("Runners 1");
    expect(shownRoute()).toEqual(RUNNERS);
  });

  it("loads again every 5 seconds only while a job waits or runs", async () => {
    answer([job(1, "running", { runner: lab })]);
    await open(JOBS);
    list.mockClear();
    await pass(10_000);
    expect(list).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenLastCalledWith({ connection, downTo: 1 });
    answer([job(1, "passed", { runner: lab })]);
    await pass(5_000);
    list.mockClear();
    await pass(14_000);
    expect(list).not.toHaveBeenCalled();
    await pass(1_000);
    expect(list).toHaveBeenCalledTimes(1);
    hidden = true;
    fireEvent(document, new Event("visibilitychange"));
    await pass(60_000);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("cancels a job and tries it again, with the focus on the same button", async () => {
    answer([job(41, "queued")]);
    await open(JOBS);
    const wait = deferred<void>();
    vi.mocked(adminJobCancel).mockReturnValueOnce(wait.promise);
    const button = screen.getByRole("button", { name: "Cancel job #41" });
    button.focus();
    fireEvent.click(button);
    expect(button).toHaveAccessibleDescription("Cancelling job #41");
    fireEvent.click(button);
    expect(adminJobCancel).toHaveBeenCalledExactlyOnceWith({ connection, job: 41 });
    answer([job(41, "canceled")]);
    wait.resolve();
    await pass();
    expect(screen.getByText("Job cancelled")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again: job #41" })).toHaveFocus();
    vi.mocked(adminJobRetry).mockResolvedValueOnce();
    answer([job(41, "queued")]);
    click("Try again: job #41");
    await pass();
    expect(adminJobRetry).toHaveBeenCalledExactlyOnceWith({ connection, job: 41 });
    expect(screen.getByText("Job is waiting for a runner")).toBeInTheDocument();
  });

  it("keeps the focus in the row when its button goes", async () => {
    answer([job(41, "running", { runner: lab })]);
    await open(JOBS);
    screen.getByRole("button", { name: "Cancel job #41" }).focus();
    answer([job(41, "passed", { runner: lab })]);
    await pass(5_000);
    expect(screen.getAllByRole("row")[1]).toHaveFocus();
  });

  it.each([
    ["invalid_job_state", "It has changed in the meantime. The list shows how it is now."],
    ["not_found", "It is no longer on the server."],
    ["project_archived", "Its project is archived. Unarchive it first."],
    ["repository_archived", "Its repository is archived. Unarchive it first."],
    ["storage_failed", "The job could not be cancelled"],
  ])("says what is wrong after %s, and loads the list again", async (code, text) => {
    answer([job(41, "running", { runner: lab })]);
    await open(JOBS);
    vi.mocked(adminJobCancel).mockRejectedValueOnce({ code, message: "" });
    answer([job(41, "passed", { runner: lab })]);
    click("Cancel job #41");
    await pass();
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(screen.getByRole("cell", { name: "Done" })).toBeInTheDocument();
  });

  it("drops a late answer of another server", async () => {
    const late = deferred<JobsPage>();
    list.mockReturnValueOnce(late.promise);
    const view = await open(JOBS);
    answer([job(7, "passed")]);
    view.rerender(
      <Harness start={JOBS} server={{ ...connection, baseUrl: "https://other.example" }} />,
    );
    await pass();
    late.resolve({ items: [job(1, "queued")], more: false, open: 1 });
    await pass();
    expect(rows().map(([number]) => number)).toEqual(["#7"]);
  });

  it("shows older jobs", async () => {
    answer([job(5, "passed")], true);
    await open(JOBS);
    answer([job(4, "passed")]);
    click("Show older");
    await pass();
    expect(list).toHaveBeenLastCalledWith({ connection, before: 5 });
    expect(rows()).toHaveLength(2);
  });

  it("says when there are none, and when a server does not know jobs", async () => {
    await open(JOBS);
    expect(screen.getByRole("heading", { name: "No jobs yet" })).toBeInTheDocument();
    list.mockRejectedValue({
      code: "server_too_old",
      message: "This server is too old for this. Update it first.",
    });
    await pass(15_000);
    expect(screen.getByRole("heading", { name: "The jobs could not be loaded" })).toBeVisible();
    expect(screen.getByText("This server is too old for this. Update it first.")).toBeVisible();
    // The runners still work.
    click("Runners 1");
    await pass();
    expect(screen.getByRole("button", { name: "lab-runner" })).toBeInTheDocument();
    expect(screen.queryByText("The jobs could not be loaded")).toBeNull();
  });

  it("changes nothing without a connection, and is only for administrators", async () => {
    answer([job(41, "queued")]);
    const view = render(<Harness start={JOBS} offline />);
    await pass();
    const button = screen.getByRole("button", { name: "Cancel job #41" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button);
    expect(adminJobCancel).not.toHaveBeenCalled();
    view.unmount();
    render(<Harness start={JOBS} isInstanceAdmin={false} />);
    await pass();
    expect(screen.getByText("This page is for administrators")).toBeInTheDocument();
  });
});
