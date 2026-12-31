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
vi.mock("../../lib/browse", () => ({ browseProjects: vi.fn(), browseRepositories: vi.fn() }));
vi.mock("../../lib/diagnostics", () => ({ reportFrontendError: vi.fn() }));

import { ToastHost } from "../../components/ToastHost";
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
import type { AppRoute } from "../../shell/route";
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
      {(route.name === "runners" || route.name === "runner_add" || route.name === "runner") && (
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
